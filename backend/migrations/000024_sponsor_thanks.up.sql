-- ComCamp 25th - Sponsor thank-you posters shown after the gallery on the home page.
-- Additive only: creates one new table, alters nothing. Safe to run while the previous backend runs.

BEGIN;

CREATE TABLE IF NOT EXISTS sponsor_thanks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    alt_text VARCHAR(160) NOT NULL,
    image_path VARCHAR(255) NOT NULL,
    image_mime VARCHAR(20) NOT NULL,
    image_hash CHAR(64) NOT NULL,
    width INT NOT NULL,
    height INT NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT sponsor_thanks_alt_text_check CHECK (char_length(alt_text) BETWEEN 1 AND 160),
    CONSTRAINT sponsor_thanks_mime_check CHECK (image_mime IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT sponsor_thanks_dimensions_check CHECK (width BETWEEN 400 AND 4096 AND height BETWEEN 400 AND 4096),
    CONSTRAINT sponsor_thanks_square_check CHECK (abs(width - height) <= 0.03 * GREATEST(width, height))
);

CREATE INDEX IF NOT EXISTS idx_sponsor_thanks_sort_order ON sponsor_thanks (sort_order, id);

COMMIT;
