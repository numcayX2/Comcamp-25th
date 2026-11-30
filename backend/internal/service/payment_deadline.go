package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"comcamp25-backend/internal/domain"
)

// MaxPaymentExtension is how far ahead of now staff may set an applicant's payment deadline.
const MaxPaymentExtension = 30 * 24 * time.Hour

var (
	// ErrCannotExtendDeadline: only an unpaid application that still holds its seat (PENDING,
	// PASSED or RESERVE) can get a payment deadline extension.
	ErrCannotExtendDeadline = errors.New("the payment deadline can only be changed while the application is PENDING, PASSED or RESERVE")

	ErrExtendedUntilRequired = newValidationError("extendedUntil is required: an RFC3339 time such as 2026-12-05T23:59:00+07:00, or null to clear the extension")
	ErrExtendedUntilFormat   = newValidationError("extendedUntil must be an RFC3339 time such as 2026-12-05T23:59:00+07:00, or null")
	ErrExtendedUntilPast     = newValidationError("extendedUntil must be in the future")
	ErrExtendedUntilTooFar   = newValidationError(fmt.Sprintf("extendedUntil must be within %d days from now", int(MaxPaymentExtension/(24*time.Hour))))
)

// formatOptionalTime is the RFC3339 (UTC) form of t, or nil.
func formatOptionalTime(t *time.Time) *string {
	if t == nil {
		return nil
	}
	v := t.UTC().Format(time.RFC3339)
	return &v
}

// ParseExtendedUntil validates a requested payment deadline against now: an RFC3339 time strictly
// after now and at most MaxPaymentExtension ahead. It is truncated to whole seconds, the precision
// the API returns it in.
func ParseExtendedUntil(raw string, now time.Time) (time.Time, error) {
	t, err := time.Parse(time.RFC3339, strings.TrimSpace(raw))
	if err != nil {
		return time.Time{}, ErrExtendedUntilFormat
	}
	t = t.UTC().Truncate(time.Second)
	now = now.UTC()
	if !t.After(now) {
		return time.Time{}, ErrExtendedUntilPast
	}
	if t.After(now.Add(MaxPaymentExtension)) {
		return time.Time{}, ErrExtendedUntilTooFar
	}
	return t, nil
}

// AdminSetPaymentDeadline grants (extendedUntil non-nil, an RFC3339 string) or clears (nil) a later
// payment deadline for one unpaid application, so the unpaid sweep keeps its seat until then. Only
// PENDING / PASSED / RESERVE qualify (ErrCannotExtendDeadline otherwise, checked under the row
// lock). updated_at is left alone, so clearing really restores the normal deadline. The change and
// its application.payment_deadline.update audit row (old, new, reason, ip, status) commit together.
func (s *ApplicantService) AdminSetPaymentDeadline(ctx context.Context, applicationNo string, extendedUntil *string, reason string, adminID *int64, ip string) (*ApplicationResponse, error) {
	reason = strings.TrimSpace(stripZeroWidth(reason))
	if utf8.RuneCountInString(reason) > maxReasonRunes {
		return nil, newValidationError(fmt.Sprintf("reason is too long (max %d characters)", maxReasonRunes))
	}

	var until *time.Time
	if extendedUntil != nil {
		t, err := ParseExtendedUntil(*extendedUntil, s.currentTime())
		if err != nil {
			return nil, err
		}
		until = &t
	}

	applicant, err := s.appRepo.GetByApplicationNo(ctx, normalizeAppNo(applicationNo))
	if err != nil {
		return nil, notFoundOr(err)
	}

	var newValue any
	if until != nil {
		newValue = until.Format(time.RFC3339)
	}
	audit := &domain.AuditEntry{
		AdminID:    adminID,
		Action:     domain.AuditPaymentDeadlineUpdate,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   applicant.ApplicationNo,
		Details:    map[string]any{"new": newValue, "reason": reason, "ip": ip},
		IPAddress:  ip,
	}
	if err := s.appRepo.SetPaymentExtension(ctx, applicant.ID, until, audit); err != nil {
		if errors.Is(err, domain.ErrStateConflict) {
			return nil, ErrCannotExtendDeadline
		}
		return nil, notFoundOr(err)
	}

	updated, err := s.appRepo.GetByID(ctx, applicant.ID)
	if err != nil {
		return nil, notFoundOr(err)
	}
	return s.toAdmin(ctx, updated)
}
