package com.securevault.security;

import java.util.List;

import com.securevault.support.TestProperties;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import static org.assertj.core.api.Assertions.assertThat;

class CorsConfigurationTest {

    private static List<String> allowedOrigins(String runtimeEnv) {
        var source = SecurityConfig.corsConfiguration(TestProperties.of(runtimeEnv, true, "https://vault.example"));
        return source.getCorsConfiguration(new MockHttpServletRequest("GET", "/api/assets/index")).getAllowedOrigins();
    }

    @Test
    void inProductionOnlyTheFrontendMaySendCredentialedRequests() {
        assertThat(allowedOrigins("production")).containsExactly("https://vault.example");
    }

    @Test
    void inDevelopmentTheViteDevServerIsAllowedToo() {
        assertThat(allowedOrigins("development"))
                .containsExactly("https://vault.example", "http://localhost:5173", "http://127.0.0.1:5173");
    }
}
