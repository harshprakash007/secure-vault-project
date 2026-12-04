package com.securevault.security;

import com.securevault.support.TestProperties;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

/** The session cookies' attributes, which carry the CSRF defence (see SecurityConfig). */
class SessionCookiesTest {

    private static MockHttpServletResponse primaryCookieIn(String runtimeEnv) {
        var properties = TestProperties.of(runtimeEnv, false);
        SessionCookies cookies = new SessionCookies(new Tokens(properties), mock(SessionStore.class), properties);
        MockHttpServletResponse response = new MockHttpServletResponse();
        cookies.setPrimary(response, "account-id");
        return response;
    }

    @Test
    void inProductionTheCookiesAreSecureHttpOnlyAndStrict() {
        String cookie = primaryCookieIn("production").getHeader("Set-Cookie");
        assertThat(cookie).startsWith("sid_primary=").contains("Secure").contains("HttpOnly")
                .contains("SameSite=Strict").contains("Path=/").contains("Max-Age=900");
    }

    @Test
    void inDevelopmentTheyAreNotSecureSoTheyWorkOverPlainHttp() {
        assertThat(primaryCookieIn("development").getHeader("Set-Cookie")).doesNotContain("Secure")
                .contains("HttpOnly").contains("SameSite=Strict");
    }
}
