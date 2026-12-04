package com.securevault.security;

import org.springframework.http.HttpMethod;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.security.web.util.matcher.OrRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;

/**
 * The routes that need a logged-in session, in one place. SessionFilter checks the
 * session on exactly these; SecurityConfig refuses them to anyone it did not authenticate.
 */
public final class ProtectedRoutes {

    private ProtectedRoutes() {
    }

    public static final RequestMatcher MATCHER = new OrRequestMatcher(
            match(HttpMethod.GET, "/api/assets/presigned-url"),
            match(HttpMethod.POST, "/api/assets/upload-parts"),
            match(HttpMethod.POST, "/api/assets/confirm-upload"),
            match(HttpMethod.GET, "/api/assets/index"),
            match(HttpMethod.POST, "/api/assets/download/*"),
            match(HttpMethod.POST, "/api/assets/ticket"),
            match(HttpMethod.DELETE, "/api/assets/*"),
            match(HttpMethod.POST, "/api/identity/terminate"),
            match(HttpMethod.DELETE, "/api/identity/account"));

    private static RequestMatcher match(HttpMethod method, String pattern) {
        return PathPatternRequestMatcher.withDefaults().matcher(method, pattern);
    }

    /** Routes anyone may call. Everything that is neither protected nor public is refused. */
    public static final RequestMatcher PUBLIC = new OrRequestMatcher(
            match(HttpMethod.GET, "/api/health"),
            match(HttpMethod.GET, "/actuator/health/**"),
            match(HttpMethod.POST, "/api/identity/provision"),
            match(HttpMethod.GET, "/api/identity/verify/*"),
            match(HttpMethod.POST, "/api/identity/initiate"),
            match(HttpMethod.POST, "/api/identity/finalize"),
            match(HttpMethod.POST, "/api/identity/renew"),
            match(HttpMethod.POST, "/api/identity/forgot-password"),
            match(HttpMethod.POST, "/api/identity/reset-password"),
            match(HttpMethod.GET, "/api/identity/google"),
            match(HttpMethod.GET, "/api/identity/google/callback"),
            match(HttpMethod.GET, "/api/assets/ticket/*"),
            match(HttpMethod.POST, "/api/assets/ticket/download/*"),
            PathPatternRequestMatcher.withDefaults().matcher("/error"));
}
