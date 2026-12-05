package service

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"comcamp25-backend/internal/domain"
)

// maxFollowUpNoteRunes is the applicant_followups.note limit (migration 000025).
const maxFollowUpNoteRunes = 500

var (
	ErrFollowUpContactStatusRequired = newValidationError("contactStatus is required: PENDING or CONTACTED")
	ErrFollowUpForfeitRequired       = newValidationError("forfeitDecision is required: AGREED, NOT_YET or null")
	ErrFollowUpNoteRequired          = newValidationError("note is required: send an empty string to clear it")
	ErrFollowUpContactStatusInvalid  = newValidationError("contactStatus must be PENDING or CONTACTED")
	ErrFollowUpForfeitInvalid        = newValidationError("forfeitDecision must be AGREED, NOT_YET or null")
	ErrFollowUpNoteControl           = newValidationError("note must not contain control characters other than line breaks")
	ErrFollowUpNoteTooLong           = newValidationError(fmt.Sprintf("note is too long (max %d characters)", maxFollowUpNoteRunes))
)

// FollowUpRequest is the body of PATCH /api/admin/applications/{id}/follow-up. The endpoint
// replaces the whole record, so all three keys are required (ForfeitDecision may be null).
type FollowUpRequest struct {
	ContactStatus   string
	ForfeitDecision *string
	Note            string
}

// FollowUpResponse is the staff-only follow-up block on admin application responses.
type FollowUpResponse struct {
	ContactStatus   domain.ContactStatus    `json:"contactStatus"`
	ForfeitDecision *domain.ForfeitDecision `json:"forfeitDecision"`
	Note            string                  `json:"note"`
	UpdatedAt       string                  `json:"updatedAt"`
	// UpdatedBy is the username of the admin who saved it; empty when that account was removed.
	UpdatedBy string `json:"updatedBy"`
}

// followUpResponse maps a stored record, or nil when there is none.
func followUpResponse(f *domain.ApplicantFollowUp) *FollowUpResponse {
	if f == nil {
		return nil
	}
	return &FollowUpResponse{
		ContactStatus:   f.ContactStatus,
		ForfeitDecision: f.ForfeitDecision,
		Note:            f.Note,
		UpdatedAt:       f.UpdatedAt.UTC().Format(time.RFC3339),
		UpdatedBy:       f.UpdatedBy,
	}
}

// AdminSetFollowUp replaces the staff follow-up record of one live application (contact status,
// forfeit decision, note). It only touches applicant_followups: the applicant row and its
// updated_at — which feeds the 24h payment grace — are left alone, and AGREED never changes the
// application status (staff still use the normal status change). The change and its
// application.followup.update audit row (contactStatus, forfeitDecision, noteChanged, ip — never
// the note text) commit together. Unknown or soft-deleted application: ErrApplicantNotFound.
func (s *ApplicantService) AdminSetFollowUp(ctx context.Context, applicationNo string, req FollowUpRequest, adminID *int64, adminName, ip string) (*ApplicationResponse, error) {
	contact := domain.ContactStatus(strings.TrimSpace(req.ContactStatus))
	if !contact.IsValid() {
		return nil, ErrFollowUpContactStatusInvalid
	}

	var forfeit *domain.ForfeitDecision
	if req.ForfeitDecision != nil {
		d := domain.ForfeitDecision(strings.TrimSpace(*req.ForfeitDecision))
		if !d.IsValid() {
			return nil, ErrFollowUpForfeitInvalid
		}
		forfeit = &d
	}

	note := stripZeroWidth(req.Note)
	for _, r := range note {
		if unicode.IsControl(r) && r != '\n' {
			return nil, ErrFollowUpNoteControl
		}
	}
	note = strings.TrimSpace(note)
	if utf8.RuneCountInString(note) > maxFollowUpNoteRunes {
		return nil, ErrFollowUpNoteTooLong
	}

	applicant, err := s.appRepo.GetByApplicationNo(ctx, normalizeAppNo(applicationNo))
	if err != nil {
		return nil, notFoundOr(err)
	}

	var forfeitDetail any
	if forfeit != nil {
		forfeitDetail = string(*forfeit)
	}
	audit := &domain.AuditEntry{
		AdminID:    adminID,
		Action:     domain.AuditFollowUpUpdate,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   applicant.ApplicationNo,
		Details: map[string]any{
			"contactStatus":   string(contact),
			"forfeitDecision": forfeitDetail,
			"ip":              ip,
		},
		IPAddress: ip,
	}
	if _, err := s.appRepo.UpsertFollowUp(ctx, applicant.ID, domain.FollowUpFields{
		ContactStatus:   contact,
		ForfeitDecision: forfeit,
		Note:            note,
	}, adminID, adminName, audit); err != nil {
		return nil, notFoundOr(err)
	}

	return s.toAdmin(ctx, applicant)
}
