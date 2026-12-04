package com.securevault.account;

import java.io.IOException;
import java.util.Map;
import java.util.Optional;

import com.fasterxml.jackson.databind.JsonNode;
import com.securevault.config.VaultProperties;
import com.securevault.security.SessionCookies;
import com.securevault.security.SessionPrincipal;
import com.securevault.web.ApiException;
import com.securevault.web.FaultMessage;
import com.securevault.web.InputRules;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import static com.securevault.web.JsonBody.text;

/**
 * /api/identity: the HTTP side of IdentityService. Checks the input shape, calls the
 * service, and sets or clears the session cookies. The JSON field names and every
 * message are the ones the React frontend already uses.
 */
@RestController
@RequestMapping("/api/identity")
public class IdentityController {

    private static final Logger log = LoggerFactory.getLogger(IdentityController.class);

    private final IdentityService identity;
    private final SessionCookies cookies;
    private final VaultProperties properties;

    public IdentityController(IdentityService identity, SessionCookies cookies, VaultProperties properties) {
        this.identity = identity;
        this.cookies = cookies;
        this.properties = properties;
    }

    @PostMapping("/provision")
    @FaultMessage("Internal provider error during provisioning")
    ResponseEntity<Map<String, String>> provision(@RequestBody(required = false) JsonNode body) {
        String email = text(body, "identityClaim");
        String password = text(body, "secretKey");
        if (!InputRules.isNonEmpty(email) || !InputRules.isNonEmpty(password)) {
            throw ApiException.badRequest("Email and password are required.");
        }
        if (!InputRules.isValidEmail(email)) {
            throw ApiException.badRequest("Invalid email format.");
        }
        String problem = InputRules.passwordProblem(password);
        if (problem != null) {
            throw ApiException.badRequest(problem);
        }
        identity.provision(email, password);
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("status",
                "Account provisioned successfully. Please check your email to verify your identity."));
    }

    @GetMapping("/verify/{token}")
    @FaultMessage("Internal provider error during verification")
    Map<String, String> verify(@PathVariable String token) {
        if (!InputRules.isNonEmpty(token, 128)) {
            throw ApiException.badRequest("State mismatch: Invalid or expired verification token.");
        }
        identity.verifyEmail(token);
        return Map.of("status", "Identity claim verified successfully. You may now initiate a session.");
    }

    @PostMapping("/initiate")
    @FaultMessage("Internal provider error during session initiation")
    Map<String, String> initiate(@RequestBody(required = false) JsonNode body) {
        String email = text(body, "identityClaim");
        String password = text(body, "secretKey");
        if (!InputRules.isNonEmpty(email, 254) || !InputRules.isNonEmpty(password)) {
            throw ApiException.badRequest("Email and password are required.");
        }
        String referenceClaim = identity.initiateLogin(email, password);
        return Map.of("status", "MFA challenge dispatched", "referenceClaim", referenceClaim);
    }

    @PostMapping("/finalize")
    @FaultMessage("Internal provider error during challenge verification")
    Map<String, Object> finalizeLogin(@RequestBody(required = false) JsonNode body, HttpServletResponse response) {
        String email = text(body, "referenceClaim");
        String code = text(body, "challengeResponse");
        if (!InputRules.isNonEmpty(email, 254) || !InputRules.isNonEmpty(code, 16)) {
            throw ApiException.badRequest("Email and login code are required.");
        }
        IdentityService.SignedIn signedIn = identity.finalizeLogin(email, code);
        cookies.startSession(response, signedIn.accountId());
        return Map.of("identity", Map.of("identifier", signedIn.accountId(), "claim", signedIn.email()));
    }

    @PostMapping("/renew")
    ResponseEntity<Map<String, String>> renew(HttpServletRequest request, HttpServletResponse response) {
        Optional<IdentityService.Renewed> renewed;
        try {
            renewed = identity.renew(SessionCookies.read(request, SessionCookies.RENEWAL).orElse(null));
        } catch (RuntimeException storeDown) {
            log.error("Renewal error", storeDown);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Session store unavailable");
        }
        if (renewed.isEmpty()) {
            cookies.clear(response);
            throw ApiException.unauthorized("Renewal state invalid");
        }
        cookies.setPrimary(response, renewed.get().accountId());
        cookies.setRenewal(response, renewed.get().renewalToken());
        return ResponseEntity.ok(Map.of("status", "Session parameters renewed"));
    }

    @PostMapping("/terminate")
    Map<String, String> terminate(@AuthenticationPrincipal SessionPrincipal principal, HttpServletRequest request,
                                  HttpServletResponse response) {
        try {
            identity.terminate(principal.claims(), SessionCookies.read(request, SessionCookies.RENEWAL).orElse(null));
        } catch (RuntimeException storeDown) {
            log.error("Failed to revoke tokens on logout", storeDown);
            cookies.clear(response);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "Could not revoke the session. Please try again.");
        }
        cookies.clear(response);
        return Map.of("status", "Session terminated securely");
    }

    @DeleteMapping("/account")
    @FaultMessage("Internal error while deleting account")
    Map<String, String> deleteAccount(@AuthenticationPrincipal SessionPrincipal principal,
                                      HttpServletResponse response) {
        identity.deleteAccount(principal.accountId());
        cookies.clear(response);
        return Map.of("status", "Account deleted");
    }

    @PostMapping("/forgot-password")
    @FaultMessage("Internal error processing request.")
    Map<String, String> forgotPassword(@RequestBody(required = false) JsonNode body) {
        String email = text(body, "email");
        if (!InputRules.isNonEmpty(email, 254)) {
            throw ApiException.badRequest("Email is required.");
        }
        identity.requestPasswordReset(email);
        // Same answer whether or not the account exists, so this cannot be used to find accounts.
        return Map.of("status", "If that account exists, a reset link was sent.");
    }

    @PostMapping("/reset-password")
    @FaultMessage("Internal error resetting password.")
    Map<String, String> resetPassword(@RequestBody(required = false) JsonNode body) {
        String token = text(body, "token");
        String newPassword = text(body, "newPassword");
        if (!InputRules.isNonEmpty(token, 128) || !InputRules.isNonEmpty(newPassword)) {
            throw ApiException.badRequest("Token and new password are required.");
        }
        String problem = InputRules.passwordProblem(newPassword);
        if (problem != null) {
            throw ApiException.badRequest(problem);
        }
        identity.resetPassword(token, newPassword);
        return Map.of("status", "Password has been successfully reset.");
    }

    /**
     * Reached only when Google sign-in is not configured: when it is, Spring Security's
     * oauth2Login answers these two addresses before any controller runs.
     */
    @GetMapping({"/google", "/google/callback"})
    void googleNotConfigured(HttpServletResponse response) throws IOException {
        response.sendRedirect(properties.frontendUrl() + "/login?error=oauth_not_configured");
    }
}
