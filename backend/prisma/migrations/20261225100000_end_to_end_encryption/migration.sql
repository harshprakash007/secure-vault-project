-- Brings the tables in line with schema.prisma: encrypted file names, the access verifier in
-- place of the PIN, scheduled destruction and limited login-code guesses.
--
-- "IF [NOT] EXISTS" is used throughout because databases made by "prisma db push" can already
-- have some of these changes.
--
-- Files uploaded before this change were encrypted from the PIN alone, in a format the browser
-- no longer reads. They cannot be opened any more and are removed when they turn 24 hours old.

ALTER TABLE "AuthChallenge" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "VaultAsset"
    ADD COLUMN IF NOT EXISTS "encrypted_filename" TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS "filename_iv" TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS "size_bytes" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "crypto_salt" TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS "access_verifier_hash" TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS "burn_after" TIMESTAMP(3),
    DROP COLUMN IF EXISTS "original_filename",
    DROP COLUMN IF EXISTS "pin_hash";
ALTER TABLE "VaultAsset" ALTER COLUMN "crypto_salt" DROP DEFAULT;

CREATE UNIQUE INDEX IF NOT EXISTS "VaultAsset_s3_object_key_key" ON "VaultAsset"("s3_object_key");
CREATE INDEX IF NOT EXISTS "VaultAsset_owner_id_idx" ON "VaultAsset"("owner_id");
CREATE INDEX IF NOT EXISTS "VaultAsset_uploaded_at_idx" ON "VaultAsset"("uploaded_at");
CREATE INDEX IF NOT EXISTS "VaultAsset_burn_after_idx" ON "VaultAsset"("burn_after");
CREATE INDEX IF NOT EXISTS "VaultAsset_failed_attempts_idx" ON "VaultAsset"("failed_attempts");
CREATE INDEX IF NOT EXISTS "AuthChallenge_account_id_idx" ON "AuthChallenge"("account_id");
CREATE INDEX IF NOT EXISTS "AccessTicket_asset_id_idx" ON "AccessTicket"("asset_id");
