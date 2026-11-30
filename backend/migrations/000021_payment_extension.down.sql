-- Reverts 000021. Deploy the previous backend first. Any granted payment extensions are lost, so
-- the next unpaid sweep applies the normal deadline to those applicants again.

BEGIN;

ALTER TABLE applicants DROP COLUMN IF EXISTS payment_extended_until;

COMMIT;
