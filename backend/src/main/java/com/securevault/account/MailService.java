package com.securevault.account;

/** The three emails Secure Vault sends. Tests replace this with a recorder. */
public interface MailService {

    void sendVerificationEmail(String recipient, String token);

    void sendLoginCode(String recipient, String code);

    void sendPasswordResetEmail(String recipient, String token);
}
