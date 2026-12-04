package com.securevault.asset;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.securevault.config.Limits;
import com.securevault.config.VaultProperties;
import com.securevault.security.Crypto;
import com.securevault.storage.StorageService;
import com.securevault.web.ApiException;
import com.securevault.web.InputRules;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.model.Part;

/**
 * Uploads, listing, deletion, downloads and share tickets.
 *
 * How access works (the server never sees the passphrase or the encryption key):
 * the browser derives two separate values from the passphrase and a random salt:
 *   - an encryption key, which never leaves the browser
 *   - an access verifier, 32 random-looking bytes sent to the server as 64 hex characters
 * The server stores only SHA-256(verifier). Knowing the verifier, or its hash, does not
 * reveal the encryption key.
 */
@Service
public class AssetService {

    private static final Logger log = LoggerFactory.getLogger(AssetService.class);

    /** AES-GCM adds a 16-byte tag, so even an empty file is 16 bytes once encrypted. */
    public static final long MIN_UPLOAD_BYTES = 16;
    public static final int VERIFIER_HEX_LENGTH = 64; // 32 bytes
    public static final int IV_HEX_LENGTH = 24;       // 12 bytes
    public static final int SALT_HEX_LENGTH = 32;     // 16 bytes
    /** An encrypted file name: 1 to 1,024 bytes of name plus the 16-byte tag, as hex. */
    public static final int MIN_FILENAME_HEX_LENGTH = 2 * (1 + 16);
    public static final int MAX_FILENAME_HEX_LENGTH = 2 * (1024 + 16);
    private static final Pattern STORAGE_KEY = Pattern.compile("^[0-9]+-[0-9a-f]{32}\\.enc$");
    private static final Duration MULTIPART_RESERVATION_TTL = Duration.ofHours(6);

    /**
     * Who an upload key was issued to, kept in Redis as upload:{key} until it is confirmed.
     * The JSON is the same as the Express version's, so either backend can read it.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Reservation(String ownerId, long sizeBytes, String uploadId) {
    }

    /** Step 1's answer: either one link for the whole file, or the plan for a multipart upload. */
    public sealed interface UploadPlan {
        record Single(String uploadUrl, String storageKey) implements UploadPlan { }
        record Multipart(String storageKey, long partSize, long partCount) implements UploadPlan { }
    }

    /** A granted download: the link plus what the browser needs to decrypt. */
    public record Download(String downloadUrl, String cryptoIv, String cryptoSalt, String encryptedFilename,
                           String filenameIv, int sizeBytes, Instant destroyedAt) {
    }

    public record TicketParameters(String cryptoSalt, Instant validUntil) {
    }

    private final VaultAssetRepository assets;
    private final AccessTicketRepository tickets;
    private final StorageService storage;
    private final AssetDestroyer destroyer;
    private final DownloadDecision decision;
    private final AssetRegistry registry;
    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final VaultProperties.Limits limits;

    public AssetService(VaultAssetRepository assets, AccessTicketRepository tickets, StorageService storage,
                        AssetDestroyer destroyer, DownloadDecision decision, AssetRegistry registry,
                        StringRedisTemplate redis,
                        ObjectMapper json, VaultProperties properties) {
        this.assets = assets;
        this.tickets = tickets;
        this.storage = storage;
        this.destroyer = destroyer;
        this.decision = decision;
        this.registry = registry;
        this.redis = redis;
        this.json = json;
        this.limits = properties.limits();
    }

    static long partCountFor(long sizeBytes) {
        return (sizeBytes + Limits.UPLOAD_PART_BYTES - 1) / Limits.UPLOAD_PART_BYTES;
    }

    /** The exact size of one part: full parts, then whatever is left for the last one. */
    static long partSizeFor(long sizeBytes, long partNumber) {
        return partNumber < partCountFor(sizeBytes)
                ? Limits.UPLOAD_PART_BYTES
                : sizeBytes - (partNumber - 1) * Limits.UPLOAD_PART_BYTES;
    }

    static long megabytes(long bytes) {
        return bytes / (1024 * 1024);
    }

    static String tooManyFilesMessage(VaultProperties.Limits limits) {
        return "You can store at most " + limits.maxAssetsPerAccount() + " files at a time. Delete one first.";
    }

    static String tooManyBytesMessage(VaultProperties.Limits limits) {
        return "Your account can hold " + megabytes(limits.maxAccountBytes()) + " MB in total. Delete a file first.";
    }

    /** Step 1 of an upload: reserve a storage key and get a link that accepts exactly sizeBytes bytes. */
    public UploadPlan startUpload(String ownerId, long sizeBytes) {
        if (sizeBytes > limits.maxUploadBytes()) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE,
                    "File is too large. The limit is " + megabytes(limits.maxUploadBytes()) + " MB.");
        }
        VaultAssetRepository.Usage usage = assets.usageOf(ownerId);
        // Checked again, under a lock, when the upload is confirmed (AssetRegistry).
        if (usage.files() >= limits.maxAssetsPerAccount()) {
            throw ApiException.conflict(tooManyFilesMessage(limits));
        }
        if (usage.bytes() + sizeBytes > limits.maxAccountBytes()) {
            throw ApiException.conflict(tooManyBytesMessage(limits));
        }

        String storageKey = System.currentTimeMillis() + "-" + Crypto.randomHex(16) + ".enc";

        if (sizeBytes > Limits.UPLOAD_PART_BYTES) {
            // Large file: the browser sends it in parts, encrypting as it goes, so it never
            // holds the whole file in memory. Links for the parts come from presignParts.
            String uploadId = storage.createMultipartUpload(storageKey);
            // A large upload takes longer, so its reservation lives for 6 hours.
            reserve(storageKey, new Reservation(ownerId, sizeBytes, uploadId), MULTIPART_RESERVATION_TTL);
            return new UploadPlan.Multipart(storageKey, Limits.UPLOAD_PART_BYTES, partCountFor(sizeBytes));
        }

        String uploadUrl = storage.presignPut(storageKey, sizeBytes, Limits.UPLOAD_URL_TTL);
        // Remember who this key was issued to, so nobody can confirm someone else's upload.
        reserve(storageKey, new Reservation(ownerId, sizeBytes, null), Limits.UPLOAD_URL_TTL.plusSeconds(300));
        return new UploadPlan.Single(uploadUrl, storageKey);
    }

    /** For a large upload: links for the requested parts, each signed for that part's exact size. */
    public Map<Long, String> presignParts(String ownerId, String storageKey, List<Long> partNumbers,
                                          boolean partNumbersWellFormed) {
        Reservation reservation = findReservation(storageKey, ownerId,
                "Upload expired or unknown. Please upload again.");
        if (reservation.uploadId() == null) {
            throw ApiException.badRequest("This upload is not a multipart upload.");
        }
        long partCount = partCountFor(reservation.sizeBytes());
        boolean valid = partNumbersWellFormed && !partNumbers.isEmpty() && partNumbers.size() <= 100
                && partNumbers.stream().allMatch(n -> n >= 1 && n <= partCount);
        if (!valid) {
            throw ApiException.badRequest("part_numbers must be 1 to 100 whole numbers between 1 and " + partCount + ".");
        }
        Map<Long, String> urls = new LinkedHashMap<>();
        for (long partNumber : partNumbers) {
            urls.put(partNumber, storage.presignUploadPart(storageKey, reservation.uploadId(), (int) partNumber,
                    partSizeFor(reservation.sizeBytes(), partNumber), Limits.UPLOAD_URL_TTL));
        }
        return urls;
    }

    /**
     * Step 2 of an upload: after the browser has sent the encrypted file to storage, register it.
     * The hex values have already been checked by the controller.
     */
    public AssetSummary confirmUpload(String ownerId, String storageKey, String verifier, String iv, String salt,
                                      String encryptedFilename, String filenameIv) {
        // Claim the reservation exactly once, and only for the account it was issued to.
        String expired = "Upload link expired or already used. Please upload again.";
        Reservation reservation = findReservation(storageKey, ownerId, expired);
        if (!Boolean.TRUE.equals(redis.delete("upload:" + storageKey))) {
            throw ApiException.badRequest(expired);
        }

        if (reservation.uploadId() != null && !completeMultipart(storageKey, reservation)) {
            throw ApiException.badRequest(
                    "Some parts of the file are missing or have the wrong size. Please upload again.");
        }

        // Trust storage, not the client, for whether the file is there and how big it is.
        long storedSize = storage.sizeOf(storageKey).orElseThrow(() -> ApiException.badRequest(
                "The encrypted file was not found in storage. Please upload again."));
        if (storedSize != reservation.sizeBytes() || storedSize > limits.maxUploadBytes()) {
            deleteQuietly(storageKey);
            throw ApiException.badRequest("Stored file size does not match the upload request.");
        }

        VaultAsset asset = new VaultAsset(ownerId, encryptedFilename.toLowerCase(Locale.ROOT),
                filenameIv.toLowerCase(Locale.ROOT), storageKey, Math.toIntExact(storedSize),
                iv.toLowerCase(Locale.ROOT), salt.toLowerCase(Locale.ROOT),
                Crypto.sha256Hex(verifier.toLowerCase(Locale.ROOT)));
        try {
            return AssetSummary.of(registry.register(asset, ownerId));
        } catch (ApiException overLimit) {
            deleteQuietly(storageKey); // the reservation is used up, so nobody could confirm this object later
            throw overLimit;
        }
    }

    public List<AssetSummary> listLive(String ownerId) {
        return assets.listLive(ownerId, Limits.MAX_FAILED_ATTEMPTS, Instant.now().minus(Limits.FILE_LIFETIME));
    }

    public void delete(String ownerId, String assetId) {
        VaultAsset asset = assets.findByIdAndOwnerId(assetId, ownerId).orElseThrow(() ->
                ApiException.notFound("File not found or you do not have permission to delete it."));
        if (!destroyer.destroy(asset)) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "Storage is unavailable. The file will be removed shortly.");
        }
    }

    /** Owner download. Only the owner can attempt it, so nobody else can burn the file. */
    public Download downloadOwned(String ownerId, String assetId, String verifier) {
        VaultAsset asset = assets.findByIdAndOwnerId(assetId, ownerId).orElseThrow(() ->
                ApiException.notFound("File not found. It may have already been downloaded and destroyed."));
        return grantDownload(asset.getId(), verifier);
    }

    /** Public download through a share ticket. */
    public Download downloadWithTicket(String ticketId, String verifier) {
        AccessTicket ticket = findLiveTicket(ticketId);
        return grantDownload(ticket.getAssetId(), verifier);
    }

    /**
     * Public. Gives a ticket holder the salt, which the browser needs to turn the
     * passphrase into the verifier and the key. A salt is not a secret.
     */
    public TicketParameters ticketParameters(String ticketId) {
        AccessTicket ticket = findLiveTicket(ticketId);
        VaultAsset asset = assets.findById(ticket.getAssetId()).orElseThrow(AssetService::ticketNotFound);
        return new TicketParameters(asset.getCryptoSalt(), ticket.getValidUntil());
    }

    public AccessTicket createTicket(String ownerId, String assetId, String recipient, double hours) {
        VaultAsset asset = assets.findByIdAndOwnerId(assetId, ownerId)
                .orElseThrow(() -> ApiException.notFound("Asset not found or access denied."));
        if (tickets.countByAssetId(asset.getId()) >= Limits.MAX_TICKETS_PER_ASSET) {
            throw ApiException.conflict("A file can have at most " + Limits.MAX_TICKETS_PER_ASSET + " share links.");
        }
        // A ticket can never outlive the file it points to.
        long fileExpiry = asset.getUploadedAt().plus(Limits.FILE_LIFETIME).toEpochMilli();
        long requested = System.currentTimeMillis() + (long) (hours * 60 * 60 * 1000);
        Instant validUntil = Instant.ofEpochMilli(Math.min(requested, fileExpiry));
        return tickets.save(new AccessTicket(asset.getId(), recipient, validUntil));
    }

    /**
     * Checks a verifier against a file and, if it is right, hands out a one-time download
     * link. The check itself runs in DownloadDecision, under the row lock; destroying and
     * presigning happen here, after the lock is released.
     */
    private Download grantDownload(String assetId, String verifier) {
        if (!InputRules.isHex(verifier, VERIFIER_HEX_LENGTH)) {
            throw ApiException.badRequest("access_verifier must be 64 hex characters.");
        }
        String verifierHash = Crypto.sha256Hex(verifier.toLowerCase(Locale.ROOT));
        DownloadDecision.Outcome outcome = decision.decide(assetId, verifierHash);
        return switch (outcome) {
            case DownloadDecision.Outcome.Missing m ->
                    throw ApiException.notFound("File not found. It may have already been downloaded and destroyed.");
            case DownloadDecision.Outcome.Expired e -> {
                destroyer.destroy(e.asset());
                throw new ApiException(HttpStatus.GONE,
                        "Security Policy: File exceeded the 24-hour lifespan and has been permanently purged.");
            }
            case DownloadDecision.Outcome.AlreadyDownloaded a ->
                    throw new ApiException(HttpStatus.GONE, "This file has already been downloaded and is being destroyed.");
            case DownloadDecision.Outcome.Locked l -> {
                destroyer.destroy(l.asset());
                throw ApiException.forbidden("Security lockout. File destroyed due to too many failed attempts.");
            }
            case DownloadDecision.Outcome.Wrong w -> {
                if (w.attemptsLeft() <= 0) {
                    destroyer.destroy(w.asset());
                    throw ApiException.forbidden("Too many incorrect attempts. The file has been permanently destroyed.");
                }
                throw ApiException.unauthorized("Incorrect passphrase. You have " + w.attemptsLeft() + " attempts left.");
            }
            case DownloadDecision.Outcome.Granted g -> {
                VaultAsset asset = g.asset();
                String url = storage.presignGet(asset.getS3ObjectKey(), Limits.BURN_DELAY);
                yield new Download(url, asset.getCryptoIv(), asset.getCryptoSalt(), asset.getEncryptedFilename(),
                        asset.getFilenameIv(), asset.getSizeBytes(), g.burnAfter());
            }
        };
    }

    private AccessTicket findLiveTicket(String ticketId) {
        if (!InputRules.isUuid(ticketId)) {
            throw ticketNotFound();
        }
        AccessTicket ticket = tickets.findById(ticketId).orElseThrow(AssetService::ticketNotFound);
        if (Instant.now().isAfter(ticket.getValidUntil())) {
            tickets.deleteByIdReturningCount(ticket.getId());
            throw ticketNotFound();
        }
        return ticket;
    }

    private static ApiException ticketNotFound() {
        return ApiException.notFound("Ticket not found, expired, or already used.");
    }

    private void reserve(String storageKey, Reservation reservation, Duration ttl) {
        try {
            redis.opsForValue().set("upload:" + storageKey, json.writeValueAsString(reservation), ttl);
        } catch (JsonProcessingException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** Reads an upload reservation and checks it belongs to this account. */
    private Reservation findReservation(String storageKey, String ownerId, String missingMessage) {
        if (storageKey == null || !STORAGE_KEY.matcher(storageKey).matches()) {
            throw ApiException.badRequest(missingMessage);
        }
        String raw = redis.opsForValue().get("upload:" + storageKey);
        if (raw == null) {
            throw ApiException.badRequest(missingMessage);
        }
        Reservation reservation;
        try {
            reservation = json.readValue(raw, Reservation.class);
        } catch (JsonProcessingException corrupt) {
            throw new IllegalStateException("Unreadable upload reservation", corrupt);
        }
        if (!ownerId.equals(reservation.ownerId())) {
            throw ApiException.forbidden("This upload belongs to another account.");
        }
        return reservation;
    }

    /**
     * Joins the uploaded parts into one object, after checking that every part is there
     * with exactly the expected size. The part list comes from storage, not from the
     * client. Returns false (and cancels the upload) if anything is wrong.
     */
    private boolean completeMultipart(String storageKey, Reservation reservation) {
        List<Part> parts = storage.listParts(storageKey, reservation.uploadId());
        long expectedCount = partCountFor(reservation.sizeBytes());
        boolean complete = parts.size() == expectedCount;
        for (int i = 0; complete && i < parts.size(); i++) {
            Part part = parts.get(i);
            complete = part.partNumber() == i + 1
                    && part.size() != null && part.size() == partSizeFor(reservation.sizeBytes(), part.partNumber());
        }
        if (!complete) {
            try {
                storage.abortMultipartUpload(storageKey, reservation.uploadId());
            } catch (RuntimeException e) {
                log.error("Could not abort multipart upload {}", storageKey, e);
            }
            return false;
        }
        storage.completeMultipartUpload(storageKey, reservation.uploadId(), parts);
        return true;
    }

    private void deleteQuietly(String storageKey) {
        try {
            storage.delete(storageKey);
        } catch (RuntimeException e) {
            log.error("Could not delete object {}", storageKey, e);
        }
    }
}
