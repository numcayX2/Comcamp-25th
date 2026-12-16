package domain

import (
	"time"

	"github.com/google/uuid"
)

// ContactStatus is the staff answer to "have we contacted this applicant yet?"
// (applicant_followups.contact_status, migration 000025).
type ContactStatus string

const (
	ContactStatusPending   ContactStatus = "PENDING"
	ContactStatusContacted ContactStatus = "CONTACTED"
)

// ContactStatuses is the complete allowlist, in form order.
var ContactStatuses = []ContactStatus{ContactStatusPending, ContactStatusContacted}

func (s ContactStatus) IsValid() bool {
	return s == ContactStatusPending || s == ContactStatusContacted
}

// ForfeitDecision is the staff answer to "did the applicant agree to give up the seat?".
// NULL/absent = not answered yet. AGREED is a staff note only: it never changes the application
// status, so staff still use the normal status change to forfeit or withdraw.
type ForfeitDecision string

const (
	ForfeitDecisionAgreed ForfeitDecision = "AGREED"
	ForfeitDecisionNotYet ForfeitDecision = "NOT_YET"
)

// ForfeitDecisions is the complete allowlist.
var ForfeitDecisions = []ForfeitDecision{ForfeitDecisionAgreed, ForfeitDecisionNotYet}

func (d ForfeitDecision) IsValid() bool {
	return d == ForfeitDecisionAgreed || d == ForfeitDecisionNotYet
}

// ApplicantFollowUp is the staff-only follow-up record of one application (admin endpoints only;
// it is never part of a public lookup, the public applicant list, an email or an audit value).
// A missing row means PENDING / nil / "".
type ApplicantFollowUp struct {
	ApplicantID uuid.UUID `json:"-"`
	// ContactStatus is PENDING (not contacted yet) or CONTACTED.
	ContactStatus ContactStatus `json:"contactStatus"`
	// ForfeitDecision is AGREED, NOT_YET, or nil when staff have not asked / not answered.
	ForfeitDecision *ForfeitDecision `json:"forfeitDecision"`
	// Note is the free-text staff note (max 500 characters; newlines allowed).
	Note string `json:"note"`
	// UpdatedBy is the username of the admin who saved it last; empty when that account was removed.
	UpdatedBy string    `json:"updatedBy"`
	UpdatedAt time.Time `json:"-"`
}

// FollowUpFields is the whole replacement value of one follow-up record (the PATCH replaces it).
type FollowUpFields struct {
	ContactStatus   ContactStatus
	ForfeitDecision *ForfeitDecision
	Note            string
}
