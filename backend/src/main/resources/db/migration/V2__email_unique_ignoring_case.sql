-- One account per email address, whatever its letter case. The application already
-- treats Alice@x.com and alice@x.com as the same account; this makes the database
-- refuse a second one even when two sign-ups race.
--
-- A database from before this migration might already hold two such rows (the Express
-- version did not prevent it). Creating the index would then fail and stop the backend
-- from starting, so in that case the index is skipped with a warning: the application
-- still uses the oldest account, and the duplicates must be merged by hand first.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "Account" GROUP BY lower(email_address) HAVING count(*) > 1
    ) THEN
        RAISE WARNING 'Account has email addresses that differ only in case; unique index on lower(email_address) not created';
    ELSE
        CREATE UNIQUE INDEX "Account_email_address_lower_key" ON "Account" (lower(email_address));
    END IF;
END $$;
