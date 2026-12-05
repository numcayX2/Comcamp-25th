-- ComCamp 25th - Optional Facebook profile (link + display name) on applicants (/register) and on
-- sponsor inquiries / donations (/sponsor, /admin), so staff can reach people who rarely answer
-- the phone or email. Both are optional: NULL when not given (the backend stores '' as NULL).
-- The backend only ever writes a normalized link (https://www.facebook.com/<username>,
-- /profile.php?id=<digits>, /people/<name>/<digits> or /share/<token>/ - service/facebook.go);
-- the CHECKs below are a backstop for length and the fixed prefix.
-- Staff only: never returned by public endpoints (/applicants, /status), never in any email and
-- never written as a value in audit_logs (field names only).
-- Additive only and safe with the previous backend running (it never selects these columns).
-- Deployed together with 000022 (feat/shirt-size-chart-v2).
-- On an existing volume apply it by hand (docker-entrypoint-initdb.d only runs on an empty one):
--   psql -v ON_ERROR_STOP=1 ... < backend/migrations/000023_facebook_profile.up.sql

BEGIN;

ALTER TABLE applicants
    ADD COLUMN IF NOT EXISTS facebook_url TEXT NULL
        CONSTRAINT applicants_facebook_url_check CHECK (facebook_url IS NULL OR (
            char_length(facebook_url) <= 200 AND facebook_url LIKE 'https://www.facebook.com/_%')),
    ADD COLUMN IF NOT EXISTS facebook_name TEXT NULL
        CONSTRAINT applicants_facebook_name_check CHECK (facebook_name IS NULL OR
            char_length(facebook_name) BETWEEN 1 AND 100);

ALTER TABLE sponsor_inquiries
    ADD COLUMN IF NOT EXISTS facebook_url TEXT NULL
        CONSTRAINT sponsor_inquiries_facebook_url_check CHECK (facebook_url IS NULL OR (
            char_length(facebook_url) <= 200 AND facebook_url LIKE 'https://www.facebook.com/_%')),
    ADD COLUMN IF NOT EXISTS facebook_name TEXT NULL
        CONSTRAINT sponsor_inquiries_facebook_name_check CHECK (facebook_name IS NULL OR
            char_length(facebook_name) BETWEEN 1 AND 100);

ALTER TABLE sponsor_donations
    ADD COLUMN IF NOT EXISTS facebook_url TEXT NULL
        CONSTRAINT sponsor_donations_facebook_url_check CHECK (facebook_url IS NULL OR (
            char_length(facebook_url) <= 200 AND facebook_url LIKE 'https://www.facebook.com/_%')),
    ADD COLUMN IF NOT EXISTS facebook_name TEXT NULL
        CONSTRAINT sponsor_donations_facebook_name_check CHECK (facebook_name IS NULL OR
            char_length(facebook_name) BETWEEN 1 AND 100);

COMMIT;
