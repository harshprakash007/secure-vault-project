-- Addresses are now stored in lower case, so the unique index allows one account per address
-- whatever its letter case. If an old database holds two accounts that differ only in case, one
-- of them gets the address (one already in lower case, otherwise the oldest) and the other is
-- left as it is, to be merged by hand.
UPDATE "Account" a
SET "email_address" = lower(a."email_address")
WHERE a."email_address" <> lower(a."email_address")
  AND NOT EXISTS (
    SELECT 1 FROM "Account" b
    WHERE b."id" <> a."id"
      AND lower(b."email_address") = lower(a."email_address")
      AND (b."email_address" = lower(b."email_address")
        OR (b."registered_at", b."id") < (a."registered_at", a."id"))
  );

-- Email verification tokens are now stored as their SHA-256 (hex), so a leaked database gives no
-- usable links. Hash the stored ones, so links emailed before this change keep working.
UPDATE "Account"
SET "verification_token" = encode(sha256(convert_to("verification_token", 'UTF8')), 'hex')
WHERE "verification_token" IS NOT NULL;
