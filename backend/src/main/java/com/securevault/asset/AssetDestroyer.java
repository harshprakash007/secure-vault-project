package com.securevault.asset;

import com.securevault.storage.StorageService;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * The one place a file is destroyed: the stored object first, then the database row.
 * If storage fails, the row is kept so the sweeper tries again. The row alone never
 * gives access: every download path re-checks expiry, lockout and burn state.
 */
@Component
public class AssetDestroyer {

    private static final Logger log = LoggerFactory.getLogger(AssetDestroyer.class);

    private final StorageService storage;
    private final VaultAssetRepository assets;

    public AssetDestroyer(StorageService storage, VaultAssetRepository assets) {
        this.storage = storage;
        this.assets = assets;
    }

    /** False if storage could not delete the object (the row is then left for the sweeper). */
    public boolean destroy(VaultAsset asset) {
        try {
            storage.delete(asset.getS3ObjectKey());
        } catch (RuntimeException storageFault) {
            log.error("[Destroy] Could not delete object for asset {}", asset.getId(), storageFault);
            return false;
        }
        assets.deleteByIdReturningCount(asset.getId());
        return true;
    }
}
