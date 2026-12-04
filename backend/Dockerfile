# syntax=docker/dockerfile:1
# ─────────────────────────────────────────────────
# Stage 1: build the jar with Maven (tests run in CI, not here)
# ─────────────────────────────────────────────────
FROM maven:3.9-eclipse-temurin-21 AS builder
WORKDIR /app

# Dependencies first: this layer is reused until pom.xml changes.
COPY pom.xml ./
RUN --mount=type=cache,target=/root/.m2 mvn -B -q dependency:go-offline

COPY src ./src
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -DskipTests package \
    && java -Djarmode=tools -jar target/vault-service.jar extract --layers --launcher --destination target/extracted

# ─────────────────────────────────────────────────
# Stage 2: run on a JRE only (no compiler, no Maven)
# ─────────────────────────────────────────────────
FROM eclipse-temurin:21-jre-alpine

# Run as a non-root user.
RUN addgroup -S vault && adduser -S vault -G vault
WORKDIR /app

# Layers from least to most often changed, so a code change rebuilds only the last one.
COPY --from=builder /app/target/extracted/dependencies/ ./
COPY --from=builder /app/target/extracted/spring-boot-loader/ ./
COPY --from=builder /app/target/extracted/snapshot-dependencies/ ./
COPY --from=builder /app/target/extracted/application/ ./

USER vault

# Memory, sized so the whole process stays under a 512 MB host's limit (measured with
# the browser test running against a container capped at 512 MB):
#   heap        40% of the container's limit (about 205 MB on 512 MB); Argon2's 64 MiB
#               per hash comes from here, at most MAX_CONCURRENT_HASHES (1) at once
#   metaspace   capped at 128 MB (Spring, Hibernate and the AWS SDK need about 110)
#   code cache  capped at 48 MB; stacks 512 KB per thread, at most 50 request threads
# The rest of the limit is left for what the JVM cannot cap (GC data, native buffers).
# Crash fast on OutOfMemoryError so the platform restarts the process instead of
# leaving it half-working. On a bigger host, raise MAX_CONCURRENT_HASHES.
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=40 -XX:MaxMetaspaceSize=128m -XX:ReservedCodeCacheSize=48m -Xss512k -XX:+ExitOnOutOfMemoryError"

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD wget -qO- "http://localhost:${SERVICE_PORT:-5000}/api/health" >/dev/null || exit 1

# exec form: Java is PID 1 and receives SIGTERM directly, so graceful shutdown runs.
ENTRYPOINT ["java", "org.springframework.boot.loader.launch.JarLauncher"]
