-- ComCamp 25th - Per-applicant payment deadline extension.
-- Staff can grant one unpaid applicant (PENDING / PASSED / RESERVE) a later payment deadline
-- without releasing the seat (PATCH /api/admin/applications/{id}/payment-deadline). The unpaid
-- sweep enforces max(created_at + 120h, updated_at + 24h, latest REJECTED slip + 24h,
-- payment_extended_until). NULL = no extension (the normal rules apply).
-- Additive and safe with the previous backend running (it simply ignores the column).
-- Re-runnable. On an existing volume apply it by hand (see deploy/RUNBOOK.md):
--   psql -v ON_ERROR_STOP=1 ... < backend/migrations/000021_payment_extension.up.sql

BEGIN;

ALTER TABLE applicants ADD COLUMN IF NOT EXISTS payment_extended_until TIMESTAMPTZ NULL;

COMMIT;
