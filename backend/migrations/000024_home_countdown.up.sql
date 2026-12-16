-- ComCamp 25th - Homepage mode and camp start time, adjustable by staff in /admin.
-- Additive only and safe with the previous backend running (it never selects these columns).
-- The homepage keeps the Hero after this runs; staff turn the countdown on in /admin.
-- On an existing volume apply it by hand before deploying the new backend
-- (docker-entrypoint-initdb.d only runs on an empty one):
--   psql -v ON_ERROR_STOP=1 ... < backend/migrations/000024_home_countdown.up.sql

BEGIN;

ALTER TABLE settings
    ADD COLUMN IF NOT EXISTS home_hero_mode VARCHAR(16) NOT NULL DEFAULT 'hero'
        CONSTRAINT settings_home_hero_mode_check CHECK (home_hero_mode IN ('hero', 'countdown')),
    ADD COLUMN IF NOT EXISTS camp_start_at TIMESTAMPTZ NOT NULL DEFAULT '2027-02-05 08:00:00+07';

COMMIT;
