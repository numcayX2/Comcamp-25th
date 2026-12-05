-- Reverts 000026. Deploy the previous backend first (the current one selects these columns).
-- Pictures already sent stay in UPLOAD_DIR/sponsor-docs/inquiry-photo-*; remove them by hand if
-- they are no longer needed.

BEGIN;

ALTER TABLE sponsor_inquiries DROP CONSTRAINT IF EXISTS sponsor_inquiries_photo_consent_check;
ALTER TABLE sponsor_inquiries DROP CONSTRAINT IF EXISTS sponsor_inquiries_photo_check;
ALTER TABLE sponsor_inquiries
    DROP COLUMN IF EXISTS photo_path,
    DROP COLUMN IF EXISTS photo_mime,
    DROP COLUMN IF EXISTS photo_size,
    DROP COLUMN IF EXISTS photo_sha256,
    DROP COLUMN IF EXISTS photo_consent;

COMMIT;
