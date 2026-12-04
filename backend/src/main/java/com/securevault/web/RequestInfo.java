package com.securevault.web;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.util.UrlPathHelper;

/**
 * The two facts about a request that security filters key on, each read one way only.
 */
public final class RequestInfo {

    private RequestInfo() {
    }

    /**
     * The decoded path, the same one Spring MVC routes on. Never use getRequestURI() for a
     * security decision: it is still percent-encoded, so "/api/identity/%69nitiate" would not
     * match "/api/identity/initiate" while still reaching that handler. (Spring Security's
     * firewall has already refused "..", "//" and encoded slashes before any filter runs.)
     */
    public static String path(HttpServletRequest request) {
        return UrlPathHelper.defaultInstance.getPathWithinApplication(request);
    }

    /**
     * The client's address, trusting exactly `trustedHops` proxies in front of the backend
     * (TRUSTED_PROXY_HOPS, default 1: nginx locally, Render's proxy in production), as the
     * Express version's "trust proxy 1" did. Each proxy appends the address it received the
     * request from to X-Forwarded-For, so the entry that many places from the right was
     * written by a proxy we trust. Anything further left was written by the client and is ignored.
     */
    public static String clientAddress(HttpServletRequest request, int trustedHops) {
        String forwarded = request.getHeader("X-Forwarded-For");
        if (trustedHops <= 0 || forwarded == null || forwarded.isBlank()) {
            return request.getRemoteAddr();
        }
        String[] hops = forwarded.split(",");
        int index = hops.length - trustedHops;
        String address = hops[Math.max(index, 0)].strip();
        return address.isEmpty() ? request.getRemoteAddr() : address;
    }
}
