package com.securevault;

import java.util.List;
import java.util.Map;
import java.util.Set;

import com.securevault.support.Http;
import com.securevault.support.IntegrationTest;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.TestPropertySource;

import static org.assertj.core.api.Assertions.assertThat;

/** The rate limiter, on (it is off in the other tests). Counters live in Redis, shared by every instance. */
@TestPropertySource(properties = {"vault.rate-limits=true", "vault.auth-rate-limit=3"})
class RateLimitTest extends IntegrationTest {

    @Autowired
    StringRedisTemplate redis;

    @BeforeEach
    void resetCounters() {
        Set<String> keys = redis.keys("rl:*");
        if (keys != null && !keys.isEmpty()) {
            redis.delete(keys);
        }
    }

    @Test
    void theAuthRoutesAllowOnlyTheConfiguredNumberOfAttempts() {
        Map<String, String> body = Map.of("identityClaim", "nobody@securevault.test", "secretKey", PASSWORD);
        for (int i = 0; i < 3; i++) {
            Http.Response res = anonymous().post("/api/identity/initiate", body);
            assertThat(res.status()).isEqualTo(401);
            assertThat(res.header("RateLimit-Limit")).isEqualTo("3");
        }
        Http.Response blocked = anonymous().post("/api/identity/initiate", body);
        assertThat(blocked.status()).isEqualTo(429);
        assertThat(blocked.fault()).isEqualTo("Too many authentication attempts. Please wait 15 minutes.");
        assertThat(blocked.header("RateLimit-Remaining")).isEqualTo("0");
        // The counter is in Redis under the same key format the Express limiter used.
        assertThat(redis.keys("rl:auth:*")).isNotEmpty();
    }

    @Test
    void otherRoutesAreNotLimitedByTheAuthCounter() {
        for (int i = 0; i < 4; i++) {
            anonymous().post("/api/identity/initiate", Map.of());
        }
        assertThat(anonymous().get("/api/health").status()).isEqualTo(200);
        assertThat(anonymous().get("/api/assets/ticket/00000000-0000-0000-0000-000000000000").status()).isEqualTo(404);
    }

    @Test
    void percentEncodingThePathDoesNotEscapeTheLimit() {
        Map<String, String> body = Map.of("identityClaim", "nobody@securevault.test", "secretKey", PASSWORD);
        for (String path : List.of("/api/identity/%69nitiate", "/%61pi/identity/initiate", "/api/identity/initiate")) {
            assertThat(anonymous().post(path, body).status()).as(path).isEqualTo(401);
        }
        assertThat(anonymous().post("/api/identity/%69nitiate", body).status()).isEqualTo(429);
    }

    @Test
    void onlyTheAddressAddedByTheTrustedProxyCounts() {
        // A client can put anything in X-Forwarded-For, but the proxy appends the address it
        // really saw last. With one trusted hop, only that last entry is the client's address.
        Map<String, String> body = Map.of("identityClaim", "nobody@securevault.test", "secretKey", PASSWORD);
        for (String forged : List.of("1.1.1.1", "2.2.2.2", "3.3.3.3")) {
            Http client = anonymous().withHeader("X-Forwarded-For", forged + ", 203.0.113.9");
            assertThat(client.post("/api/identity/initiate", body).status()).isEqualTo(401);
        }
        Http fourth = anonymous().withHeader("X-Forwarded-For", "4.4.4.4, 203.0.113.9");
        assertThat(fourth.post("/api/identity/initiate", body).status()).isEqualTo(429);
        assertThat(redis.keys("rl:auth:*")).containsExactly("rl:auth:203.0.113.9");
    }

    @Test
    void healthChecksAreNotCounted() {
        Http.Response health = anonymous().get("/api/health");
        assertThat(health.status()).isEqualTo(200);
        assertThat(health.header("RateLimit-Limit")).isNull();
    }
}
