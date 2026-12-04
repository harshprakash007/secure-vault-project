package com.securevault.account;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import org.springframework.data.domain.Persistable;

/**
 * One user. The table was created by Prisma, so its name is quoted PascalCase
 * ("Account") and its columns are snake_case; @Table and @Column name them exactly.
 * IDs are UUID strings generated here in Java: the column has no database default.
 */
@Entity
@Table(name = "\"Account\"")
public class Account implements Persistable<String> {

    /**
     * True until the row is saved or loaded. The id is set here in Java, so without this
     * Spring Data could not tell a new entity from a stored one and would run a SELECT
     * (merge) before every INSERT.
     */
    @Transient
    private boolean isNew = true;

    /** Stored for Google accounts, which have no password. It is not a valid hash, so it never verifies. */
    public static final String NO_PASSWORD = "oauth_user_no_password";

    @Id
    private String id;

    @Column(name = "email_address", nullable = false, unique = true)
    private String emailAddress;

    @Column(name = "credential_hash", nullable = false)
    private String credentialHash;

    @Column(name = "is_verified", nullable = false)
    private boolean verified;

    @Column(name = "verification_token", unique = true)
    private String verificationToken;

    @Column(name = "token_expires_at")
    private Instant tokenExpiresAt;

    /** "local" or "google". */
    @Column(name = "auth_provider", nullable = false)
    private String authProvider;

    /** Google's id for this person, for Google accounts. */
    @Column(name = "provider_id", unique = true)
    private String providerId;

    @Column(name = "registered_at", nullable = false)
    private Instant registeredAt;

    protected Account() {
        // for JPA
    }

    private Account(String emailAddress, String credentialHash, String authProvider) {
        this.id = UUID.randomUUID().toString();
        this.emailAddress = emailAddress;
        this.credentialHash = credentialHash;
        this.authProvider = authProvider;
        this.registeredAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
    }

    /** A password account, waiting for its email to be verified. */
    public static Account local(String email, String credentialHash, String verificationToken, Instant tokenExpiresAt) {
        Account account = new Account(email, credentialHash, "local");
        account.verificationToken = verificationToken;
        account.tokenExpiresAt = tokenExpiresAt;
        return account;
    }

    /** A Google account: Google has already verified the email, and there is no password. */
    public static Account google(String email, String googleId) {
        Account account = new Account(email, NO_PASSWORD, "google");
        account.providerId = googleId;
        account.verified = true;
        return account;
    }

    public boolean usesGoogle() {
        return "google".equals(authProvider) || NO_PASSWORD.equals(credentialHash);
    }

    public String getId() {
        return id;
    }

    public String getEmailAddress() {
        return emailAddress;
    }

    public String getCredentialHash() {
        return credentialHash;
    }

    public boolean isVerified() {
        return verified;
    }

    public Instant getTokenExpiresAt() {
        return tokenExpiresAt;
    }

    public String getAuthProvider() {
        return authProvider;
    }

    @Override
    public boolean isNew() {
        return isNew;
    }

    @PostLoad
    @PostPersist
    void markStored() {
        isNew = false;
    }
}
