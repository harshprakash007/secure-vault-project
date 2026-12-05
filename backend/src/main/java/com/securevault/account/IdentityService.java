package com.securevault.account;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import com.securevault.asset.AssetDestroyer;
import com.securevault.asset.VaultAsset;
import com.securevault.asset.VaultAssetRepository;
import com.securevault.config.Limits;
import com.securevault.security.Crypto;
import com.securevault.security.SessionStore;
import com.securevault.security.Tokens;
import com.securevault.web.ApiException;

import io.jsonwebtoken.Claims;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Sign-up, email verification, the two-step login (password, then an emailed code),
 * renewal, logout, password reset, account deletion and Google sign-in.
 * Expected failures are thrown as ApiException with the message the client sees.
 * Cookies are the controller's job; this class only decides.
 */
@Service
public class IdentityService {

    private static final Logger log = LoggerFactory.getLogger(IdentityService.class);

    /** What a successful login code check gives the controller. */
    public record SignedIn(String accountId, String email) {
    }

    /** What a successful renewal gives the controller: the next renewal token. */
    public record Renewed(String accountId, String renewalToken) {
    }

    private final AccountRepository accounts;
    private final AuthChallengeRepository challenges;
    private final VaultAssetRepository assets;
    private final AssetDestroyer destroyer;
    private final PasswordEncoder passwords;
    private final MailService mail;
    private final Tokens tokens;
    private final SessionStore sessions;
    private final StringRedisTemplate redis;
    private final TransactionTemplate transaction;

    public IdentityService(AccountRepository accounts, AuthChallengeRepository challenges, VaultAssetRepository assets,
                           AssetDestroyer destroyer, PasswordEncoder passwords, MailService mail, Tokens tokens,
                           SessionStore sessions, StringRedisTemplate redis, TransactionTemplate transaction) {
        this.accounts = accounts;
        this.challenges = challenges;
        this.assets = assets;
        this.destroyer = destroyer;
        this.passwords = passwords;
        this.mail = mail;
        this.tokens = tokens;
        this.sessions = sessions;
        this.redis = redis;
        this.transaction = transaction;
    }

    public void provision(String email, String password) {
        if (accounts.findByEmailIgnoreCase(email).isPresent()) {
            throw ApiException.conflict("Identity claim already registered");
        }
        // Only the token's SHA-256 is stored, so a leaked database gives no usable links.
        String verificationToken = Crypto.randomHex(32);
        Account account = Account.local(email, passwords.encode(password), Crypto.sha256Hex(verificationToken),
                Instant.now().plus(Limits.VERIFICATION_TTL));
        try {
            accounts.saveAndFlush(account);
        } catch (DataIntegrityViolationException sameEmailAtTheSameMoment) {
            // Two sign-ups for one address raced past the check above; the unique index stopped the second.
            throw ApiException.conflict("Identity claim already registered");
        }
        mail.sendVerificationEmail(account.getEmailAddress(), verificationToken);
    }

    public void verifyEmail(String token) {
        Account account = accounts.findByVerificationToken(Crypto.sha256Hex(token))
                .orElseThrow(() -> ApiException.badRequest("State mismatch: Invalid or expired verification token."));
        if (account.getTokenExpiresAt() != null && Instant.now().isAfter(account.getTokenExpiresAt())) {
            throw ApiException.forbidden("Verification validity window expired. Please request a new link.");
        }
        accounts.markVerified(account.getId());
    }

    /** Login step 1: check the password, then email a 6-digit code. Returns the account's email. */
    public String initiateLogin(String email, String password) {
        Account account = accounts.findByEmailIgnoreCase(email)
                .orElseThrow(() -> ApiException.unauthorized("Identity verification failed"));
        if (account.usesGoogle()) {
            throw ApiException.badRequest("Please sign in using Google.");
        }
        if (!account.isVerified()) {
            throw ApiException.forbidden("Identity claim pending verification. Please check your email.");
        }
        if (!passwords.matches(password, account.getCredentialHash())) {
            throw ApiException.unauthorized("Identity verification failed");
        }

        String code = Crypto.verificationCode();
        AuthChallenge challenge = new AuthChallenge(account.getId(), passwords.encode(code),
                Instant.now().plus(Limits.OTP_TTL));
        // Only the newest code is valid: starting a new login cancels older codes. One transaction,
        // so there is never a moment with two codes, or with none after a failure.
        transaction.executeWithoutResult(status -> {
            challenges.deleteAllForAccount(account.getId());
            challenges.save(challenge);
        });

        mail.sendLoginCode(account.getEmailAddress(), code);
        return account.getEmailAddress();
    }

    /** Login step 2: check the emailed code. Each code allows a limited number of guesses. */
    public SignedIn finalizeLogin(String email, String code) {
        Account account = accounts.findByEmailIgnoreCase(email)
                .orElseThrow(() -> ApiException.badRequest("State mismatch: Identity not found"));
        AuthChallenge challenge = challenges.findFirstByAccountIdOrderByExpiresAtDesc(account.getId())
                .orElseThrow(() -> ApiException.badRequest("No active MFA challenge"));

        if (Instant.now().isAfter(challenge.getExpiresAt())) {
            challenges.deleteByIdReturningCount(challenge.getId());
            throw ApiException.forbidden("Challenge validity window expired");
        }

        // Reserve one guess before checking. A single conditional UPDATE means parallel
        // requests cannot get more than MAX_OTP_ATTEMPTS guesses in total.
        if (challenges.reserveAttempt(challenge.getId(), Limits.MAX_OTP_ATTEMPTS) == 0) {
            challenges.deleteByIdReturningCount(challenge.getId());
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,
                    "Too many incorrect codes. Please sign in again to get a new code.");
        }

        if (!passwords.matches(code, challenge.getChallengeHash())) {
            throw ApiException.unauthorized("MFA challenge response invalid");
        }

        // Use up the code. If another request already did, this one loses.
        if (challenges.deleteByIdReturningCount(challenge.getId()) == 0) {
            throw ApiException.unauthorized("MFA challenge response invalid");
        }
        return new SignedIn(account.getId(), account.getEmailAddress());
    }

    /**
     * Exchanges a renewal token for a new one; the old one stops working (SessionStore.rotate).
     * Empty means "refuse and clear the cookies". Redis failures are thrown.
     */
    public Optional<Renewed> renew(String renewalToken) {
        Optional<Claims> verified = tokens.verifyRenewal(renewalToken);
        if (verified.isEmpty()) {
            return Optional.empty();
        }
        Claims claims = verified.get();
        if (claims.getSubject() == null || sessions.isRevoked(claims)) {
            return Optional.empty();
        }
        // The account must still exist: a deleted account cannot renew.
        if (!accounts.existsById(claims.getSubject())
                || !(claims.get("fid") instanceof String familyId) || claims.getId() == null) {
            return Optional.empty();
        }

        Tokens.Minted next = tokens.mintRenewal(claims.getSubject(), familyId);
        SessionStore.Rotation rotation = sessions.rotate(familyId, claims.getId(), next.jti());
        if (rotation != SessionStore.Rotation.ROTATED) {
            if (rotation == SessionStore.Rotation.REUSE_DETECTED) {
                log.warn("[Security] A used renewal token was presented again for account {}; that login has been ended.",
                        claims.getSubject());
            }
            return Optional.empty();
        }
        return Optional.of(new Renewed(claims.getSubject(), next.token()));
    }

    /** Logout: revokes the session token and the renewal token, and ends the renewal family. */
    public void terminate(Claims session, String renewalToken) {
        if (session != null) {
            sessions.blacklist(session);
        }
        // An invalid or expired renewal token needs no revoking.
        tokens.verifyRenewal(renewalToken).ifPresent(renewal -> {
            sessions.blacklist(renewal);
            if (renewal.get("fid") instanceof String familyId) {
                sessions.endFamily(familyId);
            }
        });
    }

    public void deleteAccount(String accountId) {
        // Remove the stored files first. If storage is down, stop: deleting the account
        // now would leave encrypted files behind with no owner.
        List<VaultAsset> owned = assets.findByOwnerId(accountId);
        for (VaultAsset asset : owned) {
            if (!destroyer.destroy(asset)) {
                throw new ApiException(HttpStatus.BAD_GATEWAY, "Storage is unavailable. Please try again shortly.");
            }
        }
        // Cascades to tickets and login codes.
        accounts.deleteByIdReturningCount(accountId);
        // Every session and renewal token of this account stops working now.
        sessions.revokeAll(accountId);
    }

    /** Sends a reset link if the account exists. The caller gives the same answer either way. */
    public void requestPasswordReset(String email) {
        Optional<Account> account = accounts.findByEmailIgnoreCase(email);
        if (account.isEmpty() || "google".equals(account.get().getAuthProvider())) {
            return;
        }
        // Only the token's SHA-256 is stored, so reading Redis gives no usable reset links.
        String resetToken = Crypto.randomHex(32);
        redis.opsForValue().set(resetKey(resetToken), account.get().getId(), Limits.RESET_TTL);
        mail.sendPasswordResetEmail(account.get().getEmailAddress(), resetToken);
    }

    static String resetKey(String token) {
        return "reset:" + Crypto.sha256Hex(token);
    }

    public void resetPassword(String token, String newPassword) {
        // Read and delete in one step (GETDEL), so a reset link works exactly once.
        String accountId = redis.opsForValue().getAndDelete(resetKey(token));
        if (accountId == null) {
            throw ApiException.badRequest("Invalid or expired password reset token.");
        }
        if (accounts.updateCredentialHash(accountId, passwords.encode(newPassword)) == 0) {
            throw ApiException.badRequest("Invalid or expired password reset token.");
        }
        // Whoever knew the old password is signed out everywhere, renewal tokens included.
        sessions.revokeAll(accountId);
        challenges.deleteAllForAccount(accountId);
    }

    /**
     * Finds or creates the account for a Google sign-in and returns its id.
     * Linking a local account to Google discards its password (AccountRepository.linkGoogle).
     */
    public String signInWithGoogle(String email, String googleId) {
        // Case-insensitive like every other lookup: Google returns "alice@gmail.com" for the
        // person who signed up as "Alice@Gmail.com", and that must be the same account.
        Optional<Account> existing = accounts.findByEmailIgnoreCase(email);
        if (existing.isEmpty()) {
            return accounts.saveAndFlush(Account.google(email, googleId)).getId();
        }
        Account account = existing.get();
        if (!"google".equals(account.getAuthProvider())) {
            accounts.linkGoogle(account.getId(), googleId);
        }
        return account.getId();
    }
}
