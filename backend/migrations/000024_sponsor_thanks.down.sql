-- Reverts 000024_sponsor_thanks.

BEGIN;

DROP TABLE IF EXISTS sponsor_thanks;

COMMIT;
