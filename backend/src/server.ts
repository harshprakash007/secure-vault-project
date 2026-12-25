import "dotenv/config"; // first, so every module below sees the settings

import { assertRequiredEnv } from "./config/env";
import { createApp } from "./app";
import databaseClient from "./config/db";
import { startSweeper } from "./services/assetService";
import redisClient from "./utils/redis";

assertRequiredEnv();

const port = Number(process.env.SERVICE_PORT) || 5000;

const server = createApp().listen(port, () => {
  console.info(`[System] Vault service active on network port ${port}`);
});

const stopSweeper = startSweeper();

const shutDown = (signal: string): void => {
  console.info(`[System] ${signal} received, shutting down.`);
  stopSweeper();
  setTimeout(() => process.exit(1), 10_000).unref(); // do not hang on a stuck connection
  server.close(() => {
    redisClient.disconnect();
    void databaseClient.$disconnect().then(() => process.exit(0));
  });
  server.closeIdleConnections();
};
process.once("SIGTERM", () => shutDown("SIGTERM"));
process.once("SIGINT", () => shutDown("SIGINT"));
