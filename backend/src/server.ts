import express, { Application, Request, Response, NextFunction } from "express";
import configureSecurityHeaders from "helmet";
import configureCors from "cors";
import parseCookies from "cookie-parser";
import createRateLimiter from "express-rate-limit";
import RedisStore from "rate-limit-redis";
import runtimeConfig from "dotenv";

import identityRoutes from "./routes/authRoutes";
import assetRoutes from "./routes/assetRoutes";
import redisClient from "./utils/redis";

runtimeConfig.config();

const vaultService: Application = express();

// Trust the Nginx reverse proxy so rate limiting IP tracking works correctly
vaultService.set("trust proxy", 1);

// ──────────────────────────────────────────────
// 1. SECURITY HEADERS (Helmet - Professional Config)
// ──────────────────────────────────────────────
vaultService.use(
  configureSecurityHeaders({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: [
          "'self'",
          process.env.S3_ENDPOINT || "http://localhost:9000",
        ],
        objectSrc: ["'none'"],
        upgradeInsecureRequests:
          process.env.RUNTIME_ENV === "production" ? [] : null,
      },
    },
    // Strict-Transport-Security: tell browsers to always use HTTPS
    hsts: {
      maxAge: 31536000, // 1 year
      includeSubDomains: true,
      preload: true,
    },
    // Prevent clickjacking
    frameguard: { action: "deny" },
    // Prevent MIME-type sniffing
    noSniff: true,
    // Hide X-Powered-By header
    hidePoweredBy: true,
    // Referrer policy
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  })
);

// ──────────────────────────────────────────────
// 2. CORS CONFIGURATION
// ──────────────────────────────────────────────
const allowedOrigins = process.env.FRONTEND_URL
  ? [process.env.FRONTEND_URL, "http://localhost:5173", "http://127.0.0.1:5173"]
  : ["http://localhost:5173", "http://127.0.0.1:5173"];

vaultService.use(
  configureCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  })
);

// ──────────────────────────────────────────────
// 3. BODY PARSING WITH SIZE LIMITS
// ──────────────────────────────────────────────
vaultService.use(express.json({ limit: "1mb" }));
vaultService.use(express.urlencoded({ extended: false, limit: "1mb" }));
vaultService.use(parseCookies());

// ──────────────────────────────────────────────
// 4. RATE LIMITING (Redis-backed, distributed)
// ──────────────────────────────────────────────

// General API rate limiter: 5000 requests per 15 minutes (high concurrency)
const trafficLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { fault: "Request quota exceeded. Await timeout window." },
  store: new RedisStore({
    sendCommand: (...args: string[]) =>
      redisClient.call(args[0], ...args.slice(1)) as any,
  }),
});

// Strict auth rate limiter: 100 attempts per 15 minutes (to avoid Docker NAT lockouts during dev)
const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { fault: "Too many authentication attempts. Please wait 15 minutes." },
  store: new RedisStore({
    prefix: "rl:auth:",
    sendCommand: (...args: string[]) =>
      redisClient.call(args[0], ...args.slice(1)) as any,
  }),
});

// ──────────────────────────────────────────────
// 5. SECURITY AUDIT LOGGING
// ──────────────────────────────────────────────
vaultService.use((req: Request, _res: Response, next: NextFunction) => {
  if (req.path.includes("/identity/") && req.method === "POST") {
    console.log(
      `[Audit] ${new Date().toISOString()} | ${req.method} ${req.path} | IP: ${req.ip}`
    );
  }
  next();
});

// ──────────────────────────────────────────────
// 6. ROUTES
// ──────────────────────────────────────────────
vaultService.use("/api/", trafficLimiter);
vaultService.use("/api/identity/initiate", authLimiter);
vaultService.use("/api/identity/finalize", authLimiter);
vaultService.use("/api/identity/provision", authLimiter);
vaultService.use("/api/identity", identityRoutes);
vaultService.use("/api/assets", assetRoutes);

// Assert the environment variable as a string and parse it to a number
const SERVICE_PORT: number =
  parseInt(process.env.SERVICE_PORT as string, 10) || 5000;

vaultService.listen(SERVICE_PORT, () => {
  console.info(`[System] Vault service active on network port ${SERVICE_PORT}`);
});
