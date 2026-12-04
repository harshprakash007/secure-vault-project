package com.securevault.account;

import com.securevault.support.TestProperties;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Login codes must never silently go to the log in production. */
class SmtpMailServiceTest {

    @Test
    void productionWithoutEmailSettingsRefusesToStart() {
        assertThatThrownBy(() -> new SmtpMailService(new MockEnvironment(), TestProperties.of("production", false)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("EMAIL_USER");
    }

    @Test
    void productionStartsWithEmailSettingsOrAnExplicitDemoSwitch() {
        MockEnvironment configured = new MockEnvironment().withProperty("EMAIL_USER", "vault@example.com")
                .withProperty("EMAIL_HOST", "smtp.example.com");
        assertThatCode(() -> new SmtpMailService(configured, TestProperties.of("production", false)))
                .doesNotThrowAnyException();
        assertThatCode(() -> new SmtpMailService(new MockEnvironment(), TestProperties.of("production", true)))
                .doesNotThrowAnyException();
    }

    @Test
    void developmentWritesToTheLogWithoutComplaint() {
        assertThatCode(() -> new SmtpMailService(new MockEnvironment(), TestProperties.of("development", false)))
                .doesNotThrowAnyException();
    }
}
