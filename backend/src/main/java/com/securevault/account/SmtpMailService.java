package com.securevault.account;

import java.util.Properties;

import com.securevault.config.VaultProperties;

import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;

/**
 * Sends email over SMTP (EMAIL_HOST, EMAIL_PORT, EMAIL_USER, EMAIL_PASS).
 * Port 465 means TLS from the first byte; any other port upgrades with STARTTLS.
 *
 * With no EMAIL_USER (local development), nothing is sent: the link or code is printed
 * to the log instead, as the Express version did, and the browser test reads it there.
 * That mode must never be used in production, so there the server refuses to start
 * unless ALLOW_MOCK_EMAIL=true says this is a throwaway demo.
 */
@Service
public class SmtpMailService implements MailService {

    private static final Logger log = LoggerFactory.getLogger(SmtpMailService.class);

    private final JavaMailSenderImpl sender;
    private final String from;
    private final String frontendUrl;
    private final boolean mock;

    public SmtpMailService(Environment env, VaultProperties properties) {
        String user = env.getProperty("EMAIL_USER", "");
        this.mock = user.isBlank() || "your_email@gmail.com".equals(user);
        this.from = "\"Secure Vault\" <" + user + ">";
        this.frontendUrl = properties.frontendUrl();

        int port = Integer.parseInt(env.getProperty("EMAIL_PORT", "465"));
        sender = new JavaMailSenderImpl();
        sender.setHost(env.getProperty("EMAIL_HOST", "localhost"));
        sender.setPort(port);
        sender.setUsername(user);
        sender.setPassword(env.getProperty("EMAIL_PASS", ""));
        Properties mail = sender.getJavaMailProperties();
        mail.put("mail.smtp.auth", "true");
        mail.put("mail.smtp.connectiontimeout", "10000");
        mail.put("mail.smtp.timeout", "10000");
        mail.put("mail.smtp.writetimeout", "10000");
        if (port == 465) {
            mail.put("mail.smtp.ssl.enable", "true");
        } else {
            mail.put("mail.smtp.starttls.enable", "true");
            mail.put("mail.smtp.starttls.required", "true");
        }
        if (mock && properties.production()) {
            if (!properties.allowMockEmail()) {
                // Fail at startup, not at the first login: in production the log is not a mailbox.
                throw new IllegalStateException("EMAIL_USER is not set in production: login codes and reset links "
                        + "would only be written to the log. Set EMAIL_HOST, EMAIL_PORT, EMAIL_USER and EMAIL_PASS "
                        + "(or ALLOW_MOCK_EMAIL=true for a throwaway demo).");
            }
            log.warn("ALLOW_MOCK_EMAIL is set: login codes and links are written to the log, not emailed.");
        }
    }

    @Override
    public void sendVerificationEmail(String recipient, String token) {
        String verifyUrl = frontendUrl + "/verify/" + token;
        if (mock) {
            log.info("\n\n[MOCK EMAIL] Verification Link for {}:\n{}\n\n", recipient, verifyUrl);
            return;
        }
        send(recipient, "Verify Your Secure Vault Account",
                "Welcome! Please verify your email by clicking this link: " + verifyUrl,
                """
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>Welcome to Secure Vault</h2>
                <p>Please verify your email address to activate your account.</p>
                <a href="%s" style="display: inline-block; padding: 10px 20px; background-color: #007bff; color: white; text-decoration: none; border-radius: 5px; margin: 15px 0;">Verify Email</a>
                <p style="color: #666; font-size: 14px;">This link will expire in 24 hours.</p>
                </div>
                """.formatted(verifyUrl));
    }

    @Override
    public void sendLoginCode(String recipient, String code) {
        if (mock) {
            log.info("\n\n[MOCK EMAIL] OTP for {}:\n{}\n\n", recipient, code);
            return;
        }
        send(recipient, "Your Secure Vault Login Code",
                "Your one-time login code is: " + code + ". It expires in 5 minutes.",
                """
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>Secure Vault Login</h2>
                <p>Your one-time login code is:</p>
                <h1 style="font-size: 32px; letter-spacing: 5px; color: #007bff;">%s</h1>
                <p style="color: #666; font-size: 14px;">This code will expire in 5 minutes. Do not share it with anyone.</p>
                </div>
                """.formatted(code));
    }

    @Override
    public void sendPasswordResetEmail(String recipient, String token) {
        String resetUrl = frontendUrl + "/reset-password/" + token;
        if (mock) {
            log.info("\n\n[MOCK EMAIL] Password Reset Link for {}:\n{}\n\n", recipient, resetUrl);
            return;
        }
        send(recipient, "Reset Your Secure Vault Password",
                "You requested a password reset. Click here to reset: " + resetUrl,
                """
                <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>Password Reset Request</h2>
                <p>You requested to reset your Secure Vault password. Click the button below to set a new password.</p>
                <a href="%s" style="display: inline-block; padding: 10px 20px; background-color: #dc3545; color: white; text-decoration: none; border-radius: 5px; margin: 15px 0;">Reset Password</a>
                <p style="color: #666; font-size: 14px;">This link will expire in 15 minutes. If you did not request this, you can safely ignore this email.</p>
                </div>
                """.formatted(resetUrl));
    }

    private void send(String recipient, String subject, String text, String html) {
        try {
            MimeMessage message = sender.createMimeMessage();
            MimeMessageHelper helper = new MimeMessageHelper(message, true, "UTF-8");
            helper.setFrom(from);
            helper.setTo(recipient);
            helper.setSubject(subject);
            helper.setText(text, html);
            sender.send(message);
        } catch (MessagingException e) {
            throw new IllegalStateException("Could not build the email", e);
        }
    }
}
