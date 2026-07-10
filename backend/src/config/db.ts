import { PrismaClient } from '@prisma/client';

// Define a type for the Node global object to include our databaseClient
const globalForPrisma = global as unknown as { databaseClient: PrismaClient };

// Instantiate Prisma, or reuse the existing instance if it exists on the global object
const databaseClient = globalForPrisma.databaseClient || new PrismaClient();

// In development, save the instance to the global object so hot-reloads don't spawn new connections
if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.databaseClient = databaseClient;
}

export default databaseClient;
