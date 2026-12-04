package com.securevault.security;

import java.io.IOException;
import java.util.List;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.securevault.web.Faults;

import io.jsonwebtoken.Claims;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Checks the session cookie on protected routes, in this order:
 *   1. a sid_primary cookie is present                       else 401
 *   2. its signature and expiry are valid (HS256)            else 401
 *   3. it was not logged out or revoked (Redis)              else 401
 *   4. Redis answered at all                                 else 503
 * Step 4 fails closed: if revocation cannot be checked, the request is refused,
 * because accepting it could let a logged-out session back in.
 * On success the caller's account id is put in the SecurityContext.
 * Not a @Component: SecurityConfig adds it to the security filter chain only.
 */
public class SessionFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(SessionFilter.class);

    private final Tokens tokens;
    private final SessionStore sessions;
    private final ObjectMapper json;

    public SessionFilter(Tokens tokens, SessionStore sessions, ObjectMapper json) {
        this.tokens = tokens;
        this.sessions = sessions;
        this.json = json;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !ProtectedRoutes.MATCHER.matches(request);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String token = SessionCookies.read(request, SessionCookies.PRIMARY).orElse(null);
        if (token == null) {
            Faults.write(response, json, HttpStatus.UNAUTHORIZED, "Session verification failed");
            return;
        }

        Claims claims = tokens.verifySession(token).orElse(null);
        if (claims == null) {
            Faults.write(response, json, HttpStatus.UNAUTHORIZED, "Session signature invalid or expired");
            return;
        }

        boolean revoked;
        try {
            revoked = sessions.isRevoked(claims);
        } catch (RuntimeException storeDown) {
            log.error("Session revocation check failed", storeDown);
            Faults.write(response, json, HttpStatus.SERVICE_UNAVAILABLE, "Session store unavailable");
            return;
        }
        if (revoked) {
            Faults.write(response, json, HttpStatus.UNAUTHORIZED, "Session has been revoked");
            return;
        }

        var authentication = new UsernamePasswordAuthenticationToken(
                new SessionPrincipal(claims.getSubject(), claims), null, List.of());
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        chain.doFilter(request, response);
    }
}
