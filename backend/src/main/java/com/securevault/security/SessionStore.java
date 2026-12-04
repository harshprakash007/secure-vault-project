package com.securevault.security;

import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;

import com.securevault.config.Limits;
import com.securevault.config.VaultProperties;

import io.jsonwebtoken.Claims;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Component;

/**
 * Session revocation, kept in Redis as plain strings (StringRedisTemplate, so the keys
 * and values are exactly what the Express version wrote):
 *
 *   blacklist:{jti}            one token is revoked (logout)
 *   revoked_before:{accountId} every token of this account issued at or before
 *                              this time (ms) is revoked (password reset, account deletion)
 *   family:{fid}               the one renewal token of this login that is valid right now
 *   family:{fid}:prev          the one it replaced, accepted for a short grace period
 *
 * Any Redis failure is thrown to the caller, which refuses the request (fails closed).
 */
@Component
public class SessionStore {

    public enum Rotation { ROTATED, REUSE_DETECTED, UNKNOWN_FAMILY }

    /**
     * Runs inside Redis as one step, so two renewals at the same moment cannot both
     * "win" with an old token. Returns 1 = rotated, 0 = reuse detected, -1 = no such family.
     * Word for word the script the Express version ran.
     */
    private static final DefaultRedisScript<Long> ROTATE_SCRIPT = new DefaultRedisScript<>("""
            local current = redis.call('GET', KEYS[1])
            if not current then return -1 end
            if current == ARGV[1] then
              redis.call('SET', KEYS[2], current, 'PX', ARGV[4])
              redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
              return 1
            end
            local previous = redis.call('GET', KEYS[2])
            if previous and previous == ARGV[1] then
              redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
              return 1
            end
            redis.call('DEL', KEYS[1], KEYS[2])
            return 0
            """, Long.class);

    private final StringRedisTemplate redis;
    private final long renewalGraceMs;

    public SessionStore(StringRedisTemplate redis, VaultProperties properties) {
        this.redis = redis;
        this.renewalGraceMs = properties.limits().renewalGraceMs();
    }

    /** Revokes one token until the moment it would have expired anyway. */
    public void blacklist(Claims claims) {
        if (claims.getId() == null || claims.getExpiration() == null) {
            return;
        }
        long secondsLeft = claims.getExpiration().toInstant().getEpochSecond() - Instant.now().getEpochSecond();
        if (secondsLeft > 0) {
            redis.opsForValue().set("blacklist:" + claims.getId(), "revoked", Duration.ofSeconds(secondsLeft));
        }
    }

    /** Revokes every session and renewal token the account has right now. */
    public void revokeAll(String accountId) {
        redis.opsForValue().set("revoked_before:" + accountId, Long.toString(System.currentTimeMillis()),
                Limits.RENEWAL_TTL);
    }

    /** True if this token was logged out, or was issued before the account's sessions were revoked. */
    public boolean isRevoked(Claims claims) {
        if (claims.getSubject() == null || claims.getId() == null) {
            return true;
        }
        List<String> values = redis.opsForValue()
                .multiGet(Arrays.asList("blacklist:" + claims.getId(), "revoked_before:" + claims.getSubject()));
        if (values == null) {
            throw new IllegalStateException("Redis returned no answer");
        }
        if (values.get(0) != null) {
            return true;
        }
        String revokedBefore = values.get(1);
        return revokedBefore != null && Tokens.issuedAtMillis(claims) <= Long.parseLong(revokedBefore);
    }

    /** Starts a renewal-token family at login. jti is the id of the first renewal token. */
    public void startFamily(String familyId, String jti) {
        redis.opsForValue().set("family:" + familyId, jti, Limits.RENEWAL_TTL);
    }

    /** Ends a family at logout: none of its renewal tokens work any more. */
    public void endFamily(String familyId) {
        redis.delete(List.of("family:" + familyId, "family:" + familyId + ":prev"));
    }

    /**
     * Renewal-token rotation. Each renewal token works once: using it makes newJti the
     * only valid one. If a token that was already used is presented again (after the short
     * grace period), someone is replaying a stolen copy, so the whole family is ended and
     * both the thief and the user must log in again.
     */
    public Rotation rotate(String familyId, String presentedJti, String newJti) {
        Long result = redis.execute(ROTATE_SCRIPT,
                List.of("family:" + familyId, "family:" + familyId + ":prev"),
                presentedJti, newJti, Long.toString(Limits.RENEWAL_TTL.toSeconds()), Long.toString(renewalGraceMs));
        if (result == null) {
            throw new IllegalStateException("Redis returned no answer");
        }
        return result == 1 ? Rotation.ROTATED : result == 0 ? Rotation.REUSE_DETECTED : Rotation.UNKNOWN_FAMILY;
    }
}
