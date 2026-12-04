package com.securevault.security;

import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import com.securevault.web.ApiException;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** At most N hashes run at once; a request that cannot get a turn in time is told to retry. */
class PasswordConfigTest {

    /** A stand-in encoder that holds its slot until released. */
    private static final class SlowEncoder implements PasswordEncoder {
        final CountDownLatch started = new CountDownLatch(1);
        final CountDownLatch release = new CountDownLatch(1);

        @Override
        public String encode(CharSequence raw) {
            started.countDown();
            try {
                release.await(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return "hash";
        }

        @Override
        public boolean matches(CharSequence raw, String encoded) {
            return true;
        }
    }

    @Test
    void aSecondHashWaitsForTheSlotThenGivesUpWith503() throws Exception {
        SlowEncoder slow = new SlowEncoder();
        PasswordEncoder bounded = new PasswordConfig.BoundedPasswordEncoder(slow, 1, Duration.ofMillis(200));

        Thread first = new Thread(() -> bounded.encode("one"));
        first.start();
        assertThat(slow.started.await(5, TimeUnit.SECONDS)).isTrue();

        assertThatThrownBy(() -> bounded.matches("two", "hash"))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));

        slow.release.countDown();
        first.join();
        // The slot was given back: the next hash runs.
        assertThat(bounded.matches("three", "hash")).isTrue();
    }

    @Test
    void theRealEncoderUsesNodeArgon2sParameters() {
        PasswordEncoder encoder = new PasswordConfig().passwordEncoder(com.securevault.support.TestProperties.of("test", false));
        assertThat(encoder.encode("CorrectHorse12")).startsWith("$argon2id$v=19$m=65536,t=3,p=4$");
    }
}
