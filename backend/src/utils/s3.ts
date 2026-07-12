import { S3Client } from '@aws-sdk/client-s3';

// Ensure you have these variables in your .env
// S3_ENDPOINT=http://localhost:9000
// S3_ACCESS_KEY=minioadmin
// S3_SECRET_KEY=minioadmin
// S3_BUCKET_NAME=vault-assets
// S3_REGION=us-east-1 (or your region)

const s3Client = new S3Client({
    region: process.env.S3_REGION || 'us-east-1',
    endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY || 'minioadmin',
        secretAccessKey: process.env.S3_SECRET_KEY || 'minioadmin',
    },
    // Required for MinIO and some S3-compatible providers
    forcePathStyle: true,
});

export default s3Client;
