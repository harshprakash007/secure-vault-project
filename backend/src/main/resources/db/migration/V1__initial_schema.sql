-- The schema as the Express/Prisma version left it, generated with
--   npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
-- An existing database made by "prisma db push" already has these tables: Flyway
-- baselines it at version 1 (spring.flyway.baseline-on-migrate) and skips this file.
-- From now on, every schema change is a new V2__..., V3__... file. Never edit this one.

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "email_address" TEXT NOT NULL,
    "credential_hash" TEXT NOT NULL,
    "is_verified" BOOLEAN NOT NULL DEFAULT false,
    "verification_token" TEXT,
    "token_expires_at" TIMESTAMP(3),
    "auth_provider" TEXT NOT NULL DEFAULT 'local',
    "provider_id" TEXT,
    "registered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthChallenge" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "challenge_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AuthChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaultAsset" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "encrypted_filename" TEXT NOT NULL DEFAULT '',
    "filename_iv" TEXT NOT NULL DEFAULT '',
    "s3_object_key" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL DEFAULT 0,
    "crypto_iv" TEXT NOT NULL,
    "crypto_salt" TEXT NOT NULL,
    "access_verifier_hash" TEXT NOT NULL DEFAULT '',
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "burn_after" TIMESTAMP(3),
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VaultAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessTicket" (
    "id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "recipient_identity" TEXT NOT NULL,
    "valid_until" TIMESTAMP(3) NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_email_address_key" ON "Account"("email_address");

-- CreateIndex
CREATE UNIQUE INDEX "Account_verification_token_key" ON "Account"("verification_token");

-- CreateIndex
CREATE UNIQUE INDEX "Account_provider_id_key" ON "Account"("provider_id");

-- CreateIndex
CREATE INDEX "AuthChallenge_account_id_idx" ON "AuthChallenge"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "VaultAsset_s3_object_key_key" ON "VaultAsset"("s3_object_key");

-- CreateIndex
CREATE INDEX "VaultAsset_owner_id_idx" ON "VaultAsset"("owner_id");

-- CreateIndex
CREATE INDEX "AccessTicket_asset_id_idx" ON "AccessTicket"("asset_id");

-- AddForeignKey
ALTER TABLE "AuthChallenge" ADD CONSTRAINT "AuthChallenge_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaultAsset" ADD CONSTRAINT "VaultAsset_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessTicket" ADD CONSTRAINT "AccessTicket_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "VaultAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

