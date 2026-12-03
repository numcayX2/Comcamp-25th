package postgres_test

import (
	"context"
	"testing"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/postgres"
)

// shirt_size_legacy (migration 000022) is read with every applicant and survives a profile edit
// unless the edit asks to clear it (staff changed or confirmed the size).
func TestPostgres_ShirtSizeLegacyKeptOrCleared(t *testing.T) {
	pool := openTestPool(t)
	repo := postgres.NewApplicantPostgresRepo(pool)
	ctx := context.Background()
	const tag = "622"
	cleanupApplicants(t, pool, tag)

	a := newApplicant(1, tag)
	a.Status = domain.StatusPassed
	a.ShirtSize = "XL"
	if err := repo.Create(ctx, a); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE applicants SET shirt_size_legacy = 'L' WHERE id = $1`, a.ID); err != nil {
		t.Fatal(err)
	}
	legacy := func() *string {
		t.Helper()
		got, err := repo.GetByID(ctx, a.ID)
		if err != nil {
			t.Fatal(err)
		}
		return got.ShirtSizeLegacy
	}
	if got := legacy(); got == nil || *got != "L" {
		t.Fatalf("read: shirt_size_legacy = %v, want L", got)
	}

	p := profileOfRow(a)
	p.School = "โรงเรียนใหม่"
	if err := repo.UpdateProfile(ctx, a.ID, p, false, nil); err != nil {
		t.Fatal(err)
	}
	if got := legacy(); got == nil || *got != "L" {
		t.Fatalf("an edit without ClearShirtSizeLegacy must keep it, got %v", got)
	}

	p.ClearShirtSizeLegacy = true
	if err := repo.UpdateProfile(ctx, a.ID, p, false, nil); err != nil {
		t.Fatal(err)
	}
	if got := legacy(); got != nil {
		t.Fatalf("ClearShirtSizeLegacy must set it to NULL, got %q", *got)
	}
}
