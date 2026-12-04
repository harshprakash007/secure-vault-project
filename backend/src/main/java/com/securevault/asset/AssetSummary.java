package com.securevault.asset;

import java.time.Instant;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * What an owner may see about a file: never the verifier hash or the storage key.
 * The JSON names match the Express version, which the React frontend reads.
 */
public record AssetSummary(
        String id,
        @JsonProperty("encrypted_filename") String encryptedFilename,
        @JsonProperty("filename_iv") String filenameIv,
        @JsonProperty("size_bytes") int sizeBytes,
        @JsonProperty("crypto_salt") String cryptoSalt,
        @JsonProperty("failed_attempts") int failedAttempts,
        @JsonProperty("uploaded_at") Instant uploadedAt,
        @JsonProperty("burn_after") Instant burnAfter,
        @JsonProperty("_count") @JsonInclude(JsonInclude.Include.NON_NULL) TicketCount count) {

    /** Used by the JPQL constructor expression in VaultAssetRepository.listLive. */
    public AssetSummary(String id, String encryptedFilename, String filenameIv, int sizeBytes, String cryptoSalt,
                        int failedAttempts, Instant uploadedAt, Instant burnAfter, long ticketCount) {
        this(id, encryptedFilename, filenameIv, sizeBytes, cryptoSalt, failedAttempts, uploadedAt, burnAfter,
                new TicketCount(ticketCount));
    }

    public static AssetSummary of(VaultAsset asset) {
        return new AssetSummary(asset.getId(), asset.getEncryptedFilename(), asset.getFilenameIv(),
                asset.getSizeBytes(), asset.getCryptoSalt(), asset.getFailedAttempts(), asset.getUploadedAt(),
                asset.getBurnAfter(), null);
    }

    public record TicketCount(@JsonProperty("access_tickets") long accessTickets) {
    }
}
