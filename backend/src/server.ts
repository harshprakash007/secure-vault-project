import express, { Application } from "express";
import configureSecurityHeaders from "helmet";
import configureCors from "cors";
import parseCookies from "cookie-parser";
import createRateLimiter from "express-rate-limit";
import runtimeConfig from "dotenv";

// These will likely show red underlines until you migrate the route files to .ts
import identityRoutes from "./routes/authRoutes";
import assetRoutes from "./routes/assetRoutes";

runtimeConfig.config();

const vaultService: Application = express();

vaultService.use(configureSecurityHeaders());

// UPDATE: Dynamically allow the production frontend URL alongside local development URLs
const allowedOrigins = process.env.FRONTEND_URL
  ? [process.env.FRONTEND_URL, "http://localhost:5173", "http://127.0.0.1:5173"]
  : ["http://localhost:5173", "http://127.0.0.1:5173"];

vaultService.use(
  configureCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  }),
);

vaultService.use(express.json());
vaultService.use(parseCookies());

const trafficLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 150,
  standardHeaders: true,
  legacyHeaders: false,
  message: { fault: "Request quota exceeded. Await timeout window." },
});

vaultService.use("/api/", trafficLimiter);
vaultService.use("/api/identity", identityRoutes);
vaultService.use("/api/assets", assetRoutes);

// Assert the environment variable as a string and parse it to a number
const SERVICE_PORT: number =
  parseInt(process.env.SERVICE_PORT as string, 10) || 5000;

vaultService.listen(SERVICE_PORT, () => {
  console.info(`[System] Vault service active on network port ${SERVICE_PORT}`);
});
