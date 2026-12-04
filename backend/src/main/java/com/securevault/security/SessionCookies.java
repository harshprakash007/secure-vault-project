package com.securevault.security;

import java.time.Duration;
import java.util.Optional;

import com.securevault.config.Limits;
import com.securevault.config.VaultProperties;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

/**
 * The two session cookies. HttpOnly: page scripts cannot read them, so an XSS bug
 * cannot steal them. SameSite=Strict: the browser never sends them on a request started
 * by another site, which is the CSRF defence (see SecurityConfig). Secure in production.
 */
@Component
public class SessionCookies {

    public static final String PRIMARY = "sid_primary";
    public static final String RENEWAL = "sid_renewal";

    private final Tokens tokens;
    private final SessionStore sessions;
    private final boolean secure;

    public SessionCookies(Tokens tokens, SessionStore sessions, VaultProperties properties) {
        this.tokens = tokens;
        this.sessions = sessions;
        this.secure = properties.production();
    }

    /** A new login: a session token, plus the first renewal token of a new family. */
    public void startSession(HttpServletResponse response, String accountId) {
        String familyId = java.util.UUID.randomUUID().toString();
        Tokens.Minted renewal = tokens.mintRenewal(accountId, familyId);
        sessions.startFamily(familyId, renewal.jti());
        setPrimary(response, accountId);
        setRenewal(response, renewal.token());
    }

    public void setPrimary(HttpServletResponse response, String accountId) {
        add(response, PRIMARY, tokens.mintSession(accountId).token(), Limits.SESSION_TTL);
    }

    public void setRenewal(HttpServletResponse response, String token) {
        add(response, RENEWAL, token, Limits.RENEWAL_TTL);
    }

    public void clear(HttpServletResponse response) {
        add(response, PRIMARY, "", Duration.ZERO);
        add(response, RENEWAL, "", Duration.ZERO);
    }

    public static Optional<String> read(HttpServletRequest request, String name) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return Optional.empty();
        }
        for (Cookie cookie : cookies) {
            if (name.equals(cookie.getName()) && cookie.getValue() != null && !cookie.getValue().isEmpty()) {
                return Optional.of(cookie.getValue());
            }
        }
        return Optional.empty();
    }

    private void add(HttpServletResponse response, String name, String value, Duration maxAge) {
        ResponseCookie cookie = ResponseCookie.from(name, value)
                .httpOnly(true)
                .secure(secure)
                .sameSite("Strict")
                .path("/")
                .maxAge(maxAge)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }
}
