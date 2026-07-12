# Secure Vault

An enterprise-grade, zero-knowledge, end-to-end encrypted (E2EE) cloud storage and file-sharing platform.

Secure Vault is architected to ensure that data is encrypted directly within the client environment before transmission. The server infrastructure, underlying databases, and object storage providers are mathematically incapable of decrypting the stored assets. All cryptographic operations and key management remain strictly within the user's browser sandbox.

## System Architecture & Security

- **Zero-Knowledge Encryption:** Files are encrypted and decrypted entirely client-side using the WebCrypto API (AES-256-GCM). The server acts purely as a stateless coordinator and never receives plaintext data or encryption keys.
- **Direct-to-Cloud Streaming:** To optimize memory usage and bypass backend network bottlenecks, large encrypted blobs are streamed directly to S3-compatible object storage (MinIO, AWS S3, Cloudflare R2) via securely generated Presigned URLs.
- **Enterprise Authentication:** Passwords and sensitive payloads are hashed using Argon2, the current industry standard for memory-hard key derivation.
- **Threat Mitigation:** The Express backend is hardened with Helmet (strict CSP, HSTS, X-Frame-Options) and utilizes a Redis-backed distributed rate limiter configured to handle high concurrency while preventing brute-force attacks.
- **Ephemeral Asset Sharing:** Implementation of "Burn-After-Reading" capabilities allows users to generate secure access tickets. Assets are immediately and permanently purged from both the database and the S3 bucket upon initial retrieval.
- **Session Management:** JWT-based authentication is reinforced with Redis to allow immediate session invalidation and blacklisting upon user logout.

## Technology Stack

| Component | Technology | Role |
| :--- | :--- | :--- |
| **Frontend UI** | React, Vite, TailwindCSS | Client interface and WebCrypto AES-GCM execution. |
| **Backend API** | Node.js, Express, TypeScript | Stateless API for authentication, metadata, and URL generation. |
| **Database** | PostgreSQL, Prisma ORM | Relational state and metadata persistence. |
| **Caching Layer** | Redis | Session blacklists and distributed rate-limiting. |
| **Object Storage** | MinIO / Cloudflare R2 | S3-compatible storage for encrypted asset blobs. |

---

## Local Deployment (Docker Compose)

The application infrastructure is fully containerized and orchestrated via Docker Compose, intended for seamless local development and testing.

### Requirements
- Docker Engine and Docker Compose

### Initialization

1. **Clone the repository:**
   ```bash
   git clone https://github.com/your-username/secure-vault.git
   cd secure-vault
   ```

2. **Provision the Infrastructure:**
   The following command initializes the PostgreSQL database, Redis cache, MinIO S3 Server, Node.js API, and the React frontend proxied via Nginx.
   ```bash
   docker compose up --build -d
   ```

3. **Access the Interface:**
   Navigate to `http://localhost` via a standard web browser.

---

## Production Deployment (Serverless / Managed Cloud)

For public production deployment, the architecture is designed to decouple into managed cloud services for infinite scalability and reduced maintenance overhead.

1. **Frontend (Vercel / Netlify):** Deploy the `frontend` directory. Ensure the `VITE_API_BASE` environment variable is configured to target your production backend URL.
2. **Backend (Render):** A `render.yaml` infrastructure-as-code configuration is provided. Connecting the repository to Render via Blueprint will automatically provision the Node.js API.
3. **Database (Supabase / Neon):** Provision a managed PostgreSQL instance and inject the `DATABASE_URL` environment variable into the backend service.
4. **Redis (Upstash):** Provision a serverless Redis cluster. Inject the host, port, and password credentials into the backend service.
5. **Storage (Cloudflare R2 / AWS S3):** Provision an S3-compatible bucket named `vault-assets`. Inject the corresponding `S3_ACCESS_KEY`, `S3_SECRET_KEY`, and `S3_ENDPOINT` into the backend service.

## Testing & Validation

The backend incorporates a comprehensive Jest and Supertest integration suite designed to validate cryptographic hashing, rate limiters, session destruction, and API endpoint integrity.

```bash
cd backend
npm install
npm test
```

## License
MIT License.
