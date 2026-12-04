package com.securevault.support;

import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.IntStream;

import com.fasterxml.jackson.databind.JsonNode;

import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.MinIOContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.lifecycle.Startables;
import org.testcontainers.utility.DockerImageName;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.S3Exception;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Base class for tests that run the whole backend over real HTTP against real Postgres,
 * Redis and MinIO in throwaway containers (Testcontainers). The containers start once
 * per test run, and every test class shares one Spring context, so the run stays fast.
 * Settings are the ones the Express tests used (backend/src/__tests__/env.ts).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(IntegrationTest.TestBeans.class)
// Google sign-in off unless a test class turns it on (an inline property here can be
// overridden by a subclass's @TestPropertySource; a @DynamicPropertySource could not be).
@TestPropertySource(properties = {"vault.google.client-id=", "vault.google.client-secret=",
        "vault.backend-url=http://localhost:5000", "vault.rate-limits=false", "vault.sweeper=false"})
public abstract class IntegrationTest {

    public static final String PASSWORD = "CorrectHorse12";
    public static final String BUCKET = "vault-test";
    public static final long MAX_UPLOAD_BYTES = 32L * 1024 * 1024;
    public static final int MAX_ASSETS_PER_ACCOUNT = 5;

    // Data lives in memory (tmpfs): faster, nothing is written to disk, and MinIO cannot
    // refuse uploads because the host's disk is nearly full.
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:15-alpine")
            .withTmpFs(Map.of("/var/lib/postgresql/data", "rw"));
    static final GenericContainer<?> REDIS = new GenericContainer<>("redis:7-alpine").withExposedPorts(6379);
    // MinIO's own images are no longer published on Docker Hub; this is Chainguard's build of
    // the same server, pinned by digest.
    static final MinIOContainer MINIO = new MinIOContainer(DockerImageName
            .parse("cgr.dev/chainguard/minio@sha256:33c0bd052ced5ed23feb802e08c43dc241129ceeccec4182be87fdfb7cccfcf7")
            .asCompatibleSubstituteFor("minio/minio"))
            .withTmpFs(Map.of("/data", "rw"));

    static {
        Startables.deepStart(POSTGRES, REDIS, MINIO).join();
    }

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("vault.storage.endpoint", MINIO::getS3URL);
        registry.add("vault.storage.access-key", MINIO::getUserName);
        registry.add("vault.storage.secret-key", MINIO::getPassword);
        registry.add("vault.storage.bucket", () -> BUCKET);
        registry.add("vault.runtime-env", () -> "test");
        registry.add("vault.signing-key-primary", () -> "test-primary-signing-key-0123456789abcdef");
        registry.add("vault.signing-key-renewal", () -> "test-renewal-signing-key-0123456789abcdef");
        registry.add("vault.frontend-url", () -> "http://localhost:5173");
        registry.add("vault.limits.max-upload-bytes", () -> MAX_UPLOAD_BYTES);
        registry.add("vault.limits.max-account-bytes", () -> 40L * 1024 * 1024);
        registry.add("vault.limits.max-assets-per-account", () -> MAX_ASSETS_PER_ACCOUNT);
        registry.add("vault.limits.renewal-grace-ms", () -> 300);
    }

    @TestConfiguration
    static class TestBeans {
        @Bean
        @Primary
        RecordingMailService recordingMailService() {
            return new RecordingMailService();
        }
    }

    private static final SecureRandom RANDOM = new SecureRandom();
    private static volatile boolean bucketReady;

    @LocalServerPort
    protected int port;
    @Autowired
    protected RecordingMailService mail;
    @Autowired
    protected JdbcTemplate db;
    @Autowired
    protected S3Client s3;

    @BeforeEach
    void ensureBucket() {
        if (!bucketReady) {
            synchronized (IntegrationTest.class) {
                if (!bucketReady) {
                    if (s3.listBuckets().buckets().stream().noneMatch(b -> b.name().equals(BUCKET))) {
                        s3.createBucket(b -> b.bucket(BUCKET));
                    }
                    bucketReady = true;
                }
            }
        }
    }

    protected String base() {
        return "http://localhost:" + port;
    }

    /** A request with no cookies, like supertest's request(app). */
    protected Http anonymous() {
        return Http.anonymous(base());
    }

    protected Http withCookies(String cookieHeader) {
        return Http.withCookies(base(), cookieHeader);
    }

    // ---- accounts ----

    public static String uniqueEmail() {
        return "user-" + UUID.randomUUID() + "@securevault.test";
    }

    /** Signs up, verifies the email, and returns the address. */
    protected String createVerifiedAccount() {
        String email = uniqueEmail();
        Http.Response provision = anonymous().post("/api/identity/provision",
                Map.of("identityClaim", email, "secretKey", PASSWORD));
        assertThat(provision.status()).as("sign-up: %s", provision.text()).isEqualTo(201);
        Http.Response verify = anonymous().get("/api/identity/verify/" + mail.lastVerificationToken(email));
        assertThat(verify.status()).isEqualTo(200);
        return email;
    }

    /** Password step plus emailed-code step. Returns a client holding the session cookies. */
    protected Http login(String email, String password) {
        Http agent = Http.agent(base());
        assertThat(agent.post("/api/identity/initiate", Map.of("identityClaim", email, "secretKey", password)).status())
                .isEqualTo(200);
        Http.Response finalized = agent.post("/api/identity/finalize",
                Map.of("referenceClaim", email, "challengeResponse", mail.lastLoginCode(email)));
        assertThat(finalized.status()).isEqualTo(200);
        return agent;
    }

    protected Http login(String email) {
        return login(email, PASSWORD);
    }

    protected Http createLoggedInUser() {
        return login(createVerifiedAccount());
    }

    // ---- files ----

    public static byte[] randomBytes(int n) {
        byte[] bytes = new byte[n];
        RANDOM.nextBytes(bytes);
        return bytes;
    }

    public static String randomHex(int bytes) {
        return HexFormat.of().formatHex(randomBytes(bytes));
    }

    /** Stands in for what the browser derives from a passphrase: 32 random bytes as hex. */
    public static String randomVerifier() {
        return randomHex(32);
    }

    /** Stands in for a file name the browser encrypted: the server only ever sees hex. */
    public static String randomEncryptedName() {
        return randomHex(40);
    }

    public static Map<String, Object> confirmBody(String storageKey) {
        return confirmBody(storageKey, randomVerifier(), randomEncryptedName());
    }

    public static Map<String, Object> confirmBody(String storageKey, String verifier, String encryptedName) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("storage_key", storageKey);
        body.put("access_verifier", verifier);
        body.put("iv", randomHex(12));
        body.put("salt", randomHex(16));
        body.put("encrypted_filename", encryptedName);
        body.put("filename_iv", randomHex(12));
        return body;
    }

    public record UploadedFile(String id, String storageKey, String verifier, byte[] content, String encryptedName) {
    }

    protected UploadedFile uploadFile(Http user) {
        return uploadFile(user, randomBytes(2048));
    }

    /**
     * Runs the full upload the way the browser does: one PUT for a small file, or part by
     * part for a large one. Then confirms it.
     */
    protected UploadedFile uploadFile(Http user, byte[] content) {
        Http.Response presigned = user.get("/api/assets/presigned-url?size_bytes=" + content.length);
        assertThat(presigned.status()).as("presign: %s", presigned.text()).isEqualTo(200);
        String storageKey = presigned.body().get("storageKey").asText();

        if ("multipart".equals(presigned.body().get("mode").asText())) {
            int partSize = presigned.body().get("partSize").asInt();
            int partCount = presigned.body().get("partCount").asInt();
            List<Integer> numbers = IntStream.rangeClosed(1, partCount).boxed().toList();
            Http.Response links = user.post("/api/assets/upload-parts",
                    Map.of("storage_key", storageKey, "part_numbers", numbers));
            assertThat(links.status()).as("parts: %s", links.text()).isEqualTo(200);
            for (int n : numbers) {
                int from = (n - 1) * partSize;
                int to = Math.min(n * partSize, content.length);
                byte[] part = java.util.Arrays.copyOfRange(content, from, to);
                assertThat(Http.put(links.body().get("urls").get(String.valueOf(n)).asText(), part, null))
                        .as("storage accepted part %d", n).isEqualTo(200);
            }
        } else {
            assertThat(Http.put(presigned.body().get("uploadUrl").asText(), content, "application/octet-stream"))
                    .as("storage accepted the upload").isEqualTo(200);
        }

        Map<String, Object> body = confirmBody(storageKey);
        Http.Response confirmed = user.post("/api/assets/confirm-upload", body);
        assertThat(confirmed.status()).as("confirm: %s", confirmed.text()).isEqualTo(201);
        return new UploadedFile(confirmed.body().get("asset").get("id").asText(), storageKey,
                (String) body.get("access_verifier"), content, (String) body.get("encrypted_filename"));
    }

    protected boolean objectExists(String storageKey) {
        try {
            s3.headObject(b -> b.bucket(BUCKET).key(storageKey));
            return true;
        } catch (NoSuchKeyException missing) {
            return false;
        } catch (S3Exception e) {
            if (e.statusCode() == 404) {
                return false;
            }
            throw e;
        }
    }

    protected Map<String, Object> assetRow(String id) {
        List<Map<String, Object>> rows = db.queryForList("select * from \"VaultAsset\" where id = ?", id);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Time travel for tests. The columns have no time zone and hold UTC, so the value is
     * sent as a UTC LocalDateTime: a java.sql.Timestamp would be shifted by the JVM's zone.
     */
    protected void setTimestamp(String table, String column, String id, Instant value) {
        db.update("update \"" + table + "\" set " + column + " = ? where id = ?",
                LocalDateTime.ofInstant(value, ZoneOffset.UTC), id);
    }

    protected static String text(JsonNode node, String field) {
        return node.path(field).asText(null);
    }

    /** Sends n copies of a request at the same moment and returns every response. */
    protected static <T> List<T> parallel(int n, Callable<T> request) {
        ExecutorService pool = Executors.newFixedThreadPool(n);
        try {
            List<Callable<T>> tasks = new ArrayList<>();
            for (int i = 0; i < n; i++) {
                tasks.add(request);
            }
            List<T> results = new ArrayList<>();
            for (Future<T> future : pool.invokeAll(tasks)) {
                results.add(future.get());
            }
            return results;
        } catch (Exception e) {
            throw new IllegalStateException(e);
        } finally {
            pool.shutdownNow();
        }
    }
}
