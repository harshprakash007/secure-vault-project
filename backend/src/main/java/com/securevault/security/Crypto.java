package com.securevault.security;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;

/** Small cryptographic helpers. Every random value comes from SecureRandom, never java.util.Random. */
public final class Crypto {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final HexFormat HEX = HexFormat.of();

    private Crypto() {
    }

    /** n random bytes as 2n lowercase hex characters. */
    public static String randomHex(int bytes) {
        byte[] buffer = new byte[bytes];
        RANDOM.nextBytes(buffer);
        return HEX.formatHex(buffer);
    }

    /** A 6-digit login code, 000000 to 999999, from a secure random source. */
    public static String verificationCode() {
        return String.format("%06d", RANDOM.nextInt(1_000_000));
    }

    public static String sha256Hex(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HEX.formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /**
     * Compares two hex strings without leaking where they differ through timing.
     * MessageDigest.isEqual takes the same time whatever the contents.
     */
    public static boolean constantTimeEqualHex(String a, String b) {
        byte[] left;
        byte[] right;
        try {
            left = HEX.parseHex(a);
            right = HEX.parseHex(b);
        } catch (IllegalArgumentException notHex) {
            return false;
        }
        return left.length > 0 && left.length == right.length && MessageDigest.isEqual(left, right);
    }
}
