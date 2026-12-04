package com.securevault.security;

import java.time.Duration;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import com.securevault.config.VaultProperties;
import com.securevault.web.ApiException;

import org.springframework.context.annotation.Bean;
import org.springframework.http.HttpStatus;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

/**
 * Argon2id with the same settings the Express version used through node-argon2:
 * 16-byte salt, 32-byte hash, parallelism 4, 64 MiB of memory, 3 passes. The settings
 * are written into every hash ($argon2id$v=19$m=65536,t=3,p=4$salt$hash), and the
 * encoder reads them back when verifying, so passwords hashed by the old backend
 * still verify here. Used for passwords and for login codes.
 */
@Configuration
public class PasswordConfig {

    /** How long a request waits for a free hashing slot before it is told to try again (503). */
    static final Duration MAX_WAIT = Duration.ofSeconds(10);

    /**
     * Each hash needs 64 MiB while it runs. Node ran at most 4 at once (its libuv thread
     * pool); Tomcat has many request threads, so a burst of logins could ask for gigabytes
     * and kill the process. At most vault.max-concurrent-hashes (default 1) run together.
     */
    @Bean
    PasswordEncoder passwordEncoder(VaultProperties properties) {
        return new BoundedPasswordEncoder(new Argon2PasswordEncoder(16, 32, 4, 65536, 3),
                Math.max(1, properties.maxConcurrentHashes()), MAX_WAIT);
    }

    /** Lets only a fixed number of threads hash at the same time; the rest wait, up to a limit. */
    static final class BoundedPasswordEncoder implements PasswordEncoder {

        private final PasswordEncoder delegate;
        private final Semaphore permits;
        private final Duration maxWait;

        BoundedPasswordEncoder(PasswordEncoder delegate, int maxConcurrent, Duration maxWait) {
            this.delegate = delegate;
            this.permits = new Semaphore(maxConcurrent, true); // fair: first come, first served
            this.maxWait = maxWait;
        }

        @Override
        public String encode(CharSequence rawPassword) {
            return bounded(() -> delegate.encode(rawPassword));
        }

        @Override
        public boolean matches(CharSequence rawPassword, String encodedPassword) {
            return bounded(() -> delegate.matches(rawPassword, encodedPassword));
        }

        private <T> T bounded(Supplier<T> work) {
            boolean acquired;
            try {
                acquired = permits.tryAcquire(maxWait.toMillis(), TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                acquired = false;
            }
            if (!acquired) {
                // Overloaded: refuse quickly rather than let every request thread pile up here.
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "The server is busy. Please try again shortly.");
            }
            try {
                return work.get();
            } finally {
                permits.release();
            }
        }
    }
}
