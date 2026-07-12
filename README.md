# Secure Vault

Secure Vault is a full-stack secure file storage and sharing application built with React, Node.js, Express, and PostgreSQL. It features end-to-end encryption in the browser, multi-factor authentication, and self-destructing file sharing tickets.

## Features

- **End-to-End Encryption:** Files are encrypted in the browser using AES-256-GCM before being uploaded. The server never sees the raw data or the encryption keys.
- **Multi-Factor Authentication (MFA):** Login flow uses email OTP for enhanced security.
- **Secure File Sharing:** Generate time-limited (24-hour) access tickets to share files securely.
- **Burn-After-Reading:** Shared files are destroyed after a successful download or 3 failed PIN attempts.
- **OAuth Integration:** Sign in with Google (OAuth 2.0).

## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, React Router, Axios, Lucide React
- **Backend:** Node.js, Express, Prisma ORM, Passport.js, Multer, JSON Web Tokens
- **Database:** PostgreSQL (via Docker Compose)

## Prerequisites

- Node.js (v18+ recommended)
- Docker and Docker Compose (for PostgreSQL)

## Setup Instructions

1. **Clone the repository and install dependencies:**
   ```bash
   cd backend && npm install
   cd ../frontend && npm install
   ```

2. **Environment Variables:**
   - Review and update `backend/.env` with your secure keys. Note: For a production deployment, ensure you change all secrets (e.g., `VAULT_MASTER_KEY`, JWT signing keys) and never commit them to version control.
   - Ensure `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, and `EMAIL_PASS` are correctly configured to send OTP and verification emails.

3. **Start the Database:**
   ```bash
   docker-compose up -d postgres
   ```
   *Wait a few moments for Postgres to initialize.*

4. **Initialize Database Schema:**
   ```bash
   cd backend
   npm run schema:sync
   npm run schema:generate
   ```

5. **Start the Application:**
   You can start the frontend and backend separately:
   
   **Backend:**
   ```bash
   cd backend
   npm run watch
   ```

   **Frontend:**
   ```bash
   cd frontend
   npm run dev
   ```

   *Alternatively, run the full stack via Docker:*
   ```bash
   docker-compose up --build
   ```

## Development

- Frontend runs on `http://localhost:5173`
- Backend API runs on `http://localhost:5000`

## Security Notes

- The PIN used to encrypt files is never sent to the server. The server stores a `bcrypt` hash of the PIN to verify download attempts.
- Files expire and are automatically deleted from the server 24 hours after upload.
- Three failed download attempts (incorrect PIN) will trigger an automatic destruction of the encrypted file.
