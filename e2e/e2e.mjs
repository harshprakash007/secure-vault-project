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

/** Waits for a line to appear in the backend log after `marker`, and returns it. */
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

// Everything any page sends anywhere is recorded, to prove what does and does not leave the browser.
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
// Anything the Content-Security-Policy blocks shows up as a console error.
const cspViolations = [];
page.on('console', message => {
  if (/Content Security Policy/i.test(message.text())) cspViolations.push(message.text());
});

try {
  // 0. The page and its scripts are served with a Content-Security-Policy that only lets
  //    this site's own scripts run, so injected script cannot read keys or passphrases.
  const pageResponse = await fetch(BASE + '/');
  const csp = pageResponse.headers.get('content-security-policy') || '';
  check('the page is served with a script-src \'self\' Content-Security-Policy',
    /(^|;)\s*script-src 'self'\s*(;|$)/.test(csp) && /frame-ancestors 'none'/.test(csp));
  const scriptPath = (await pageResponse.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  const scriptResponse = await fetch(BASE + scriptPath);
  check('static files keep the security headers too',
    scriptResponse.headers.get('x-content-type-options') === 'nosniff'
      && (scriptResponse.headers.get('content-security-policy') || '') === csp);

  // 1. Sign up and verify the email
  await page.goto(BASE + '/auth/provision');
  await page.getByPlaceholder('name@example.com').fill(email);
  const passwordFields = page.getByPlaceholder('••••••••');
  await passwordFields.nth(0).fill(PASSWORD);
  await passwordFields.nth(1).fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  const verifyUrl = await fromLog(`Verification Link for ${email}:`);
  check('sign-up sends a verification link', verifyUrl.includes('/verify/'));
  await page.goto(BASE + new URL(verifyUrl).pathname);
  await page.waitForLoadState('networkidle');

  // 2. Log in with password plus emailed code
  await page.goto(BASE + '/auth/identify');
  await page.getByPlaceholder('name@example.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/auth/challenge');
  await page.getByPlaceholder('••••••').fill(await fromLog(`OTP for ${email}:`));
  await page.locator('button[type=submit]').click();
  await page.waitForURL('**/workspace');
  check('login with password and emailed code reaches the dashboard', true);

  // 3. Upload: two small files, and one large enough to go up in parts
  const upload = async (file) => {
    await page.getByPlaceholder('At least 12 characters').fill(PASSPHRASE);
    // Wait until React has taken the passphrase (the button is enabled from 12 characters),
    // or the file can arrive while the page still sees an empty passphrase.
    await page.locator('button:has-text("Select files"):not([disabled])').waitFor();
    await page.locator('input[type=file]').first().setInputFiles(file);
    await page.getByText(path.basename(file), { exact: true }).waitFor({ timeout: 120000 });
  };
  const largeFile = makeFile('large-video.bin', 20 * 1024 * 1024 + 777);
  const sharedFile = makeFile('shared-notes.txt', 3000);
  const doomedFile = makeFile('doomed.txt', 500);
  await upload(largeFile);
  await upload(sharedFile);
  await upload(doomedFile);
  check('three files upload, and their names are shown decrypted in the list', true);
  const partUploads = storageTraffic.filter(t => t.startsWith('PUT') && t.includes('partNumber=')).length;
  check('the 20 MB file went to storage in parts', partUploads === 3, `${partUploads} parts`);

  // 4. Owner download of the large file
  const card = page.locator('article', { hasText: 'large-video.bin' });
  await card.hover();
  await card.getByTitle('Decrypt & Download').click();
  await page.getByPlaceholder('Passphrase').fill(PASSPHRASE);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120000 }),
    page.getByRole('button', { name: 'DECRYPT', exact: true }).last().click(),
  ]);
  const savedLarge = path.join(tmp, 'downloaded-large.bin');
  await download.saveAs(savedLarge);
  check('owner download decrypts to the exact original bytes (20 MB, 21 chunks)', sameBytes(largeFile, savedLarge));
  check('the saved file gets its original name back', download.suggestedFilename() === 'large-video.bin', download.suggestedFilename());
  await page.getByText('large-video.bin', { exact: true }).waitFor({ state: 'detached', timeout: 15000 });
  check('a downloaded file disappears from the list (single download)', true);

  // 5. Share links. The link key is after "#", so it is never part of a request.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const shareLinkFor = async (name) => {
    const fileCard = page.locator('article', { hasText: name });
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/assets/ticket') && r.request().method() === 'POST'),
      fileCard.getByText('SHARE LINK').click(),
    ]);
    await page.waitForTimeout(200);
    return page.evaluate(() => navigator.clipboard.readText());
  };
  const sharedLink = await shareLinkFor('shared-notes.txt');
  const doomedLink = await shareLinkFor('doomed.txt');
  check('a share link carries the file key after #', /\/ticket\/[0-9a-f-]{36}#k=[A-Za-z0-9_-]{43}$/.test(sharedLink));

  // A stranger: a fresh browser profile with no cookies and no stored keys
  const strangerContext = await browser.newContext({ acceptDownloads: true });
  const guest = await strangerContext.newPage();
  const guestApi = [];
  const guestStorage = [];
  guest.on('request', record({ api: guestApi, storage: guestStorage }));

  await guest.goto(sharedLink.split('#')[0]);
  await guest.getByPlaceholder('Full share link or file key').waitFor({ timeout: 15000 });
  check('a link without its key asks for the key and cannot proceed', true);

  await guest.goto('about:blank');
  await guest.goto(sharedLink);
  await guest.getByPlaceholder('Passphrase').fill('this-is-the-wrong-one');
  await guest.locator('button[type=submit]').click();
  await guest.getByText(/Incorrect passphrase/).waitFor({ timeout: 30000 });
  check('ticket page: a wrong passphrase is refused with attempts left', true);

  await guest.getByPlaceholder('Passphrase').fill(PASSPHRASE);
  const [guestDownload] = await Promise.all([
    guest.waitForEvent('download', { timeout: 60000 }),
    guest.locator('button[type=submit]').click(),
  ]);
  const savedShared = path.join(tmp, 'downloaded-shared.txt');
  await guestDownload.saveAs(savedShared);
  check('ticket page: the right passphrase downloads the exact original bytes', sameBytes(sharedFile, savedShared));
  check('ticket page: the recipient sees the original file name', guestDownload.suggestedFilename() === 'shared-notes.txt', guestDownload.suggestedFilename());

  await guest.goto('about:blank');
  await guest.goto(sharedLink);
  await guest.getByPlaceholder('Passphrase').fill(PASSPHRASE);
  await guest.locator('button[type=submit]').click();
  await guest.getByText('ACCESS DENIED').waitFor({ timeout: 30000 });
  check('ticket page: a second download of the same file is refused', true);

  await guest.goto('about:blank');
  await guest.goto(doomedLink);
  for (let attempt = 0; attempt < 3; attempt++) {
    await guest.getByPlaceholder('Passphrase').fill(`wrong-passphrase-number-${attempt}`);
    await guest.locator('button[type=submit]').click();
    if (attempt < 2) {
      await guest.getByText(/Incorrect passphrase/).waitFor({ timeout: 30000 });
      await guest.waitForTimeout(300);
    }
  }
  await guest.getByText('ACCESS DENIED').waitFor({ timeout: 30000 });
  check('ticket page: three wrong passphrases destroy the file', true);

  // 6. What left the browser
  const everything = [...apiTraffic, ...guestApi, ...storageTraffic, ...guestStorage].join('\n');
  const linkKeys = [sharedLink, doomedLink].map(link => link.split('#k=')[1]);
  check('the passphrase never appears in any request', !everything.includes(PASSPHRASE) && !everything.includes(encodeURIComponent(PASSPHRASE)));
  check('the file keys never appear in any request', linkKeys.every(key => !everything.includes(key)));
  check('the file names never appear in any request', !/large-video|shared-notes|doomed\.txt/.test(everything));
  check('the Content-Security-Policy blocked nothing the app needs', cspViolations.length === 0, cspViolations[0] || '');
  check('downloads send only a 64-hex verifier', /"access_verifier":"[0-9a-f]{64}"/.test(everything) && !/"pin"\s*:/.test(everything));

  // 7. Sign out really ends the session
  await page.getByText('Sign Out').click();
  await page.waitForURL('**/auth/identify');
  const cookiesAfter = await context.cookies();
  const apiBase = apiTraffic[0].split(' ')[1].split('/api/')[0] + '/api';
  const renewal = await page.request.post(apiBase + '/identity/renew');
  check('after sign-out the session cannot be renewed',
    renewal.status() === 401 && !cookiesAfter.some(cookie => cookie.name === 'sid_renewal'), `status ${renewal.status()}`);
} catch (error) {
  check('the run completed without an unexpected error', false, String(error.message).split('\n')[0]);
  await page.screenshot({ path: path.join(tmp, 'failure.png') }).catch(() => {});
  console.log('Screenshot of the failure: ' + path.join(tmp, 'failure.png'));
}

await browser.close();
const failed = results.filter(result => !result.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
