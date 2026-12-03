package postgres_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository"
	"comcamp25-backend/internal/repository/postgres"
)

func setupSponsorThanksRepo(t *testing.T) (*postgres.SponsorThanksPostgresRepo, func(string) int) {
	t.Helper()
	if testDSN == "" {
		t.Skip("Skipping integration test: TEST_DATABASE_DSN is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	pool, err := repository.NewPool(ctx, repository.DefaultPoolConfig(testDSN))
	if err != nil {
		t.Skipf("Skipping integration test: PostgreSQL is not reachable (%v)", err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(context.Background(), `TRUNCATE sponsor_thanks`); err != nil {
		t.Fatalf("truncate sponsor_thanks (is migration 000024 applied?): %v", err)
	}
	countAudit := func(action string) int {
		var n int
		if err := pool.QueryRow(context.Background(), `SELECT COUNT(*) FROM audit_logs WHERE action = $1`, action).Scan(&n); err != nil {
			t.Fatalf("count audit: %v", err)
		}
		return n
	}
	return postgres.NewSponsorThanksPostgresRepo(pool), countAudit
}

func newSponsorThanks(alt string) *domain.SponsorThanks {
	return &domain.SponsorThanks{
		AltText:   alt,
		ImagePath: "sponsor-thanks/" + strings.ToLower(strings.ReplaceAll(alt, " ", "-")) + ".png",
		ImageMIME: "image/png",
		ImageHash: strings.Repeat("a", 64),
		Width:     526,
		Height:    526,
	}
}

// Create / Update / Reorder / Delete against the real schema (CHECK constraints, audit rows in
// the same transaction, sort_order rewrite, old image path handed back on replace).
func TestSponsorThanksPostgres_Lifecycle(t *testing.T) {
	repo, countAudit := setupSponsorThanksRepo(t)
	ctx := context.Background()
	createdBefore := countAudit(string(domain.AuditSponsorThanksCreate))

	var ids []uuid.UUID
	for _, alt := range []string{"Alpha", "Beta", "Gamma"} {
		p := newSponsorThanks(alt)
		if err := repo.Create(ctx, p, &domain.AuditEntry{Action: domain.AuditSponsorThanksCreate, TargetType: domain.AuditTargetSponsorThanks}); err != nil {
			t.Fatalf("create %s: %v", alt, err)
		}
		if p.ID == uuid.Nil || p.SortOrder < 0 {
			t.Fatalf("create did not populate id/sort_order: %+v", p)
		}
		ids = append(ids, p.ID)
	}
	if got := countAudit(string(domain.AuditSponsorThanksCreate)) - createdBefore; got != 3 {
		t.Fatalf("create audit rows = %d, want 3", got)
	}

	// Square, mime and dimension CHECKs back up the service validation.
	for name, mutate := range map[string]func(*domain.SponsorThanks){
		"non-square": func(p *domain.SponsorThanks) { p.Width, p.Height = 526, 400 },
		"too-small":  func(p *domain.SponsorThanks) { p.Width, p.Height = 399, 399 },
		"bad-mime":   func(p *domain.SponsorThanks) { p.ImageMIME = "image/svg+xml" },
	} {
		bad := newSponsorThanks("Bad " + name)
		mutate(bad)
		if err := repo.Create(ctx, bad, nil); err == nil {
			t.Errorf("%s: rejected by the schema expected", name)
		}
	}

	newPath, newMime, newHash := "sponsor-thanks/beta2.webp", "image/webp", strings.Repeat("b", 64)
	newAlt := "Beta (แก้ไขแล้ว)"
	newW, newH := 600, 600
	updated, oldPath, err := repo.Update(ctx, ids[1], domain.SponsorThanksPatch{
		AltText: &newAlt, ImagePath: &newPath, ImageMIME: &newMime, ImageHash: &newHash, Width: &newW, Height: &newH,
	}, &domain.AuditEntry{Action: domain.AuditSponsorThanksUpdate, TargetType: domain.AuditTargetSponsorThanks})
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if oldPath != "sponsor-thanks/beta.png" || updated.ImagePath != newPath || updated.AltText != newAlt || updated.Width != 600 {
		t.Fatalf("update result = %+v old=%q", updated, oldPath)
	}

	if _, err := repo.Reorder(ctx, []uuid.UUID{ids[0], ids[1]}, nil); !errors.Is(err, domain.ErrSponsorThanksOrderMismatch) {
		t.Fatalf("partial reorder: want ErrSponsorThanksOrderMismatch, got %v", err)
	}
	if _, err := repo.Reorder(ctx, []uuid.UUID{ids[0], ids[0], ids[1]}, nil); !errors.Is(err, domain.ErrSponsorThanksOrderMismatch) {
		t.Fatalf("duplicate reorder: want ErrSponsorThanksOrderMismatch, got %v", err)
	}
	list, err := repo.Reorder(ctx, []uuid.UUID{ids[2], ids[0], ids[1]}, &domain.AuditEntry{Action: domain.AuditSponsorThanksReorder, TargetType: domain.AuditTargetSponsorThanks})
	if err != nil {
		t.Fatalf("reorder: %v", err)
	}
	if len(list) != 3 || list[0].ID != ids[2] || list[1].ID != ids[0] || list[2].ID != ids[1] {
		t.Fatalf("reorder order wrong: %+v", list)
	}

	deleted, err := repo.Delete(ctx, ids[0], &domain.AuditEntry{Action: domain.AuditSponsorThanksDelete, TargetType: domain.AuditTargetSponsorThanks})
	if err != nil || deleted.ImagePath != "sponsor-thanks/alpha.png" {
		t.Fatalf("delete: %v %+v", err, deleted)
	}
	if _, err := repo.GetByID(ctx, ids[0]); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("deleted poster: want ErrNotFound, got %v", err)
	}
	rest, err := repo.List(ctx)
	if err != nil || len(rest) != 2 || rest[0].ID != ids[2] || rest[1].ID != ids[1] {
		t.Fatalf("list after delete: %v %+v", err, rest)
	}
}
