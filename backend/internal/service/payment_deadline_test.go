package service_test

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/memory"
	"comcamp25-backend/internal/service"
)

// The enforced deadline is max(created + 120h, updated + 24h, rejected slip + 24h,
// payment_extended_until): an extension keeps the seat until it passes, then the sweep forfeits as
// usual; clearing it restores the normal deadline at once.
func TestApplicantService_PaymentExtensionAndTheUnpaidSweep(t *testing.T) {
	ctx := context.Background()
	appRepo := memory.NewMemoryApplicantRepo()
	payRepo := memory.NewMemoryPaymentRepo(appRepo)
	now := time.Now().UTC().Truncate(time.Second)
	svc := service.NewApplicantService(appRepo, memory.NewMemorySettingRepo(), payRepo).
		WithAudit(appRepo.Audit()).
		WithNow(func() time.Time { return now })

	submit := func(n int) *domain.Applicant {
		t.Helper()
		res, err := svc.Submit(ctx, service.ApplicationCreateRequest{
			FullName: "สมหญิง ทดสอบ", Nickname: "หญิง", Phone: fmt.Sprintf("08600000%02d", n),
			Email: fmt.Sprintf("ext%d@test.com", n), School: "โรงเรียนแม่โจ้วิทยาคม", Grade: "ม.5", ShirtSize: "M",
		})
		if err != nil {
			t.Fatalf("submit %d: %v", n, err)
		}
		a, err := appRepo.GetByApplicationNo(ctx, res.ID)
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	// Both submitted before backdating: Submit runs the sweep.
	extended := submit(1)
	cleared := submit(2)
	for _, a := range []*domain.Applicant{extended, cleared} {
		// created + 120h and updated + 24h have both passed.
		if err := appRepo.SetTimestampsForTest(a.ID, now.Add(-130*time.Hour), now.Add(-30*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	adminID := int64(1)

	until := now.Add(48 * time.Hour).Format(time.RFC3339)
	for _, a := range []*domain.Applicant{extended, cleared} {
		res, err := svc.AdminSetPaymentDeadline(ctx, a.ApplicationNo, &until, "ขอเลื่อน", &adminID, "127.0.0.1")
		if err != nil {
			t.Fatalf("extend %s: %v", a.ApplicationNo, err)
		}
		if res.PaymentExtendedUntil == nil || *res.PaymentExtendedUntil != until {
			t.Fatalf("extend %s: response paymentExtendedUntil = %v, want %s", a.ApplicationNo, res.PaymentExtendedUntil, until)
		}
		row, _ := appRepo.GetByID(ctx, a.ID)
		if !row.UpdatedAt.Equal(now.Add(-30 * time.Hour)) {
			t.Fatalf("extend must not touch updated_at: %v", row.UpdatedAt)
		}
	}
	if _, err := svc.AdminSetPaymentDeadline(ctx, cleared.ApplicationNo, nil, "", &adminID, "127.0.0.1"); err != nil {
		t.Fatalf("clear: %v", err)
	}

	expired, err := svc.ExpireOverdueUnpaid(ctx, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(expired) != 1 || expired[0] != cleared.ApplicationNo {
		t.Fatalf("at now: only the cleared application may expire, got %v", expired)
	}
	if expired, _ := svc.ExpireOverdueUnpaid(ctx, now.Add(47*time.Hour)); len(expired) != 0 {
		t.Fatalf("at +47h the extension still holds, got %v", expired)
	}
	expired, err = svc.ExpireOverdueUnpaid(ctx, now.Add(48*time.Hour+time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	if len(expired) != 1 || expired[0] != extended.ApplicationNo {
		t.Fatalf("after the extension passed it must expire, got %v", expired)
	}
	if row, _ := appRepo.GetByID(ctx, extended.ID); row.Status != domain.StatusForfeited {
		t.Fatalf("expected FORFEITED, got %s", row.Status)
	}

	// FORFEITED is not unpaid-active any more.
	if _, err := svc.AdminSetPaymentDeadline(ctx, extended.ApplicationNo, &until, "", &adminID, "127.0.0.1"); !errors.Is(err, service.ErrCannotExtendDeadline) {
		t.Fatalf("FORFEITED: expected ErrCannotExtendDeadline, got %v", err)
	}
	if _, err := svc.AdminSetPaymentDeadline(ctx, "CC25-000000", &until, "", &adminID, "127.0.0.1"); !errors.Is(err, service.ErrApplicantNotFound) {
		t.Fatalf("unknown code: expected ErrApplicantNotFound, got %v", err)
	}
}

func TestParseExtendedUntil(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		raw  string
		want error
	}{
		{"2026-12-01T19:00:01+07:00", nil}, // 12:00:01Z, one second ahead
		{"2026-12-31T12:00:00Z", nil},      // exactly 30 days
		{"2026-12-01T12:00:00Z", service.ErrExtendedUntilPast},
		{"2026-11-30T12:00:00Z", service.ErrExtendedUntilPast},
		{"2026-12-31T12:00:01Z", service.ErrExtendedUntilTooFar},
		{"2026-12-05", service.ErrExtendedUntilFormat},
		{"2026-12-05 12:00:00", service.ErrExtendedUntilFormat},
		{"", service.ErrExtendedUntilFormat},
	} {
		got, err := service.ParseExtendedUntil(tc.raw, now)
		if !errors.Is(err, tc.want) {
			t.Errorf("%q: err = %v, want %v", tc.raw, err, tc.want)
			continue
		}
		if err == nil && got.Location() != time.UTC {
			t.Errorf("%q: want UTC, got %v", tc.raw, got)
		}
	}
}
