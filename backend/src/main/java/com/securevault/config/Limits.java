package com.securevault.config;

import java.time.Duration;

/** Fixed rules of the product. The ones that differ per deployment are in VaultProperties.Limits. */
public final class Limits {

    private Limits() {
    }

    /**
     * Files larger than one part are uploaded in parts of this size (S3 multipart upload).
     * It is 8 encrypted chunks: each chunk is 1 MiB of file plus a 16-byte tag.
     * S3 requires every part except the last to be at least 5 MiB.
     */
    public static final long UPLOAD_PART_BYTES = 8L * (1024 * 1024 + 16);
    /** How many share tickets one file may have. */
    public static final int MAX_TICKETS_PER_ASSET = 10;
    /** Files are destroyed this long after upload, downloaded or not. */
    public static final Duration FILE_LIFETIME = Duration.ofHours(24);
    /** After a download is granted, the file lives this long so the transfer can finish. */
    public static final Duration BURN_DELAY = Duration.ofMinutes(5);
    /** Wrong passphrase attempts before a file is destroyed. */
    public static final int MAX_FAILED_ATTEMPTS = 3;
    /** Wrong guesses allowed against one login code. */
    public static final int MAX_OTP_ATTEMPTS = 5;
    /** How long an upload link stays valid. */
    public static final Duration UPLOAD_URL_TTL = Duration.ofMinutes(15);
    /** How long a login code is valid. */
    public static final Duration OTP_TTL = Duration.ofMinutes(5);
    /** How long an email-verification link is valid. */
    public static final Duration VERIFICATION_TTL = Duration.ofHours(24);
    /** How long a password-reset link is valid. */
    public static final Duration RESET_TTL = Duration.ofMinutes(15);

    public static final Duration SESSION_TTL = Duration.ofMinutes(15);
    public static final Duration RENEWAL_TTL = Duration.ofDays(7);

    /** Largest JSON or form body accepted, like Express's express.json({ limit: "100kb" }). */
    public static final int MAX_BODY_BYTES = 100 * 1024;
}
