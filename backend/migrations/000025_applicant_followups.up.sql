-- ComCamp 25th - Staff follow-up tracking per applicant (admin only).
-- A separate table on purpose: the enforced payment deadline uses applicants.updated_at + 24h, so a
-- follow-up save (ticking "ติดต่อแล้ว", typing a note) must never touch it. No applicant column is
-- altered, and the row goes away with its application (ON DELETE CASCADE).
-- Additive and safe with the previous backend running (it never reads this table).
-- Re-runnable. On an existing volume apply it by hand (see deploy/RUNBOOK.md).

BEGIN;

CREATE TABLE IF NOT EXISTS applicant_followups (
    applicant_id UUID PRIMARY KEY REFERENCES applicants(id) ON DELETE CASCADE,
    contact_status TEXT NOT NULL DEFAULT 'PENDING',
    forfeit_decision TEXT NULL,
    note TEXT NOT NULL DEFAULT '',
    updated_by BIGINT NULL REFERENCES admins(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT applicant_followups_contact_status_check CHECK (contact_status IN ('PENDING', 'CONTACTED')),
    CONSTRAINT applicant_followups_forfeit_decision_check CHECK (forfeit_decision IN ('AGREED', 'NOT_YET')),
    CONSTRAINT applicant_followups_note_check CHECK (char_length(note) <= 500)
);

COMMIT;
