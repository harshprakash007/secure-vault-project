// End-to-end test: drives the real app in a real browser.
//
// It needs the whole stack running (see the README), then:
//   npm install && npx playwright install chromium && npm test
//
// Settings (environment variables):
//   E2E_BASE_URL     where the frontend is served        (default http://localhost)
//   E2E_LOG_COMMAND  prints the backend log; the test reads the emailed links and codes from it
//                                                        (default: docker compose logs --no-color backend)
//   E2E_CHROME       path to a Chrome/Chromium binary    (default: the one Playwright installed)

import { chromium } from 'playwright';
import { execSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const BASE = (process.env.E2E_BASE_URL || 'http://localhost').replace(/\/$/, '');
const LOG_COMMAND = process.env.E2E_LOG_COMMAND || 'docker compose logs --no-color backend';
const PASSWORD = 'CorrectHorse12';
const PASSPHRASE = 'purple-monkey-dishwasher-42';
const email = `e2e-${Date.now()}@securevault.test`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};

const fromLog = async (marker) => {
  for (let attempt = 0; attempt < 60; attempt++) {
    const text = execSync(`${LOG_COMMAND} 2>&1`, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const at = text.lastIndexOf(marker);
    if (at !== -1) {
      const line = text.slice(at + marker.length).split('\n')
        .map(l => l.replace(/^[\w-]+\s+\|\s?/, '').trim()).filter(Boolean)[0];
      if (line) return line;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Not found in the backend log: ' + marker);
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-e2e-'));
const makeFile = (name, size) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, crypto.randomBytes(size));
  return file;
};
const sameBytes = (a, b) => fs.readFileSync(a).equals(fs.readFileSync(b));

const browser = await chromium.launch({
  headless: true,
  ...(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : {}),
});
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();

const apiTraffic = [];
const storageTraffic = [];
const record = (target) => (request) => {
  const url = request.url();
  const isApiCall = ['xhr', 'fetch'].includes(request.resourceType()) && url.includes('/api/');
  if (isApiCall && !url.includes('X-Amz-')) {
    target.api.push(`${request.method()} ${url} ${request.postData() || ''}`);
  } else if (url.includes('X-Amz-')) {
    target.storage.push(`${request.method()} ${url}`);
  }
};
page.on('request', record({ api: apiTraffic, storage: storageTraffic }));
page.on('pageerror', error => console.log('PAGE ERROR', error.message));
const cspViolations = [];
page.on('console', message => {
  if (/Content Security Policy/i.test(message.text())) cspViolations.push(message.text());
});

try {
  // Security headers
  const pageResponse = await fetch(BASE + '/');
  const csp = pageResponse.headers.get('content-security-policy') || '';
  check('the page is served with a script-src \'self\' Content-Security-Policy',
    /(^|;)\s*script-src 'self'\s*(;|$)/.test(csp) && /frame-ancestors 'none'/.test(csp));
  const scriptPath = (await pageResponse.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  const scriptResponse = await fetch(BASE + scriptPath);
  check('static files keep the security headers too',
    scriptResponse.headers.get('x-content-type-options') === 'nosniff'
      && (scriptResponse.headers.get('content-security-policy') || '') === csp);

  // Sign up and verify the email
  await page.goto(BASE + '/auth/provision');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Password again', { exact: true }).fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  const verifyUrl = await fromLog(`Verification Link for ${email}:`);
  check('sign-up sends a verification link', verifyUrl.includes('/verify#'));
  const verifyAt = new URL(verifyUrl);
  await page.goto(BASE + verifyAt.pathname + verifyAt.hash);
  await page.getByRole('heading', { name: 'Email confirmed' }).waitFor({ timeout: 15000 });

  // Log in with password and emailed code
  await page.goto(BASE + '/auth/identify');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/auth/challenge');
  // Pasted the way some mail apps show it: in two halves.
  await page.getByLabel('Code').fill((await fromLog(`OTP for ${email}:`)).replace(/^(\d{3})/, '$1 '));
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/workspace');
  check('login with password and emailed code reaches the dashboard', true);

  // Upload two small files, and one large enough to go up in parts
  const upload = async (file) => {
    await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
    // The file must not arrive before React has taken the passphrase.
    await page.locator('button:has-text("Upload files"):enabled').waitFor();
    await page.locator('input[type=file]').first().setInputFiles(file);
    await page.getByRole('heading', { name: path.basename(file) }).waitFor({ timeout: 120000 });
  };
  const largeFile = makeFile('large-video.bin', 20 * 1024 * 1024 + 777);
  const sharedFile = makeFile('shared-notes.txt', 3000);
  const doomedFile = makeFile('doomed.txt', 500);
  let uploadDropped = false;
  await page.route(/partNumber=2/, (route) => {
    if (uploadDropped) return route.continue();
    uploadDropped = true;
    return route.abort('connectionreset');
  });
  await upload(largeFile);
  check('an upload survives a dropped connection', uploadDropped);
  await upload(sharedFile);
  await upload(doomedFile);
  check('three files upload, and their names are shown decrypted in the list', true);
  const partUploads = new Set(storageTraffic.filter(t => t.startsWith('PUT')).map(t => t.match(/partNumber=(\d+)/)?.[1]).filter(Boolean)).size;
  check('the 20 MB file went to storage in parts', partUploads === 3, `${partUploads} parts`);

  const cancelledFile = makeFile('cancelled.bin', 20 * 1024 * 1024);
  await page.route(/partNumber=2/, async (route) => {
    await new Promise(resolve => setTimeout(resolve, 3000));
    await route.continue().catch(() => {}); // it may have been cancelled meanwhile
  });
  await page.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  await page.locator('button:has-text("Upload files"):enabled').waitFor();
  await page.locator('input[type=file]').first().setInputFiles(cancelledFile);
  await page.waitForRequest(/partNumber=2/);
  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByRole('link', { name: /Upload in progress/ }).click();
  await page.getByRole('progressbar', { name: 'Upload progress' }).waitFor();
  const cancelRequest = page.waitForResponse(r => r.url().endsWith('/assets/cancel-upload'));
  await page.getByRole('button', { name: 'Cancel' }).click();
  check('an upload survives a page change, and cancelling it frees its space', (await cancelRequest).status() === 200);
  await page.getByText('Upload cancelled').waitFor();
  await page.unroute(/partNumber=2/);

  // Owner download
  await page.getByRole('button', { name: 'Download large-video.bin' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    dialog.getByRole('button', { name: 'Download file' }).click(),
  ]);
  const savedLarge = path.join(tmp, 'downloaded-large.bin');
  await download.saveAs(savedLarge);
  check('owner download decrypts to the exact original bytes (20 MB, 21 chunks)', sameBytes(largeFile, savedLarge));
  check('the saved file gets its original name back', download.suggestedFilename() === 'large-video.bin', download.suggestedFilename());
  await page.getByRole('heading', { name: 'large-video.bin' }).waitFor({ state: 'detached', timeout: 15000 });
  check('a downloaded file disappears from the list (single download)', true);

  // Share links
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const shareLinkFor = async (name) => {
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/assets/ticket') && r.request().method() === 'POST'),
      page.getByRole('button', { name: `Copy link for ${name}` }).click(),
    ]);
    await page.waitForTimeout(200);
    return page.evaluate(() => navigator.clipboard.readText());
  };
  const sharedLink = await shareLinkFor('shared-notes.txt');
  const doomedLink = await shareLinkFor('doomed.txt');
  check('a share link carries the file key after #', /\/ticket\/[0-9a-f-]{36}#k=[A-Za-z0-9_-]{43}$/.test(sharedLink));

  const strangerContext = await browser.newContext({ acceptDownloads: true });
  const guest = await strangerContext.newPage();
  const guestApi = [];
  const guestStorage = [];
  guest.on('request', record({ api: guestApi, storage: guestStorage }));

  await guest.goto(sharedLink.split('#')[0]);
  await guest.getByLabel('Whole link').waitFor({ timeout: 15000 });
  check('a link without its key asks for the key and cannot proceed', true);

  await guest.goto('about:blank');
  await guest.goto(sharedLink);
  await guest.getByLabel('Passphrase', { exact: true }).fill('this-is-the-wrong-one');
  await guest.locator('button[type=submit]').click();
  await guest.getByText(/Wrong passphrase/).waitFor({ timeout: 30000 });
  check('ticket page: a wrong passphrase is refused with attempts left', true);

  // This recipient's clock is an hour ahead.
  await guest.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 60 * 60 * 1000;
  });

  let dropped = false;
  await guest.route(/X-Amz-/, (route) => {
    if (dropped) return route.continue();
    dropped = true;
    return route.abort('connectionreset');
  });
  await guest.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
  const [guestDownload] = await Promise.all([
    guest.waitForEvent('download', { timeout: 60000 }),
    guest.locator('button[type=submit]').click(),
  ]);
  const savedShared = path.join(tmp, 'downloaded-shared.txt');
  await guestDownload.saveAs(savedShared);
  check('ticket page: the right passphrase downloads the exact original bytes', sameBytes(sharedFile, savedShared));
  check('ticket page: the download survives a dropped connection', dropped);
  check('ticket page: the recipient sees the original file name', guestDownload.suggestedFilename() === 'shared-notes.txt', guestDownload.suggestedFilename());

  await guest.goto('about:blank');
  await guest.goto(sharedLink);
  await guest.getByRole('heading', { name: 'This file is gone' }).waitFor({ timeout: 30000 });
  check('ticket page: a used link says so at once, without asking for the passphrase', true);

  await guest.goto('about:blank');
  await guest.goto(doomedLink);
  for (let attempt = 0; attempt < 3; attempt++) {
    await guest.getByLabel('Passphrase', { exact: true }).fill(`wrong-passphrase-number-${attempt}`);
    await guest.locator('button[type=submit]').click();
    if (attempt < 2) {
      await guest.getByText(/Wrong passphrase/).waitFor({ timeout: 30000 });
      await guest.waitForTimeout(300);
    }
  }
  await guest.getByRole('heading', { name: 'This file is gone' }).waitFor({ timeout: 30000 });
  check('ticket page: three wrong passphrases destroy the file', true);

  // What left the browser
  const everything = [...apiTraffic, ...guestApi, ...storageTraffic, ...guestStorage].join('\n');
  const linkKeys = [sharedLink, doomedLink].map(link => link.split('#k=')[1]);
  check('the passphrase never appears in any request', !everything.includes(PASSPHRASE) && !everything.includes(encodeURIComponent(PASSPHRASE)));
  check('the file keys never appear in any request', linkKeys.every(key => !everything.includes(key)));
  check('the file names never appear in any request', !/large-video|shared-notes|doomed\.txt/.test(everything));
  check('the Content-Security-Policy blocked nothing the app needs', cspViolations.length === 0, cspViolations[0] || '');
  check('downloads send only a 64-hex verifier', /"access_verifier":"[0-9a-f]{64}"/.test(everything) && !/"pin"\s*:/.test(everything));

  // Sign out
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL('**/auth/identify');
  const cookiesAfter = await context.cookies();
  const apiBase = apiTraffic[0].split(' ')[1].split('/api/')[0] + '/api';
  const renewal = await page.request.post(apiBase + '/identity/renew');
  check('after sign-out the session cannot be renewed',
    renewal.status() === 401 && !cookiesAfter.some(cookie => cookie.name === 'sid_renewal'), `status ${renewal.status()}`);

  // Failed Google sign-in and unknown addresses
  await page.goto(`${BASE}/auth/identify?error=oauth_failed`);
  await page.getByText('Google sign-in did not finish').waitFor({ timeout: 15000 });
  await page.goto(`${BASE}/auth/identify?error=__proto__`);
  await page.getByRole('heading', { name: 'Sign in' }).waitFor({ timeout: 15000 });
  check('a strange error name in the address does not break the login page', true);
  await page.goto(`${BASE}/no-such-page`);
  await page.waitForURL('**/auth/identify');
  check('an unknown address leads to a real page', true);

  // Delete the account
  const logIn = async () => {
    await page.goto(BASE + '/auth/identify');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.locator('button[type=submit]').click();
  };
  const oldCode = await fromLog(`OTP for ${email}:`);
  await logIn();
  await page.waitForURL('**/auth/challenge');
  let newCode = oldCode;
  for (let i = 0; i < 40 && newCode === oldCode; i++) {
    newCode = await fromLog(`OTP for ${email}:`);
    if (newCode === oldCode) await page.waitForTimeout(250);
  }
  await page.getByLabel('Code').fill(newCode);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/workspace');

  await page.route('**/api/identity/renew', route => route.abort('connectionrefused'));
  await page.goto(BASE + '/workspace');
  await page.getByRole('heading', { name: "Can't reach the server" }).waitFor({ timeout: 15000 });
  await page.unroute('**/api/identity/renew');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('heading', { name: 'Send a file' }).waitFor({ timeout: 15000 });
  check('when the server cannot be reached the page says so, and goes on afterwards', true);

  await page.getByRole('link', { name: 'Account' }).click();
  await page.getByText(email).waitFor();
  await page.getByRole('button', { name: 'Delete account' }).click();
  await dialog.getByLabel('Your password', { exact: true }).fill('NotThePassword1');
  await dialog.getByLabel('Type DELETE to confirm').fill('DELETE');
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await dialog.getByText('That is not your password').waitFor({ timeout: 15000 });
  check('deleting the account takes the password', true);
  await dialog.getByLabel('Your password', { exact: true }).fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Delete account' }).click();
  await page.waitForURL('**/auth/identify');
  await logIn();
  await page.getByText('Wrong email or password').waitFor({ timeout: 15000 });
  check('deleting the account signs out and the login no longer works', true);
} catch (error) {
  check('the run completed without an unexpected error', false, String(error.message).split('\n')[0]);
  await page.screenshot({ path: path.join(tmp, 'failure.png') }).catch(() => {});
  console.log('Screenshot of the failure: ' + path.join(tmp, 'failure.png'));
}

await browser.close();
const failed = results.filter(result => !result.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
