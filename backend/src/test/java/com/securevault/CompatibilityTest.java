package com.securevault;

import java.util.UUID;

import com.securevault.security.Tokens;
import com.securevault.support.Http;
import com.securevault.support.IntegrationTest;

import io.jsonwebtoken.Claims;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Data written by the Express backend keeps working after the switch: password hashes,
 * session cookies and in-flight upload reservations. The fixtures were made with the
 * Express code's own libraries (node-argon2 and jsonwebtoken).
 */
class CompatibilityTest extends IntegrationTest {

    /** argon2.hash('CorrectHorse12') from node-argon2, with its defaults (argon2id, m=65536, t=3, p=4). */
    static final String NODE_ARGON2_HASH =
            "$argon2id$v=19$m=65536,t=3,p=4$+pvw8EMPKggZiBEllJcorg$CKykTnQYM6vbuNuIZ6V6i7MwROaWrV5FaAI1AhsH8/w";

    /**
     * jsonwebtoken.sign({ sub, ims }, 'test-primary-signing-key-0123456789abcdef',
     * { algorithm: 'HS256', expiresIn: '36500d', jwtid }), the shape mintSessionToken produced.
     */
    static final String NODE_SESSION_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
            + "eyJzdWIiOiIxMTExMTExMS0yMjIyLTMzMzMtNDQ0NC01NTU1NTU1NTU1NTUiLCJpbXMiOjE3MDAwMDAwMDAwMDAsImlhdCI6MTc5NjQwNzI3MywiZXhwIjo0OTUwMDA3MjczLCJqdGkiOiI2OWE0ZDk4My1jYmRmLTRmOGItOWI5OS0wYTNjNTU5OTVjNzEifQ."
            + "IO22w9Q66_Gw0enoFRkCzYJ1dWPtVC4kpFMn_pU2S6A";

    @Autowired
    PasswordEncoder passwords;
    @Autowired
    Tokens tokens;
    @Autowired
    StringRedisTemplate redis;

    @Test
    void aPasswordHashMadeByNodeArgon2Verifies() {
        assertThat(passwords.matches("CorrectHorse12", NODE_ARGON2_HASH)).isTrue();
        assertThat(passwords.matches("WrongHorse12", NODE_ARGON2_HASH)).isFalse();
    }

    @Test
    void newHashesUseTheSameParametersAsNodeArgon2() {
        assertThat(passwords.encode("CorrectHorse12")).startsWith("$argon2id$v=19$m=65536,t=3,p=4$");
    }

    @Test
    void anAccountCreatedByTheExpressBackendCanStillLogIn() {
        String email = uniqueEmail();
        db.update("insert into \"Account\" (id, email_address, credential_hash, is_verified, auth_provider, registered_at) "
                + "values (?, ?, ?, true, 'local', now())", UUID.randomUUID().toString(), email, NODE_ARGON2_HASH);

        Http user = login(email);
        assertThat(user.get("/api/assets/index").status()).isEqualTo(200);
    }

    @Test
    void aSessionTokenMintedByJsonwebtokenVerifies() {
        Claims claims = tokens.verifySession(NODE_SESSION_TOKEN).orElseThrow();
        assertThat(claims.getSubject()).isEqualTo("11111111-2222-3333-4444-555555555555");
        assertThat(Tokens.issuedAtMillis(claims)).isEqualTo(1_700_000_000_000L);
        // Signed with the primary key, so it is not a renewal token.
        assertThat(tokens.verifyRenewal(NODE_SESSION_TOKEN)).isEmpty();
    }

    @Test
    void aTamperedOrUnsignedTokenIsRefused() {
        String[] parts = NODE_SESSION_TOKEN.split("\\.");
        String unsigned = "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0." + parts[1] + ".";
        assertThat(tokens.verifySession(unsigned)).isEmpty();
        String otherSubject = parts[0] + "." + parts[1].replace("MTExMTEx", "OTk5OTk5") + "." + parts[2];
        assertThat(tokens.verifySession(otherSubject)).isEmpty();
    }

    @Test
    void anUploadReservationWrittenByExpressCanBeConfirmed() {
        Http user = createLoggedInUser();
        Http.Response presigned = user.get("/api/assets/presigned-url?size_bytes=64");
        String key = text(presigned.body(), "storageKey");
        Http.put(text(presigned.body(), "uploadUrl"), randomBytes(64), "application/octet-stream");

        // Spring writes the same JSON Express wrote: JSON.stringify({ ownerId, sizeBytes }).
        String written = redis.opsForValue().get("upload:" + key);
        assertThat(written).matches("^\\{\"ownerId\":\"[0-9a-f-]{36}\",\"sizeBytes\":64}$");

        // Replace it with a byte-for-byte Express reservation (as a deploy mid-upload would leave), then confirm.
        String ownerId = written.substring(12, 48);
        redis.opsForValue().set("upload:" + key, "{\"ownerId\":\"" + ownerId + "\",\"sizeBytes\":64}");
        assertThat(user.post("/api/assets/confirm-upload", confirmBody(key)).status()).isEqualTo(201);
    }
}
