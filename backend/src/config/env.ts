const intFromEnv = (name: string, fallback: number): number => {
    const parsed = Number(process.env[name]);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

/** File sizes are stored in a 32-bit column, so no setting may allow a larger file. */
const LARGEST_STORABLE_SIZE = 2_147_483_647;

export const MAX_UPLOAD_BYTES = Math.min(intFromEnv('MAX_UPLOAD_BYTES', 2_000_000_000), LARGEST_STORABLE_SIZE);
export const MAX_ACCOUNT_BYTES = intFromEnv('MAX_ACCOUNT_BYTES', 10_000_000_000);
/** 8 encrypted chunks, each 1 MiB plus a 16-byte tag. S3 requires parts of at least 5 MiB. */
export const UPLOAD_PART_BYTES = 8 * (1024 * 1024 + 16);
export const MAX_ASSETS_PER_ACCOUNT = intFromEnv('MAX_ASSETS_PER_ACCOUNT', 50);
export const MAX_TICKETS_PER_ASSET = 10;
export const FILE_LIFETIME_MS = 24 * 60 * 60 * 1000;
const MIN_BURN_DELAY_MS = 5 * 60 * 1000;
/** 4 Mbit/s: the slowest connection a download is expected to finish on. */
const SLOWEST_BYTES_PER_SECOND = 500_000;
export const burnDelayFor = (sizeBytes: number): number =>
    Math.max(MIN_BURN_DELAY_MS, Math.ceil(sizeBytes / SLOWEST_BYTES_PER_SECOND) * 1000);
export const MAX_FAILED_ATTEMPTS = 3;
export const MAX_OTP_ATTEMPTS = 5;
export const MAX_WRONG_CODES_PER_DAY = 15;
export const MAX_CODES_PER_HOUR = 10;
export const MAX_RESET_EMAILS_PER_HOUR = 5;
export const OTP_TTL_MS = 5 * 60 * 1000;
export const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
export const RESET_TTL_SECONDS = 15 * 60;
export const UPLOAD_URL_TTL_SECONDS = 15 * 60;

export const SESSION_TTL_SECONDS = 15 * 60;
export const RENEWAL_TTL_SECONDS = 7 * 24 * 60 * 60;
export const MAX_LOGIN_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const RECENT_LOGIN_MS = 10 * 60 * 1000;
/** The previous renewal token stays valid this long, so two requests sent at once both succeed. */
export const RENEWAL_GRACE_MS = intFromEnv('RENEWAL_GRACE_MS', 10_000);

/** Each hash needs 64 MiB, so this decides peak memory. */
export const MAX_CONCURRENT_HASHES = intFromEnv('MAX_CONCURRENT_HASHES', 2);

export const BUCKET_NAME = process.env.S3_BUCKET_NAME || 'vault-assets';

/** A forgotten or misspelt setting must not switch the protections off. */
export const isProduction = (): boolean =>
    process.env.RUNTIME_ENV !== 'development' && process.env.RUNTIME_ENV !== 'test';

export const frontendUrl = (): string => (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
export const backendUrl = (): string => (process.env.BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');

export const isGoogleConfigured = (): boolean =>
    Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
    && process.env.GOOGLE_CLIENT_ID !== 'your_google_client_id';

export const isEmailConfigured = (): boolean =>
    Boolean(process.env.EMAIL_HOST && process.env.EMAIL_USER && process.env.EMAIL_PASS)
    && process.env.EMAIL_USER !== 'your_email@gmail.com';

const MIN_SIGNING_KEY_LENGTH = 32;

export const assertRequiredEnv = (): void => {
    const mode = process.env.RUNTIME_ENV;
    if (mode && !['production', 'development', 'test'].includes(mode)) {
        throw new Error(`RUNTIME_ENV must be production, development or test, not "${mode}".`);
    }
    for (const name of ['SIGNING_KEY_PRIMARY', 'SIGNING_KEY_RENEWAL', 'DATABASE_URL']) {
        if (!process.env[name]) {
            throw new Error(`Missing required environment variable: ${name}`);
        }
    }
    const { SIGNING_KEY_PRIMARY: primary = '', SIGNING_KEY_RENEWAL: renewal = '' } = process.env;
    if (primary.length < MIN_SIGNING_KEY_LENGTH || renewal.length < MIN_SIGNING_KEY_LENGTH) {
        throw new Error(
            `SIGNING_KEY_PRIMARY and SIGNING_KEY_RENEWAL must be at least ${MIN_SIGNING_KEY_LENGTH} characters. ` +
            'Generate each with: openssl rand -hex 32'
        );
    }
    // With one shared key, a 7-day renewal token would also pass as a session token.
    if (primary === renewal) {
        throw new Error('SIGNING_KEY_PRIMARY and SIGNING_KEY_RENEWAL must be different.');
    }
    if (isProduction()) {
        for (const name of ['FRONTEND_URL', 'BACKEND_URL', 'S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_BUCKET_NAME']) {
            if (!process.env[name]) {
                throw new Error(
                    `Missing required environment variable in production: ${name}. ` +
                    'On your own computer, set RUNTIME_ENV=development instead.'
                );
            }
        }
        if (process.env.S3_SECRET_KEY === 'minioadmin') {
            throw new Error('S3_SECRET_KEY is the public MinIO default. Production needs a key of its own.');
        }
        // Without email, login codes and reset links would only be written to the log.
        if (!isEmailConfigured() && process.env.ALLOW_MOCK_EMAIL !== 'true') {
            throw new Error(
                'EMAIL_HOST, EMAIL_USER and EMAIL_PASS are required in production. ' +
                'Set ALLOW_MOCK_EMAIL=true only for a throwaway demo.'
            );
        }
    }
};
