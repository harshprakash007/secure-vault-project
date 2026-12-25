import express, { Application, NextFunction, Request, Response } from "express";
import configureSecurityHeaders from "helmet";
import configureCors from "cors";
import parseCookies from "cookie-parser";
import createRateLimiter from "express-rate-limit";
import RedisStore, { RedisReply } from "rate-limit-redis";

import { frontendUrl, isProduction } from "./config/env";
import identityRoutes from "./routes/authRoutes";
import assetRoutes from "./routes/assetRoutes";
import redisClient from "./utils/redis";
import { constantTimeEqualHex, sha256Hex } from "./utils/tokenUtils";

interface AppOptions {
  rateLimits?: boolean;
}

export const createApp = ({ rateLimits = true }: AppOptions = {}): Application => {
  const vaultService: Application = express();

  // How many proxies add to X-Forwarded-For. Trusting more would let a client pick its own address.
  const proxyHops = Number(process.env.TRUSTED_PROXY_HOPS ?? 1);
  vaultService.set("trust proxy", Number.isInteger(proxyHops) && proxyHops >= 0 ? proxyHops : 1);

  vaultService.use(
    configureSecurityHeaders({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      hsts: { maxAge: 31536000, includeSubDomains: true },
      frameguard: { action: "deny" },
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    })
  );

  const devOrigins = isProduction() ? [] : ["http://localhost:5173", "http://127.0.0.1:5173"];
  vaultService.use(
    configureCors({
      origin: [frontendUrl(), ...devOrigins],
      credentials: true,
      methods: ["GET", "POST", "DELETE", "OPTIONS"],
    })
  );

  // Before the rate limiter, so it works while Redis is down.
  vaultService.get("/api/health", (_req: Request, res: Response) => {
    res.status(200).json({ status: "ok" });
  });

  // Refuses requests that went around the proxy, since those could forge X-Forwarded-For.
  const proxySecret = process.env.PROXY_SECRET;
  if (proxySecret) {
    vaultService.use((req: Request, res: Response, next: NextFunction) => {
      if (constantTimeEqualHex(sha256Hex(req.get("x-proxy-secret") ?? ""), sha256Hex(proxySecret))) {
        return next();
      }
      res.status(403).json({ fault: "Not reachable directly." });
    });
  }

  if (rateLimits) {
    const limiter = (prefix: string, limit: number, message: string) =>
      createRateLimiter({
        windowMs: 15 * 60 * 1000,
        limit,
        standardHeaders: true,
        legacyHeaders: false,
        message: { fault: message },
        store: new RedisStore({
          prefix,
          sendCommand: (command: string, ...args: string[]) =>
            redisClient.call(command, ...args) as Promise<RedisReply>,
        }),
      });

    const authLimit = Number(process.env.AUTH_RATE_LIMIT) || 30;
    const authLimiter = limiter("rl:auth:", authLimit, "Too many authentication attempts. Please wait 15 minutes.");
    const downloadLimiter = limiter("rl:download:", 60, "Too many download attempts. Please wait 15 minutes.");

    vaultService.use("/api/", limiter("rl:api:", 5000, "Request quota exceeded. Await timeout window."));
    for (const path of ["initiate", "finalize", "provision", "verify-email", "forgot-password", "reset-password", "google"]) {
      vaultService.use(`/api/identity/${path}`, authLimiter);
    }
    vaultService.use("/api/assets/download", downloadLimiter);
    vaultService.use("/api/assets/ticket/download", downloadLimiter);
  }

  vaultService.use(express.json({ limit: "100kb" }));
  vaultService.use(parseCookies());

  vaultService.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.path.includes("/identity/") && req.method === "POST" && process.env.RUNTIME_ENV !== "test") {
      console.log(`[Audit] ${new Date().toISOString()} | ${req.method} ${req.path} | IP: ${req.ip}`);
    }
    next();
  });

  vaultService.use("/api/identity", identityRoutes);
  vaultService.use("/api/assets", assetRoutes);
  vaultService.use((_req: Request, res: Response) => {
    res.status(404).json({ fault: "Not found." });
  });

  // Malformed JSON and oversized bodies end up here.
  vaultService.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }
    const reported = (err as { status?: unknown } | null)?.status;
    const status = typeof reported === "number" && reported >= 400 && reported < 500 ? reported : 500;
    if (status === 500) {
      console.error("Unhandled error:", err);
    }
    const faults: Record<number, string> = {
      413: "Request body too large.",
      500: "Internal server error.",
    };
    res.status(status).json({ fault: faults[status] ?? "Malformed request." });
  });

  return vaultService;
};
