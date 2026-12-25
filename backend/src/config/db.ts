import { PrismaClient } from '@prisma/client';

const databaseClient = new PrismaClient({
    // In a burst, requests wait for each other's row lock longer than Prisma's defaults allow.
    transactionOptions: { maxWait: 10_000, timeout: 15_000 },
});

export default databaseClient;
