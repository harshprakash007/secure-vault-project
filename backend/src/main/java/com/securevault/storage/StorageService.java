package com.securevault.storage;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import com.securevault.config.VaultProperties;

import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.AbortMultipartUploadRequest;
import software.amazon.awssdk.services.s3.model.CompleteMultipartUploadRequest;
import software.amazon.awssdk.services.s3.model.CompletedMultipartUpload;
import software.amazon.awssdk.services.s3.model.CompletedPart;
import software.amazon.awssdk.services.s3.model.CreateMultipartUploadRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.ListMultipartUploadsRequest;
import software.amazon.awssdk.services.s3.model.ListMultipartUploadsResponse;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.ListPartsRequest;
import software.amazon.awssdk.services.s3.model.ListPartsResponse;
import software.amazon.awssdk.services.s3.model.MultipartUpload;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.Part;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.model.S3Object;
import software.amazon.awssdk.services.s3.model.UploadPartRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;

/** Every call Secure Vault makes to object storage, in one place. Files never pass through the backend. */
@Service
public class StorageService {

    private final S3Client s3;
    private final S3Presigner presigner;
    private final String bucket;

    public StorageService(S3Client s3, S3Presigner presigner, VaultProperties properties) {
        this.s3 = s3;
        this.presigner = presigner;
        this.bucket = properties.storage().bucket();
    }

    /**
     * A link a browser can PUT exactly sizeBytes bytes to. Content-Length is part of the
     * signature, so storage refuses a body of any other size.
     */
    public String presignPut(String key, long sizeBytes, Duration ttl) {
        PutObjectRequest put = PutObjectRequest.builder()
                .bucket(bucket).key(key)
                .contentType("application/octet-stream")
                .contentLength(sizeBytes)
                .build();
        return presigner.presignPutObject(r -> r.signatureDuration(ttl).putObjectRequest(put)).url().toString();
    }

    public String createMultipartUpload(String key) {
        return s3.createMultipartUpload(CreateMultipartUploadRequest.builder()
                .bucket(bucket).key(key).contentType("application/octet-stream").build()).uploadId();
    }

    /** A link for one part of a multipart upload, signed for that part's exact size. */
    public String presignUploadPart(String key, String uploadId, int partNumber, long partSize, Duration ttl) {
        UploadPartRequest part = UploadPartRequest.builder()
                .bucket(bucket).key(key).uploadId(uploadId).partNumber(partNumber).contentLength(partSize)
                .build();
        return presigner.presignUploadPart(r -> r.signatureDuration(ttl).uploadPartRequest(part)).url().toString();
    }

    /** Every part storage has received for this upload, in part-number order. */
    public List<Part> listParts(String key, String uploadId) {
        List<Part> parts = new ArrayList<>();
        Integer marker = null;
        while (true) {
            ListPartsRequest.Builder request = ListPartsRequest.builder().bucket(bucket).key(key).uploadId(uploadId);
            if (marker != null) {
                request.partNumberMarker(marker);
            }
            ListPartsResponse page = s3.listParts(request.build());
            parts.addAll(page.parts());
            if (!Boolean.TRUE.equals(page.isTruncated())) {
                return parts;
            }
            marker = page.nextPartNumberMarker();
        }
    }

    public void completeMultipartUpload(String key, String uploadId, List<Part> parts) {
        List<CompletedPart> completed = parts.stream()
                .map(p -> CompletedPart.builder().partNumber(p.partNumber()).eTag(p.eTag()).build())
                .toList();
        s3.completeMultipartUpload(CompleteMultipartUploadRequest.builder()
                .bucket(bucket).key(key).uploadId(uploadId)
                .multipartUpload(CompletedMultipartUpload.builder().parts(completed).build())
                .build());
    }

    public void abortMultipartUpload(String key, String uploadId) {
        s3.abortMultipartUpload(AbortMultipartUploadRequest.builder().bucket(bucket).key(key).uploadId(uploadId).build());
    }

    /** The stored object's size, or empty if it is not there. */
    public Optional<Long> sizeOf(String key) {
        try {
            return Optional.of(s3.headObject(HeadObjectRequest.builder().bucket(bucket).key(key).build()).contentLength());
        } catch (NoSuchKeyException missing) {
            return Optional.empty();
        } catch (S3Exception e) {
            if (e.statusCode() == 404) {
                return Optional.empty();
            }
            throw e;
        }
    }

    public void delete(String key) {
        s3.deleteObject(DeleteObjectRequest.builder().bucket(bucket).key(key).build());
    }

    /**
     * A one-time download link. The browser names the saved file itself, so no
     * user-controlled text goes into a response header.
     */
    public String presignGet(String key, Duration ttl) {
        GetObjectRequest get = GetObjectRequest.builder()
                .bucket(bucket).key(key)
                .responseContentDisposition("attachment")
                .responseContentType("application/octet-stream")
                .build();
        return presigner.presignGetObject(r -> r.signatureDuration(ttl).getObjectRequest(get)).url().toString();
    }

    /** One page of stored objects. Pass the returned token back to get the next page. */
    public ListObjectsV2Response listObjects(String continuationToken) {
        return s3.listObjectsV2(ListObjectsV2Request.builder().bucket(bucket).continuationToken(continuationToken).build());
    }

    public ListMultipartUploadsResponse listMultipartUploads(String keyMarker, String uploadIdMarker) {
        return s3.listMultipartUploads(ListMultipartUploadsRequest.builder()
                .bucket(bucket).keyMarker(keyMarker).uploadIdMarker(uploadIdMarker).build());
    }

    public static boolean hasKey(S3Object object) {
        return object.key() != null && object.lastModified() != null;
    }

    public static boolean isComplete(MultipartUpload upload) {
        return upload.key() != null && upload.uploadId() != null && upload.initiated() != null;
    }
}
