package com.securevault.security.oauth;

import java.io.IOException;

import com.securevault.account.IdentityService;
import com.securevault.config.VaultProperties;
import com.securevault.security.SessionCookies;
import com.securevault.web.RequestInfo;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.DefaultOAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizationRequestResolver;
import org.springframework.security.oauth2.core.endpoint.OAuth2AuthorizationRequest;
import org.springframework.security.oauth2.core.user.OAuth2User;
import org.springframework.security.web.authentication.AuthenticationFailureHandler;
import org.springframework.security.web.authentication.AuthenticationSuccessHandler;
import org.springframework.security.config.oauth2.client.CommonOAuth2Provider;

/**
 * Google sign-in, wired into Spring Security's oauth2Login by SecurityConfig:
 *   GET /api/identity/google           redirect to Google, with a random state (the resolver below)
 *   GET /api/identity/google/callback  Google sends the user back with a code; Spring swaps it
 *                                      for the user's profile, then onSuccess starts a session
 */
public final class GoogleLogin {

    private static final Logger log = LoggerFactory.getLogger(GoogleLogin.class);

    private GoogleLogin() {
    }

    /**
     * The scopes the Express version asked for: profile and email (plain OAuth 2, not OpenID Connect).
     * The redirect URI is fixed from BACKEND_URL, so a forged Host header cannot change it.
     */
    public static ClientRegistration registration(VaultProperties properties) {
        return CommonOAuth2Provider.GOOGLE.getBuilder("google")
                .clientId(properties.google().clientId())
                .clientSecret(properties.google().clientSecret())
                .redirectUri(properties.backendUrl() + "/api/identity/google/callback")
                .scope("profile", "email")
                .build();
    }

    /** Starts sign-in on exactly GET /api/identity/google, the address the frontend links to. */
    public static OAuth2AuthorizationRequestResolver resolver(ClientRegistrationRepository registrations) {
        DefaultOAuth2AuthorizationRequestResolver delegate =
                new DefaultOAuth2AuthorizationRequestResolver(registrations, "/api/identity/oauth2/authorization");
        return new OAuth2AuthorizationRequestResolver() {
            @Override
            public OAuth2AuthorizationRequest resolve(HttpServletRequest request) {
                boolean start = "GET".equals(request.getMethod()) && "/api/identity/google".equals(RequestInfo.path(request));
                return start ? delegate.resolve(request, "google") : null;
            }

            @Override
            public OAuth2AuthorizationRequest resolve(HttpServletRequest request, String registrationId) {
                return delegate.resolve(request, registrationId);
            }
        };
    }

    /** Find or create the account, start a session, and send the browser to the workspace. */
    public static AuthenticationSuccessHandler onSuccess(IdentityService identity, SessionCookies cookies,
                                                         VaultProperties properties) {
        return (HttpServletRequest request, HttpServletResponse response, Authentication authentication) -> {
            try {
                OAuth2User user = (OAuth2User) authentication.getPrincipal();
                String email = user.getAttribute("email");
                String googleId = user.getAttribute("sub");
                // Google says whether it has verified the address. Unverified, or not stated, could be someone else's.
                if (email == null || googleId == null || !Boolean.TRUE.equals(user.getAttribute("email_verified"))) {
                    redirectFailure(response, properties);
                    return;
                }
                String accountId = identity.signInWithGoogle(email, googleId);
                cookies.startSession(response, accountId);
                response.sendRedirect(properties.frontendUrl() + "/workspace");
            } catch (RuntimeException e) {
                log.error("Google sign-in failed", e);
                redirectFailure(response, properties);
            }
        };
    }

    public static AuthenticationFailureHandler onFailure(VaultProperties properties) {
        return (HttpServletRequest request, HttpServletResponse response, AuthenticationException exception) -> {
            log.warn("Google sign-in refused: {}", exception.getMessage());
            redirectFailure(response, properties);
        };
    }

    private static void redirectFailure(HttpServletResponse response, VaultProperties properties) throws IOException {
        response.sendRedirect(properties.frontendUrl() + "/login?error=oauth_failed");
    }
}
