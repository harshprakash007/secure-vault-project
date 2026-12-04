package com.securevault.security.oauth;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;

import static org.assertj.core.api.Assertions.assertThat;

/** The cookie that carries Google sign-in's state: it must come back unchanged and fresh, or not at all. */
class SignedCookieAuthorizationRequestRepositoryTest {

    private static final String SECRET = "test-primary-signing-key-0123456789abcdef";
    private static final Instant NOW = Instant.parse("2026-01-01T12:00:00Z");

    private final ObjectMapper json = new ObjectMapper();

    private static OAuth2AuthorizationRequest request() {
        return OAuth2AuthorizationRequest.authorizationCode()
                .authorizationUri("https://accounts.google.com/o/oauth2/v2/auth")
                .clientId("client")
                .redirectUri("http://localhost:5000/api/identity/google/callback")
                .state("random-state-value")
                .build();
    }

    private static Clock at(Instant instant) {
        return Clock.fixed(instant, ZoneOffset.UTC);
    }

    /** Saves a request and returns the cookie value the browser would get. */
    private String saved(Clock clock) {
        MockHttpServletResponse response = new MockHttpServletResponse();
        new SignedCookieAuthorizationRequestRepository(json, SECRET, false, clock)
                .saveAuthorizationRequest(request(), new MockHttpServletRequest(), response);
        return response.getCookie(SignedCookieAuthorizationRequestRepository.COOKIE).getValue();
    }

    private OAuth2AuthorizationRequest load(String cookie, Clock clock, String secret) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setCookies(new Cookie(SignedCookieAuthorizationRequestRepository.COOKIE, cookie));
        return new SignedCookieAuthorizationRequestRepository(json, secret, false, clock).loadAuthorizationRequest(request);
    }

    @Test
    void anUntouchedCookieComesBackWithItsState() {
        OAuth2AuthorizationRequest loaded = load(saved(at(NOW)), at(NOW.plusSeconds(60)), SECRET);
        assertThat(loaded).isNotNull();
        assertThat(loaded.getState()).isEqualTo("random-state-value");
    }

    @Test
    void anEditedCookieIsRefused() {
        String cookie = saved(at(NOW));
        int dot = cookie.indexOf('.');
        // Change one character of the payload; the signature no longer matches.
        char flipped = cookie.charAt(5) == 'A' ? 'B' : 'A';
        String edited = cookie.substring(0, 5) + flipped + cookie.substring(6);
        assertThat(dot).isGreaterThan(6);
        assertThat(load(edited, at(NOW), SECRET)).isNull();
        assertThat(load(cookie.substring(0, dot), at(NOW), SECRET)).isNull();
    }

    @Test
    void aCookieSignedWithAnotherKeyIsRefused() {
        assertThat(load(saved(at(NOW)), at(NOW), "another-signing-key-0123456789abcdefghij")).isNull();
    }

    @Test
    void aCookieOlderThanFiveMinutesIsRefusedEvenIfTheBrowserKeptIt() {
        String cookie = saved(at(NOW));
        assertThat(load(cookie, at(NOW.plus(Duration.ofMinutes(4))), SECRET)).isNotNull();
        assertThat(load(cookie, at(NOW.plus(Duration.ofMinutes(6))), SECRET)).isNull();
    }
}
