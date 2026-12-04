package com.securevault;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import com.securevault.account.IdentityService;
import com.securevault.config.VaultProperties;
import com.securevault.security.SessionCookies;
import com.securevault.security.oauth.GoogleLogin;
import com.securevault.support.Http;
import com.securevault.support.IntegrationTest;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.user.DefaultOAuth2User;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.test.context.TestPropertySource;

import static org.assertj.core.api.Assertions.assertThat;

/** Google sign-in with credentials configured (a second Spring context; Google itself is never called). */
@TestPropertySource(properties = {"vault.google.client-id=test-client-id", "vault.google.client-secret=test-secret"})
class GoogleSignInTest extends IntegrationTest {

    @Autowired
    IdentityService identity;
    @Autowired
    SessionCookies cookies;
    @Autowired
    VaultProperties properties;

    @Test
    void startsSignInWithARandomStateKeptInASignedLaxCookie() {
        Http.Response start = anonymous().get("/api/identity/google");
        assertThat(start.status()).isEqualTo(302);
        String location = start.header("Location");
        assertThat(location).startsWith("https://accounts.google.com/o/oauth2/v2/auth?")
                .contains("client_id=test-client-id")
                .contains("scope=profile%20email")
                .contains("redirect_uri=http://localhost:5000/api/identity/google/callback")
                .containsPattern("state=[^&]{20,}");
        // SameSite=Lax, not Strict: Google's redirect back is a cross-site navigation,
        // and a Strict cookie would not be sent on it.
        assertThat(start.setCookies()).anyMatch(c -> c.startsWith("oauth2_auth_request=") && c.contains("HttpOnly")
                && c.contains("SameSite=Lax") && c.contains("Path=/api/identity/google"));
    }

    @Test
    void aCallbackWithoutTheMatchingStateCookieFails() {
        Http.Response callback = anonymous().get("/api/identity/google/callback?code=abc&state=forged");
        assertThat(callback.status()).isEqualTo(302);
        assertThat(callback.header("Location")).isEqualTo("http://localhost:5173/login?error=oauth_failed");
    }

    /** What Spring hands the success handler once Google has answered (Google itself is not called). */
    private MockHttpServletResponse finishSignIn(Map<String, Object> profile) throws Exception {
        List<GrantedAuthority> authorities = AuthorityUtils.createAuthorityList("OAUTH2_USER");
        OAuth2User user = new DefaultOAuth2User(authorities, profile, "sub");
        MockHttpServletResponse response = new MockHttpServletResponse();
        GoogleLogin.onSuccess(identity, cookies, properties).onAuthenticationSuccess(new MockHttpServletRequest(),
                response, new OAuth2AuthenticationToken(user, authorities, "google"));
        return response;
    }

    @Test
    void aVerifiedGoogleProfileStartsASessionAndOpensTheWorkspace() throws Exception {
        String email = uniqueEmail();
        MockHttpServletResponse response = finishSignIn(
                Map.of("sub", "google-" + email, "email", email, "email_verified", true));

        assertThat(response.getRedirectedUrl()).isEqualTo("http://localhost:5173/workspace");
        String cookieHeader = response.getHeaders("Set-Cookie").stream()
                .map(c -> c.split(";", 2)[0]).collect(Collectors.joining("; "));
        assertThat(cookieHeader).contains("sid_primary=").contains("sid_renewal=");
        assertThat(withCookies(cookieHeader).get("/api/assets/index").status()).isEqualTo(200);
    }

    @Test
    void anUnverifiedOrUnstatedGoogleEmailIsRefused() throws Exception {
        String unverified = uniqueEmail();
        String unstated = uniqueEmail();
        MockHttpServletResponse first = finishSignIn(
                Map.of("sub", "google-" + unverified, "email", unverified, "email_verified", false));
        MockHttpServletResponse second = finishSignIn(Map.of("sub", "google-" + unstated, "email", unstated));

        for (MockHttpServletResponse response : List.of(first, second)) {
            assertThat(response.getRedirectedUrl()).isEqualTo("http://localhost:5173/login?error=oauth_failed");
            assertThat(response.getHeaders("Set-Cookie")).isEmpty();
        }
        assertThat(db.queryForObject("select count(*) from \"Account\" where email_address in (?, ?)",
                Integer.class, unverified, unstated)).isZero();
    }

    @Test
    void googleSignInFindsTheAccountWhateverTheLetterCase() {
        String email = uniqueEmail();
        String mixedCase = "Mixed." + email;
        assertThat(anonymous().post("/api/identity/provision",
                Map.of("identityClaim", mixedCase, "secretKey", PASSWORD)).status()).isEqualTo(201);
        String id = db.queryForObject("select id from \"Account\" where email_address = ?", String.class, mixedCase);

        assertThat(identity.signInWithGoogle(mixedCase.toLowerCase(), "google-" + email)).isEqualTo(id);
        assertThat(db.queryForObject("select count(*) from \"Account\" where lower(email_address) = ?",
                Integer.class, mixedCase.toLowerCase())).isEqualTo(1);
    }

    @Test
    void aNewGoogleUserGetsAVerifiedAccountWithNoPassword() {
        String email = uniqueEmail();
        String id = identity.signInWithGoogle(email, "google-" + email);
        Map<String, Object> row = db.queryForMap("select * from \"Account\" where id = ?", id);
        assertThat(row.get("auth_provider")).isEqualTo("google");
        assertThat(row.get("is_verified")).isEqualTo(true);
        assertThat(identity.signInWithGoogle(email, "google-" + email)).isEqualTo(id);

        Http.Response login = anonymous().post("/api/identity/initiate",
                Map.of("identityClaim", email, "secretKey", PASSWORD));
        assertThat(login.status()).isEqualTo(400);
        assertThat(login.fault()).isEqualTo("Please sign in using Google.");
    }

    @Test
    void linkingAnUnverifiedLocalAccountDiscardsItsPassword() {
        // Someone signs up with another person's address and never verifies it.
        String email = uniqueEmail();
        assertThat(anonymous().post("/api/identity/provision",
                Map.of("identityClaim", email, "secretKey", PASSWORD)).status()).isEqualTo(201);

        // The real owner signs in with Google: same account, now Google-only.
        identity.signInWithGoogle(email, "google-" + email);

        Http.Response squatter = anonymous().post("/api/identity/initiate",
                Map.of("identityClaim", email, "secretKey", PASSWORD));
        assertThat(squatter.status()).isEqualTo(400);
        // The old verification link no longer works either.
        assertThat(anonymous().get("/api/identity/verify/" + mail.lastVerificationToken(email)).status()).isEqualTo(400);
    }
}
