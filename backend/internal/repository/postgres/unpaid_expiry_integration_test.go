package postgres_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/postgres"
)

// Requires TEST_DATABASE_DSN pointing at a database with migrations applied.
//
// The sweep is global, so the test runs on a fake clock in January 2000: every cutoff it passes is
// far older than any real row, and only the rows seeded here can match.
func TestPostgres_ExpireOverdueUnpaidHonoursBothCutoffs(t *testing.T) {
	pool := openTestPool(t)
	repo := postgres.NewApplicantPostgresRepo(pool)
	pay := postgres.NewPaymentPostgresRepo(pool)
	ctx := context.Background()
	const tag, ht = "561", "f1"
	cleanupApplicants(t, pool, tag)
	cleanupSlips(t, pool, ht)

	now := time.Date(2000, 1, 20, 12, 0, 0, 0, time.UTC)
	createdCutoff := now.Add(-120 * time.Hour)
	graceCutoff := now.Add(-24 * time.Hour)
	old := now.Add(-130 * time.Hour)

	type tc struct {
		name       string
		status     domain.ApplicationStatus
		created    time.Time
		updated    time.Time
		slip       domain.PaymentStatus
		slipAt     time.Time
		extended   *time.Time
		wantExpire bool
	}
	at := func(t time.Time) *time.Time { return &t }
	cases := []tc{
		{name: "created at createdCutoff", status: domain.StatusPassed, created: createdCutoff, updated: createdCutoff, wantExpire: true},
		{name: "created 1m after createdCutoff", status: domain.StatusPassed, created: createdCutoff.Add(time.Minute), updated: createdCutoff.Add(time.Minute), wantExpire: false},
		{name: "updated 1h after graceCutoff", status: domain.StatusPassed, created: old, updated: graceCutoff.Add(time.Hour), wantExpire: false},
		{name: "updated 1h before graceCutoff", status: domain.StatusPassed, created: old, updated: graceCutoff.Add(-time.Hour), wantExpire: true},
		{name: "slip rejected after graceCutoff", status: domain.StatusPassed, created: old, updated: old, slip: domain.PaymentRejected, slipAt: graceCutoff.Add(time.Hour), wantExpire: false},
		{name: "slip rejected before graceCutoff", status: domain.StatusPassed, created: old, updated: old, slip: domain.PaymentRejected, slipAt: graceCutoff.Add(-time.Hour), wantExpire: true},
		{name: "PENDING slip", status: domain.StatusPassed, created: old, updated: old, slip: domain.PaymentPending, slipAt: old.Add(time.Hour), wantExpire: false},
		{name: "APPROVED slip", status: domain.StatusPassed, created: old, updated: old, slip: domain.PaymentApproved, slipAt: old.Add(time.Hour), wantExpire: false},
		{name: "CONFIRMED", status: domain.StatusConfirmed, created: old, updated: old, wantExpire: false},
		{name: "extension 1h after now", status: domain.StatusPassed, created: old, updated: old, extended: at(now.Add(time.Hour)), wantExpire: false},
		{name: "extension at now", status: domain.StatusPassed, created: old, updated: old, extended: at(now), wantExpire: true},
		{name: "extension 1h before now", status: domain.StatusPassed, created: old, updated: old, extended: at(now.Add(-time.Hour)), wantExpire: true},
	}

	byNo := map[string]tc{}
	for i, c := range cases {
		a := newApplicant(i+1, tag)
		a.Status = c.status
		if err := repo.Create(ctx, a); err != nil {
			t.Fatal(err)
		}
		if c.slip != "" {
			h := hashOf(ht, i+1)
			p := &domain.Payment{ID: uuid.New(), ApplicantID: a.ID, SlipURL: fmt.Sprintf("slips/%s.jpg", h), Amount: decimal.NewFromInt(1000), Status: c.slip, SlipHash: &h}
			if err := pay.Create(ctx, p); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(ctx, `UPDATE payments SET uploaded_at = $2, verified_at = $3 WHERE id = $1`, p.ID, c.slipAt.Add(-time.Hour), c.slipAt); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := pool.Exec(ctx, `UPDATE applicants SET created_at = $2, updated_at = $3, payment_extended_until = $4 WHERE id = $1`, a.ID, c.created, c.updated, c.extended); err != nil {
			t.Fatal(err)
		}
		byNo[a.ApplicationNo] = c
	}

	expired, err := repo.ExpireOverdueUnpaid(ctx, createdCutoff, graceCutoff, now, "integration test")
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]bool{}
	for _, no := range expired {
		if _, ours := byNo[no]; !ours {
			t.Errorf("the fake-clock sweep expired a row it did not seed: %s", no)
		}
		got[no] = true
	}
	for no, c := range byNo {
		if got[no] != c.wantExpire {
			t.Errorf("%s: expired=%v, want %v", c.name, got[no], c.wantExpire)
		}
	}
}

// SetPaymentExtension (migration 000021) stores and clears payment_extended_until under the row
// lock, never touches updated_at, writes its audit row in the same transaction, and refuses an
// application that no longer holds an unpaid seat.
func TestPostgres_SetPaymentExtension(t *testing.T) {
	pool := openTestPool(t)
	repo := postgres.NewApplicantPostgresRepo(pool)
	ctx := context.Background()
	const tag = "562"
	cleanupApplicants(t, pool, tag)

	a := newApplicant(1, tag)
	a.Status = domain.StatusPassed
	if err := repo.Create(ctx, a); err != nil {
		t.Fatal(err)
	}
	updatedAt := time.Date(2000, 1, 2, 3, 4, 5, 0, time.UTC)
	if _, err := pool.Exec(ctx, `UPDATE applicants SET updated_at = $2 WHERE id = $1`, a.ID, updatedAt); err != nil {
		t.Fatal(err)
	}

	until := time.Now().UTC().Add(48 * time.Hour).Truncate(time.Second)
	audit := &domain.AuditEntry{Action: domain.AuditPaymentDeadlineUpdate, TargetType: domain.AuditTargetApplicant, TargetID: a.ApplicationNo, Details: map[string]any{"new": until.Format(time.RFC3339)}}
	if err := repo.SetPaymentExtension(ctx, a.ID, &until, audit); err != nil {
		t.Fatal(err)
	}
	got, err := repo.GetByID(ctx, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.PaymentExtendedUntil == nil || !got.PaymentExtendedUntil.Equal(until) {
		t.Fatalf("payment_extended_until = %v, want %v", got.PaymentExtendedUntil, until)
	}
	if !got.UpdatedAt.Equal(updatedAt) {
		t.Fatalf("updated_at changed: %v, want %v", got.UpdatedAt, updatedAt)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM audit_logs WHERE action = $1 AND target_id = $2 AND details->>'status' = 'PASSED' AND details ? 'old'`,
		string(domain.AuditPaymentDeadlineUpdate), a.ApplicationNo).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("expected 1 audit row with status and old, got %d", n)
	}

	if err := repo.SetPaymentExtension(ctx, a.ID, nil, nil); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.GetByID(ctx, a.ID); got == nil || got.PaymentExtendedUntil != nil || !got.UpdatedAt.Equal(updatedAt) {
		t.Fatalf("clear: got %+v", got)
	}

	if _, err := pool.Exec(ctx, `UPDATE applicants SET status = 'CONFIRMED' WHERE id = $1`, a.ID); err != nil {
		t.Fatal(err)
	}
	if err := repo.SetPaymentExtension(ctx, a.ID, &until, nil); !errors.Is(err, domain.ErrStateConflict) {
		t.Fatalf("CONFIRMED: expected ErrStateConflict, got %v", err)
	}
	if err := repo.SetPaymentExtension(ctx, uuid.New(), &until, nil); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("unknown id: expected ErrNotFound, got %v", err)
	}
}
