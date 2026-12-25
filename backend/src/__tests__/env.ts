/** A value already set in the environment wins. */
const defaults: Record<string, string> = {
    DATABASE_URL: 'postgresql://vault_test:vault_test@localhost:55433/vault_test?schema=public',
    REDIS_HOST: 'localhost',
    REDIS_PORT: '56380',
    S3_ENDPOINT: 'http://localhost:59000',
    S3_ACCESS_KEY: 'minioadmin',
    S3_SECRET_KEY: 'minioadmin',
    S3_BUCKET_NAME: 'vault-test',
    RUNTIME_ENV: 'test',
    SIGNING_KEY_PRIMARY: 'test-primary-key-0123456789abcdef',
    SIGNING_KEY_RENEWAL: 'test-renewal-key-0123456789abcdef',
    FRONTEND_URL: 'http://localhost:5173',
    MAX_UPLOAD_BYTES: String(32 * 1024 * 1024),
    MAX_ACCOUNT_BYTES: String(40 * 1024 * 1024),
    MAX_ASSETS_PER_ACCOUNT: '5',
    RENEWAL_GRACE_MS: '300',
    GOOGLE_CLIENT_ID: 'test-client',
    GOOGLE_CLIENT_SECRET: 'test-secret',
};

for (const [name, value] of Object.entries(defaults)) {
    if (!process.env[name]) {
        process.env[name] = value;
    }
}

export {};
