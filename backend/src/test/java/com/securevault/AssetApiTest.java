package com.securevault;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import com.securevault.asset.Sweeper;
import com.securevault.security.Crypto;
import com.securevault.support.Http;
import com.securevault.support.IntegrationTest;

import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;

import static org.assertj.core.api.Assertions.assertThat;

/** The Express assets.test.ts, test for test, against the Spring backend. */
class AssetApiTest extends IntegrationTest {

    @Autowired
    Sweeper sweeper;
    @Autowired
    StringRedisTemplate redis;

    private static Http.Response download(Http user, String id, String verifier) {
        return user.post("/api/assets/download/" + id, Map.of("access_verifier", verifier));
    }

    private Http.Response presign(Http user, long size) {
        return user.get("/api/assets/presigned-url?size_bytes=" + size);
    }

    @Nested
    class UploadAndDownload {

        @Test
        void storesTheEncryptedBytesAndHandsThemBackOnceToTheOwner() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);

            Http.Response granted = download(user, file.id(), file.verifier());
            assertThat(granted.status()).isEqualTo(200);
            HttpResponse<byte[]> fetched = Http.fetch(text(granted.body(), "downloadUrl"));
            assertThat(fetched.statusCode()).isEqualTo(200);
            assertThat(fetched.body()).isEqualTo(file.content());
            assertThat(text(granted.body(), "encrypted_filename")).isEqualTo(file.encryptedName());
            assertThat(text(granted.body(), "filename_iv")).matches("^[0-9a-f]{24}$");
        }

        @Test
        void requiresASession() {
            assertThat(anonymous().get("/api/assets/index").status()).isEqualTo(401);
            assertThat(anonymous().get("/api/assets/presigned-url?size_bytes=100").status()).isEqualTo(401);
        }
    }

    @Nested
    class TheServerNeverLearnsThePassphrase {

        @Test
        void refusesTheOldRequestShapeThatSentThePin() {
            Http user = createLoggedInUser();
            Http.Response res = user.post("/api/assets/confirm-upload", Map.of(
                    "pin", "1234", "iv", "aa", "salt", "bb", "original_filename", "x.txt", "storage_key", "k"));
            assertThat(res.status()).isEqualTo(400);
        }

        @Test
        void storesOnlyAHashOfTheVerifierAndNeverShowsItOrTheStorageKey() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);

            Map<String, Object> row = assetRow(file.id());
            assertThat(row).isNotNull();
            assertThat(row.toString()).doesNotContain(file.verifier());
            assertThat(row.get("access_verifier_hash")).isEqualTo(Crypto.sha256Hex(file.verifier()));

            Http.Response listed = user.get("/api/assets/index");
            assertThat(listed.status()).isEqualTo(200);
            assertThat(listed.body().get("assets")).hasSize(1);
            assertThat(listed.text()).doesNotContain("access_verifier_hash")
                    .doesNotContain((String) row.get("access_verifier_hash"))
                    .doesNotContain(file.storageKey());
        }
    }

    @Nested
    class OnlyTheOwnerCanTryADownload {

        @Test
        void anotherUserGets404AndCannotUseUpTheAttempts() {
            Http owner = createLoggedInUser();
            Http attacker = createLoggedInUser();
            UploadedFile file = uploadFile(owner);

            for (int i = 0; i < 5; i++) {
                assertThat(download(attacker, file.id(), randomVerifier()).status()).isEqualTo(404);
            }
            assertThat(assetRow(file.id()).get("failed_attempts")).isEqualTo(0);
            assertThat(objectExists(file.storageKey())).isTrue();

            assertThat(download(owner, file.id(), file.verifier()).status()).isEqualTo(200);
        }

        @Test
        void anotherUserCannotDeleteTheFileOrCreateAShareLink() {
            Http owner = createLoggedInUser();
            Http attacker = createLoggedInUser();
            UploadedFile file = uploadFile(owner);

            assertThat(attacker.delete("/api/assets/" + file.id()).status()).isEqualTo(404);
            assertThat(attacker.post("/api/assets/ticket", Map.of("asset_id", file.id())).status()).isEqualTo(404);
            assertThat(objectExists(file.storageKey())).isTrue();
        }
    }

    @Nested
    class WrongPassphraseAttempts {

        @Test
        void destroysTheFileAfterThreeWrongAttempts() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);

            assertThat(download(user, file.id(), randomVerifier()).status()).isEqualTo(401);
            assertThat(download(user, file.id(), randomVerifier()).status()).isEqualTo(401);
            assertThat(download(user, file.id(), randomVerifier()).status()).isEqualTo(403);

            assertThat(assetRow(file.id())).isNull();
            assertThat(objectExists(file.storageKey())).isFalse();
            // Even the right passphrase is too late now.
            assertThat(download(user, file.id(), file.verifier()).status()).isEqualTo(404);
        }

        @Test
        void stillAllowsTheRightPassphraseOnTheThirdAttempt() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);
            assertThat(download(user, file.id(), randomVerifier()).status()).isEqualTo(401);
            assertThat(download(user, file.id(), randomVerifier()).status()).isEqualTo(401);
            assertThat(download(user, file.id(), file.verifier()).status()).isEqualTo(200);
        }

        @Test
        void twentyFiveWrongGuessesAtTheSameTimeGetExactlyThreeChecks() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);

            List<Http.Response> responses = parallel(25, () -> download(user, file.id(), randomVerifier()));
            long stillHadAttempts = responses.stream().filter(r -> r.status() == 401).count();
            long usedLastAttempt = responses.stream()
                    .filter(r -> r.status() == 403 && String.valueOf(r.fault()).startsWith("Too many incorrect"))
                    .count();

            assertThat(stillHadAttempts).isEqualTo(2);
            assertThat(usedLastAttempt).isEqualTo(1);
            assertThat(objectExists(file.storageKey())).isFalse();
        }
    }

    @Nested
    class BurnAfterReading {

        @Test
        void grantsExactlyOneDownloadEvenToTenRequestsAtTheSameTime() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);

            List<Http.Response> responses = parallel(10, () -> download(user, file.id(), file.verifier()));
            assertThat(responses.stream().filter(r -> r.status() == 200)).hasSize(1);
            assertThat(responses.stream().filter(r -> r.status() == 410)).hasSize(9);
        }

        @Test
        void aSecondDownloadIsRefusedAndTheFileLeavesTheList() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);
            assertThat(download(user, file.id(), file.verifier()).status()).isEqualTo(200);
            assertThat(download(user, file.id(), file.verifier()).status()).isEqualTo(410);
            assertThat(user.get("/api/assets/index").body().get("assets")).isEmpty();
        }

        @Test
        void theDestructionIsScheduledInTheDatabaseSoAFreshProcessCarriesItOut() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);
            assertThat(download(user, file.id(), file.verifier()).status()).isEqualTo(200);

            // Nothing is due yet: the file must survive a sweep during its 5-minute window.
            sweeper.sweepExpiredAssets();
            assertThat(objectExists(file.storageKey())).isTrue();

            // Pretend the 5 minutes have passed. The sweep reads only the database:
            // it has no memory of the download, exactly like a restarted server.
            setTimestamp("VaultAsset", "burn_after", file.id(), Instant.now().minusSeconds(1));
            sweeper.sweepExpiredAssets();

            assertThat(assetRow(file.id())).isNull();
            assertThat(objectExists(file.storageKey())).isFalse();
        }

        @Test
        void destroysFilesOlderThan24HoursAtDownloadTimeAndInTheSweep() {
            Http user = createLoggedInUser();
            UploadedFile first = uploadFile(user);
            UploadedFile second = uploadFile(user);
            Instant dayAgo = Instant.now().minus(Duration.ofHours(25));
            setTimestamp("VaultAsset", "uploaded_at", first.id(), dayAgo);
            setTimestamp("VaultAsset", "uploaded_at", second.id(), dayAgo);

            assertThat(download(user, first.id(), first.verifier()).status()).isEqualTo(410);
            assertThat(objectExists(first.storageKey())).isFalse();

            sweeper.sweepExpiredAssets();
            assertThat(objectExists(second.storageKey())).isFalse();
        }
    }

    @Nested
    class UploadLimits {

        @Test
        void refusesToIssueALinkForAFileOverTheLimit() {
            Http user = createLoggedInUser();
            long tooBig = MAX_UPLOAD_BYTES + 1;
            assertThat(tooBig).isGreaterThan(8L * 1024 * 1024);
            assertThat(presign(user, tooBig).status()).isEqualTo(413);
        }

        @Test
        void rejectsAMissingOrNonsenseSize() {
            Http user = createLoggedInUser();
            assertThat(user.get("/api/assets/presigned-url").status()).isEqualTo(400);
            for (String size : List.of("abc", "-5", "0", "1.5")) {
                assertThat(user.get("/api/assets/presigned-url?size_bytes=" + size).status()).isEqualTo(400);
            }
        }

        @Test
        void storageRejectsABodyBiggerThanTheSizeTheLinkWasIssuedFor() {
            Http user = createLoggedInUser();
            Http.Response presigned = presign(user, 1000);
            assertThat(presigned.status()).isEqualTo(200);

            int put = Http.put(text(presigned.body(), "uploadUrl"), randomBytes(50_000), "application/octet-stream");
            assertThat(put).isNotEqualTo(200);
            assertThat(objectExists(text(presigned.body(), "storageKey"))).isFalse();
        }

        @Test
        void cannotConfirmAnUploadThatWasNeverSentOrConfirmOneTwice() {
            Http user = createLoggedInUser();
            Http.Response presigned = presign(user, 1000);
            assertThat(presigned.status()).isEqualTo(200);
            assertThat(user.post("/api/assets/confirm-upload", confirmBody(text(presigned.body(), "storageKey"))).status())
                    .isEqualTo(400);

            UploadedFile file = uploadFile(user);
            assertThat(user.post("/api/assets/confirm-upload", confirmBody(file.storageKey())).status()).isEqualTo(400);
        }

        @Test
        void cannotConfirmAnotherAccountsUpload() {
            Http owner = createLoggedInUser();
            Http attacker = createLoggedInUser();
            Http.Response presigned = presign(owner, 64);
            Http.put(text(presigned.body(), "uploadUrl"), randomBytes(64), "application/octet-stream");

            Http.Response res = attacker.post("/api/assets/confirm-upload", confirmBody(text(presigned.body(), "storageKey")));
            assertThat(res.status()).isEqualTo(403);
        }

        @Test
        void limitsHowManyFilesOneAccountCanHold() {
            Http user = createLoggedInUser();
            for (int i = 0; i < MAX_ASSETS_PER_ACCOUNT; i++) {
                uploadFile(user, randomBytes(32));
            }
            assertThat(presign(user, 32).status()).isEqualTo(409);
        }

        @Test
        void removesUploadsSentToStorageButNeverConfirmed() {
            Http user = createLoggedInUser();
            UploadedFile confirmed = uploadFile(user);

            Http.Response presigned = presign(user, 64);
            String key = text(presigned.body(), "storageKey");
            Http.put(text(presigned.body(), "uploadUrl"), randomBytes(64), "application/octet-stream");
            assertThat(objectExists(key)).isTrue();

            // While the upload link is still valid, the object is left alone.
            sweeper.sweepOrphanObjects(Duration.ZERO);
            assertThat(objectExists(key)).isTrue();

            // Once the link has expired, the abandoned object is removed. Confirmed files stay.
            redis.delete("upload:" + key);
            sweeper.sweepOrphanObjects(Duration.ZERO);
            assertThat(objectExists(key)).isFalse();
            assertThat(objectExists(confirmed.storageKey())).isTrue();
        }
    }

    @Nested
    class FileNamesAndOtherInput {

        @Test
        void storesTheFileNameOnlyEncryptedAndRefusesAPlainOrMalformedOne() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);
            Map<String, Object> row = assetRow(file.id());
            assertThat(row.get("encrypted_filename")).isEqualTo(file.encryptedName());
            assertThat(row).doesNotContainKey("original_filename");

            Http.Response presigned = presign(user, 64);
            String key = text(presigned.body(), "storageKey");
            Http.put(text(presigned.body(), "uploadUrl"), randomBytes(64), "application/octet-stream");
            for (String badName : Arrays.asList("secret-plan.pdf", "", "zz", "a".repeat(5000), null)) {
                Map<String, Object> body = new HashMap<>(confirmBody(key));
                if (badName == null) {
                    body.remove("encrypted_filename"); // undefined in the original: the field is absent
                } else {
                    body.put("encrypted_filename", badName);
                }
                assertThat(user.post("/api/assets/confirm-upload", body).status()).isEqualTo(400);
            }
            // The refused attempts did not use up the upload: a correct confirm still works.
            assertThat(user.post("/api/assets/confirm-upload", confirmBody(key)).status()).isEqualTo(201);
        }

        @Test
        void rejectsMalformedIdsAndVerifiersWith4xxNever500() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);
            assertThat(download(user, "not-a-uuid", file.verifier()).status()).isEqualTo(404);
            assertThat(download(user, file.id(), "1234").status()).isEqualTo(400);
            assertThat(user.post("/api/assets/download/" + file.id(), Map.of()).status()).isEqualTo(400);
            assertThat(user.delete("/api/assets/not-a-uuid").status()).isEqualTo(404);
            // None of those used up an attempt.
            assertThat(download(user, file.id(), file.verifier()).status()).isEqualTo(200);
        }
    }

    @Nested
    class LargeFilesAreUploadedInParts {

        /** Three parts: two full ones and a short last one. */
        private static final int LARGE = 17 * 1024 * 1024 + 12345;

        private Http.Response partLinks(Http user, String key, Object numbers) {
            return user.post("/api/assets/upload-parts", Map.of("storage_key", key, "part_numbers", numbers));
        }

        @Test
        void uploadsA17MbFileInThreePartsAndReturnsExactlyTheSameBytes() {
            Http user = createLoggedInUser();
            Http.Response presigned = presign(user, LARGE);
            assertThat(presigned.status()).isEqualTo(200);
            assertThat(text(presigned.body(), "mode")).isEqualTo("multipart");
            assertThat(presigned.body().get("partCount").asInt()).isEqualTo(3);

            UploadedFile file = uploadFile(user, randomBytes(LARGE));
            Http.Response granted = download(user, file.id(), file.verifier());
            assertThat(granted.status()).isEqualTo(200);
            byte[] fetched = Http.fetch(text(granted.body(), "downloadUrl")).body();
            assertThat(fetched.length).isEqualTo(LARGE);
            assertThat(fetched).isEqualTo(file.content());
        }

        @Test
        void refusesToConfirmWhenAPartIsMissingAndCleansUp() {
            Http user = createLoggedInUser();
            Http.Response presigned = presign(user, LARGE);
            String key = text(presigned.body(), "storageKey");
            int partSize = presigned.body().get("partSize").asInt();
            Http.Response links = partLinks(user, key, List.of(1));
            assertThat(links.status()).isEqualTo(200);
            Http.put(links.body().get("urls").get("1").asText(), randomBytes(partSize), null);

            assertThat(user.post("/api/assets/confirm-upload", confirmBody(key)).status()).isEqualTo(400);
            assertThat(objectExists(key)).isFalse();
        }

        @Test
        void storageRejectsAPartOfTheWrongSize() {
            Http user = createLoggedInUser();
            Http.Response presigned = presign(user, LARGE);
            Http.Response links = partLinks(user, text(presigned.body(), "storageKey"), List.of(1));
            assertThat(links.status()).isEqualTo(200);
            assertThat(Http.put(links.body().get("urls").get("1").asText(), randomBytes(1000), null)).isNotEqualTo(200);
        }

        @Test
        void validatesPartNumbersAndOwnership() {
            Http owner = createLoggedInUser();
            Http attacker = createLoggedInUser();
            String key = text(presign(owner, LARGE).body(), "storageKey");

            for (Object numbers : List.of(List.of(0), List.of(4), List.of(1.5), List.of("1"), List.of(), "all")) {
                assertThat(partLinks(owner, key, numbers).status()).as("part_numbers %s", numbers).isEqualTo(400);
            }
            assertThat(partLinks(attacker, key, List.of(1)).status()).isEqualTo(403);
        }

        @Test
        void limitsTheTotalBytesOneAccountCanHold() {
            Http user = createLoggedInUser();
            uploadFile(user, randomBytes(LARGE));
            uploadFile(user, randomBytes(LARGE));
            // Two 17 MB files are stored; the test limit is 40 MB.
            Http.Response res = presign(user, LARGE);
            assertThat(res.status()).isEqualTo(409);
            assertThat(res.fault()).contains("in total");
        }

        @Test
        void cancelsLargeUploadsThatWereStartedButNeverFinished() {
            Http user = createLoggedInUser();
            Http.Response presigned = presign(user, LARGE);
            String key = text(presigned.body(), "storageKey");
            int partSize = presigned.body().get("partSize").asInt();
            Http.Response links = partLinks(user, key, List.of(1));
            Http.put(links.body().get("urls").get("1").asText(), randomBytes(partSize), null);

            redis.delete("upload:" + key); // the reservation has expired
            assertThat(sweeper.sweepOrphanObjects(Duration.ZERO)).isGreaterThanOrEqualTo(1);

            // The parts are gone: asking storage for more links now leads nowhere.
            assertThat(partLinks(user, key, List.of(2)).status()).isEqualTo(400);
        }
    }

    @Nested
    class ShareTickets {

        @Test
        void letsSomeoneWithoutAnAccountDownloadOnceWithTheRightVerifier() {
            Http owner = createLoggedInUser();
            UploadedFile file = uploadFile(owner);
            Http.Response ticket = owner.post("/api/assets/ticket", Map.of("asset_id", file.id(), "valid_hours", 2));
            assertThat(ticket.status()).isEqualTo(201);
            String ticketId = text(ticket.body(), "ticket_id");

            Http.Response params = anonymous().get("/api/assets/ticket/" + ticketId);
            assertThat(params.status()).isEqualTo(200);
            assertThat(text(params.body(), "crypto_salt")).matches("^[0-9a-f]{32}$");
            assertThat(params.text()).doesNotContain("access_verifier");

            Http.Response wrong = anonymous().post("/api/assets/ticket/download/" + ticketId,
                    Map.of("access_verifier", randomVerifier()));
            assertThat(wrong.status()).isEqualTo(401);

            Http.Response granted = anonymous().post("/api/assets/ticket/download/" + ticketId,
                    Map.of("access_verifier", file.verifier()));
            assertThat(granted.status()).isEqualTo(200);
            assertThat(Http.fetch(text(granted.body(), "downloadUrl")).body()).isEqualTo(file.content());

            Http.Response second = anonymous().post("/api/assets/ticket/download/" + ticketId,
                    Map.of("access_verifier", file.verifier()));
            assertThat(second.status()).isEqualTo(410);
        }

        @Test
        void refusesAnExpiredTicketAndValidatesValidHours() {
            Http owner = createLoggedInUser();
            UploadedFile file = uploadFile(owner);

            for (Object hours : List.of(-1, 0, 25, "two")) {
                assertThat(owner.post("/api/assets/ticket", Map.of("asset_id", file.id(), "valid_hours", hours)).status())
                        .as("valid_hours %s", hours).isEqualTo(400);
            }

            Http.Response ticket = owner.post("/api/assets/ticket", Map.of("asset_id", file.id()));
            assertThat(ticket.status()).isEqualTo(201);
            String ticketId = text(ticket.body(), "ticket_id");
            setTimestamp("AccessTicket", "valid_until", ticketId, Instant.now().minusSeconds(1));

            assertThat(anonymous().post("/api/assets/ticket/download/" + ticketId,
                    Map.of("access_verifier", file.verifier())).status()).isEqualTo(404);
            assertThat(anonymous().get("/api/assets/ticket/" + ticketId).status()).isEqualTo(404);
        }
    }

    @Nested
    class Deleting {

        @Test
        void removesTheStoredObjectAsWellAsTheRecord() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);
            assertThat(user.delete("/api/assets/" + file.id()).status()).isEqualTo(200);
            assertThat(objectExists(file.storageKey())).isFalse();
            assertThat(assetRow(file.id())).isNull();
        }

        @Test
        void deletingTheAccountRemovesItsStoredObjects() {
            Http user = createLoggedInUser();
            UploadedFile file = uploadFile(user);
            assertThat(user.delete("/api/identity/account").status()).isEqualTo(200);
            assertThat(objectExists(file.storageKey())).isFalse();
        }
    }

    @Nested
    class ParallelRequests {

        @Test
        void tenTicketDownloadsAtTheSameTimeGetExactlyOneFile() {
            Http owner = createLoggedInUser();
            UploadedFile file = uploadFile(owner);
            String ticketId = text(owner.post("/api/assets/ticket", Map.of("asset_id", file.id())).body(), "ticket_id");

            List<Http.Response> responses = parallel(10, () -> anonymous().post(
                    "/api/assets/ticket/download/" + ticketId, Map.of("access_verifier", file.verifier())));
            assertThat(responses.stream().filter(r -> r.status() == 200)).hasSize(1);
            assertThat(responses.stream().filter(r -> r.status() == 410)).hasSize(9);
        }

        @Test
        void linksIssuedBeforeTheLimitWasReachedCannotBeConfirmedPastIt() {
            Http user = createLoggedInUser();
            int links = MAX_ASSETS_PER_ACCOUNT + 2;
            List<String> keys = new ArrayList<>();
            for (int i = 0; i < links; i++) {
                // All issued while the account still holds no files, so every one is allowed.
                Http.Response presigned = presign(user, 32);
                assertThat(presigned.status()).isEqualTo(200);
                assertThat(Http.put(text(presigned.body(), "uploadUrl"), randomBytes(32), "application/octet-stream"))
                        .isEqualTo(200);
                keys.add(text(presigned.body(), "storageKey"));
            }

            AtomicInteger next = new AtomicInteger();
            List<Http.Response> responses = parallel(links, () -> user.post("/api/assets/confirm-upload",
                    confirmBody(keys.get(next.getAndIncrement()))));

            assertThat(responses.stream().filter(r -> r.status() == 201)).hasSize(MAX_ASSETS_PER_ACCOUNT);
            assertThat(responses.stream().filter(r -> r.status() == 409)).hasSize(2);
            assertThat(user.get("/api/assets/index").body().get("assets")).hasSize(MAX_ASSETS_PER_ACCOUNT);
            // The refused uploads' objects are removed, not left in storage.
            assertThat(keys.stream().filter(key -> objectExists(key)).count()).isEqualTo(MAX_ASSETS_PER_ACCOUNT);
        }
    }
}
