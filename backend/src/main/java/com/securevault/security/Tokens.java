package com.securevault.security;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.Optional;
import java.util.UUID;

import javax.crypto.SecretKey;

import com.securevault.config.Limits;
import com.securevault.config.VaultProperties;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jws;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.stereotype.Component;

/**
 * Mints and verifies the two JWTs, both HS256:
 *   session token  (cookie sid_primary, 15 minutes, signed with SIGNING_KEY_PRIMARY)
 *   renewal token  (cookie sid_renewal, 7 days, signed with SIGNING_KEY_RENEWAL, carries "fid")
 * Both carry "ims": the time they were issued, in milliseconds since 1970. It lets every
 * token issued before a password reset or account deletion be rejected at once (SessionStore).
 * The keys are the raw UTF-8 bytes of the secrets, as in the Express version, so tokens
 * from either backend verify in the other.
 */
@Component
public class Tokens {

    public record Minted(String token, String jti) {
    }

    private final SecretKey primaryKey;
    private final SecretKey renewalKey;

    public Tokens(VaultProperties properties) {
        this.primaryKey = key("SIGNING_KEY_PRIMARY", properties.signingKeyPrimary());
        this.renewalKey = key("SIGNING_KEY_RENEWAL", properties.signingKeyRenewal());
    }

    /** Stops the server at startup if a secret is missing or too short for HS256 (256 bits). */
    private static SecretKey key(String name, String secret) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException("Missing required environment variable: " + name);
        }
        byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
        if (bytes.length < 32) {
            throw new IllegalStateException(name + " must be at least 32 bytes. Generate one with: openssl rand -hex 32");
        }
        return Keys.hmacShaKeyFor(bytes);
    }

    public Minted mintSession(String accountId) {
        return mint(accountId, primaryKey, Limits.SESSION_TTL, null);
    }

    /** A renewal token belongs to a "family" (fid): one login, and every token it is later exchanged for. */
    public Minted mintRenewal(String accountId, String familyId) {
        return mint(accountId, renewalKey, Limits.RENEWAL_TTL, familyId);
    }

    private static Minted mint(String subject, SecretKey key, Duration ttl, String familyId) {
        Instant now = Instant.now();
        String jti = UUID.randomUUID().toString();
        var builder = Jwts.builder()
                .subject(subject)
                .id(jti)
                .claim("ims", now.toEpochMilli())
                .issuedAt(Date.from(now))
                .expiration(Date.from(now.plus(ttl)))
                .signWith(key, Jwts.SIG.HS256);
        if (familyId != null) {
            builder.claim("fid", familyId);
        }
        return new Minted(builder.compact(), jti);
    }

    public Optional<Claims> verifySession(String token) {
        return verify(token, primaryKey);
    }

    public Optional<Claims> verifyRenewal(String token) {
        return verify(token, renewalKey);
    }

    /** Signature, expiry and algorithm checked. Empty for anything wrong: the caller decides the response. */
    private static Optional<Claims> verify(String token, SecretKey key) {
        if (token == null || token.isEmpty()) {
            return Optional.empty();
        }
        try {
            Jws<Claims> jws = Jwts.parser().verifyWith(key).build().parseSignedClaims(token);
            // Accept only HS256, as the Express version did ({ algorithms: ['HS256'] }).
            if (!"HS256".equals(jws.getHeader().getAlgorithm())) {
                return Optional.empty();
            }
            return Optional.of(jws.getPayload());
        } catch (JwtException | IllegalArgumentException invalid) {
            return Optional.empty();
        }
    }

    /** "ims" as a number, or 0 if it is missing or not a number (then any revocation applies). */
    public static long issuedAtMillis(Claims claims) {
        Object ims = claims.get("ims");
        return ims instanceof Number number ? number.longValue() : 0L;
    }
}
