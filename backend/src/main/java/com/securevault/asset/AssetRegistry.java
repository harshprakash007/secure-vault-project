package com.securevault.asset;

import com.securevault.account.AccountRepository;
import com.securevault.config.VaultProperties;
import com.securevault.web.ApiException;

import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Records a confirmed upload, checking the account's limits again at that moment.
 *
 * The limits are first checked when an upload link is issued, but many links can be
 * issued at once before any file is confirmed. So the check is repeated here, holding a
 * lock on the account's row: two confirms for the same account run one after another,
 * and the second one sees the first one's file. Its own bean, so @Transactional applies
 * (see DownloadDecision for why a call from inside the same class would skip it).
 */
@Component
public class AssetRegistry {

    private final AccountRepository accounts;
    private final VaultAssetRepository assets;
    private final VaultProperties.Limits limits;

    public AssetRegistry(AccountRepository accounts, VaultAssetRepository assets, VaultProperties properties) {
        this.accounts = accounts;
        this.assets = assets;
        this.limits = properties.limits();
    }

    @Transactional
    public VaultAsset register(VaultAsset asset, String ownerId) {
        accounts.lockById(ownerId).orElseThrow(() -> ApiException.unauthorized("Session verification failed"));
        VaultAssetRepository.Usage usage = assets.usageOf(ownerId);
        if (usage.files() >= limits.maxAssetsPerAccount()) {
            throw ApiException.conflict(AssetService.tooManyFilesMessage(limits));
        }
        if (usage.bytes() + asset.getSizeBytes() > limits.maxAccountBytes()) {
            throw ApiException.conflict(AssetService.tooManyBytesMessage(limits));
        }
        return assets.save(asset);
    }
}
