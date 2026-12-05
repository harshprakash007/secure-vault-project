package com.securevault.support;

import com.securevault.config.VaultProperties;

/** Settings for unit tests that build one class by hand, without Spring. */
public final class TestProperties {

    private TestProperties() {
    }

    public static VaultProperties of(String runtimeEnv, boolean allowMockEmail) {
        return of(runtimeEnv, allowMockEmail, "http://localhost:5173");
    }

    public static VaultProperties of(String runtimeEnv, boolean allowMockEmail, String frontendUrl) {
        return new VaultProperties(runtimeEnv,
                "test-primary-signing-key-0123456789abcdef", "test-renewal-signing-key-0123456789abcdef",
                frontendUrl, "http://localhost:5000",
                false, 30, false, 1, 2, allowMockEmail,
                new VaultProperties.Limits(32L << 20, 40L << 20, 5, 300),
                new VaultProperties.Storage("http://localhost:9000", "", "minioadmin", "minioadmin", "vault-test", "us-east-1"),
                new VaultProperties.Google("", ""));
    }
}
