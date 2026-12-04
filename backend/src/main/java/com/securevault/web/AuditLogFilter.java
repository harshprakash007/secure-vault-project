package com.securevault.web;

import java.io.IOException;

import com.securevault.config.VaultProperties;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Logs every POST to an identity route (sign-up, login, reset) with the client address,
 * for security auditing. It never logs the body: that holds passwords and codes.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
public class AuditLogFilter extends OncePerRequestFilter {

    private static final Logger audit = LoggerFactory.getLogger("audit");

    private final boolean enabled;
    private final int trustedProxyHops;

    public AuditLogFilter(VaultProperties properties) {
        this.enabled = !properties.test();
        this.trustedProxyHops = properties.trustedProxyHops();
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !enabled || !"POST".equals(request.getMethod()) || !RequestInfo.path(request).startsWith("/api/identity/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        audit.info("[Audit] {} {} | IP: {}", request.getMethod(), RequestInfo.path(request),
                RequestInfo.clientAddress(request, trustedProxyHops));
        chain.doFilter(request, response);
    }
}
