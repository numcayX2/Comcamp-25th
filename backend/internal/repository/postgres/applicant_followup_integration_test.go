package postgres_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/postgres"
)

// Follow-up tracking against the real schema (migration 000025): the UPSERT replaces the whole
// record, the admin username comes from the admins row, applicants.updated_at never moves, the
// audit row says whether the note changed without storing its text, a soft-deleted application is
// not found, and the row disappears with its application (ON DELETE CASCADE).
func TestApplicantFollowUpPostgres(t *testing.T) {
	pool := openTestPool(t)
	repo := postgres.NewApplicantPostgresRepo(pool)
	ctx := context.Background()
	const tag = "925"
	cleanupApplicants(t, pool, tag)

	username := "followup-test-" + uuid.New().String()[:8]
	var adminID int64
	if err := pool.QueryRow(ctx,
		`INSERT INTO admins (username, password_hash, full_name) VALUES ($1, 'x', 'Follow-up Test') RETURNING id`,
		username).Scan(&adminID); err != nil {
		t.Fatalf("insert admin (is migration 000025 applied?): %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM admins WHERE id = $1`, adminID)
	})

	a := newApplicant(1, tag)
	if err := repo.Create(ctx, a); err != nil {
		t.Fatalf("create applicant: %v", err)
	}
	before := a.UpdatedAt
	audit := func() *domain.AuditEntry {
		return &domain.AuditEntry{
			AdminID:    &adminID,
			Action:     domain.AuditFollowUpUpdate,
			TargetType: domain.AuditTargetApplicant,
			TargetID:   a.ApplicationNo,
			Details:    map[string]any{"contactStatus": "CONTACTED", "forfeitDecision": "AGREED"},
		}
	}

	saved, err := repo.UpsertFollowUp(ctx, a.ID, domain.FollowUpFields{
		ContactStatus:   domain.ContactStatusContacted,
		ForfeitDecision: new(domain.ForfeitDecisionAgreed),
		Note:            "น้องขอเวลา 3 วัน",
	}, &adminID, "", audit())
	if err != nil {
		t.Fatalf("upsert: %v", err)
	}
	if saved.ApplicantID != a.ID || saved.UpdatedBy != username || saved.Note != "น้องขอเวลา 3 วัน" {
		t.Errorf("saved = %+v, want applicant/applicantNo/username", saved)
	}

	records, err := repo.ListFollowUps(ctx, []uuid.UUID{a.ID})
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if records[a.ID] == nil || records[a.ID].ContactStatus != domain.ContactStatusContacted {
		t.Errorf("list = %+v, want the saved record", records)
	}

	got, err := repo.GetByID(ctx, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !got.UpdatedAt.Equal(before) {
		t.Errorf("applicants.updated_at moved: %v -> %v", before, got.UpdatedAt)
	}

	var raw []byte
	if err := pool.QueryRow(ctx,
		`SELECT details FROM audit_logs WHERE action = $1 AND target_id = $2 ORDER BY id DESC LIMIT 1`,
		domain.AuditFollowUpUpdate, a.ApplicationNo).Scan(&raw); err != nil {
		t.Fatalf("read audit: %v", err)
	}
	var details map[string]any
	if err := json.Unmarshal(raw, &details); err != nil {
		t.Fatalf("decode audit details: %v", err)
	}
	if details["noteChanged"] != true {
		t.Errorf("noteChanged = %v, want true", details["noteChanged"])
	}
	if strings.Contains(string(raw), "น้องขอเวลา") {
		t.Errorf("audit details leaked the note text: %s", raw)
	}

	// The same note again: noteChanged false.
	if _, err := repo.UpsertFollowUp(ctx, a.ID, domain.FollowUpFields{
		ContactStatus: domain.ContactStatusPending,
		Note:          "น้องขอเวลา 3 วัน",
	}, &adminID, "", audit()); err != nil {
		t.Fatalf("second upsert: %v", err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT details FROM audit_logs WHERE action = $1 AND target_id = $2 ORDER BY id DESC LIMIT 1`,
		domain.AuditFollowUpUpdate, a.ApplicationNo).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	details = map[string]any{}
	_ = json.Unmarshal(raw, &details)
	if details["noteChanged"] != false {
		t.Errorf("unchanged noteChanged = %v, want false", details["noteChanged"])
	}

	// A soft-deleted application is not found.
	if _, err := pool.Exec(ctx, `UPDATE applicants SET deleted_at = now(), deleted_reason = 'ADMIN_DELETED' WHERE id = $1`, a.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.UpsertFollowUp(ctx, a.ID, domain.FollowUpFields{ContactStatus: domain.ContactStatusPending}, &adminID, "", audit()); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("soft-deleted applicant: expected ErrNotFound, got %v", err)
	}

	// ON DELETE CASCADE removes the record with its application.
	if _, err := pool.Exec(ctx, `DELETE FROM applicants WHERE id = $1`, a.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM applicant_followups WHERE applicant_id = $1`, a.ID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Errorf("follow-up rows left behind after the applicant was deleted: %d", n)
	}
}
