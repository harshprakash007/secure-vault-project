-- Email verification tokens are now stored as their SHA-256 (hex), so a leaked database
-- gives no usable verification links. Hash the ones already stored, so links that were
-- emailed before this change keep working.
UPDATE "Account"
SET "verification_token" = encode(sha256(convert_to("verification_token", 'UTF8')), 'hex')
WHERE "verification_token" IS NOT NULL;
