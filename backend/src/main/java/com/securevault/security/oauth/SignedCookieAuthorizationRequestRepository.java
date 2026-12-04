package com.securevault.security.oauth;

import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.securevault.security.SessionCookies;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.security.oauth2.client.web.AuthorizationRequestRepository;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;

/**
 * Remembers the Google sign-in request (above all its random "state") between the
 * redirect to Google and Google's redirect back, without a server session.
 *
 * Spring keeps it in an HttpSession by default; this backend is stateless, so it is
 * kept in a short-lived cookie instead, as JSON with an HMAC-SHA256 signature. The
 * signature means a client cannot forge or edit it. JSON, not Java serialization,
 * because deserializing bytes a client controls is a classic remote-code-execution hole.
 *
 * SameSite=Lax, not Strict: Google's redirect back is a navigation started by another
 * site, and a Strict cookie would not be sent with it, so sign-in would always fail.
 */
public class SignedCookieAuthorizationRequestRepository implements AuthorizationRequestRepository<OAuth2AuthorizationRequest> {

    static final String COOKIE = "oauth2_auth_request";
    private static final Duration TTL = Duration.ofMinutes(5);
    private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder DECODER = Base64.getUrlDecoder();

    private final ObjectMapper json;
    private final byte[] key;
    private final boolean secure;
    private final Clock clock;

    public SignedCookieAuthorizationRequestRepository(ObjectMapper json, String signingSecret, boolean secure) {
        this(json, signingSecret, secure, Clock.systemUTC());
    }

    /** With a clock of the caller's choosing, so tests can check expiry without waiting. */
    SignedCookieAuthorizationRequestRepository(ObjectMapper json, String signingSecret, boolean secure, Clock clock) {
        this.json = json;
        this.clock = clock;
        // A key of its own, derived from the session secret, so an OAuth cookie can never pass as a token.
        this.key = hmac(signingSecret.getBytes(StandardCharsets.UTF_8), "oauth2-authorization-request");
        this.secure = secure;
    }

    @Override
    public OAuth2AuthorizationRequest loadAuthorizationRequest(HttpServletRequest request) {
        String value = SessionCookies.read(request, COOKIE).orElse(null);
        if (value == null) {
            return null;
        }
        int dot = value.indexOf('.');
        if (dot <= 0) {
            return null;
        }
        try {
            byte[] payload = DECODER.decode(value.substring(0, dot));
            byte[] signature = DECODER.decode(value.substring(dot + 1));
            if (!MessageDigest.isEqual(signature, hmac(key, payload))) {
                return null;
            }
            Stored stored = json.readValue(payload, Stored.class);
            // The cookie's own lifetime is only a request to the browser; this check is signed.
            long age = clock.millis() - stored.issuedAtMillis();
            if (age < 0 || age > TTL.toMillis()) {
                return null;
            }
            return OAuth2AuthorizationRequest.authorizationCode()
                    .authorizationUri(stored.authorizationUri())
                    .clientId(stored.clientId())
                    .redirectUri(stored.redirectUri())
                    .scopes(stored.scopes())
                    .state(stored.state())
                    .additionalParameters(new LinkedHashMap<>(stored.additionalParameters()))
                    .attributes(attrs -> attrs.putAll(stored.attributes()))
                    .authorizationRequestUri(stored.authorizationRequestUri())
                    .build();
        } catch (Exception tamperedOrOld) {
            return null;
        }
    }

    @Override
    public void saveAuthorizationRequest(OAuth2AuthorizationRequest authorizationRequest, HttpServletRequest request,
                                         HttpServletResponse response) {
        if (authorizationRequest == null) {
            write(response, "", Duration.ZERO);
            return;
        }
        Map<String, String> additional = new LinkedHashMap<>();
        authorizationRequest.getAdditionalParameters().forEach((k, v) -> additional.put(k, String.valueOf(v)));
        Map<String, String> attributes = new LinkedHashMap<>();
        authorizationRequest.getAttributes().forEach((k, v) -> attributes.put(k, String.valueOf(v)));
        Stored stored = new Stored(authorizationRequest.getAuthorizationUri(), authorizationRequest.getClientId(),
                authorizationRequest.getRedirectUri(), authorizationRequest.getScopes(), authorizationRequest.getState(),
                additional, attributes, authorizationRequest.getAuthorizationRequestUri(), clock.millis());
        try {
            byte[] payload = json.writeValueAsBytes(stored);
            write(response, ENCODER.encodeToString(payload) + "." + ENCODER.encodeToString(hmac(key, payload)), TTL);
        } catch (Exception e) {
            throw new IllegalStateException("Could not store the sign-in request", e);
        }
    }

    @Override
    public OAuth2AuthorizationRequest removeAuthorizationRequest(HttpServletRequest request, HttpServletResponse response) {
        OAuth2AuthorizationRequest stored = loadAuthorizationRequest(request);
        write(response, "", Duration.ZERO);
        return stored;
    }

    private void write(HttpServletResponse response, String value, Duration maxAge) {
        ResponseCookie cookie = ResponseCookie.from(COOKIE, value)
                .httpOnly(true).secure(secure).sameSite("Lax").path("/api/identity/google").maxAge(maxAge).build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    private static byte[] hmac(byte[] key, String data) {
        return hmac(key, data.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] hmac(byte[] key, byte[] data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return mac.doFinal(data);
        } catch (NoSuchAlgorithmException | InvalidKeyException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** What is kept in the cookie. Only plain strings, so nothing executable can come back in. */
    record Stored(String authorizationUri, String clientId, String redirectUri, Set<String> scopes, String state,
                  Map<String, String> additionalParameters, Map<String, String> attributes,
                  String authorizationRequestUri, long issuedAtMillis) {
    }
}
