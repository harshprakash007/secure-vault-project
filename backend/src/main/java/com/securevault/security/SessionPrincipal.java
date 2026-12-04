package com.securevault.security;

import io.jsonwebtoken.Claims;

/** Who is calling: set by SessionFilter once the session token has passed every check. */
public record SessionPrincipal(String accountId, Claims claims) {
}
