package com.securevault.asset;

import java.time.Instant;

import com.securevault.config.Limits;
import com.securevault.security.Crypto;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Decides one download attempt while holding the file's row lock.
 *
 * It is its own bean on purpose: @Transactional works through a Spring proxy, so a
 * call from inside the same class (this.decide(...)) would skip the proxy and run with
 * no transaction and no lock. AssetService calls it from outside, through the proxy.
 */
@Component
public class DownloadDecision {

    /** Every way an attempt can end. The asset is returned where the caller must act on it. */
    public sealed interface Outcome {
        record Missing() implements Outcome { }
        record Expired(VaultAsset asset) implements Outcome { }
        record AlreadyDownloaded() implements Outcome { }
        record Locked(VaultAsset asset) implements Outcome { }
        record Wrong(int attemptsLeft, VaultAsset asset) implements Outcome { }
        record Granted(Instant burnAfter, VaultAsset asset) implements Outcome { }
    }

    private final VaultAssetRepository assets;

    public DownloadDecision(VaultAssetRepository assets) {
        this.assets = assets;
    }

    /**
     * SELECT ... FOR UPDATE, then check and update, then commit. Requests for the same
     * file therefore run one after another, never at the same time, so parallel requests
     * cannot get more than MAX_FAILED_ATTEMPTS guesses or more than one download.
     * Changes to the loaded entity are written at commit (dirty checking).
     */
    @Transactional
    public Outcome decide(String assetId, String verifierHash) {
        VaultAsset asset = assets.findByIdForUpdate(assetId).orElse(null);
        if (asset == null) {
            return new Outcome.Missing();
        }
        Instant now = Instant.now();
        if (asset.expiredAt(now)) {
            return new Outcome.Expired(asset);
        }
        if (asset.getBurnAfter() != null) {
            return new Outcome.AlreadyDownloaded();
        }
        if (asset.getFailedAttempts() >= Limits.MAX_FAILED_ATTEMPTS) {
            return new Outcome.Locked(asset);
        }
        if (!Crypto.constantTimeEqualHex(verifierHash, asset.getAccessVerifierHash())) {
            int used = asset.recordFailedAttempt();
            return new Outcome.Wrong(Limits.MAX_FAILED_ATTEMPTS - used, asset);
        }
        Instant burnAfter = now.plus(Limits.BURN_DELAY).truncatedTo(java.time.temporal.ChronoUnit.MILLIS);
        asset.scheduleBurn(burnAfter);
        return new Outcome.Granted(burnAfter, asset);
    }
}
