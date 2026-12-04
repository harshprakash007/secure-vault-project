package com.securevault.asset;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.JsonNode;
import com.securevault.security.SessionPrincipal;
import com.securevault.web.ApiException;
import com.securevault.web.FaultMessage;
import com.securevault.web.InputRules;
import com.securevault.web.JsonBody;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static com.securevault.asset.AssetService.IV_HEX_LENGTH;
import static com.securevault.asset.AssetService.MAX_FILENAME_HEX_LENGTH;
import static com.securevault.asset.AssetService.MIN_FILENAME_HEX_LENGTH;
import static com.securevault.asset.AssetService.SALT_HEX_LENGTH;
import static com.securevault.asset.AssetService.VERIFIER_HEX_LENGTH;
import static com.securevault.web.JsonBody.text;

/** /api/assets: the HTTP side of AssetService. JSON names and messages match the React frontend. */
@RestController
@RequestMapping("/api/assets")
public class AssetController {

    /** A plain decimal number, as JavaScript's Number() reads one ("32", " 32 ", "3.2e1"). */
    private static final Pattern DECIMAL = Pattern.compile("^[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?$");

    private final AssetService assets;

    public AssetController(AssetService assets) {
        this.assets = assets;
    }

    @GetMapping("/presigned-url")
    @FaultMessage("Failed to generate upload link")
    Map<String, Object> presignedUrl(@AuthenticationPrincipal SessionPrincipal principal,
                                     @RequestParam(name = "size_bytes", required = false) String sizeParam) {
        Long sizeBytes = wholeNumber(sizeParam);
        if (sizeBytes == null || sizeBytes < AssetService.MIN_UPLOAD_BYTES) {
            throw ApiException.badRequest("size_bytes must be the size of the encrypted file in bytes.");
        }
        Map<String, Object> answer = new LinkedHashMap<>();
        switch (assets.startUpload(principal.accountId(), sizeBytes)) {
            case AssetService.UploadPlan.Single single -> {
                answer.put("mode", "single");
                answer.put("uploadUrl", single.uploadUrl());
                answer.put("storageKey", single.storageKey());
            }
            case AssetService.UploadPlan.Multipart multipart -> {
                answer.put("mode", "multipart");
                answer.put("storageKey", multipart.storageKey());
                answer.put("partSize", multipart.partSize());
                answer.put("partCount", multipart.partCount());
            }
        }
        return answer;
    }

    @PostMapping("/upload-parts")
    @FaultMessage("Failed to generate upload links")
    Map<String, Object> uploadParts(@AuthenticationPrincipal SessionPrincipal principal,
                                    @RequestBody(required = false) JsonNode body) {
        JsonNode numbers = JsonBody.field(body, "part_numbers");
        List<Long> partNumbers = new ArrayList<>();
        boolean wellFormed = numbers != null && numbers.isArray();
        if (wellFormed) {
            for (JsonNode n : numbers) {
                // JavaScript's Number.isInteger: 3 and 3.0 are whole numbers, "3" and 3.5 are not.
                if (!n.isNumber() || !n.canConvertToExactIntegral() || !n.canConvertToLong()) {
                    wellFormed = false;
                    break;
                }
                partNumbers.add(n.asLong());
            }
        }
        return Map.of("urls", assets.presignParts(principal.accountId(), text(body, "storage_key"),
                partNumbers, wellFormed));
    }

    @PostMapping("/confirm-upload")
    @FaultMessage("Failed to finalize asset registration")
    ResponseEntity<Map<String, Object>> confirmUpload(@AuthenticationPrincipal SessionPrincipal principal,
                                                      @RequestBody(required = false) JsonNode body) {
        String verifier = text(body, "access_verifier");
        String iv = text(body, "iv");
        String salt = text(body, "salt");
        String encryptedFilename = text(body, "encrypted_filename");
        String filenameIv = text(body, "filename_iv");
        if (!InputRules.isHex(verifier, VERIFIER_HEX_LENGTH)) {
            throw ApiException.badRequest("access_verifier must be 64 hex characters.");
        }
        if (!InputRules.isHex(iv, IV_HEX_LENGTH) || !InputRules.isHex(salt, SALT_HEX_LENGTH)) {
            throw ApiException.badRequest("iv and salt are missing or malformed.");
        }
        // The name arrives already encrypted. The server stores it without being able to read it.
        if (!InputRules.isHexBetween(encryptedFilename, MIN_FILENAME_HEX_LENGTH, MAX_FILENAME_HEX_LENGTH)
                || !InputRules.isHex(filenameIv, IV_HEX_LENGTH)) {
            throw ApiException.badRequest("encrypted_filename and filename_iv are missing or malformed.");
        }
        AssetSummary asset = assets.confirmUpload(principal.accountId(), text(body, "storage_key"), verifier, iv, salt,
                encryptedFilename, filenameIv);
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("status", "Asset secured via E2E encryption.");
        answer.put("asset", asset);
        return ResponseEntity.status(HttpStatus.CREATED).body(answer);
    }

    @GetMapping("/index")
    @FaultMessage("Failed to retrieve asset index")
    Map<String, Object> index(@AuthenticationPrincipal SessionPrincipal principal) {
        return Map.of("assets", assets.listLive(principal.accountId()));
    }

    @DeleteMapping("/{id}")
    @FaultMessage("Internal server error while deleting file")
    Map<String, String> delete(@AuthenticationPrincipal SessionPrincipal principal, @PathVariable String id) {
        if (!InputRules.isUuid(id)) {
            throw ApiException.notFound("File not found or you do not have permission to delete it.");
        }
        assets.delete(principal.accountId(), id);
        return Map.of("status", "File permanently deleted");
    }

    @PostMapping("/download/{id}")
    @FaultMessage("Failed to generate download link.")
    Map<String, Object> download(@AuthenticationPrincipal SessionPrincipal principal, @PathVariable String id,
                                 @RequestBody(required = false) JsonNode body) {
        if (!InputRules.isUuid(id)) {
            throw ApiException.notFound("File not found. It may have already been downloaded and destroyed.");
        }
        return downloadJson(assets.downloadOwned(principal.accountId(), id, text(body, "access_verifier")));
    }

    @PostMapping("/ticket")
    @FaultMessage("Internal provider error during ticket generation.")
    ResponseEntity<Map<String, Object>> createTicket(@AuthenticationPrincipal SessionPrincipal principal,
                                                     @RequestBody(required = false) JsonNode body) {
        String assetId = text(body, "asset_id");
        if (!InputRules.isUuid(assetId)) {
            throw ApiException.notFound("Asset not found or access denied.");
        }

        double hours = 24;
        if (JsonBody.present(body, "valid_hours")) {
            JsonNode value = body.get("valid_hours");
            double requested = value.isNumber() ? value.doubleValue() : Double.NaN;
            if (!Double.isFinite(requested) || requested <= 0 || requested > 24) {
                throw ApiException.badRequest("valid_hours must be a number between 0 and 24.");
            }
            hours = requested;
        }

        String recipient = "Anonymous";
        if (JsonBody.present(body, "recipient_identity")) {
            String value = text(body, "recipient_identity");
            if (value == null || value.length() > 100) {
                throw ApiException.badRequest("recipient_identity must be text of at most 100 characters.");
            }
            recipient = value.strip().isEmpty() ? "Anonymous" : value.strip();
        }

        AccessTicket ticket = assets.createTicket(principal.accountId(), assetId, recipient, hours);
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("status", "Ticket generated");
        answer.put("ticket_id", ticket.getId());
        answer.put("valid_until", ticket.getValidUntil());
        return ResponseEntity.status(HttpStatus.CREATED).body(answer);
    }

    @GetMapping("/ticket/{ticketId}")
    @FaultMessage("Failed to look up the ticket.")
    Map<String, Object> ticketParameters(@PathVariable String ticketId) {
        AssetService.TicketParameters parameters = assets.ticketParameters(ticketId);
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("crypto_salt", parameters.cryptoSalt());
        answer.put("valid_until", parameters.validUntil());
        return answer;
    }

    @PostMapping("/ticket/download/{ticketId}")
    @FaultMessage("Failed to download the asset via ticket.")
    Map<String, Object> downloadWithTicket(@PathVariable String ticketId, @RequestBody(required = false) JsonNode body) {
        return downloadJson(assets.downloadWithTicket(ticketId, text(body, "access_verifier")));
    }

    private static Map<String, Object> downloadJson(AssetService.Download download) {
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("downloadUrl", download.downloadUrl());
        answer.put("crypto_iv", download.cryptoIv());
        answer.put("crypto_salt", download.cryptoSalt());
        answer.put("encrypted_filename", download.encryptedFilename());
        answer.put("filename_iv", download.filenameIv());
        answer.put("size_bytes", download.sizeBytes());
        answer.put("destroyed_at", download.destroyedAt());
        return answer;
    }

    /** The parameter as a whole number, or null if it is missing, not a number, or not whole. */
    static Long wholeNumber(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.strip();
        if (trimmed.isEmpty()) {
            return 0L; // Number("") is 0 in JavaScript
        }
        if (!DECIMAL.matcher(trimmed).matches()) {
            return null;
        }
        try {
            BigDecimal number = new BigDecimal(trimmed);
            return number.stripTrailingZeros().scale() <= 0 ? number.longValueExact() : null;
        } catch (ArithmeticException | NumberFormatException tooBig) {
            return null;
        }
    }
}
