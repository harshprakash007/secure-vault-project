package com.securevault.asset;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface VaultAssetRepository extends JpaRepository<VaultAsset, String> {

    Optional<VaultAsset> findByIdAndOwnerId(String id, String ownerId);

    List<VaultAsset> findByOwnerId(String ownerId);

    /**
     * Reads the file and locks its row until the transaction ends (SELECT ... FOR UPDATE
     * in Postgres). A second request for the same file waits here until the first one
     * commits, so the attempt counter and the one-download rule cannot race.
     * Only works inside a @Transactional method called through Spring's proxy.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select a from VaultAsset a where a.id = :id")
    Optional<VaultAsset> findByIdForUpdate(@Param("id") String id);

    /** How many files the owner holds and their total size, in one query. */
    @Query("select new com.securevault.asset.VaultAssetRepository$Usage(count(a), coalesce(sum(a.sizeBytes), 0)) "
            + "from VaultAsset a where a.ownerId = :ownerId")
    Usage usageOf(@Param("ownerId") String ownerId);

    record Usage(long files, long bytes) {
    }

    /**
     * The owner's live files, newest first, each with its share-ticket count. The count
     * is a subquery in the same SELECT, so listing 50 files is one query, not 51 (no N+1).
     */
    @Query("select new com.securevault.asset.AssetSummary(a.id, a.encryptedFilename, a.filenameIv, a.sizeBytes, "
            + "a.cryptoSalt, a.failedAttempts, a.uploadedAt, a.burnAfter, "
            + "(select count(t) from AccessTicket t where t.assetId = a.id)) "
            + "from VaultAsset a where a.ownerId = :ownerId and a.burnAfter is null "
            + "and a.failedAttempts < :maxFailed and a.uploadedAt > :uploadedAfter order by a.uploadedAt desc")
    List<AssetSummary> listLive(@Param("ownerId") String ownerId, @Param("maxFailed") int maxFailed,
                                @Param("uploadedAfter") Instant uploadedAfter);

    /** Downloaded and past the burn time, older than the lifetime, or locked out by wrong passphrases. */
    @Query("select a from VaultAsset a where a.burnAfter <= :now or a.uploadedAt <= :uploadedBefore "
            + "or a.failedAttempts >= :maxFailed")
    List<VaultAsset> findDue(@Param("now") Instant now, @Param("uploadedBefore") Instant uploadedBefore,
                             @Param("maxFailed") int maxFailed);

    @Query("select a.s3ObjectKey from VaultAsset a where a.s3ObjectKey in :keys")
    List<String> findKnownKeys(@Param("keys") Collection<String> keys);

    @Modifying
    @Transactional
    @Query("delete from VaultAsset a where a.id = :id")
    int deleteByIdReturningCount(@Param("id") String id);
}
