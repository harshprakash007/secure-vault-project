# ─────────────────────────────────────────────────
# Stage 1: Build (compile TypeScript + generate Prisma client)
# ─────────────────────────────────────────────────
FROM node:20-slim AS builder

# Prisma requires OpenSSL to generate the client
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies (cached layer — only re-runs when package files change)
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci --ignore-scripts
RUN npx prisma generate

# Copy source code and compile TypeScript to JavaScript
COPY . .
RUN npm run build

# ─────────────────────────────────────────────────
# Stage 2: Production (minimal image, no devDependencies)
# ─────────────────────────────────────────────────
FROM node:20-slim

RUN apt-get update -y && apt-get install -y openssl dumb-init && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy only what's needed for production
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/package*.json ./

# Install production-only dependencies (no devDependencies)
RUN npm ci --omit=dev --ignore-scripts
RUN npx prisma generate

# Run as non-root user for security
USER node

# Health check endpoint (optional but recommended for orchestrators)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://localhost:5000/api/', (r) => { process.exit(r.statusCode === 404 ? 0 : 1); }).on('error', () => process.exit(1))"

EXPOSE 5000

# Use dumb-init to properly handle PID 1 and signal forwarding
CMD ["dumb-init", "node", "dist/server.js"]
