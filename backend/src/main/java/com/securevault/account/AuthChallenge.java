package com.securevault.account;

import java.time.Instant;
import java.util.UUID;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import org.springframework.data.domain.Persistable;

/** A login code waiting to be entered: only its Argon2 hash is stored, never the code. */
@Entity
@Table(name = "\"AuthChallenge\"")
public class AuthChallenge implements Persistable<String> {

    /**
     * True until the row is saved or loaded. The id is set here in Java, so without this
     * Spring Data could not tell a new entity from a stored one and would run a SELECT
     * (merge) before every INSERT.
     */
    @Transient
    private boolean isNew = true;

    @Id
    private String id;

    @Column(name = "account_id", nullable = false)
    private String accountId;

    @Column(name = "challenge_hash", nullable = false)
    private String challengeHash;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    /** Wrong or pending guesses made against this code. */
    @Column(name = "attempts", nullable = false)
    private int attempts;

    protected AuthChallenge() {
        // for JPA
    }

    public AuthChallenge(String accountId, String challengeHash, Instant expiresAt) {
        this.id = UUID.randomUUID().toString();
        this.accountId = accountId;
        this.challengeHash = challengeHash;
        this.expiresAt = expiresAt;
    }

    public String getId() {
        return id;
    }

    public String getChallengeHash() {
        return challengeHash;
    }

    public Instant getExpiresAt() {
        return expiresAt;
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
