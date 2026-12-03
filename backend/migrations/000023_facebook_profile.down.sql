-- Reverts 000023. Deploy the previous backend first (the current one selects these columns).
-- Drops the stored Facebook profiles of applicants, sponsor inquiries and donations for good.

BEGIN;

ALTER TABLE applicants
    DROP COLUMN IF EXISTS facebook_url,
    DROP COLUMN IF EXISTS facebook_name;

ALTER TABLE sponsor_inquiries
    DROP COLUMN IF EXISTS facebook_url,
    DROP COLUMN IF EXISTS facebook_name;

ALTER TABLE sponsor_donations
    DROP COLUMN IF EXISTS facebook_url,
    DROP COLUMN IF EXISTS facebook_name;

COMMIT;
