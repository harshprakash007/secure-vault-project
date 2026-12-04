package com.securevault;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import com.securevault.support.Http;
import com.securevault.support.IntegrationTest;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The Express auth.test.ts, test for test, against the Spring backend. */
class IdentityApiTest extends IntegrationTest {

    private Http.Response initiate(String email, String password) {
        return anonymous().post("/api/identity/initiate", Map.of("identityClaim", email, "secretKey", password));
    }

    private Http.Response finalizeWith(String email, String code) {
        return anonymous().post("/api/identity/finalize", Map.of("referenceClaim", email, "challengeResponse", code));
    }

    /** Logs in and returns the cookies as a header value, as a thief who copied them would hold them. */
    private String loginWithCookies(String email) {
        assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
        Http.Response res = finalizeWith(email, mail.lastLoginCode(email));
        assertThat(res.status()).isEqualTo(200);
        return res.cookieHeader();
    }

    private static String renewalOf(String cookies) {
        return Arrays.stream(cookies.split("; ")).filter(c -> c.startsWith("sid_renewal=")).collect(Collectors.joining("; "));
    }

    private int renewStatus(String cookies) {
        return withCookies(cookies).post("/api/identity/renew").status();
    }

    private int indexStatus(String cookies) {
        return withCookies(cookies).get("/api/assets/index").status();
    }

    @Nested
    class InputValidation {

        @Test
        void rejectsMissingFields() {
            Http.Response res = anonymous().post("/api/identity/provision", Map.of("identityClaim", "", "secretKey", ""));
            assertThat(res.status()).isEqualTo(400);
        }

        @Test
        void answers400Not500WhenFieldsAreNotText() {
            Http.Response provision = anonymous().post("/api/identity/provision",
                    Map.of("identityClaim", Map.of("a", 1), "secretKey", List.of("x")));
            assertThat(provision.status()).isEqualTo(400);

            Map<String, Object> numberAndNull = new HashMap<>();
            numberAndNull.put("identityClaim", 5);
            numberAndNull.put("secretKey", null);
            assertThat(anonymous().post("/api/identity/initiate", numberAndNull).status()).isEqualTo(400);

            assertThat(anonymous().post("/api/identity/finalize", Map.of()).status()).isEqualTo(400);
        }

        @Test
        void answers400ToMalformedJson() {
            Http.Response res = anonymous().postRaw("/api/identity/initiate", "{\"identityClaim\": ", "application/json");
            assertThat(res.status()).isEqualTo(400);
            assertThat(res.fault()).isNotNull();
        }

        @Test
        void rejectsAnInvalidEmail() {
            Http.Response res = anonymous().post("/api/identity/provision",
                    Map.of("identityClaim", "not-an-email", "secretKey", PASSWORD));
            assertThat(res.status()).isEqualTo(400);
        }
    }

    @Nested
    class OnePasswordRuleEverywhere {

        private static final List<String> WEAK = List.of("Abcdefgh123", "alllowercase123");

        @Test
        void signUpRefusesShortOrUnmixedPasswords() {
            for (String weak : WEAK) {
                Http.Response res = anonymous().post("/api/identity/provision",
                        Map.of("identityClaim", uniqueEmail(), "secretKey", weak));
                assertThat(res.status()).isEqualTo(400);
            }
        }

        @Test
        void passwordResetRefusesExactlyTheSamePasswords() {
            String email = createVerifiedAccount();
            assertThat(anonymous().post("/api/identity/forgot-password", Map.of("email", email)).status()).isEqualTo(200);
            String token = mail.lastResetToken(email);

            for (String weak : WEAK) {
                Http.Response res = anonymous().post("/api/identity/reset-password",
                        Map.of("token", token, "newPassword", weak));
                assertThat(res.status()).isEqualTo(400);
            }
            // The token was not used up by the rejected attempts.
            assertThat(anonymous().post("/api/identity/reset-password",
                    Map.of("token", token, "newPassword", "BrandNewPass99")).status()).isEqualTo(200);
        }
    }

    @Nested
    class Login {

        @Test
        void refusesToLogInBeforeTheEmailIsVerified() {
            String email = uniqueEmail();
            assertThat(anonymous().post("/api/identity/provision",
                    Map.of("identityClaim", email, "secretKey", PASSWORD)).status()).isEqualTo(201);
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(403);
        }

        @Test
        void refusesAWrongPassword() {
            String email = createVerifiedAccount();
            assertThat(initiate(email, "WrongPassword12").status()).isEqualTo(401);
        }

        @Test
        void logsInWithPasswordPlusEmailedCodeAndSetsHttpOnlyCookies() {
            String email = createVerifiedAccount();
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
            Http.Response res = finalizeWith(email, mail.lastLoginCode(email));

            assertThat(res.status()).isEqualTo(200);
            List<String> cookies = res.setCookies();
            assertThat(cookies).anyMatch(c -> c.startsWith("sid_primary=") && c.contains("HttpOnly")
                    && c.contains("SameSite=Strict"));
            assertThat(cookies).anyMatch(c -> c.startsWith("sid_renewal=") && c.contains("HttpOnly"));
        }

        @Test
        void aLoginCodeWorksOnlyOnce() {
            String email = createVerifiedAccount();
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
            String code = mail.lastLoginCode(email);
            assertThat(finalizeWith(email, code).status()).isEqualTo(200);
            assertThat(finalizeWith(email, code).status()).isEqualTo(400);
        }

        @Test
        void startingANewLoginCancelsTheOlderCode() {
            String email = createVerifiedAccount();
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
            String olderCode = mail.lastLoginCode(email);
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
            String newerCode = mail.lastLoginCode(email);

            if (!olderCode.equals(newerCode)) {
                assertThat(finalizeWith(email, olderCode).status()).isEqualTo(401);
            }
            assertThat(finalizeWith(email, newerCode).status()).isEqualTo(200);
        }
    }

    @Nested
    class LoginCodesCannotBeBruteForced {

        private static String wrongCodeFor(String right) {
            return right.equals("000000") ? "111111" : "000000";
        }

        @Test
        void afterFiveWrongGuessesTheCodeIsDeadEvenForTheRightGuess() {
            String email = createVerifiedAccount();
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
            String code = mail.lastLoginCode(email);

            for (int i = 0; i < 5; i++) {
                assertThat(finalizeWith(email, wrongCodeFor(code)).status()).isEqualTo(401);
            }
            assertThat(finalizeWith(email, code).status()).isEqualTo(429);
            assertThat(finalizeWith(email, code).status()).isEqualTo(400); // the code no longer exists
        }

        @Test
        void thirtyGuessesSentAtTheSameTimeStillGetAtMostFiveChecks() {
            String email = createVerifiedAccount();
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
            String wrong = wrongCodeFor(mail.lastLoginCode(email));

            List<Http.Response> responses = parallel(30, () -> finalizeWith(email, wrong));
            long checked = responses.stream().filter(r -> r.status() == 401).count();
            assertThat(checked).isLessThanOrEqualTo(5).isGreaterThan(0);
        }
    }

    @Nested
    class SessionsAreReallyRevoked {

        @Test
        void logoutKillsTheRenewalTokenAsWellAsTheSession() {
            String cookies = loginWithCookies(createVerifiedAccount());
            assertThat(indexStatus(cookies)).isEqualTo(200);

            assertThat(withCookies(cookies).post("/api/identity/terminate").status()).isEqualTo(200);

            assertThat(indexStatus(cookies)).isEqualTo(401);
            assertThat(renewStatus(cookies)).isEqualTo(401);
        }

        @Test
        void aPasswordResetSignsOutEverySessionAndRenewalToken() throws InterruptedException {
            String email = createVerifiedAccount();
            String before = loginWithCookies(email);

            assertThat(anonymous().post("/api/identity/forgot-password", Map.of("email", email)).status()).isEqualTo(200);
            String token = mail.lastResetToken(email);
            assertThat(anonymous().post("/api/identity/reset-password",
                    Map.of("token", token, "newPassword", "BrandNewPass99")).status()).isEqualTo(200);

            assertThat(indexStatus(before)).isEqualTo(401);
            assertThat(renewStatus(before)).isEqualTo(401);

            // The reset link is single-use.
            assertThat(anonymous().post("/api/identity/reset-password",
                    Map.of("token", token, "newPassword", "AnotherPass123")).status()).isEqualTo(400);

            // Old password is gone; the new one works.
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(401);
            Thread.sleep(5);
            Http after = login(email, "BrandNewPass99");
            assertThat(after.get("/api/assets/index").status()).isEqualTo(200);
        }

        @Test
        void deletingTheAccountKillsItsTokens() {
            String cookies = loginWithCookies(createVerifiedAccount());

            assertThat(withCookies(cookies).delete("/api/identity/account").status()).isEqualTo(200);

            assertThat(indexStatus(cookies)).isEqualTo(401);
            assertThat(renewStatus(cookies)).isEqualTo(401);
        }

        @Test
        void aValidRenewalTokenGivesANewSessionAndANewRenewalToken() {
            String first = renewalOf(loginWithCookies(createVerifiedAccount()));

            Http.Response renewed = withCookies(first).post("/api/identity/renew");
            assertThat(renewed.status()).isEqualTo(200);
            String fresh = renewed.cookieHeader();
            assertThat(renewalOf(fresh)).isNotEqualTo(first);
            assertThat(indexStatus(fresh)).isEqualTo(200);

            // The new renewal token works in its turn.
            assertThat(renewStatus(renewalOf(fresh))).isEqualTo(200);
        }

        @Test
        void replayingAUsedRenewalTokenEndsThatLogin() throws InterruptedException {
            String stolen = renewalOf(loginWithCookies(createVerifiedAccount()));

            // The real user renews; their browser now holds the next token.
            Http.Response renewed = withCookies(stolen).post("/api/identity/renew");
            assertThat(renewed.status()).isEqualTo(200);
            String usersToken = renewalOf(renewed.cookieHeader());

            // Later (after the short grace period) a thief replays the old copy.
            Thread.sleep(400);
            assertThat(renewStatus(stolen)).isEqualTo(401);

            // The replay ended the whole login: the newer token is dead too, so the thief gains nothing.
            assertThat(renewStatus(usersToken)).isEqualTo(401);
        }

        @Test
        void twoRenewalsAtTheSameMomentBothSucceed() {
            String token = renewalOf(loginWithCookies(createVerifiedAccount()));
            List<Integer> statuses = parallel(2, () -> renewStatus(token));
            assertThat(statuses).containsExactly(200, 200);
        }

        @Test
        void oneLoginEndingDoesNotEndAnotherLoginOfTheSameAccount() {
            String email = createVerifiedAccount();
            String phone = loginWithCookies(email);
            String laptop = loginWithCookies(email);

            assertThat(withCookies(phone).post("/api/identity/terminate").status()).isEqualTo(200);
            assertThat(renewStatus(renewalOf(phone))).isEqualTo(401);
            assertThat(renewStatus(renewalOf(laptop))).isEqualTo(200);
        }
    }

    @Nested
    class CodesAndLinksExpire {

        @Test
        void aLoginCodeOlderThanFiveMinutesIsRefused() {
            String email = createVerifiedAccount();
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(200);
            db.update("update \"AuthChallenge\" set expires_at = ? where account_id = "
                    + "(select id from \"Account\" where email_address = ?)",
                    LocalDateTime.ofInstant(Instant.now().minusSeconds(1), ZoneOffset.UTC), email);

            Http.Response res = finalizeWith(email, mail.lastLoginCode(email));
            assertThat(res.status()).isEqualTo(403);
            assertThat(res.fault()).isEqualTo("Challenge validity window expired");
        }

        @Test
        void aVerificationLinkOlderThan24HoursIsRefused() {
            String email = uniqueEmail();
            assertThat(anonymous().post("/api/identity/provision",
                    Map.of("identityClaim", email, "secretKey", PASSWORD)).status()).isEqualTo(201);
            db.update("update \"Account\" set token_expires_at = ? where email_address = ?",
                    LocalDateTime.ofInstant(Instant.now().minusSeconds(1), ZoneOffset.UTC), email);

            assertThat(anonymous().get("/api/identity/verify/" + mail.lastVerificationToken(email)).status())
                    .isEqualTo(403);
            assertThat(initiate(email, PASSWORD).status()).isEqualTo(403); // still unverified
        }
    }

    @Nested
    class EmailLetterCase {

        @Test
        void oneAccountPerAddressWhateverTheCase() {
            String email = createVerifiedAccount();
            String upper = email.toUpperCase();
            assertThat(anonymous().post("/api/identity/provision",
                    Map.of("identityClaim", upper, "secretKey", PASSWORD)).status()).isEqualTo(409);
            // The database refuses it too, so even two sign-ups racing past that check cannot both win.
            assertThatThrownBy(() -> db.update("insert into \"Account\" (id, email_address, credential_hash, "
                    + "is_verified, auth_provider, registered_at) values (?, ?, 'h', true, 'local', now())",
                    UUID.randomUUID().toString(), upper))
                    .isInstanceOf(DataIntegrityViolationException.class);
        }

        @Test
        void loginAndPasswordResetIgnoreTheCase() {
            String email = createVerifiedAccount();
            String upper = email.toUpperCase();
            assertThat(initiate(upper, PASSWORD).status()).isEqualTo(200);
            assertThat(finalizeWith(upper, mail.lastLoginCode(email)).status()).isEqualTo(200);
            assertThat(anonymous().post("/api/identity/forgot-password", Map.of("email", upper)).status())
                    .isEqualTo(200);
            assertThat(mail.lastResetToken(email)).hasSize(64);
        }
    }
}
