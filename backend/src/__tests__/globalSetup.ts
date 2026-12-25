import './env';
import { execFileSync } from 'child_process';
import { BucketAlreadyOwnedByYou, CreateBucketCommand } from '@aws-sdk/client-s3';
import { BUCKET_NAME } from '../config/env';
import s3Client from '../utils/s3';

export default async (): Promise<void> => {
    execFileSync(process.execPath, ['--import', 'tsx', 'src/migrate.ts'], { stdio: ['ignore', 'ignore', 'inherit'] });
    try {
        await s3Client.send(new CreateBucketCommand({ Bucket: BUCKET_NAME }));
    } catch (fault) {
        if (!(fault instanceof BucketAlreadyOwnedByYou)) {
            throw fault;
        }
    }
};
