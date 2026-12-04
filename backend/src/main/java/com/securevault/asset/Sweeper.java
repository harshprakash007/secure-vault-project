package com.securevault.asset;

import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import com.securevault.account.AuthChallengeRepository;
import com.securevault.config.Limits;
import com.securevault.storage.StorageService;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.s3.model.ListMultipartUploadsResponse;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.MultipartUpload;
import software.amazon.awssdk.services.s3.model.S3Object;

/**
 * Destroys files that are due, and removes uploads that were never confirmed.
 * The schedule lives in the database (burn_after, uploaded_at, failed_attempts), so a
 * restart never loses a pending destruction. SweeperSchedule runs it every minute;
 * tests turn that off (vault.sweeper=false) and call the sweep methods directly.
 */
@Component
public class Sweeper {

    private static final Logger log = LoggerFactory.getLogger(Sweeper.class);
    public static final Duration ORPHAN_MIN_AGE = Duration.ofHours(1);

    private final VaultAssetRepository assets;
    private final AccessTicketRepository tickets;
    private final AuthChallengeRepository challenges;
    private final AssetDestroyer destroyer;
    private final StorageService storage;
    private final StringRedisTemplate redis;
    private final AtomicInteger runs = new AtomicInteger();

    public Sweeper(VaultAssetRepository assets, AccessTicketRepository tickets, AuthChallengeRepository challenges,
                   AssetDestroyer destroyer, StorageService storage, StringRedisTemplate redis) {
        this.assets = assets;
        this.tickets = tickets;
        this.challenges = challenges;
        this.destroyer = destroyer;
        this.storage = storage;
        this.redis = redis;
    }

    /** One timed run (see SweeperSchedule). Never throws: a failed run is logged and the next one tries again. */
    public void run() {
        try {
            int destroyed = sweepExpiredAssets();
            if (destroyed > 0) {
                log.info("[Sweeper] Destroyed {} file(s) that were due.", destroyed);
            }
            if (runs.getAndIncrement() % 10 == 0) {
                int removed = sweepOrphanObjects(ORPHAN_MIN_AGE);
                if (removed > 0) {
                    log.info("[Sweeper] Removed {} unconfirmed upload(s).", removed);
                }
            }
        } catch (RuntimeException sweepFault) {
            log.error("[Sweeper] Run failed", sweepFault);
        }
    }

    /**
     * Destroys every file that is due: downloaded and past its burn time, older than the
     * 24-hour lifetime, or locked out by wrong passphrases. Also clears expired tickets
     * and login codes.
     */
    public int sweepExpiredAssets() {
        Instant now = Instant.now();
        List<VaultAsset> due = assets.findDue(now, now.minus(Limits.FILE_LIFETIME), Limits.MAX_FAILED_ATTEMPTS);
        int destroyed = 0;
        for (VaultAsset asset : due) {
            if (destroyer.destroy(asset)) {
                destroyed++;
            }
        }
        tickets.deleteExpired(now);
        challenges.deleteExpired(now);
        return destroyed;
    }

    /**
     * Deletes stored objects that no file record points to: uploads that were started but
     * never confirmed. Objects younger than minAge are left alone, because their upload
     * may still be in progress.
     */
    public int sweepOrphanObjects(Duration minAge) {
        int removed = 0;
        Instant cutoff = Instant.now().minus(minAge);

        String continuationToken = null;
        do {
            ListObjectsV2Response page = storage.listObjects(continuationToken);
            List<String> candidates = page.contents().stream()
                    .filter(StorageService::hasKey)
                    .filter(object -> !object.lastModified().isAfter(cutoff))
                    .map(S3Object::key)
                    .toList();
            if (!candidates.isEmpty()) {
                Set<String> known = new HashSet<>(assets.findKnownKeys(candidates));
                for (String key : candidates) {
                    if (known.contains(key) || reserved(key)) {
                        continue;
                    }
                    storage.delete(key);
                    removed++;
                }
            }
            continuationToken = Boolean.TRUE.equals(page.isTruncated()) ? page.nextContinuationToken() : null;
        } while (continuationToken != null);

        // Large uploads that were started but never finished still hold their parts in storage.
        String keyMarker = null;
        String uploadIdMarker = null;
        do {
            ListMultipartUploadsResponse page = storage.listMultipartUploads(keyMarker, uploadIdMarker);
            for (MultipartUpload upload : page.uploads()) {
                if (!StorageService.isComplete(upload) || upload.initiated().isAfter(cutoff) || reserved(upload.key())) {
                    continue;
                }
                storage.abortMultipartUpload(upload.key(), upload.uploadId());
                removed++;
            }
            boolean more = Boolean.TRUE.equals(page.isTruncated());
            keyMarker = more ? page.nextKeyMarker() : null;
            uploadIdMarker = more ? page.nextUploadIdMarker() : null;
        } while (keyMarker != null);

        return removed;
    }

    private boolean reserved(String key) {
        return Boolean.TRUE.equals(redis.hasKey("upload:" + key));
    }
}
