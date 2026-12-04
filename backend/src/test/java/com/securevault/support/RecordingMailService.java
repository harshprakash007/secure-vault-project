package com.securevault.support;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

import com.securevault.account.MailService;

/** Stands in for email in tests: remembers what would have been sent, to whom. */
public class RecordingMailService implements MailService {

    private final Map<String, List<String>> verificationTokens = new ConcurrentHashMap<>();
    private final Map<String, List<String>> loginCodes = new ConcurrentHashMap<>();
    private final Map<String, List<String>> resetTokens = new ConcurrentHashMap<>();

    @Override
    public void sendVerificationEmail(String email, String token) {
        record(verificationTokens, email, token);
    }

    @Override
    public void sendLoginCode(String email, String code) {
        record(loginCodes, email, code);
    }

    @Override
    public void sendPasswordResetEmail(String email, String token) {
        record(resetTokens, email, token);
    }

    public String lastVerificationToken(String email) {
        return last(verificationTokens, email);
    }

    public String lastLoginCode(String email) {
        return last(loginCodes, email);
    }

    public String lastResetToken(String email) {
        return last(resetTokens, email);
    }

    private static void record(Map<String, List<String>> sent, String email, String value) {
        sent.computeIfAbsent(email, e -> new CopyOnWriteArrayList<>()).add(value);
    }

    private static String last(Map<String, List<String>> sent, String email) {
        List<String> values = sent.get(email);
        if (values == null || values.isEmpty()) {
            throw new AssertionError("No mail was sent to " + email);
        }
        return values.get(values.size() - 1);
    }
}
