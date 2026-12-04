package com.securevault.asset;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import com.securevault.config.Limits;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import org.springframework.data.domain.Persistable;

/**
 * One encrypted file. The server stores only what it cannot use to decrypt:
 * the file name encrypted in the browser, the public salt and IV, and SHA-256 of the
 * access verifier (which the browser derives from the passphrase). Never the
 * passphrase, the link key, the encryption key or the plain file name.
 */
@Entity
@Table(name = "\"VaultAsset\"")
public class VaultAsset implements Persistable<String> {

    /**
     * True until the row is saved or loaded. The id is set here in Java, so without this
     * Spring Data could not tell a new entity from a stored one and would run a SELECT
     * (merge) before every INSERT.
     */
    @Transient
    private boolean isNew = true;

    @Id
    private String id;

    @Column(name = "owner_id", nullable = false)
    private String ownerId;

    @Column(name = "encrypted_filename", nullable = false)
    private String encryptedFilename;

    @Column(name = "filename_iv", nullable = false)
    private String filenameIv;

    @Column(name = "s3_object_key", nullable = false, unique = true)
    private String s3ObjectKey;

    /** Size of the encrypted object in storage. */
    @Column(name = "size_bytes", nullable = false)
    private int sizeBytes;

    @Column(name = "crypto_iv", nullable = false)
    private String cryptoIv;

    /** Needed to derive the keys again during download. Not a secret. */
    @Column(name = "crypto_salt", nullable = false)
    private String cryptoSalt;

    @Column(name = "access_verifier_hash", nullable = false)
    private String accessVerifierHash;

    @Column(name = "failed_attempts", nullable = false)
    private int failedAttempts;

    /** Set when a download is granted. The file is destroyed once this time has passed. */
    @Column(name = "burn_after")
    private Instant burnAfter;

    @Column(name = "uploaded_at", nullable = false)
    private Instant uploadedAt;

    protected VaultAsset() {
        // for JPA
    }

    public VaultAsset(String ownerId, String encryptedFilename, String filenameIv, String s3ObjectKey, int sizeBytes,
                      String cryptoIv, String cryptoSalt, String accessVerifierHash) {
        this.id = UUID.randomUUID().toString();
        this.ownerId = ownerId;
        this.encryptedFilename = encryptedFilename;
        this.filenameIv = filenameIv;
        this.s3ObjectKey = s3ObjectKey;
        this.sizeBytes = sizeBytes;
        this.cryptoIv = cryptoIv;
        this.cryptoSalt = cryptoSalt;
        this.accessVerifierHash = accessVerifierHash;
        this.uploadedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS);
    }

    public boolean expiredAt(Instant now) {
        return now.isAfter(uploadedAt.plus(Limits.FILE_LIFETIME));
    }

    public int recordFailedAttempt() {
        return ++failedAttempts;
    }

    public void scheduleBurn(Instant when) {
        burnAfter = when;
    }

    public String getId() {
        return id;
    }

    public String getEncryptedFilename() {
        return encryptedFilename;
    }

    public String getFilenameIv() {
        return filenameIv;
    }

    public String getS3ObjectKey() {
        return s3ObjectKey;
    }

    public int getSizeBytes() {
        return sizeBytes;
    }

    public String getCryptoIv() {
        return cryptoIv;
    }

    public String getCryptoSalt() {
        return cryptoSalt;
    }

    public String getAccessVerifierHash() {
        return accessVerifierHash;
    }

    public int getFailedAttempts() {
        return failedAttempts;
    }

    public Instant getBurnAfter() {
        return burnAfter;
    }

    public Instant getUploadedAt() {
        return uploadedAt;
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
