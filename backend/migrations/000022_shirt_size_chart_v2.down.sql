-- ComCamp 25th - Undo shirt size chart v2 (000022).
-- Puts back the old-chart label from shirt_size_legacy and restores the 000009 CHECK.
-- Rows created after 000022 have no legacy value and keep their new-chart label (which then reads
-- as the old chart's meaning). A size staff set after 000022 is lost for rows that still had a
-- legacy value. Deploy the previous backend/frontend before running this (deploy/RUNBOOK.md).

BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'applicants' AND column_name = 'shirt_size_legacy'
    ) THEN
        ALTER TABLE applicants DROP CONSTRAINT IF EXISTS applicants_shirt_size_check;
        UPDATE applicants SET shirt_size = shirt_size_legacy WHERE shirt_size_legacy IS NOT NULL;
        ALTER TABLE applicants DROP COLUMN shirt_size_legacy;
        ALTER TABLE applicants ADD CONSTRAINT applicants_shirt_size_check
            CHECK (shirt_size IN ('SSS', 'SS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'));
    END IF;
END
$$;

COMMIT;
