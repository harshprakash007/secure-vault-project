package com.securevault.security;

import java.util.ArrayList;
import java.util.List;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.securevault.account.IdentityService;
import com.securevault.config.VaultProperties;
import com.securevault.security.oauth.GoogleLogin;
import com.securevault.security.oauth.SignedCookieAuthorizationRequestRepository;
import com.securevault.web.Faults;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.OAuth2AuthorizedClientRepository;
import org.springframework.security.oauth2.client.OAuth2AuthorizedClient;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.security.web.header.writers.CrossOriginOpenerPolicyHeaderWriter.CrossOriginOpenerPolicy;
import org.springframework.security.web.header.writers.CrossOriginResourcePolicyHeaderWriter.CrossOriginResourcePolicy;
import org.springframework.security.web.util.matcher.AnyRequestMatcher;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.CorsFilter;

/**
 * Spring Security's filter chain for the whole API. Every request passes, in order:
 * security headers, CORS, the rate limiter, Google sign-in (when configured), the
 * session check (protected routes only), then the authorization rules below.
 *
 * Decisions, each written down because a reviewer should question them:
 * - STATELESS: no HttpSession. Who you are comes from the signed sid_primary cookie on
 *   every request, so any instance can serve any request.
 * - CSRF protection is off. It is not needed here because (1) the session cookies are
 *   SameSite=Strict, so a browser never attaches them to a request another site starts,
 *   whatever its method or body (this alone covers /renew and /terminate, which take no
 *   body); (2) CORS allows only the frontend's origin to send credentialed requests and
 *   read responses, and refuses other origins' preflights with 403. If either changes
 *   (for example SameSite=Lax on the session cookies), CSRF tokens must come back.
 * - Deny by default: a route that is neither in ProtectedRoutes.PUBLIC nor
 *   ProtectedRoutes.MATCHER is refused, so a new endpoint is closed until someone opens it.
 */
@Configuration
public class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http, VaultProperties properties, Tokens tokens, SessionStore sessions,
                            SessionCookies cookies, IdentityService identity, StringRedisTemplate redis,
                            ObjectMapper json) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .cors(c -> c.configurationSource(corsConfiguration(properties)))
                .headers(h -> h
                        .contentSecurityPolicy(csp -> csp.policyDirectives(contentSecurityPolicy(properties)))
                        // Sent on every response, as helmet did; browsers ignore it over plain HTTP.
                        .httpStrictTransportSecurity(hsts -> hsts
                                .maxAgeInSeconds(31_536_000).includeSubDomains(true).preload(true)
                                .requestMatcher(AnyRequestMatcher.INSTANCE))
                        .frameOptions(f -> f.deny())
                        .referrerPolicy(r -> r.policy(ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN))
                        .crossOriginOpenerPolicy(c -> c.policy(CrossOriginOpenerPolicy.SAME_ORIGIN))
                        .crossOriginResourcePolicy(c -> c.policy(CrossOriginResourcePolicy.SAME_ORIGIN))
                        .addHeaderWriter(new StaticHeadersWriter("Origin-Agent-Cluster", "?1"))
                        .addHeaderWriter(new StaticHeadersWriter("X-DNS-Prefetch-Control", "off"))
                        .addHeaderWriter(new StaticHeadersWriter("X-Download-Options", "noopen"))
                        .addHeaderWriter(new StaticHeadersWriter("X-Permitted-Cross-Domain-Policies", "none")))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(ProtectedRoutes.MATCHER).authenticated()
                        .requestMatchers(ProtectedRoutes.PUBLIC).permitAll()
                        .anyRequest().denyAll())
                .exceptionHandling(e -> e
                        // Reached only for routes that exist nowhere (protected routes answer in SessionFilter).
                        .authenticationEntryPoint((request, response, ex) ->
                                Faults.write(response, json, HttpStatus.NOT_FOUND, "Not found."))
                        .accessDeniedHandler((request, response, ex) ->
                                Faults.write(response, json, HttpStatus.FORBIDDEN, "Forbidden.")))
                .addFilterBefore(new SessionFilter(tokens, sessions, json), UsernamePasswordAuthenticationFilter.class);

        if (properties.rateLimits()) {
            // Right after CORS, so it also counts the Google sign-in routes, whose filters come next.
            http.addFilterAfter(new RateLimitFilter(redis, json, properties.authRateLimit(), properties.trustedProxyHops()),
                    CorsFilter.class);
        }

        if (properties.google().configured()) {
            ClientRegistrationRepository registrations =
                    new InMemoryClientRegistrationRepository(GoogleLogin.registration(properties));
            http.oauth2Login(o -> o
                    .clientRegistrationRepository(registrations)
                    .authorizedClientRepository(new DiscardingAuthorizedClientRepository())
                    .authorizationEndpoint(a -> a
                            .authorizationRequestResolver(GoogleLogin.resolver(registrations))
                            .authorizationRequestRepository(new SignedCookieAuthorizationRequestRepository(
                                    json, properties.signingKeyPrimary(), properties.production())))
                    .loginProcessingUrl("/api/identity/google/callback")
                    .successHandler(GoogleLogin.onSuccess(identity, cookies, properties))
                    .failureHandler(GoogleLogin.onFailure(properties)));
        }
        return http.build();
    }

    /**
     * Only the frontend may send credentialed requests and read the answers. The Vite dev
     * server's addresses are allowed too, but never in production.
     */
    static CorsConfigurationSource corsConfiguration(VaultProperties properties) {
        List<String> origins = new ArrayList<>();
        if (properties.frontendUrl() != null && !properties.frontendUrl().isBlank()) {
            origins.add(properties.frontendUrl());
        }
        if (!properties.production()) {
            origins.addAll(List.of("http://localhost:5173", "http://127.0.0.1:5173"));
        }
        CorsConfiguration cors = new CorsConfiguration();
        cors.setAllowedOrigins(origins);
        cors.setAllowCredentials(true);
        cors.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        cors.setAllowedHeaders(List.of("*"));
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", cors);
        return source;
    }

    /** The policy helmet sent, including helmet's defaults. Pages may only talk to this site and to storage. */
    private static String contentSecurityPolicy(VaultProperties properties) {
        String policy = "default-src 'self';script-src 'self';"
                + "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;"
                + "font-src 'self' https://fonts.gstatic.com;img-src 'self' data: blob:;"
                + "connect-src 'self' " + properties.storage().browserEndpoint() + ";"
                + "object-src 'none';base-uri 'self';form-action 'self';frame-ancestors 'self';script-src-attr 'none'";
        return properties.production() ? policy + ";upgrade-insecure-requests" : policy;
    }

    /**
     * Spring would otherwise keep every signed-in user's Google access token in memory,
     * forever. Secure Vault only needs the profile once, at sign-in, so nothing is kept.
     */
    private static final class DiscardingAuthorizedClientRepository implements OAuth2AuthorizedClientRepository {

        @Override
        public <T extends OAuth2AuthorizedClient> T loadAuthorizedClient(String clientRegistrationId,
                org.springframework.security.core.Authentication principal, jakarta.servlet.http.HttpServletRequest request) {
            return null;
        }

        @Override
        public void saveAuthorizedClient(OAuth2AuthorizedClient authorizedClient,
                org.springframework.security.core.Authentication principal, jakarta.servlet.http.HttpServletRequest request,
                jakarta.servlet.http.HttpServletResponse response) {
            // nothing kept
        }

        @Override
        public void removeAuthorizedClient(String clientRegistrationId,
                org.springframework.security.core.Authentication principal, jakarta.servlet.http.HttpServletRequest request,
                jakarta.servlet.http.HttpServletResponse response) {
            // nothing kept
        }
    }
}
