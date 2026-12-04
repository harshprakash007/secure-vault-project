package com.securevault.web;

import java.util.regex.Pattern;

/**
 * Small input checks shared by the controllers. Never trust what a client sends.
 * Every pattern is anchored (^...$), so "valid@x.com<script>" cannot pass by
 * containing a valid part, and none can backtrack catastrophically (no nested quantifiers).
 */
public final class InputRules {

    private InputRules() {
    }

    private static final Pattern EMAIL = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");
    private static final Pattern HEX = Pattern.compile("^[0-9a-fA-F]+$");
    private static final Pattern UUID = Pattern.compile(
            "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", Pattern.CASE_INSENSITIVE);
    private static final Pattern UPPER = Pattern.compile("[A-Z]");
    private static final Pattern LOWER = Pattern.compile("[a-z]");
    private static final Pattern DIGIT = Pattern.compile("[0-9]");

    public static final int PASSWORD_MIN_LENGTH = 12;
    public static final int PASSWORD_MAX_LENGTH = 128;

    public static boolean isNonEmpty(String value) {
        return isNonEmpty(value, 1024);
    }

    public static boolean isNonEmpty(String value, int maxLength) {
        return value != null && !value.isEmpty() && value.length() <= maxLength;
    }

    public static boolean isValidEmail(String value) {
        return isNonEmpty(value, 254) && EMAIL.matcher(value).matches();
    }

    /**
     * One password rule for sign-up and for password reset.
     * Returns a message describing the problem, or null if the password is acceptable.
     */
    public static String passwordProblem(String value) {
        if (value == null) {
            return "Password is required.";
        }
        if (value.length() < PASSWORD_MIN_LENGTH) {
            return "Password must be at least " + PASSWORD_MIN_LENGTH + " characters.";
        }
        if (value.length() > PASSWORD_MAX_LENGTH) {
            return "Password must be at most " + PASSWORD_MAX_LENGTH + " characters.";
        }
        if (!UPPER.matcher(value).find() || !LOWER.matcher(value).find() || !DIGIT.matcher(value).find()) {
            return "Password must include uppercase, lowercase, and a number.";
        }
        return null;
    }

    /** A lowercase or uppercase hex string of exactly this many characters. */
    public static boolean isHex(String value, int length) {
        return value != null && value.length() == length && HEX.matcher(value).matches();
    }

    /** A hex string with an even length between the two limits (inclusive). */
    public static boolean isHexBetween(String value, int minLength, int maxLength) {
        return value != null && value.length() >= minLength && value.length() <= maxLength
                && value.length() % 2 == 0 && HEX.matcher(value).matches();
    }

    public static boolean isUuid(String value) {
        return value != null && UUID.matcher(value).matches();
    }
}
