package com.securevault.asset;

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

/** A share link for one file. Anyone holding the ticket id may try the passphrase. */
@Entity
@Table(name = "\"AccessTicket\"")
public class AccessTicket implements Persistable<String> {

    /**
     * True until the row is saved or loaded. The id is set here in Java, so without this
     * Spring Data could not tell a new entity from a stored one and would run a SELECT
     * (merge) before every INSERT.
     */
    @Transient
    private boolean isNew = true;

    @Id
    private String id;

    @Column(name = "asset_id", nullable = false)
    private String assetId;

    @Column(name = "recipient_identity", nullable = false)
    private String recipientIdentity;

    @Column(name = "valid_until", nullable = false)
    private Instant validUntil;

    @Column(name = "issued_at", nullable = false)
    private Instant issuedAt;

    protected AccessTicket() {
        // for JPA
    }

    public AccessTicket(String assetId, String recipientIdentity, Instant validUntil) {
        this.id = UUID.randomUUID().toString();
        this.assetId = assetId;
        this.recipientIdentity = recipientIdentity;
        this.validUntil = validUntil.truncatedTo(ChronoUnit.MILLIS);
        this.issuedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
    }

    public String getId() {
        return id;
    }

    public String getAssetId() {
        return assetId;
    }

    public Instant getValidUntil() {
        return validUntil;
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
