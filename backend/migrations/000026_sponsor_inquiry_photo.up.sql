-- ComCamp 25th - Optional profile picture / logo on a public sponsor inquiry (money and goods
-- alike). When a picture is attached the sponsor must consent to its use in the camp's thank-you
-- images and social posts. The file lives in UPLOAD_DIR/sponsor-docs (never public, streamed to
-- staff only through GET /api/admin/sponsor-inquiries/{id}/photo); this row keeps its relative
-- path and metadata. All four file columns are NULL together (no picture) or set together, and a
-- stored path always has consent (photo_consent = true).
-- The picture must be square (|w-h| <= 1 px, side 200-2048 px): that rule lives in Go because the
-- dimensions are read from the image header, not stored here.
-- Additive only and safe with the previous backend running (it never selects these columns).
-- On an existing volume apply it by hand (docker-entrypoint-initdb.d only runs on an empty one):
--   psql -v ON_ERROR_STOP=1 ... < backend/migrations/000026_sponsor_inquiry_photo.up.sql

BEGIN;

ALTER TABLE sponsor_inquiries
    ADD COLUMN IF NOT EXISTS photo_path VARCHAR(255) NULL,
    ADD COLUMN IF NOT EXISTS photo_mime VARCHAR(30) NULL,
    ADD COLUMN IF NOT EXISTS photo_size INTEGER NULL,
    ADD COLUMN IF NOT EXISTS photo_sha256 CHAR(64) NULL,
    ADD COLUMN IF NOT EXISTS photo_consent BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE sponsor_inquiries DROP CONSTRAINT IF EXISTS sponsor_inquiries_photo_check;
ALTER TABLE sponsor_inquiries ADD CONSTRAINT sponsor_inquiries_photo_check CHECK (
    (photo_path IS NULL AND photo_mime IS NULL AND photo_size IS NULL AND photo_sha256 IS NULL)
    OR (
        photo_path IS NOT NULL
        AND photo_mime IN ('image/jpeg', 'image/png', 'image/webp')
        AND photo_size > 0
        AND photo_sha256 IS NOT NULL
    )
);

ALTER TABLE sponsor_inquiries DROP CONSTRAINT IF EXISTS sponsor_inquiries_photo_consent_check;
ALTER TABLE sponsor_inquiries ADD CONSTRAINT sponsor_inquiries_photo_consent_check CHECK (
    photo_path IS NULL OR photo_consent
);

COMMIT;
