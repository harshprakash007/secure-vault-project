package com.securevault;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.securevault.support.Http;
import com.securevault.support.IntegrationTest;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** Properties the Express version had through helmet, cors and express.json, kept by Spring Security. */
class SecurityTest extends IntegrationTest {

    @Test
    void sendsTheSecurityHeaders() {
        Http.Response res = anonymous().get("/api/health");
        assertThat(res.status()).isEqualTo(200);
        assertThat(res.body().get("status").asText()).isEqualTo("ok");
        assertThat(res.header("Content-Security-Policy")).contains("default-src 'self'").contains("object-src 'none'");
        assertThat(res.header("Strict-Transport-Security")).isEqualTo("max-age=31536000 ; includeSubDomains ; preload");
        assertThat(res.header("X-Frame-Options")).isEqualTo("DENY");
        assertThat(res.header("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(res.header("Referrer-Policy")).isEqualTo("strict-origin-when-cross-origin");
    }

    @Test
    void anUnknownRouteIsClosedByDefault() {
        assertThat(anonymous().get("/api/identity/provision").status()).isEqualTo(404);
        assertThat(anonymous().get("/api/nothing-here").status()).isEqualTo(404);
        assertThat(anonymous().get("/actuator/env").status()).isEqualTo(404);
    }

    @Test
    void aBodyOver100KbIsRefusedWith413() {
        String big = "{\"identityClaim\":\"" + "a".repeat(101 * 1024) + "\"}";
        Http.Response res = anonymous().postRaw("/api/identity/initiate", big, "application/json");
        assertThat(res.status()).isEqualTo(413);
        assertThat(res.fault()).isEqualTo("Request body too large.");
    }

    @Test
    void errorsAreProblemDetailsWithAFaultMessageAndNoInternals() {
        Http.Response res = anonymous().post("/api/identity/initiate", Map.of());
        assertThat(res.status()).isEqualTo(400);
        assertThat(res.header("Content-Type")).startsWith("application/problem+json");
        assertThat(res.fault()).isEqualTo("Email and password are required.");
        assertThat(res.text()).doesNotContain("Exception").doesNotContain("trace");
    }

    @Test
    void onlyTheFrontendOriginMayMakeCredentialedRequests() throws Exception {
        HttpClient client = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
        HttpResponse<String> allowed = client.send(preflight("http://localhost:5173"), HttpResponse.BodyHandlers.ofString());
        assertThat(allowed.headers().firstValue("Access-Control-Allow-Origin")).hasValue("http://localhost:5173");
        assertThat(allowed.headers().firstValue("Access-Control-Allow-Credentials")).hasValue("true");

        HttpResponse<String> refused = client.send(preflight("https://evil.example"), HttpResponse.BodyHandlers.ofString());
        assertThat(refused.statusCode()).isEqualTo(403);
        assertThat(refused.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();
    }

    private HttpRequest preflight(String origin) {
        return HttpRequest.newBuilder(URI.create(base() + "/api/identity/initiate"))
                .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                .header("Origin", origin)
                .header("Access-Control-Request-Method", "POST")
                .header("Access-Control-Request-Headers", "content-type")
                .build();
    }

    private static String sessionToken(String key, Instant expires) {
        return Jwts.builder()
                .subject(UUID.randomUUID().toString())
                .id(UUID.randomUUID().toString())
                .claim("ims", System.currentTimeMillis())
                .expiration(Date.from(expires))
                .signWith(Keys.hmacShaKeyFor(key.getBytes(StandardCharsets.UTF_8)), Jwts.SIG.HS256)
                .compact();
    }

    @Test
    void aForgedOrExpiredSessionCookieIsRefused() {
        Instant later = Instant.now().plusSeconds(600);
        String otherKey = sessionToken("an-attackers-own-signing-key-0123456789", later);
        String renewalKey = sessionToken("test-renewal-signing-key-0123456789abcdef", later);
        String expired = sessionToken("test-primary-signing-key-0123456789abcdef", Instant.now().minusSeconds(1));
        for (String token : List.of("not-a-jwt", otherKey, renewalKey, expired)) {
            Http.Response res = withCookies("sid_primary=" + token).get("/api/assets/index");
            assertThat(res.status()).as(token).isEqualTo(401);
            assertThat(res.fault()).isEqualTo("Session signature invalid or expired");
        }
    }

    @Test
    void googleSignInRedirectsToTheLoginPageWhenItIsNotConfigured() {
        Http.Response start = anonymous().get("/api/identity/google");
        assertThat(start.status()).isEqualTo(302);
        assertThat(start.header("Location")).isEqualTo("http://localhost:5173/login?error=oauth_not_configured");
        assertThat(anonymous().get("/api/identity/google/callback?code=x&state=y").header("Location"))
                .isEqualTo("http://localhost:5173/login?error=oauth_not_configured");
    }
}
