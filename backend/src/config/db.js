const { PrismaClient } = require('@prisma/client');
const databaseClient = new PrismaClient();
module.exports = databaseClient;
