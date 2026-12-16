-- Reverts 000027. Deploy the previous backend first (the current one selects these columns).

BEGIN;

ALTER TABLE settings
    DROP COLUMN IF EXISTS home_hero_mode,
    DROP COLUMN IF EXISTS camp_start_at;

COMMIT;
