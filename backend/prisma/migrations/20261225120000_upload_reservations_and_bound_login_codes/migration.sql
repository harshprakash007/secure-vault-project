-- Uploads that were started count towards the account's limits, so they are kept in the database,
-- where one lock covers them and the stored files.
CREATE TABLE "UploadReservation" (
    "id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "upload_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UploadReservation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UploadReservation_storage_key_key" ON "UploadReservation"("storage_key");
CREATE INDEX "UploadReservation_owner_id_idx" ON "UploadReservation"("owner_id");
CREATE INDEX "UploadReservation_expires_at_idx" ON "UploadReservation"("expires_at");
ALTER TABLE "UploadReservation" ADD CONSTRAINT "UploadReservation_owner_id_fkey"
    FOREIGN KEY ("owner_id") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A login code now belongs to the browser that gave the password. Codes sent before this change
-- (they last 5 minutes) have no browser to belong to, so they are dropped.
DELETE FROM "AuthChallenge";
ALTER TABLE "AuthChallenge" ADD COLUMN "browser_hash" TEXT NOT NULL;
CREATE UNIQUE INDEX "AuthChallenge_browser_hash_key" ON "AuthChallenge"("browser_hash");

-- Never filled in by the app.
ALTER TABLE "AccessTicket" DROP COLUMN "recipient_identity";
