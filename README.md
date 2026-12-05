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
   destroy it too.
7. **Manage your account:** download or delete your own files, reset a forgotten password by
   email, sign out, or delete the account and every file in it.

```mermaid
flowchart LR
    subgraph Browser
        K[Passphrase + random link key] --> E[Encrypt file and name<br/>AES-256-GCM, 1 MiB chunks]
    end
    E -->|encrypted bytes, in parts| S[(S3-compatible storage)]
    E -->|verifier, salt, IV,<br/>encrypted name| A[Spring Boot API]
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
  eight at a time as one part, and drops them, so it never holds the whole file in memory. Each
  chunk is bound to its position, so chunks cannot be swapped, dropped or cut off without
  decryption failing. The server checks every part's size with storage before joining them.
- **Three wrong attempts destroy the file.** The check locks the file's database row, so sending
  many guesses at once still gives exactly three.
- **One download.** A correct verifier claims the download in the database; the file is destroyed
  five minutes later by a cleanup job. The schedule is stored in the database, so a server restart
  does not cancel it.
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
- **File sizes and upload times.** These are visible to the server. File names are not.
- **Losing the link key.** The owner's browser remembers the key of each file it uploaded. On
  another device the owner must paste the share link, and if every copy is lost the file cannot
  be opened by anyone. That is the price of the server not having it.
- **A ticket holder using up the attempts.** Anyone with a share link can enter three wrong
  passphrases and destroy the file. That is the intended lockout behaviour.

## Accounts and sessions

- Passwords are hashed with Argon2. One rule applies at sign-up and at password reset: at least
  12 characters, with uppercase, lowercase and a digit.
- Login is two steps: password, then a 6-digit code sent by email. A code allows five guesses and
  is cancelled when a new login starts.
- Sessions are two HttpOnly, SameSite=Strict cookies: a 15-minute session token and a 7-day
  renewal token.
- **Renewal tokens rotate.** Each one works once: using it returns a new one. If a token that
  was already used is presented again, that login is ended for everyone holding any of its
  tokens, because it means a copy was stolen. (A token replaced in the last 10 seconds is still
  accepted, so two browser tabs renewing at the same moment both succeed.)
- Logout revokes that login's tokens. A password reset or account deletion revokes every token
  the account has. Revocation state is kept in Redis.
- Email verification and password reset links are stored only as their SHA-256, so someone who
  reads the database or Redis gets no usable links.
- Signing up with an address that already has an account says so. That tells anyone whether an
  address is registered, a common trade-off for clearer sign-up; the rate limiter slows down
  checking many addresses.
- Optional Google sign-in.
- Rate limits are stored in Redis, so they hold across several backend instances.

## Limits

| Limit | Default |
|---|---|
| File size (encrypted) | about 2 GB (`MAX_UPLOAD_BYTES`) |
| Total per account | 10 GB (`MAX_ACCOUNT_BYTES`) |
| Files per account | 50 (`MAX_ASSETS_PER_ACCOUNT`) |
| File lifetime | 24 hours |
| Share tickets per file | 10 |

Downloads are decrypted chunk by chunk but assembled by the browser before saving, so very
large downloads depend on how the browser stores large blobs.

## Stack

| Part | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind, WebCrypto |
| Backend | Java 21, Spring Boot 3.5, Spring Security |
| Database | PostgreSQL with Spring Data JPA (Hibernate) and Flyway |
| Sessions and rate limits | Redis |
| File storage | Any S3-compatible store (MinIO locally) |

## Project layout

```
backend/            Spring Boot API
  src/main/java/com/securevault/
    account/        sign-up, login codes, password reset, account deletion
    asset/          file records, uploads, share tickets, download attempts, cleanup job
    security/       session cookies, token rotation, rate limiter, Google sign-in
    storage/        S3 presigned links and multipart uploads
    web/            request size limit, error responses, audit log
  src/main/resources/db/migration/   Flyway migrations
frontend/           React app; all encryption is in src/utils/crypto.ts
e2e/                Playwright test of the whole stack
docker-compose.yml  Postgres, Redis, MinIO, backend and frontend
render.yaml         Render deployment of the backend
```

## Run it locally with Docker

You need Docker with Docker Compose.

```bash
git clone https://github.com/harshprakash007/secure-vault-project.git
cd secure-vault-project
cp backend/.env.example backend/.env
# Set SIGNING_KEY_PRIMARY and SIGNING_KEY_RENEWAL in backend/.env (openssl rand -hex 32)
docker compose up --build -d
```

Open `http://localhost`. With no email settings, verification links and login codes are printed
in the backend log: `docker compose logs -f backend`.

The backend creates or updates the database tables itself at startup (Flyway migrations in
`backend/src/main/resources/db/migration`). A database created by the earlier Express version
is recognised as version 1 and kept as it is. Files uploaded with an earlier version cannot be downloaded afterwards:
the way keys are derived has changed, and the server never held anything that could convert them.

## Tests

```bash
cd backend
mvn verify                  # 99 tests; they start their own Postgres, Redis and MinIO in Docker

cd ../frontend
npm ci
npm test                    # 11 tests of the encryption code
npm run typecheck           # strict TypeScript check
```

The backend tests need Java 21, Maven and a running Docker (Testcontainers starts throwaway
Postgres, Redis and MinIO containers and removes them afterwards).

The backend tests include one for each security problem fixed in this version: other users
cannot touch a file, parallel guesses get exactly three checks, parallel downloads get exactly
one, destruction survives a restart, oversized uploads and wrong-sized parts are rejected by
storage, abandoned uploads are cleaned up, login codes cannot be brute-forced, renewal tokens
rotate and a replayed one ends the login, and logout, password reset and account deletion
revoke tokens. Further tests check that password hashes and session tokens made by the
earlier Express version still work, the security headers, CORS, the rate limiter (including
attempts to dodge it with encoded paths or forged `X-Forwarded-For` entries), letter case in
email addresses, parallel confirms against the account limits, Google sign-in, that
verification and reset links are stored only as hashes, and that only the frontend's own
address is allowed by CORS in production.

With the whole stack running in Docker, a browser test drives the real app end to end:

```bash
cd e2e
npm ci
npx playwright install chromium
E2E_LOG_COMMAND='docker compose -f ../docker-compose.yml logs --no-color backend' npm test
```

It signs up, logs in with the emailed code, uploads three files (one of 20 MB, sent in parts),
downloads and compares them byte for byte, uses share links from a browser with no account,
triggers the three-attempt destruction, and checks that the passphrase, the link keys and the
file names never appear in any request the browser sends. It also checks that the page and its
scripts carry the Content-Security-Policy and that the policy blocked nothing the app needs.

## Deploying

- **Frontend:** build `frontend/` and set `VITE_API_BASE` to the backend's `/api` URL. On
  Vercel, `frontend/vercel.json` sets the security headers and the single-page-app rewrite
  (the Vercel project's root directory must be `frontend`); in Docker, Nginx sets the same
  headers.
- **Backend:** `render.yaml` describes a Render service built from `backend/Dockerfile`. It needs `DATABASE_URL`, `REDIS_URL`,
  the S3 settings, both signing keys, `FRONTEND_URL` and the `EMAIL_*` settings (in production
  the backend refuses to start without email, since login codes would otherwise only reach the
  log). Set `S3_PUBLIC_ENDPOINT` only if browsers reach storage at a different address than the
  backend does. The image is sized for a 512 MB instance (see `backend/Dockerfile`).
- **Storage:** the bucket must allow `PUT` and `GET` from the frontend's origin (CORS).

## License

MIT. See [LICENSE](LICENSE).
