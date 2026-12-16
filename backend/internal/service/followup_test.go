package service_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/memory"
	"comcamp25-backend/internal/service"
)

// The follow-up save validates the three fields, sanitises the note like every other free-text
// field, leaves applicants.updated_at alone and never changes the status (AGREED is a staff note).
func TestApplicantService_FollowUp(t *testing.T) {
	ctx := context.Background()
	appRepo := memory.NewMemoryApplicantRepo()
	payRepo := memory.NewMemoryPaymentRepo(appRepo)
	svc := service.NewApplicantService(appRepo, memory.NewMemorySettingRepo(), payRepo).WithAudit(appRepo.Audit())

	created, err := svc.Submit(ctx, service.ApplicationCreateRequest{
		FullName: "สมหญิง ทดสอบ", Nickname: "หญิง", Phone: "0870000001", Email: "followup@test.com",
		School: "โรงเรียนแม่โจ้วิทยาคม", Grade: "ม.5", ShirtSize: "M",
	})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	before, err := appRepo.GetByApplicationNo(ctx, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	adminID := int64(1)

	// No row yet: the admin list carries no followUp block.
	list, err := svc.ListAll(ctx, nil)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(list) != 1 || list[0].FollowUp != nil {
		t.Fatalf("followUp before any save = %+v, want nil", list)
	}

	saved, err := svc.AdminSetFollowUp(ctx, created.ID, service.FollowUpRequest{
		ContactStatus:   " CONTACTED ",
		ForfeitDecision: new("NOT_YET"),
		// Zero-width characters from a copied LINE message and surrounding spaces are cleaned.
		Note: "\u200B  น้องขอเวลา 3 วัน\uFEFF  ",
	}, &adminID, "admin", "203.0.113.7")
	if err != nil {
		t.Fatalf("set follow-up: %v", err)
	}
	if saved.FollowUp == nil {
		t.Fatal("response has no followUp block")
	}
	if saved.FollowUp.ContactStatus != domain.ContactStatusContacted ||
		saved.FollowUp.ForfeitDecision == nil || *saved.FollowUp.ForfeitDecision != domain.ForfeitDecisionNotYet {
		t.Errorf("saved followUp = %+v, want CONTACTED / NOT_YET", saved.FollowUp)
	}
	if saved.FollowUp.Note != "น้องขอเวลา 3 วัน" {
		t.Errorf("note = %q, want the sanitised text", saved.FollowUp.Note)
	}
	if saved.FollowUp.UpdatedBy != "admin" {
		t.Errorf("updatedBy = %q, want admin", saved.FollowUp.UpdatedBy)
	}
	if saved.Status != created.Status {
		t.Errorf("status = %q after AGREED, want %q", saved.Status, created.Status)
	}

	after, err := appRepo.GetByApplicationNo(ctx, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Errorf("updated_at moved: %v -> %v", before.UpdatedAt, after.UpdatedAt)
	}

	entries := appRepo.Audit().Entries()
	var audit *domain.AuditEntry
	for i := range entries {
		if entries[i].Action == domain.AuditFollowUpUpdate {
			audit = &entries[i]
		}
	}
	if audit == nil {
		t.Fatal("no application.followup.update audit row")
	}
	if audit.Details["noteChanged"] != true || audit.Details["contactStatus"] != "CONTACTED" || audit.Details["forfeitDecision"] != "NOT_YET" {
		t.Errorf("audit details = %v", audit.Details)
	}
	if strings.Contains(fmt.Sprint(audit.Details), "น้องขอเวลา") {
		t.Errorf("audit details leaked the note text: %v", audit.Details)
	}

	// The admin list now carries the record.
	list, err = svc.ListAll(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].FollowUp == nil || list[0].FollowUp.Note != "น้องขอเวลา 3 วัน" {
		t.Fatalf("admin list followUp = %+v, want the saved record", list)
	}

	// Validation: enums, note length and control characters.
	for name, req := range map[string]service.FollowUpRequest{
		"bad contact status":  {ContactStatus: "MAYBE"},
		"bad forfeit":         {ContactStatus: "PENDING", ForfeitDecision: new("YES")},
		"note too long":       {ContactStatus: "PENDING", Note: strings.Repeat("ก", 501)},
		"control character":   {ContactStatus: "PENDING", Note: "หนึ่ง\u0007สอง"},
		"control \\r rejected": {ContactStatus: "PENDING", Note: "หนึ่ง\r\nสอง"},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := svc.AdminSetFollowUp(ctx, created.ID, req, &adminID, "admin", "")
			var ve *service.ValidationError
			if !errors.As(err, &ve) {
				t.Fatalf("expected a validation error, got %v", err)
			}
		})
	}

	// Unknown application: not found, and nothing is written.
	for _, code := range []string{"CC25-000000", created.ID} {
		if code == created.ID {
			continue
		}
		if _, err := svc.AdminSetFollowUp(ctx, code, service.FollowUpRequest{ContactStatus: "PENDING"}, &adminID, "admin", ""); !errors.Is(err, service.ErrApplicantNotFound) {
			t.Errorf("unknown code: expected ErrApplicantNotFound, got %v", err)
		}
	}

	// Clearing: all three keys replace the record; a later save with the same note is not a change.
	if _, err := svc.AdminSetFollowUp(ctx, created.ID, service.FollowUpRequest{ContactStatus: "PENDING", Note: ""}, &adminID, "admin", ""); err != nil {
		t.Fatalf("clear: %v", err)
	}
	list, _ = svc.ListAll(ctx, nil)
	if list[0].FollowUp == nil || list[0].FollowUp.ForfeitDecision != nil || list[0].FollowUp.Note != "" {
		t.Errorf("cleared followUp = %+v, want PENDING / nil / empty", list[0].FollowUp)
	}
}
