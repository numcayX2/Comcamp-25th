package postgres

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"comcamp25-backend/internal/domain"
)

// UpsertFollowUp writes the whole follow-up record of one live application (migration 000025).
// The applicant row is locked first, so two staff saving the same applicant queue instead of
// interleaving; the previous note (if any) tells the audit row whether the text changed. The
// follow-up lives in its own table, so applicants.updated_at and the payment deadline never move.
func (r *ApplicantPostgresRepo) UpsertFollowUp(ctx context.Context, id uuid.UUID, f domain.FollowUpFields, adminID *int64, _ string, audit *domain.AuditEntry) (*domain.ApplicantFollowUp, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var locked uuid.UUID
	err = tx.QueryRow(ctx, `SELECT id FROM applicants WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, id).Scan(&locked)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("lock applicant: %w", err)
	}

	var oldNote string
	err = tx.QueryRow(ctx, `SELECT note FROM applicant_followups WHERE applicant_id = $1`, id).Scan(&oldNote)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("read follow-up: %w", err)
	}

	var out domain.ApplicantFollowUp
	if err := tx.QueryRow(ctx, `
		WITH upserted AS (
			INSERT INTO applicant_followups (applicant_id, contact_status, forfeit_decision, note, updated_by, updated_at)
			VALUES ($1, $2, $3, $4, $5, now())
			ON CONFLICT (applicant_id) DO UPDATE SET
				contact_status = EXCLUDED.contact_status,
				forfeit_decision = EXCLUDED.forfeit_decision,
				note = EXCLUDED.note,
				updated_by = EXCLUDED.updated_by,
				updated_at = now()
			RETURNING applicant_id, contact_status, forfeit_decision, note, updated_at, updated_by
		)
		SELECT u.contact_status, u.forfeit_decision, u.note, u.updated_at, COALESCE(a.username, '')
		FROM upserted u
		LEFT JOIN admins a ON a.id = u.updated_by
	`, id, f.ContactStatus, f.ForfeitDecision, f.Note, adminID).Scan(
		&out.ContactStatus, &out.ForfeitDecision, &out.Note, &out.UpdatedAt, &out.UpdatedBy,
	); err != nil {
		return nil, fmt.Errorf("upsert follow-up: %w", err)
	}
	out.ApplicantID = id

	if audit != nil {
		if err := insertAudit(ctx, tx, withAuditDetail(audit, "noteChanged", f.Note != oldNote)); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &out, nil
}

// ListFollowUps returns the follow-up records of the listed applications, keyed by applicant id.
// The admin list asks once for its whole page (one query), like the latest-slip lookup.
func (r *ApplicantPostgresRepo) ListFollowUps(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]*domain.ApplicantFollowUp, error) {
	out := make(map[uuid.UUID]*domain.ApplicantFollowUp, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := r.pool.Query(ctx, `
		SELECT f.applicant_id, f.contact_status, f.forfeit_decision, f.note, f.updated_at, COALESCE(a.username, '')
		FROM applicant_followups f
		LEFT JOIN admins a ON a.id = f.updated_by
		WHERE f.applicant_id = ANY($1)
	`, ids)
	if err != nil {
		return nil, fmt.Errorf("list follow-ups: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var f domain.ApplicantFollowUp
		if err := rows.Scan(&f.ApplicantID, &f.ContactStatus, &f.ForfeitDecision, &f.Note, &f.UpdatedAt, &f.UpdatedBy); err != nil {
			return nil, fmt.Errorf("scan follow-up: %w", err)
		}
		out[f.ApplicantID] = &f
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list follow-ups: %w", err)
	}
	return out, nil
}
