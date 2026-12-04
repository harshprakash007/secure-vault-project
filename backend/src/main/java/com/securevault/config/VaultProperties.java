package com.securevault.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Every setting under "vault:" in application.yml, bound once at startup.
 * Records make the settings immutable: nothing can change a limit at runtime.
 */
@ConfigurationProperties(prefix = "vault")
public record VaultProperties(
        String runtimeEnv,
        String signingKeyPrimary,
        String signingKeyRenewal,
        String frontendUrl,
        String backendUrl,
        boolean rateLimits,
        int authRateLimit,
        boolean sweeper,
        int trustedProxyHops,
        int maxConcurrentHashes,
        boolean allowMockEmail,
        Limits limits,
        Storage storage,
        Google google) {

    public record Limits(long maxUploadBytes, long maxAccountBytes, int maxAssetsPerAccount, long renewalGraceMs) {
    }

    public record Storage(String endpoint, String publicEndpoint, String accessKey, String secretKey,
                          String bucket, String region) {

        /** The address browsers use. It differs from the backend's inside Docker. */
        public String browserEndpoint() {
            return publicEndpoint == null || publicEndpoint.isBlank() ? endpoint : publicEndpoint;
        }
    }

    public record Google(String clientId, String clientSecret) {

        /** True only when real credentials are set (the .env.example placeholder does not count). */
        public boolean configured() {
            return clientId != null && !clientId.isBlank() && !"your_google_client_id".equals(clientId)
                    && clientSecret != null && !clientSecret.isBlank();
        }
    }

    public boolean production() {
        return "production".equals(runtimeEnv);
    }

    public boolean test() {
        return "test".equals(runtimeEnv);
    }
}
