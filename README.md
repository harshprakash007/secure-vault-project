# Secure Vault

End-to-end encrypted file sharing with burn-after-reading. Files and their names are encrypted
in the browser before upload, can be downloaded once, and are destroyed after download, after
three wrong passphrase attempts, or after 24 hours, whichever comes first.

## What it does

1. **Create an account** with an email address and a password, and confirm the address from the
   link in the email. Google sign-in also works.
2. **Log in** with the password, then a 6-digit code sent by email.
3. **Upload files.** Choose a passphrase of at least 12 characters, then pick files or a whole
   folder (the browser zips a folder first). Each file is encrypted in your browser and sent
   straight to storage.
4. **See your files** in your workspace with the time each has left. A file's name shows only in
   a browser that holds its key; to everyone else, the server included, it is unreadable.
5. **Share a file.** Make a share link (up to 10 per file) and send the link and the passphrase
   to the recipient by different routes.
6. **The recipient opens the link**, with no account, and enters the passphrase. Their browser
   downloads the file and decrypts it, and the file is then destroyed. Three wrong passphrases
   destroy it too. If the file is already gone, the page says so before asking for anything.
7. **Manage your account:** download or delete your own files, reset a forgotten password by
   email, sign out, or delete the account and every file in it. Uploads show their progress, can be
   cancelled, and go on while you visit another page of the app.

```mermaid
flowchart LR
    subgraph Browser
        K[Passphrase + random link key] --> E[Encrypt file and name<br/>AES-256-GCM, 1 MiB chunks]
    end
    E -->|encrypted bytes, in parts| S[(S3-compatible storage)]
    E -->|verifier, salt, IV,<br/>encrypted name| A[Express API]
    A --> D[(PostgreSQL<br/>file records, accounts)]
    A --> R[(Redis<br/>sessions, rate limits)]
    A -.->|signed upload and<br/>download links| Browser
    L["Share link: /ticket/id#k=link-key"] -.->|"the part after the hash sign<br/>never reaches any server"| Browser
```

## How it protects a file

```
passphrase + random salt
     │  PBKDF2-SHA256, 600,000 rounds                     (all of this happens in the browser)
     ▼
passphrase secret ──┐
                    ├─ HKDF-SHA256, two labels
link key ───────────┘     ├──► encryption key   AES-256-GCM, never leaves the browser
(32 random bytes,         └──► access verifier  sent to the server, which stores only its SHA-256
 carried in the share
 link after the #)
```

- **The server never receives the passphrase, the link key, the encryption key or the file
  name.** It gets the encrypted file, the encrypted name, a random salt and IV, and the access
  verifier. The verifier and the key are derived separately, so the verifier does not help
  anyone decrypt the file.
- **Two things are needed to open a file: the link and the passphrase.** The link key is random
  and lives after the `#` in the share link, which browsers never send to a server. So someone
  who steals the database and the stored files cannot even test passphrase guesses. The
  passphrase protects the file if the link alone leaks; send the two separately.
- **Files go straight from the browser to S3-compatible storage**, through links signed for an
  exact size. The backend never handles file contents.
- **Large files are encrypted and uploaded in parts.** The browser encrypts 1 MiB chunks, sends
  eight at a time as one part, and drops them, so it never holds the whole file in memory. (A folder is
  zipped in memory first, so it is limited to 500 MB.) Each
  chunk is bound to its position, so chunks cannot be swapped, dropped or cut off without
  decryption failing. The server checks every part's size with storage before joining them.
- **Three wrong attempts destroy the file.** The check locks the file's database row, so sending
  many guesses at once still gives exactly three.
- **One download.** A correct verifier claims the download in the database; a cleanup job, which
  runs every minute, destroys the file after five minutes, or later for a large file (long enough
  for a 4 Mbit/s line). If the connection drops in that time, the page goes on from the byte where it
  stopped. The schedule is stored in the database, so a server restart does not cancel it.
- **Only the owner, or someone holding a share ticket, can attempt a download.**
- **Only this site's own scripts can run on the page.** The frontend is served with a
  Content-Security-Policy (`script-src 'self'`), so script injected into the page cannot run
  and read keys or passphrases. The page loads nothing from other sites.

## What it does not protect against

- **Someone who has both the share link and a guessable passphrase.** The 600,000 PBKDF2 rounds
  and the 12-character minimum slow guessing down, and the server allows three attempts, but a
  passphrase like the recipient's name will not hold.
- **A malicious server serving changed JavaScript.** As with any web app that encrypts in the
  browser, you trust the code the server sends.
- **File sizes and upload times.** These are visible to the server. File names are not: they are
  padded before encryption, so their length shows only in steps of 64 bytes.
- **Losing the link key.** The owner's browser remembers the key of each file it uploaded. On
  another device the owner must paste the share link, and if every copy is lost the file cannot
  be opened by anyone. That is the price of the server not having it. The page warns
  the owner if the browser refuses to store the key.
- **A ticket holder using up the attempts.** Anyone with a share link can enter three wrong
  passphrases and destroy the file. That is the intended lockout behaviour.

## Accounts and sessions

- Passwords are hashed with Argon2. One rule applies at sign-up and at password reset: at least
  12 characters, with uppercase, lowercase and a digit.
- Login is two steps: password, then a 6-digit code sent by email. A code allows five guesses and
  is cancelled when a new login starts. It works only in the browser that gave the password (tied by
  an HttpOnly cookie), so a stranger who knows an address cannot use up its guesses. One account gets
  at most 10 codes an hour and 15 wrong guesses a day; a password reset clears the count.
- Sessions are two HttpOnly, SameSite=Strict cookies: a 15-minute session token and a 7-day
  renewal token. However often it is renewed, a login ends after 30 days.
- **Renewal tokens rotate.** Each one works once: using it returns a new one. If a token that
  was already used is presented again, that login is ended for everyone holding any of its
  tokens, because it means a copy was stolen. (A token replaced in the last 10 seconds is still
  accepted, and gets a token with the same id as its replacement, so two browser tabs renewing at
  the same moment both succeed and whichever answer the browser keeps goes on working.)
- Logout, or a replayed token, ends that login at once, its 15-minute tokens included. A password
  reset, linking the account to Google, or deleting it ends every login the account has. This state
  is kept in Redis.
- If the answer to a renewal is lost on the way and the browser comes back more than 10 seconds later,
  its old token looks like a stolen one and that login ends. The person signs in again: the price of
  catching real copies.
- Deleting the account takes the password again, or for a Google account a sign-in less than 10
  minutes old.
- A verification link lasts 24 hours. Someone who misses it uses "Forgot password": the reset link
  proves the same thing (they read that mailbox), so it also verifies the address.
- Email verification and password reset links are stored only as their SHA-256, so someone who
  reads the database or Redis gets no usable links. The token in a link comes after `#`, so it does not
  reach web server logs. Using a reset link cancels the others, and an address gets at most 5 reset
  emails an hour.
- Signing up with an address that already has an account says so. That tells anyone whether an
  address is registered, a common trade-off for clearer sign-up; the rate limiter slows down
  checking many addresses.
- Optional Google sign-in, using PKCE and a random state tied to the browser that started it, so
  nobody can be signed in to someone else's account by opening a prepared link. The account is found by Google's permanent user id, not by the email
  address, because an address can change or later belong to someone else.
- Rate limits are stored in Redis, so they hold across several backend instances.

## Limits

| Limit | Default |
|---|---|
| File size (encrypted) | about 2 GB (`MAX_UPLOAD_BYTES`) |
| Total per account, uploads in progress included | 10 GB (`MAX_ACCOUNT_BYTES`) |
| Files per account | 50 (`MAX_ASSETS_PER_ACCOUNT`) |
| File lifetime | 24 hours |
| Share tickets per file | 10 |
| Folder size (zipped in the browser) | 500 MB |

Downloads are decrypted chunk by chunk but assembled by the browser before saving, so very
large downloads depend on how the browser stores large blobs.

## Stack

| Part | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind, WebCrypto |
| Backend | Node.js, Express, TypeScript (strict) |
| Database | PostgreSQL with Prisma |
| Sessions and rate limits | Redis |
| File storage | Any S3-compatible store (MinIO locally) |
| Tests | Vitest, Supertest, Playwright |

## Project layout

```
backend/            Express API
  src/routes/       which address runs which function, and which need a session
  src/controllers/  read and check the request, send the answer
  src/services/     uploads, downloads and share tickets, destroying files, Google accounts
  src/utils/        session tokens, password hashing, email, Redis and S3 clients
  src/config/       settings and limits, the startup checks, Google sign-in
  src/migrate.ts    updates the database tables before the server starts
  prisma/           the schema and its migrations
frontend/           React app; all encryption is in src/utils/crypto.ts
e2e/                Playwright test of the whole stack
docker-compose.yml  Postgres, Redis, MinIO, backend and frontend
docker-compose.test.yml  throwaway services for the backend tests
render.yaml         Render deployment of the backend
```

## Run it locally with Docker

You need Docker with Docker Compose.

```bash
git clone https://github.com/harshprakash007/secure-vault-project.git
cd secure-vault-project
cp backend/.env.example backend/.env    # sets RUNTIME_ENV=development
# Set SIGNING_KEY_PRIMARY and SIGNING_KEY_RENEWAL in backend/.env (openssl rand -hex 32)
docker compose up --build -d
```

Open `http://localhost`. With no email settings, verification links and login codes are printed
in the backend log: `docker compose logs -f backend`. If a port is already taken, choose others:
`WEB_PORT=8088 STORAGE_PORT=9900 docker compose up --build -d` (all of them are in
`docker-compose.yml`).

The backend creates or updates the database tables itself before it starts
(`backend/src/migrate.ts`). A database made by an earlier version keeps its accounts. Files
uploaded with an earlier version cannot be downloaded afterwards: the way keys are derived has
changed, and the server never held anything that could convert them.

### Working on the code

```bash
docker compose up postgres redis minio createbuckets -d
cd backend && npm ci && npm run build && npm run migrate && npm run dev    # http://localhost:5000
cd frontend && npm ci && npm run dev                                       # http://localhost:5173
```

## Tests

```bash
cd backend
npm ci && npx prisma generate
npm run test:services       # throwaway Postgres, Redis and MinIO in Docker
npm test                    # 125 tests
npm run test:services:stop

cd ../frontend
npm ci
npm test                    # 46 tests of the encryption, upload, download, session, password and wording code
npm run typecheck           # strict TypeScript check
```

The backend tests run against real Postgres, Redis and S3-compatible storage. They include one
for each security problem fixed so far: other users cannot touch a file, parallel guesses get
exactly three checks, parallel downloads get exactly one, destruction survives a restart,
oversized uploads and wrong-sized parts are rejected by storage, abandoned uploads are cleaned
up and count towards the limits until then, login codes cannot be brute-forced or blocked by a stranger, renewal tokens rotate and a replayed one ends the login,
and logout, password reset and account deletion revoke tokens. `security.test.ts` covers the
rate limiter (including attempts to dodge it with rewritten paths or forged `X-Forwarded-For`
entries), headers, CORS, forged cookies and the startup checks. `google.test.ts` runs the whole
Google sign-in against a stand-in for Google. `races.test.ts` forces moments that are too rare
to hit by luck: the cleanup job running while an upload is being confirmed, storage failing half
way through a confirmation, a password reset landing during a session renewal, and two logins at
once. `migrations.test.ts` upgrades a database from the first version. The frontend tests check the file
format against a second implementation written with Node's own crypto.

With the whole stack running in Docker, a browser test drives the real app end to end:

```bash
cd e2e
npm ci
npx playwright install chromium
E2E_LOG_COMMAND='docker compose -f ../docker-compose.yml logs --no-color backend' npm test
```

It signs up, logs in with the emailed code, uploads three files (one of 20 MB, sent in parts),
downloads and compares them byte for byte, uses share links from a browser with no account,
triggers the three-attempt destruction, breaks the connection in the middle of an upload and of a
download, cancels an upload, sets a recipient's clock wrong, takes the server away for a moment,
deletes the account, and checks that the passphrase, the link keys and the file names never appear in any request the browser sends. It also checks that the page and its
scripts carry the Content-Security-Policy and that the policy blocked nothing the app needs.

## Deploying

- **One site for both.** The session cookies are `SameSite=Strict`, so the browser sends them only
  if the page and the API are on the same site. Either give both a subdomain of one domain
  (`vault.example.com` and `api.example.com`), or let the frontend's host pass `/api` on to the
  backend. A page on `vercel.app` calling an API on `onrender.com` directly cannot stay signed in.
- **Frontend:** on Vercel, set the project's root directory to `frontend`; `frontend/vercel.json`
  sets the security headers and the single-page-app rewrite. To pass `/api` on, add this as the
  first entry of `rewrites`, with your backend's address:
  `{ "source": "/api/:path*", "destination": "https://YOUR-BACKEND.onrender.com/api/:path*" }`.
  With separate subdomains, set `VITE_API_BASE` to the backend's `/api` URL instead.
- **Backend:** `render.yaml` describes a Render service. It needs `DATABASE_URL`, `REDIS_URL`, the
  S3 settings, both signing keys, `FRONTEND_URL` (the page's address), `BACKEND_URL` (the address
  browsers use for the API, which is the page's address if `/api` is passed on) and the `EMAIL_*`
  settings. `RUNTIME_ENV` decides how strict the backend is: anything but `development` or `test`,
  also no value at all, means production. It then refuses to start if one of these settings is
  missing or the storage key is MinIO's default. In every mode it also refuses to start if it cannot
  use Redis, and the last log line says why. Set `S3_PUBLIC_ENDPOINT` only if
  browsers reach storage at a different address than the backend does. `backend/Dockerfile` works
  on any other host.
- **Check the client address after deploying.** The rate limiter counts per address, which it reads
  from `X-Forwarded-For`. `TRUSTED_PROXY_HOPS` is the number of proxies that add to it: 1 for a single
  proxy, one more for each extra one, such as a frontend host passing on `/api`. To check it, sign in
  and compare the address in the backend's `[Audit]` log line with your own public address. If it is a
  proxy's address, raise the number; then everyone would share one limit. Never set it higher than
  needed, or a client can make up its address.
- **If the backend's own address is public** while a proxy stands in front, clients can go around the
  proxy. If the proxy can add a request header, have it send `X-Proxy-Secret` and set the same value as
  `PROXY_SECRET` on the backend, which then answers nobody else.
- **Storage:** the bucket must allow `PUT` and `GET` from the frontend's origin, with the request
  headers `Content-Type` and `Range` (CORS). Give the backend a storage key that is limited to this one
  bucket.
- **Content-Security-Policy:** scripts on the page may connect only to this site and to storage. The
  Docker image takes the storage address from `STORAGE_ORIGIN`. In `frontend/vercel.json` replace
  `https:` in `connect-src` with your storage address (and the API's, if it is on its own subdomain).

## License

MIT. See [LICENSE](LICENSE).
