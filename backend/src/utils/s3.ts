import { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';

const internalEndpoint = process.env.S3_ENDPOINT || 'http://localhost:9000';

const settings: S3ClientConfig = {
    region: process.env.S3_REGION || 'us-east-1',
    credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY || 'minioadmin',
        secretAccessKey: process.env.S3_SECRET_KEY || 'minioadmin',
    },
    // Required for MinIO and some S3-compatible providers
    forcePathStyle: true,
    // Links must not demand a checksum header that the browser does not send.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
};

const s3Client = new S3Client({
    ...settings,
    endpoint: internalEndpoint,
    // Without these, a storage server that stops answering would hold requests forever.
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 60_000 },
});

/** Signs links for browsers. The host is part of the signature, so it must be the address browsers use. */
export const s3PresignClient = new S3Client({
    ...settings,
    endpoint: process.env.S3_PUBLIC_ENDPOINT || internalEndpoint,
});

export default s3Client;
