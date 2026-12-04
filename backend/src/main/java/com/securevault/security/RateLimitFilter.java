package com.securevault.security;

import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.securevault.web.Faults;
import com.securevault.web.RequestInfo;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Fixed-window rate limits per client address, counted in Redis so every instance of
 * the backend shares them. The same windows and prefixes as the Express version:
 *   rl:api:{ip}       5,000 requests per 15 minutes on anything under /api/
 *   rl:auth:{ip}      AUTH_RATE_LIMIT (30) per 15 minutes on login, sign-up and password reset
 *   rl:download:{ip}  60 per 15 minutes on the two download routes
 * The address comes from RequestInfo.clientAddress (one trusted proxy hop, like Express's
 * "trust proxy 1"), and paths are matched decoded (RequestInfo.path), so neither a forged
 * X-Forwarded-For entry nor percent-encoding the path gets a fresh counter.
 * Health checks are not counted: a platform polling them must not use up the quota, and
 * a Redis outage must not make the instance look dead.
 * If Redis is down any other request is refused (503): no limit check, no request.
 */
public class RateLimitFilter extends OncePerRequestFilter {

    private static final Logger log = LoggerFactory.getLogger(RateLimitFilter.class);
    private static final Duration WINDOW = Duration.ofMinutes(15);

    /** Counts one hit and returns {hits so far, milliseconds until the window resets}. */
    private static final DefaultRedisScript<List> HIT_SCRIPT = new DefaultRedisScript<>("""
            local hits = redis.call('INCR', KEYS[1])
            local ttl = redis.call('PTTL', KEYS[1])
            if ttl < 0 then
              redis.call('PEXPIRE', KEYS[1], ARGV[1])
              ttl = tonumber(ARGV[1])
            end
            return {hits, ttl}
            """, List.class);

    private record Limit(String prefix, int max, String message) {
    }

    private static final List<String> AUTH_PATHS = List.of(
            "/api/identity/initiate", "/api/identity/finalize", "/api/identity/provision",
            "/api/identity/forgot-password", "/api/identity/reset-password");

    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final Limit api = new Limit("rl:api:", 5000, "Request quota exceeded. Await timeout window.");
    private final Limit auth;
    private final Limit download = new Limit("rl:download:", 60, "Too many download attempts. Please wait 15 minutes.");

    private final int trustedProxyHops;

    public RateLimitFilter(StringRedisTemplate redis, ObjectMapper json, int authLimit, int trustedProxyHops) {
        this.redis = redis;
        this.json = json;
        this.trustedProxyHops = trustedProxyHops;
        this.auth = new Limit("rl:auth:", authLimit, "Too many authentication attempts. Please wait 15 minutes.");
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = RequestInfo.path(request);
        return !path.startsWith("/api/") || path.equals("/api/health");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = RequestInfo.path(request);
        List<Limit> limits = new ArrayList<>(List.of(api));
        if (AUTH_PATHS.stream().anyMatch(path::startsWith)) {
            limits.add(auth);
        }
        if (path.startsWith("/api/assets/download") || path.startsWith("/api/assets/ticket/download")) {
            limits.add(download);
        }

        String client = RequestInfo.clientAddress(request, trustedProxyHops);
        for (Limit limit : limits) {
            List<?> result;
            try {
                result = redis.execute(HIT_SCRIPT, List.of(limit.prefix() + client), Long.toString(WINDOW.toMillis()));
            } catch (RuntimeException storeDown) {
                log.error("Rate limit check failed", storeDown);
                Faults.write(response, json, HttpStatus.SERVICE_UNAVAILABLE, "Rate limiter unavailable");
                return;
            }
            long hits = ((Number) result.get(0)).longValue();
            long resetSeconds = Math.max(0, (((Number) result.get(1)).longValue() + 999) / 1000);
            response.setHeader("RateLimit-Policy", limit.max() + ";w=" + WINDOW.toSeconds());
            response.setHeader("RateLimit-Limit", Integer.toString(limit.max()));
            response.setHeader("RateLimit-Remaining", Long.toString(Math.max(0, limit.max() - hits)));
            response.setHeader("RateLimit-Reset", Long.toString(resetSeconds));
            if (hits > limit.max()) {
                response.setHeader("Retry-After", Long.toString(resetSeconds));
                Faults.write(response, json, HttpStatus.TOO_MANY_REQUESTS, limit.message());
                return;
            }
        }
        chain.doFilter(request, response);
    }
}
