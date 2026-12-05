-- ComCamp 25th - Shirt size chart v2 (the chart the factory will actually produce, 2026-12-03).
-- New chart (inches), chest / length: S 34/24, M 36/26, L 40/28, XL 44/30, 2XL 48/32, 3XL 52/34, 4XL 56/35.
-- The old chart (000009) had SSS 30, SS 32, S 36, M 40, L 44, XL 48, 2XL 52, 3XL 56, 4XL 60 chest, so
-- every label now means a smaller shirt. The owner chose to move each applicant to the new label
-- with the same chest:
--   SSS→S, SS→S, S→M, M→L, L→XL, XL→2XL, 2XL→3XL, 3XL→4XL, 4XL→4XL, XS→S
-- SSS, SS and 4XL have no exact match; staff contact those applicants (/admin#logistics).
-- The old label is kept in shirt_size_legacy (NULL = chosen from the new chart, or staff confirmed
-- the size with the applicant) so /status and /admin can explain the change.
-- Every row is moved, soft-deleted ones too, so the new CHECK holds for the whole table.
-- Runs once: the remap happens only while shirt_size_legacy does not exist yet, so applying the
-- file twice never moves L→XL→2XL. NOT safe with the previous backend running (it writes old-chart
-- labels): follow deploy/RUNBOOK.md (emergency close → migrate → new backend). On an existing
-- volume apply it by hand:
--   psql -v ON_ERROR_STOP=1 ... < backend/migrations/000022_shirt_size_chart_v2.up.sql

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'applicants' AND column_name = 'shirt_size_legacy'
    ) THEN
        ALTER TABLE applicants DROP CONSTRAINT IF EXISTS applicants_shirt_size_check;
        ALTER TABLE applicants ADD COLUMN shirt_size_legacy VARCHAR(10) NULL;

        UPDATE applicants
        SET shirt_size_legacy = shirt_size,
            shirt_size = CASE shirt_size
                WHEN 'SSS' THEN 'S'
                WHEN 'SS'  THEN 'S'
                WHEN 'XS'  THEN 'S'
                WHEN 'S'   THEN 'M'
                WHEN 'M'   THEN 'L'
                WHEN 'L'   THEN 'XL'
                WHEN 'XL'  THEN '2XL'
                WHEN '2XL' THEN '3XL'
                WHEN '3XL' THEN '4XL'
                WHEN '4XL' THEN '4XL'
                ELSE shirt_size
            END;

        ALTER TABLE applicants ADD CONSTRAINT applicants_shirt_size_check
            CHECK (shirt_size IN ('S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'));
    END IF;
END
$$;

COMMIT;
