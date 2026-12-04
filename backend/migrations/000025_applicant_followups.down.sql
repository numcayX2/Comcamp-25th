-- Reverts 000025. Deploy the previous backend first; the follow-up records (staff notes only) are
-- lost, which changes no application state.

BEGIN;

DROP TABLE IF EXISTS applicant_followups;

COMMIT;
