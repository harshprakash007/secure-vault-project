# backend/Dockerfile
FROM node:20-slim AS builder

# Prisma requires OpenSSL to generate the client
RUN apt-get update -y && apt-get install -y openssl

WORKDIR /app

# Install dependencies
COPY package*.json ./
COPY prisma ./prisma/
RUN npm ci

# Copy source code and build
COPY . .
RUN npx prisma generate
RUN npm run build

# Production Environment
FROM node:20-slim
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Copy compiled output
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma

# Create the physical storage directories
RUN mkdir -p /app/uploads /app/temp
RUN chown -R node:node /app/uploads /app/temp

USER node
EXPOSE 5000
CMD ["npm", "start"]
