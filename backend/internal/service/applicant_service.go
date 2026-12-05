package service

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"log"
	"net/mail"
	"regexp"
	"strings"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"comcamp25-backend/internal/domain"
)

// ValidationError marks client input problems; handlers map it to 400 with its message.
type ValidationError struct{ msg string }

func (e *ValidationError) Error() string { return e.msg }

func newValidationError(msg string) *ValidationError { return &ValidationError{msg: msg} }

var (
	ErrRegistrationClosed    = errors.New("registration is currently closed")
	ErrQuotaExceeded         = errors.New("camp capacity quota reached")
	ErrApplicantNotFound     = errors.New("applicant not found")
	ErrCannotConfirm         = errors.New("cannot confirm attendance: status is not PASSED")
	ErrSettingsUnavailable   = errors.New("registration settings are temporarily unavailable")
	ErrRegistrationBusy      = errors.New("registration is very busy right now, please try again")
	ErrDuplicateApplicant    = domain.ErrDuplicateApplicant
	ErrIdempotencyKeyReused  = errors.New("this idempotency key was already used for a different application")
	ErrInvalidPhone          = newValidationError("invalid phone number (must be 10 digits starting with 0)")
	ErrInvalidParentPhone    = newValidationError("invalid parent phone number (must be 10 digits starting with 0)")
	ErrInvalidShirtSize      = newValidationError("invalid shirt size (choose S, M, L, XL, 2XL, 3XL, 4XL)")

	// ErrOutdatedRegistrationForm refuses a submission from a /register bundle loaded before the
	// shirt chart changed (migration 000022): its labels S–4XL still parse but meant a bigger chest.
	// The wording is deliberate. An outdated bundle maps VALIDATION_ERROR text by keyword: it must not
	// contain "shirt" (that copy asks for a new size and loops on the same stale chips) and must
	// contain "idempotency", whose copy tells the student to refresh the page.
	ErrOutdatedRegistrationForm = newValidationError("outdated registration form: reload the page and submit again (form version / idempotency check)")
	ErrInvalidEmail          = newValidationError("invalid email address")
	ErrInvalidGrade          = newValidationError("invalid grade (choose ม.4–ม.6 / ปวช.1–ปวช.3, or enter your own level, 2–20 characters)")
	ErrRequiredFields        = newValidationError("required fields cannot be blank")
	ErrInvalidStatus         = newValidationError("invalid status")
	ErrInvalidIdempotencyKey = newValidationError("X-Idempotency-Key must be a UUID")
	ErrInvalidQuery          = newValidationError("search query must be a phone number (10 digits starting with 0) or an application code (CC25-XXXXXX)")
	ErrInvalidProvince       = newValidationError("invalid province (choose one of the 77 Thai provinces)")
	ErrCannotWithdraw        = errors.New("this application can no longer be cancelled online (confirmed, slip already sent, or already closed), please contact staff")
	// ErrForfeitedApplicant: the phone or email belongs to an application whose seat was released
	// for non-payment (FORFEITED). Registering again needs staff (restore or delete), so the
	// applicant is told to contact them.
	ErrForfeitedApplicant = errors.New("an earlier application with this phone number or email was forfeited because it was not paid in time, please contact staff")
)

// Field length limits mirror the VARCHAR sizes in the schema so oversized input is a clean 400,
// not a database error.
const (
	maxNameRunes = 100
	// A nickname is one short word (ชาย, มิ้นท์, Ploy); 20 leaves room for compound or English ones.
	maxNicknameRunes       = 20
	maxParentNameRunes     = 150
	maxParentRelationRunes = 50
	maxSchoolRunes         = 150
	maxEmailRunes          = 150
	// The motivation note is a short optional answer, not a column limit.
	maxMotivationRunes        = 1000
	maxAllergiesRunes         = 500
	maxMedicalConditionsRunes = 500
	maxReasonRunes            = 500
	maxQueryLen               = 20
)

var allowedGrades = map[string]bool{
	"ม.4": true, "ม.5": true, "ม.6": true, "ปวช.1": true, "ปวช.2": true, "ปวช.3": true,
}

// isValidGrade accepts the listed levels, or a short free-text level for applicants outside them
// (the form's "อื่นๆ" option). The column is VARCHAR(20), so the text is capped at 20 characters.
func isValidGrade(g string) bool {
	if allowedGrades[g] {
		return true
	}
	n := utf8.RuneCountInString(g)
	if n < 2 || n > 20 || g == "อื่นๆ" {
		return false
	}
	for _, r := range g {
		if unicode.IsControl(r) {
			return false
		}
	}
	return true
}

type ApplicationCreateRequest struct {
	// Prefix is the title before the name. It is optional for older clients, but when sent it must
	// be one of namePrefixes. It is stored apart from the name and shown before it on the public list.
	Prefix            string `json:"prefix,omitempty"`
	FullName          string `json:"fullName"`
	Nickname          string `json:"nickname"`
	Phone             string `json:"phone"`
	Email             string `json:"email"`
	ParentName        string `json:"parentName,omitempty"`
	ParentRelation    string `json:"parentRelation,omitempty"`
	ParentPhone       string `json:"parentPhone,omitempty"`
	School            string `json:"school"`
	Grade             string `json:"grade"`
	ShirtSize         string `json:"shirtSize"`
	// ShirtChart is the size chart the form showed. The API accepts only CurrentShirtChart, so a
	// tab opened before migration 000022 cannot save an old-chart label with the new meaning.
	ShirtChart        int    `json:"shirtChart,omitempty"`
	Motivation        string `json:"motivation"`
	Allergies         string `json:"allergies,omitempty"`
	MedicalConditions string `json:"medicalConditions,omitempty"`
	Province          string `json:"province,omitempty"`
	// ReferralSources / ReferralOther answer "where did you hear about the camp" (referral.go).
	// Optional for the API: older clients do not send them.
	ReferralSources []string `json:"referralSources,omitempty"`
	ReferralOther   string   `json:"referralOther,omitempty"`
	// FacebookURL / FacebookName are the optional Facebook profile (facebook.go). Staff-only: the
	// receipt, /status, the public list and every email leave them out.
	FacebookURL  string `json:"facebookUrl,omitempty"`
	FacebookName string `json:"facebookName,omitempty"`
	// TurnstileToken is the single-use Cloudflare Turnstile response. It is verified, never
	// stored, and never logged.
	TurnstileToken string `json:"turnstileToken,omitempty"`
	// There is no national ID field (migration 000011). A body from an outdated form that still
	// carries "nationalId" is accepted and the value is dropped by the JSON decoder: it is never
	// read, stored, logged or echoed.
}

// CurrentShirtChart is the size chart version POST /api/applications requires (factory chart v2,
// S–4XL, migration 000022).
const CurrentShirtChart = 2

// ApplicationResponse is the applicant DTO. ID is the application code (CC25-XXXXXX), which is the
// applicant's proof on /status, so a public response carries it only to someone who already holds
// it (the receipt after submit, a lookup by code, confirm). Public endpoints return the masked view
// (see toPublic); only /api/admin/* returns full values, parent contact details, free-text notes
// (motivation, allergies, medicalConditions) and the slip URL. A lookup by phone gets
// PhoneLookupResponse instead, which never carries the code.
type ApplicationResponse struct {
	ID string `json:"id"`
	// Lookup is "code" on the answer of GET /applications/status found by application code.
	Lookup string `json:"lookup,omitempty"`
	// Prefix is set on admin responses only.
	Prefix              string                   `json:"prefix,omitempty"`
	FullName            string                   `json:"fullName"`
	Nickname            string                   `json:"nickname"`
	Phone               string                   `json:"phone"`
	Email               string                   `json:"email"`
	ParentName          string                   `json:"parentName,omitempty"`
	ParentRelation      string                   `json:"parentRelation,omitempty"`
	ParentPhone         string                   `json:"parentPhone,omitempty"`
	School              string                   `json:"school"`
	Grade               string                   `json:"grade"`
	ShirtSize           string                   `json:"shirtSize"`
	Province            string                   `json:"province,omitempty"`
	Motivation          string                   `json:"motivation,omitempty"`
	ReferralSources     []string                 `json:"referralSources,omitempty"` // admin responses only
	ReferralOther       string                   `json:"referralOther,omitempty"`
	Allergies           string                   `json:"allergies,omitempty"`
	MedicalConditions   string                   `json:"medicalConditions,omitempty"`
	Status              domain.ApplicationStatus `json:"status"`
	AttendanceConfirmed bool                     `json:"attendanceConfirmed"`
	HasSlip             bool                     `json:"hasSlip"`
	SlipStatus          *domain.PaymentStatus    `json:"slipStatus,omitempty"`
	// SlipURL is set only in admin responses: an authenticated API path, never a public file URL.
	SlipURL *string `json:"slipUrl,omitempty"`
	// SlipPaymentID (admin only) identifies the latest slip. The admin UI sends it back as
	// paymentId with the verdict, so a slip replaced meanwhile is not settled by mistake.
	SlipPaymentID   *string `json:"slipPaymentId,omitempty"`
	AdminNote       *string `json:"adminNote,omitempty"`
	RejectionReason *string `json:"rejectionReason,omitempty"`
	VerifiedAt      *string `json:"verifiedAt,omitempty"`
	CreatedAt       string  `json:"createdAt"`
	UpdatedAt       string  `json:"updatedAt,omitempty"`
	// PaymentExtendedUntil (RFC3339) is the later payment deadline staff granted, when there is one.
	// Not personal data: /status needs it to count down to the right deadline.
	PaymentExtendedUntil *string `json:"paymentExtendedUntil,omitempty"`
	// ShirtSizeLegacy is the old-chart size migration 000022 moved the applicant from, until staff
	// change or confirm the size. Code lookup and admin only (never the phone lookup or public list).
	ShirtSizeLegacy *string `json:"shirtSizeLegacy,omitempty"`
	// FacebookURL / FacebookName (migration 000023) are set on admin responses only.
	FacebookURL  string `json:"facebookUrl,omitempty"`
	FacebookName string `json:"facebookName,omitempty"`
	// FollowUp is the staff-only follow-up record (migration 000025). Admin responses only, and
	// absent when no staff member has saved one; public lookups and the public list never set it.
	FollowUp *FollowUpResponse `json:"followUp,omitempty"`
}

type ApplicantService struct {
	// audit receives standalone events such as the CSV export record (see WithAudit).
	audit       domain.AuditRepository
	appRepo     domain.ApplicantRepository
	settingRepo domain.SettingRepository
	paymentRepo domain.PaymentRepository
	// captcha is nil only when Turnstile is deliberately off (development without a secret, tests).
	// main always sets it in production; config refuses to start without TURNSTILE_SECRET_KEY.
	captcha TurnstileVerifier
	// codes refuses clients that name too many unknown application codes. main shares one guard
	// with PaymentService (WithCodeGuard) so the budgets span every code-keyed endpoint.
	codes *CodeGuard
	// onSeatChange notifies SettingService to drop its short public-settings cache when seats change.
	onSeatChange func()
	// mailer dispatches registration / confirmation emails asynchronously after commit.
	mailer EmailNotifier
	// staffNotifier announces every new application to the staff notify list returned by
	// staffRecipients (the list staff edit in /admin; see WithStaffNotify). Nil = off.
	staffNotifier   StaffRegistrationNotifier
	staffRecipients func(ctx context.Context) ([]string, error)
	// now returns the current wall-clock time; defaults to time.Now and can be overridden in tests.
	now func() time.Time
	// pauseLogged is the LastHardCeilingAt (UnixNano) the expiry pause was last logged for.
	pauseLogged atomic.Int64
	// publicList caches GET /api/applications/public (see public_applicants.go).
	publicList publicListCache
	// removeSlipFile deletes a stored slip image by its slip_url (PaymentService.RemoveSlipFile,
	// set with WithSlipFileRemover). Nil leaves purged slips' files on disk.
	removeSlipFile func(slipURL string)
}

const (
	// UnpaidExpiryWindow is the deadline (5 days) after registration by which an applicant
	// must upload a payment slip before their seat is automatically released.
	UnpaidExpiryWindow = 120 * time.Hour
	// UnpaidGraceWindow is the minimum 24h window granted after updated_at or a slip rejection
	// so applicants rejected or restored late in (or after) the 5-day window are not re-expired
	// before they can re-upload. The enforced deadline is
	// max(created + UnpaidExpiryWindow, updated_at + UnpaidGraceWindow, latest REJECTED slip + UnpaidGraceWindow,
	// payment_extended_until), the last one only when staff granted an extension.
	UnpaidGraceWindow = 24 * time.Hour
	// UnpaidExpiryReason is recorded in applicant_status_logs and audit_logs when auto-expired.
	UnpaidExpiryReason = "ตัดสิทธิ์อัตโนมัติเนื่องจากไม่ชำระเงินและแนบสลิปภายใน 5 วัน (120 ชั่วโมง) หลังสมัคร"
	// ExpiryPauseAfterCodeCeiling: no seat is auto-released while the application-code guard's global
	// hard ceiling was reached within this long. During such a flood every code-keyed request (slip
	// upload included) may be refused, so applicants could not have paid in time; they get at least
	// this long after the flood ends before the sweep resumes.
	ExpiryPauseAfterCodeCeiling = 24 * time.Hour
)

// WithCodeGuard replaces the service's own application-code guard with a shared one and returns
// the service.
func (s *ApplicantService) WithCodeGuard(g *CodeGuard) *ApplicantService {
	if g != nil {
		s.codes = g
	}
	return s
}

// WithNow overrides the wall clock (for deterministic unit tests) and returns the service.
func (s *ApplicantService) WithNow(fn func() time.Time) *ApplicantService {
	if fn != nil {
		s.now = fn
	}
	return s
}

func (s *ApplicantService) currentTime() time.Time {
	if s.now != nil {
		return s.now().UTC()
	}
	return time.Now().UTC()
}

// WithAudit sets the store for standalone audit events (the CSV export record) and returns the
// service. Without it RecordExport refuses, so an export is never silently left unrecorded.
func (s *ApplicantService) WithAudit(a domain.AuditRepository) *ApplicantService {
	s.audit = a
	return s
}

// WithTurnstile enables captcha verification on registration and returns the service.
func (s *ApplicantService) WithTurnstile(v TurnstileVerifier) *ApplicantService {
	s.captcha = v
	return s
}

// WithOnSeatChange registers a hook called after a commit changes active seat count.
func (s *ApplicantService) WithOnSeatChange(fn func()) *ApplicantService {
	s.onSeatChange = fn
	return s
}

// WithMailer configures the asynchronous transactional mailer and returns the service.
func (s *ApplicantService) WithMailer(m EmailNotifier) *ApplicantService {
	s.mailer = m
	return s
}

// StaffRegistrationNotifier queues staff notices about new applications (AsyncSMTPMailer in
// production).
type StaffRegistrationNotifier interface {
	EnqueueStaffRegistration(data StaffRegistrationEmailData)
}

// WithStaffNotify announces each new application to the addresses recipients returns and returns
// the service.
func (s *ApplicantService) WithStaffNotify(n StaffRegistrationNotifier, recipients func(ctx context.Context) ([]string, error)) *ApplicantService {
	s.staffNotifier = n
	s.staffRecipients = recipients
	return s
}

// notifyStaffNewApplicant queues the staff notice off the request path: reading the recipient
// list and seat count must never delay or fail a registration that has already committed.
func (s *ApplicantService) notifyStaffNewApplicant(a *domain.Applicant, maxCapacity int, createdAt time.Time) {
	if s.staffNotifier == nil || s.staffRecipients == nil {
		return
	}
	data := StaffRegistrationEmailData{
		ApplicationNo: a.ApplicationNo,
		FullName:      a.FirstName + " " + a.LastName,
		Nickname:      a.Nickname,
		School:        a.School,
		Province:      a.Province,
		Grade:         a.Grade,
		SeatsTaken:    -1,
		MaxCapacity:   maxCapacity,
		CreatedAt:     createdAt,
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		to, err := s.staffRecipients(ctx)
		if err != nil {
			log.Printf("staff notice for %s: cannot load notify emails: %v", data.ApplicationNo, err)
			return
		}
		if len(to) == 0 {
			return
		}
		data.To = to
		if n, err := s.appRepo.CountActive(ctx); err == nil {
			data.SeatsTaken = n
		}
		s.staffNotifier.EnqueueStaffRegistration(data)
	}()
}

// WithSlipFileRemover sets how PurgeWithdrawn deletes the slip images of the rows it removes and
// returns the service.
func (s *ApplicantService) WithSlipFileRemover(fn func(slipURL string)) *ApplicantService {
	s.removeSlipFile = fn
	return s
}

func formatCampFeeTHB(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "1,200"
	}
	intPart, fracPart, hasDot := strings.Cut(raw, ".")
	if hasDot {
		fracPart = strings.TrimRight(fracPart, "0")
	}
	if len(intPart) <= 3 {
		if fracPart != "" {
			return intPart + "." + fracPart
		}
		return intPart
	}
	var b strings.Builder
	rem := len(intPart) % 3
	if rem > 0 {
		b.WriteString(intPart[:rem])
		if len(intPart) > rem {
			b.WriteByte(',')
		}
	}
	for i := rem; i < len(intPart); i += 3 {
		if i > rem {
			b.WriteByte(',')
		}
		b.WriteString(intPart[i : i+3])
	}
	if fracPart != "" {
		b.WriteByte('.')
		b.WriteString(fracPart)
	}
	return b.String()
}

func (s *ApplicantService) notifySeatChange() {
	// A seat taken or released always adds or removes a row of the public list.
	s.InvalidatePublicList()
	if s.onSeatChange != nil {
		s.onSeatChange()
	}
}

func NewApplicantService(
	appRepo domain.ApplicantRepository,
	settingRepo domain.SettingRepository,
	paymentRepo domain.PaymentRepository,
) *ApplicantService {
	return &ApplicantService{
		appRepo:     appRepo,
		settingRepo: settingRepo,
		paymentRepo: paymentRepo,
		// Never without a guard: a service nobody wired still counts unknown codes on its own.
		codes: NewCodeGuard(nil),
		now:   time.Now,
	}
}

// ExpireOverdueUnpaid transitions unpaid active applications older than UnpaidExpiryWindow (120h)
// without a PENDING or APPROVED slip to REJECTED, invalidating the public settings cache whenever
// at least one seat is released. Both cutoffs are derived here from the two window constants and
// handed to the repository, so the grace offset can never drift from the expiry window again.
//
// While the code guard's hard ceiling fired within ExpiryPauseAfterCodeCeiling it releases nothing
// (see there). A nil guard never pauses.
func (s *ApplicantService) ExpireOverdueUnpaid(ctx context.Context, now time.Time) ([]string, error) {
	utcNow := now.UTC()
	if last := s.codes.LastHardCeilingAt(); !last.IsZero() && utcNow.Sub(last) < ExpiryPauseAfterCodeCeiling {
		// The sweep (every minute) and the lookups call this often: log once per ceiling time.
		if s.pauseLogged.Swap(last.UnixNano()) != last.UnixNano() {
			log.Printf("unpaid expiry paused: application-code guess ceiling reached at %s; seats are not auto-released until %s after it stops",
				last.UTC().Format(time.RFC3339), ExpiryPauseAfterCodeCeiling)
		}
		return nil, nil
	}
	expired, err := s.appRepo.ExpireOverdueUnpaid(ctx, utcNow.Add(-UnpaidExpiryWindow), utcNow.Add(-UnpaidGraceWindow), utcNow, UnpaidExpiryReason)
	if len(expired) > 0 {
		s.notifySeatChange()
	}
	return expired, err
}

// Submit registers an application without an idempotency key.
func (s *ApplicantService) Submit(ctx context.Context, req ApplicationCreateRequest) (*ApplicationResponse, error) {
	res, _, err := s.SubmitWithKey(ctx, req, "")
	return res, err
}

// SubmitWithKey registers an application. When idempotencyKey is set (X-Idempotency-Key,
// AGENTS.md §9.2.4 / §13.4) a retry of the same submission returns the stored application with
// replayed = true instead of failing or creating a duplicate.
func (s *ApplicantService) SubmitWithKey(ctx context.Context, req ApplicationCreateRequest, idempotencyKey string) (res *ApplicationResponse, replayed bool, err error) {
	req = normalizeRequest(req)
	if err := validateRequest(req); err != nil {
		return nil, false, err
	}
	if req.Prefix != "" && !isValidNamePrefix(req.Prefix) {
		return nil, false, newValidationError("invalid name prefix")
	}

	var key *uuid.UUID
	if idempotencyKey = strings.TrimSpace(idempotencyKey); idempotencyKey != "" {
		parsed, err := uuid.Parse(idempotencyKey)
		if err != nil {
			return nil, false, ErrInvalidIdempotencyKey
		}
		key = &parsed

		// Replays are answered before the schedule/quota checks: a student whose first attempt
		// was saved just before the quota filled must still get their receipt.
		// It also runs before the captcha: a Turnstile token is single-use, so a retry of an
		// already-saved submission (the mobile network dropped the 201) carries a spent token.
		if existing, err := s.replay(ctx, parsed, req.Phone); existing != nil || err != nil {
			return existing, existing != nil, err
		}
	}

	// Fail closed: without settings we cannot know whether registration is open.
	// This runs BEFORE the captcha on purpose. While registration is closed no Turnstile call is
	// made at all, so a bot cannot pre-verify (token, idempotency key) pairs with Cloudflare in
	// the seconds before 00:00:00 and replay them at midnight, and the API makes no outbound
	// requests for traffic it is going to refuse anyway.
	settings, err := s.settingRepo.Get(ctx)
	if err != nil || settings == nil {
		return nil, false, fmt.Errorf("%w: %v", ErrSettingsUnavailable, err)
	}
	now := s.currentTime()
	if settings.IsManualClosed || now.Before(settings.RegistrationOpenAt) || now.After(settings.RegistrationCloseAt) {
		return nil, false, ErrRegistrationClosed
	}

	// Bot check before any quota or database write. Fail closed: no verdict, no seat.
	if s.captcha != nil {
		if err := s.captcha.Verify(ctx, req.TurnstileToken, remoteIPFrom(ctx), turnstileKey(key, req.Phone)); err != nil {
			return nil, false, err
		}
	}

	firstName, lastName, err := splitFullName(req.FullName)
	if err != nil {
		return nil, false, err
	}

	province := req.Province
	if province == "" {
		province = "เชียงใหม่" // Default fallback
	}

	emergencyContact, emergencyPhone := emergencyContactFallback(req.ParentName, req.ParentPhone, req.Phone)

	applicant := &domain.Applicant{
		ID:                uuid.New(),
		Prefix:            req.Prefix,
		FirstName:         firstName,
		LastName:          lastName,
		Nickname:          req.Nickname,
		BirthDate:         time.Date(2008, 1, 1, 0, 0, 0, 0, time.UTC), // Default if not filled in minimal form
		Gender:            "unspecified",
		School:            req.School,
		Grade:             req.Grade,
		Phone:             req.Phone,
		Email:             req.Email,
		Province:          province,
		ParentName:        nonEmptyPtr(req.ParentName),
		ParentRelation:    nonEmptyPtr(req.ParentRelation),
		ParentPhone:       nonEmptyPtr(req.ParentPhone),
		EmergencyContact:  emergencyContact,
		EmergencyPhone:    emergencyPhone,
		ShirtSize:         req.ShirtSize,
		HasLaptop:         true,
		Motivation:        &req.Motivation,
		Allergies:         &req.Allergies,
		MedicalConditions: &req.MedicalConditions,
		ReferralSources:   req.ReferralSources,
		ReferralOther:     req.ReferralOther,
		FacebookURL:       nonEmptyPtr(req.FacebookURL),
		FacebookName:      nonEmptyPtr(req.FacebookName),
		// First come, first served: the quota check above is the selection, so the applicant holds
		// a seat (and may upload a slip) straight away, with no staff step in between.
		Status:              domain.StatusPassed,
		AttendanceConfirmed: false,
		IdempotencyKey:      key,
	}

	// Free any unpaid seats older than 120h right before checking capacity so overdue slots become
	// available immediately to the incoming applicant.
	_, _ = s.ExpireOverdueUnpaid(ctx, s.currentTime())

	// The count-and-insert is atomic in the repository, so a midnight rush cannot overfill the camp.
	for attempt := 0; ; attempt++ {
		applicant.ApplicationNo = generateAppNo()
		err = s.appRepo.CreateWithinCapacity(ctx, applicant, settings.MaxCapacity)
		if !errors.Is(err, domain.ErrDuplicateApplicationNo) || attempt >= 4 {
			break
		}
	}

	switch {
	case err == nil:
		s.notifySeatChange()
		createdAt := applicant.CreatedAt
		if createdAt.IsZero() {
			createdAt = s.currentTime()
		}
		if s.mailer != nil && applicant.Email != "" {
			s.mailer.EnqueueRegistration(RegistrationEmailData{
				ApplicationNo: applicant.ApplicationNo,
				FullName:      applicant.FullName(),
				Nickname:      applicant.Nickname,
				Email:         applicant.Email,
				CampFee:       formatCampFeeTHB(settings.CampFee.String()),
				CreatedAt:     createdAt,
			})
		}
		s.notifyStaffNewApplicant(applicant, settings.MaxCapacity, createdAt)
		return s.toPublic(ctx, applicant), false, nil
	case errors.Is(err, domain.ErrCapacityReached):
		return nil, false, ErrQuotaExceeded
	case errors.Is(err, domain.ErrDuplicateApplicant):
		// A FORFEITED application keeps its phone and email (it stays live), so the unique
		// indexes refuse the insert; only this rare path pays for telling the two cases apart.
		if forfeited, ferr := s.appRepo.HasForfeitedIdentity(ctx, req.Phone, req.Email); ferr == nil && forfeited {
			return nil, false, ErrForfeitedApplicant
		}
		return nil, false, ErrDuplicateApplicant
	case errors.Is(err, domain.ErrLockTimeout):
		// Nothing was stored; the client retries with the same idempotency key.
		return nil, false, ErrRegistrationBusy
	case errors.Is(err, domain.ErrDuplicateIdempotencyKey) && key != nil:
		// A concurrent retry with the same key won the insert race.
		existing, rerr := s.replay(ctx, *key, req.Phone)
		if rerr != nil {
			return nil, false, rerr
		}
		if existing == nil {
			return nil, false, ErrIdempotencyKeyReused
		}
		return existing, true, nil
	default:
		return nil, false, fmt.Errorf("failed to register applicant: %w", err)
	}
}

// turnstileKey derives the idempotency key sent to Cloudflare from the client's X-Idempotency-Key
// and the (normalised) phone number being registered (a name-based UUID, so it is a valid UUID and
// stable for a retry of the same submission). Cloudflare treats a repeated (token, key) pair as the
// same request and answers from its cache, so binding the phone into the key means a token that was
// verified for one applicant cannot be replayed for a different phone under the same client key.
// The phone is unique among live applications, like the national ID it replaces (000011).
// No client key means no idempotency key for Cloudflare either.
func turnstileKey(key *uuid.UUID, phone string) string {
	if key == nil {
		return ""
	}
	return uuid.NewSHA1(*key, []byte(phone)).String()
}

// replay returns the application stored under key, or (nil, nil) when there is none. A key that
// belongs to a different phone number is rejected rather than leaking that application (and its
// code) to someone who only copied or guessed the key.
func (s *ApplicantService) replay(ctx context.Context, key uuid.UUID, phone string) (*ApplicationResponse, error) {
	existing, err := s.appRepo.GetByIdempotencyKey(ctx, key)
	if errors.Is(err, domain.ErrNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("idempotency lookup: %w", err)
	}
	if existing.Phone != phone {
		return nil, ErrIdempotencyKeyReused
	}
	return s.toPublic(ctx, existing), nil
}

// profileInput is the set of editable text fields shared by registration, the applicant's own
// profile edit and the staff profile edit, so all three normalise and validate the same way.
type profileInput struct {
	FullName, Nickname, Phone, Email         string
	ParentName, ParentRelation, ParentPhone  string
	School, Province, Grade, ShirtSize       string
	Motivation, Allergies, MedicalConditions string
	ReferralSources                          []string
	ReferralOther                            string
	FacebookURL, FacebookName                string
}

func nonEmptyPtr(s string) *string {
	if s == "" {
		return nil
	}
	v := s
	return &v
}

func emergencyContactFallback(parentName, parentPhone, applicantPhone string) (string, string) {
	contact := "ผู้ปกครอง"
	if parentName != "" {
		contact = parentName
	}
	phone := applicantPhone
	if parentPhone != "" {
		phone = parentPhone
	}
	return contact, phone
}

func profileInputOfRequest(req ApplicationCreateRequest) profileInput {
	return profileInput{
		FullName: req.FullName, Nickname: req.Nickname, Phone: req.Phone,
		Email: req.Email, ParentName: req.ParentName, ParentRelation: req.ParentRelation, ParentPhone: req.ParentPhone,
		School: req.School, Province: req.Province, Grade: req.Grade,
		ShirtSize: req.ShirtSize, Motivation: req.Motivation,
		Allergies: req.Allergies, MedicalConditions: req.MedicalConditions,
		ReferralSources: req.ReferralSources, ReferralOther: req.ReferralOther,
		FacebookURL: req.FacebookURL, FacebookName: req.FacebookName,
	}
}

// cleanText normalises a single-line field: invisible characters pasted from LINE / Facebook are
// dropped and runs of whitespace collapse to one space.
func cleanText(s string) string {
	return strings.Join(strings.Fields(stripZeroWidth(s)), " ")
}

func cleanEmail(s string) string {
	return strings.ToLower(strings.Map(func(r rune) rune {
		if isZeroWidth(r) || unicode.IsSpace(r) {
			return -1
		}
		return r
	}, s))
}

func normalizeProfile(p profileInput) profileInput {
	// Phone numbers pasted from LINE / Facebook chats carry zero-width characters and are often
	// written 081-234-5678 (AGENTS.md §9.2.2). Strip them before validation.
	p.Phone = cleanNumber(p.Phone)
	p.Email = cleanEmail(p.Email)
	p.FullName = cleanText(p.FullName)
	p.Nickname = cleanText(p.Nickname)
	p.ParentName = cleanText(p.ParentName)
	p.ParentRelation = cleanText(p.ParentRelation)
	p.ParentPhone = cleanNumber(p.ParentPhone)
	p.School = cleanText(p.School)
	p.Grade = cleanText(p.Grade)
	p.Province = canonicalProvince(cleanText(p.Province))
	p.Motivation = strings.TrimSpace(stripZeroWidth(p.Motivation))
	p.Allergies = strings.TrimSpace(stripZeroWidth(p.Allergies))
	p.MedicalConditions = strings.TrimSpace(stripZeroWidth(p.MedicalConditions))
	p.ShirtSize = strings.ToUpper(strings.TrimSpace(stripZeroWidth(p.ShirtSize)))
	p.ReferralSources, p.ReferralOther = normalizeReferral(p.ReferralSources, p.ReferralOther)
	// A Facebook value that does not normalize is kept (trimmed) so validateProfile refuses it.
	if v, err := normalizeFacebookURL(p.FacebookURL); err == nil {
		p.FacebookURL = v
	} else {
		p.FacebookURL = strings.TrimSpace(stripZeroWidth(p.FacebookURL))
	}
	if v, err := normalizeFacebookName(p.FacebookName); err == nil {
		p.FacebookName = v
	} else {
		p.FacebookName = strings.TrimSpace(stripZeroWidth(p.FacebookName))
	}
	return p
}

func normalizeRequest(req ApplicationCreateRequest) ApplicationCreateRequest {
	p := normalizeProfile(profileInputOfRequest(req))
	return ApplicationCreateRequest{
		Prefix:   cleanText(req.Prefix),
		FullName: p.FullName, Nickname: p.Nickname, Phone: p.Phone,
		Email: p.Email, ParentName: p.ParentName, ParentRelation: p.ParentRelation, ParentPhone: p.ParentPhone,
		School: p.School, Grade: p.Grade, ShirtSize: p.ShirtSize,
		Motivation: p.Motivation, Allergies: p.Allergies, MedicalConditions: p.MedicalConditions,
		Province:        p.Province,
		ReferralSources: p.ReferralSources, ReferralOther: p.ReferralOther,
		FacebookURL: p.FacebookURL, FacebookName: p.FacebookName,
		TurnstileToken: strings.TrimSpace(req.TurnstileToken),
	}
}

// splitFullName splits "first last" at the first space; the surname may be empty.
func splitFullName(full string) (first, last string, err error) {
	parts := strings.SplitN(full, " ", 2)
	first = parts[0]
	if len(parts) > 1 {
		last = strings.TrimSpace(parts[1])
	}
	if utf8.RuneCountInString(first) > maxNameRunes || utf8.RuneCountInString(last) > maxNameRunes {
		return "", "", newValidationError("full name is too long")
	}
	return first, last, nil
}

func checkPhone(phone string) error {
	if len(phone) != 10 || !strings.HasPrefix(phone, "0") || !isNumeric(phone) {
		return ErrInvalidPhone
	}
	return nil
}

// checkEmail requires a non-empty bare address within the limit whose domain contains a dot.
func checkEmail(email string) error {
	if email == "" || utf8.RuneCountInString(email) > maxEmailRunes {
		return ErrInvalidEmail
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email {
		return ErrInvalidEmail
	}
	at := strings.LastIndexByte(email, '@')
	if at <= 0 || at == len(email)-1 {
		return ErrInvalidEmail
	}
	domainPart := email[at+1:]
	if !strings.Contains(domainPart, ".") || strings.HasPrefix(domainPart, ".") || strings.HasSuffix(domainPart, ".") {
		return ErrInvalidEmail
	}
	return nil
}

// checkLengths enforces the length limits. With a previous profile (staff edit), a nickname or
// motivation left unchanged is accepted even if it predates a tighter limit.
func checkLengths(p profileInput, before *profileInput) error {
	for _, f := range []struct {
		value string
		max   int
		name  string
	}{
		{p.ParentName, maxParentNameRunes, "parentName"},
		{p.ParentRelation, maxParentRelationRunes, "parentRelation"},
		{p.School, maxSchoolRunes, "school"},
		{p.Allergies, maxAllergiesRunes, "allergies"},
		{p.MedicalConditions, maxMedicalConditionsRunes, "medicalConditions"},
	} {
		if utf8.RuneCountInString(f.value) > f.max {
			return newValidationError(fmt.Sprintf("%s is too long (max %d characters)", f.name, f.max))
		}
	}
	var stored profileInput
	if before != nil {
		stored = *before
	}
	for _, f := range []struct {
		value, stored string
		max           int
		name          string
	}{
		{p.Nickname, stored.Nickname, maxNicknameRunes, "nickname"},
		{p.Motivation, stored.Motivation, maxMotivationRunes, "motivation"},
	} {
		unchanged := before != nil && f.value == f.stored
		if !unchanged && utf8.RuneCountInString(f.value) > f.max {
			return newValidationError(fmt.Sprintf("%s is too long (max %d characters)", f.name, f.max))
		}
	}
	return nil
}

// validateProfile checks every field of a normalised profile. before is nil for a registration and
// the stored profile for a staff edit: a province, nickname or motivation saved before the official
// province list and the shorter length limits stays valid as long as it is not changed.
// Province may be blank here: registration fills in a default for it.
func validateProfile(p profileInput, before *profileInput) error {
	if err := checkPhone(p.Phone); err != nil {
		return err
	}
	if p.ParentPhone != "" {
		if err := checkPhone(p.ParentPhone); err != nil {
			return ErrInvalidParentPhone
		}
	}
	if p.FullName == "" || p.Nickname == "" || p.School == "" || p.Grade == "" {
		return ErrRequiredFields
	}
	if !isValidShirtSize(p.ShirtSize) {
		return ErrInvalidShirtSize
	}
	if !isValidGrade(p.Grade) {
		return ErrInvalidGrade
	}
	if p.Province != "" && !isThaiProvince(p.Province) && (before == nil || p.Province != before.Province) {
		return ErrInvalidProvince
	}
	if err := checkEmail(p.Email); err != nil {
		return err
	}
	if err := validateReferral(p.ReferralSources, p.ReferralOther); err != nil {
		return err
	}
	if err := validateFacebook(p, before); err != nil {
		return err
	}
	return checkLengths(p, before)
}

// validateFacebook checks the optional Facebook profile. On a staff edit a stored value that is
// left unchanged is accepted as it is.
func validateFacebook(p profileInput, before *profileInput) error {
	if before == nil || p.FacebookURL != before.FacebookURL {
		if _, err := normalizeFacebookURL(p.FacebookURL); err != nil {
			return err
		}
	}
	if before == nil || p.FacebookName != before.FacebookName {
		if _, err := normalizeFacebookName(p.FacebookName); err != nil {
			return err
		}
	}
	return nil
}

func validateRequest(req ApplicationCreateRequest) error {
	return validateProfile(profileInputOfRequest(req), nil)
}

// Lookup values of the public status answer.
const (
	LookupCode  = "code"
	LookupPhone = "phone"
)

// PhoneLookupResponse is the answer of the public status lookup by phone number. Anyone who knows a
// phone number can ask, so it is deliberately thin: masked display data and the state of the
// application, and NEVER the application code (no id, nothing derived from it). CodeRequired tells
// the page to disable every action and point the student to the CC25-XXXXXX code in their
// registration email, or to staff.
type PhoneLookupResponse struct {
	Lookup       string `json:"lookup"`
	CodeRequired bool   `json:"codeRequired"`
	// FullName keeps only the first character of each name part ("ส*** ใ***").
	FullName   string                   `json:"fullName"`
	Phone      string                   `json:"phone"`
	Email      string                   `json:"email,omitempty"`
	Status     domain.ApplicationStatus `json:"status"`
	HasSlip    bool                     `json:"hasSlip"`
	SlipStatus *domain.PaymentStatus    `json:"slipStatus,omitempty"`
	CreatedAt  string                   `json:"createdAt"`
	UpdatedAt  string                   `json:"updatedAt,omitempty"`
	// PaymentExtendedUntil (RFC3339) is the staff-granted payment deadline, when there is one.
	PaymentExtendedUntil *string `json:"paymentExtendedUntil,omitempty"`
}

// StatusLookup is the answer of QueryStatus: exactly one of ByCode and ByPhone is set.
type StatusLookup struct {
	ByCode  *ApplicationResponse
	ByPhone *PhoneLookupResponse
}

// Body is the JSON body for the HTTP response.
func (l *StatusLookup) Body() any {
	if l.ByPhone != nil {
		return l.ByPhone
	}
	return l.ByCode
}

// QueryStatus is the public lookup by phone number or application code (CC25-XXXXXX).
//
// By code it returns the masked application view including the code itself: the caller has just
// proved they hold it. Codes go through the CodeGuard, so an unknown code counts against the client
// and the global budget, and a refused client gets *CodeGuessLimitedError before any lookup.
//
// By phone it returns PhoneLookupResponse, which never carries the code (see there). A phone that
// finds no live application counts as a miss for the client (CodeGuard.DoPerClient), but never
// against the global budget. Anything else,
// such as a 13-digit national ID typed out of habit, is ErrInvalidQuery and is never looked up.
func (s *ApplicantService) QueryStatus(ctx context.Context, query string) (*StatusLookup, error) {
	query = normalizeLookupQuery(query)
	if query == "" || len(query) > maxQueryLen {
		return nil, ErrInvalidQuery
	}

	switch {
	case isNumeric(query):
		if checkPhone(query) != nil {
			return nil, ErrInvalidQuery
		}
		// A phone that finds nothing is a miss for this client in the CodeGuard (per client only,
		// ruling R25), so a client cannot enumerate phone numbers, e.g. to find the phone behind a
		// guessed code. A locked client gets *CodeGuessLimitedError before any lookup.
		// The opportunistic unpaid-expiry sweep runs before the guard reservation, so the
		// reservation covers only the lookup itself.
		_, _ = s.ExpireOverdueUnpaid(ctx, s.currentTime())
		var applicant *domain.Applicant
		err := s.codes.DoPerClient(ctx, CodeActionStatusPhone, func() error {
			var err error
			applicant, err = s.appRepo.GetByPhone(ctx, query)
			return err
		})
		if err != nil {
			return nil, notFoundOr(err)
		}
		return &StatusLookup{ByPhone: s.toPhoneLookup(ctx, applicant)}, nil
	case appNoRe.MatchString(query):
		_, _ = s.ExpireOverdueUnpaid(ctx, s.currentTime()) // outside the guard reservation, as above
		applicant, err := findByCode(ctx, s.codes, s.appRepo, query, CodeActionStatus)
		if err != nil {
			return nil, err
		}
		res := s.toPublic(ctx, applicant)
		res.Lookup = LookupCode
		return &StatusLookup{ByCode: res}, nil
	default:
		return nil, ErrInvalidQuery
	}
}

// ConfirmAttendance is public and keyed by the application code, which is the applicant's proof
// (an unknown code counts against the client in the CodeGuard). The answer is written with an
// application.attendance.confirm audit row carrying confirmed and the client IP, which the handler
// passes in with WithRemoteIP. The repository re-checks the status at the write, so an application
// staff rejected after the read below is refused with ErrCannotConfirm.
func (s *ApplicantService) ConfirmAttendance(ctx context.Context, applicationNo string, confirmed bool) (*ApplicationResponse, error) {
	applicant, err := findByCode(ctx, s.codes, s.appRepo, applicationNo, CodeActionConfirm)
	if err != nil {
		return nil, err
	}

	if applicant.Status != domain.StatusPassed && applicant.Status != domain.StatusConfirmed {
		return nil, ErrCannotConfirm
	}

	audit := &domain.AuditEntry{
		Action:     domain.AuditAttendanceConfirm,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   applicant.ApplicationNo,
		Details:    map[string]any{"confirmed": confirmed},
		IPAddress:  remoteIPFrom(ctx),
	}
	if err := s.appRepo.UpdateAttendance(ctx, applicant.ID, confirmed, audit); err != nil {
		if errors.Is(err, domain.ErrStateConflict) {
			return nil, ErrCannotConfirm
		}
		return nil, notFoundOr(err)
	}
	applicant.AttendanceConfirmed = confirmed

	return s.toPublic(ctx, applicant), nil
}

// ListAll is the admin list (every route under /api/admin requires the admin role).
func (s *ApplicantService) ListAll(ctx context.Context, status *domain.ApplicationStatus) ([]*ApplicationResponse, error) {
	if status != nil && !status.IsValid() {
		return nil, ErrInvalidStatus
	}
	_, _ = s.ExpireOverdueUnpaid(ctx, s.currentTime())
	list, err := s.appRepo.ListAll(ctx, status)
	if err != nil {
		return nil, err
	}

	ids := make([]uuid.UUID, len(list))
	for i, a := range list {
		ids[i] = a.ID
	}
	latestPayments, err := s.paymentRepo.GetLatestByApplicantIDs(ctx, ids)
	if err != nil {
		return nil, err
	}
	followUps, err := s.appRepo.ListFollowUps(ctx, ids)
	if err != nil {
		return nil, err
	}

	responses := make([]*ApplicationResponse, 0, len(list))
	for _, a := range list {
		res := s.toAdminWithPayment(a, latestPayments[a.ID])
		res.FollowUp = followUpResponse(followUps[a.ID])
		responses = append(responses, res)
	}
	return responses, nil
}

// ErrOverCapacityReasonRequired is returned when an admin requests an over-capacity restore
// without providing a non-empty reason.
var ErrOverCapacityReasonRequired = newValidationError("reason is required for over-capacity restore")

// UpdateStatusOptions configures optional behaviour on ApplicantService.UpdateStatus.
type UpdateStatusOptions struct {
	// OverCapacity allows a seat-retaking status change (e.g. FORFEITED -> PASSED) to proceed even
	// when the camp quota is full. Requires a non-empty reason; ignored when no seat is retaken.
	OverCapacity bool
}

// UpdateStatus is the admin status change. The status log and the audit_logs row are written in
// the same transaction as the change (AGENTS.md §13.6).
func (s *ApplicantService) UpdateStatus(ctx context.Context, applicationNo string, newStatus domain.ApplicationStatus, adminID *int64, reason, ip string, opts ...UpdateStatusOptions) (*ApplicationResponse, error) {
	if !newStatus.IsValid() {
		return nil, ErrInvalidStatus
	}
	reason = strings.TrimSpace(stripZeroWidth(reason))
	if utf8.RuneCountInString(reason) > maxReasonRunes {
		return nil, newValidationError(fmt.Sprintf("reason is too long (max %d characters)", maxReasonRunes))
	}

	var overCapacity bool
	for _, o := range opts {
		if o.OverCapacity {
			overCapacity = true
		}
	}

	applicant, err := s.appRepo.GetByApplicationNo(ctx, normalizeAppNo(applicationNo))
	if err != nil {
		return nil, notFoundOr(err)
	}

	audit := &domain.AuditEntry{
		AdminID:    adminID,
		Action:     domain.AuditStatusUpdate,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   applicant.ApplicationNo,
		Details:    map[string]any{"newStatus": newStatus, "reason": reason},
		IPAddress:  ip,
	}
	// Taking a seat back (REJECTED / REFUND_PENDING / REFUNDED / FORFEITED -> an active status)
	// must respect the quota: those statuses released their seat, and someone else may have taken
	// it. The repository re-checks under the quota lock, so this holds against concurrent
	// registrations.
	retakesSeat := !applicant.Status.IsActive() && newStatus.IsActive()
	if !retakesSeat {
		err := s.appRepo.UpdateStatus(ctx, applicant.ID, newStatus, adminID, reason, audit)
		switch {
		case err == nil:
		case errors.Is(err, domain.ErrStateConflict):
			// The read above is not locked. Another admin released the seat meanwhile, so this
			// change now takes it back: the repository refused, redo it under the quota lock.
			retakesSeat = true
		default:
			return nil, notFoundOr(err)
		}
	}
	if retakesSeat {
		if overCapacity && reason == "" {
			return nil, ErrOverCapacityReasonRequired
		}
		settings, err := s.settingRepo.Get(ctx)
		if err != nil || settings == nil {
			return nil, fmt.Errorf("%w: %v", ErrSettingsUnavailable, err)
		}
		if overCapacity {
			err = s.appRepo.UpdateStatusOverCapacity(ctx, applicant.ID, newStatus, adminID, reason, audit, settings.MaxCapacity)
		} else {
			err = s.appRepo.UpdateStatusWithinCapacity(ctx, applicant.ID, newStatus, adminID, reason, audit, settings.MaxCapacity)
		}
		switch {
		case err == nil:
		case errors.Is(err, domain.ErrCapacityReached):
			return nil, ErrQuotaExceeded
		case errors.Is(err, domain.ErrLockTimeout):
			return nil, ErrRegistrationBusy
		default:
			return nil, notFoundOr(err)
		}
	}
	previousStatus := applicant.Status
	if retakesSeat || previousStatus.IsActive() != newStatus.IsActive() {
		s.notifySeatChange()
	}
	// PENDING -> PASSED or PASSED -> CONFIRMED keeps the seat but changes the public list.
	s.InvalidatePublicList()
	applicant.Status = newStatus
	if newStatus == domain.StatusConfirmed {
		applicant.AttendanceConfirmed = true
		if previousStatus != domain.StatusConfirmed && s.mailer != nil && applicant.Email != "" {
			s.mailer.EnqueueConfirmed(ConfirmedEmailData{
				ApplicationNo: applicant.ApplicationNo,
				FullName:      applicant.FullName(),
				Nickname:      applicant.Nickname,
				Email:         applicant.Email,
				ShirtSize:     applicant.ShirtSize,
			})
		}
	}

	return s.toAdmin(ctx, applicant)
}

func (s *ApplicantService) Delete(ctx context.Context, applicationNo string, adminID int64, reason, ip string) error {
	applicant, err := s.appRepo.GetByApplicationNo(ctx, normalizeAppNo(applicationNo))
	if err != nil {
		return notFoundOr(err)
	}

	audit := &domain.AuditEntry{
		AdminID:    &adminID,
		Action:     domain.AuditApplicantDelete,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   applicant.ApplicationNo,
		Details: map[string]any{
			"fullName": applicant.FullName(),
			"reason":   reason,
		},
		IPAddress: ip,
	}

	if err := s.appRepo.SoftDelete(ctx, applicant.ID, &adminID, reason, audit); err != nil {
		return err
	}
	s.notifySeatChange()
	return nil
}

// Withdraw lets applicants cancel their own application from the receipt or /status page. It is
// public and keyed by the application code plus the full registered phone (R24; an unknown code or a
// wrong phone counts against the client in the CodeGuard). The row is soft-deleted, which frees the seat (CountActive
// ignores deleted rows) and lets the same person register again.
//
// Money may already have changed hands, and a soft-deleted row disappears from /admin, so only
// applicants with nothing to settle can withdraw: no CONFIRMED place, no slip waiting for review
// or already approved, and not an application that is already closed (REJECTED, REFUND_PENDING,
// REFUNDED). Everyone else gets ErrCannotWithdraw and is told to contact staff, who record the
// cancellation as REFUND_PENDING so the refund stays on the ledger.
func (s *ApplicantService) Withdraw(ctx context.Context, applicationNo, phone, reason, ip string) error {
	reason = strings.TrimSpace(stripZeroWidth(reason))
	if utf8.RuneCountInString(reason) > maxReasonRunes {
		return newValidationError(fmt.Sprintf("reason is too long (max %d characters)", maxReasonRunes))
	}

	// Second factor (owner ruling R24): giving a seat away also needs the full registered phone
	// number. A missing, malformed or wrong phone is answered exactly like an unknown code (404,
	// counted by the code guard), so it tells nothing about whether the code exists. The typed phone
	// is never logged or audited.
	applicant, err := findByCodeMatching(ctx, s.codes, s.appRepo, applicationNo, CodeActionWithdraw,
		func(a *domain.Applicant) bool { return samePhone(phone, a.Phone) })
	if err != nil {
		return err
	}

	if applicant.Status == domain.StatusConfirmed || !applicant.Status.IsActive() {
		return ErrCannotWithdraw
	}
	payment, err := s.latestPayment(ctx, applicant.ID)
	if err != nil {
		return err
	}
	if payment != nil && (payment.Status == domain.PaymentPending || payment.Status == domain.PaymentApproved) {
		return ErrCannotWithdraw
	}

	details := map[string]any{"reason": reason, "ip": ip, "selfService": true}
	if payment != nil {
		// Only a rejected slip gets here: staff still want to know one was sent.
		details["slipStatus"] = payment.Status
	}
	audit := &domain.AuditEntry{
		Action:     domain.AuditApplicantWithdrawSelf,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   applicant.ApplicationNo,
		Details:    details,
		IPAddress:  ip,
	}
	// The checks above ran on an unlocked read; the repository repeats them under its locks, so a
	// slip uploaded or approved at the same moment still blocks the withdrawal.
	if err := s.appRepo.SoftDelete(ctx, applicant.ID, nil, reason, audit); err != nil {
		if errors.Is(err, domain.ErrStateConflict) {
			return ErrCannotWithdraw
		}
		return notFoundOr(err)
	}
	s.notifySeatChange()
	return nil
}

// WithdrawnEntry is one row of the read-only "withdrawn by the applicant" staff list
// (GET /api/admin/applications/withdrawn). Status is the status the application had when withdrawn.
type WithdrawnEntry struct {
	ApplicationNo string                   `json:"id"`
	FullName      string                   `json:"fullName"`
	Nickname      string                   `json:"nickname"`
	Phone         string                   `json:"phone"`
	School        string                   `json:"school"`
	Province      string                   `json:"province"`
	Status        domain.ApplicationStatus `json:"status"`
	CreatedAt     string                   `json:"createdAt"`
	WithdrawnAt   string                   `json:"withdrawnAt"`
	Reason        string                   `json:"reason"`
}

// ListWithdrawn is the admin list of applications their applicants withdrew, most recent first.
func (s *ApplicantService) ListWithdrawn(ctx context.Context) ([]WithdrawnEntry, error) {
	list, err := s.appRepo.ListWithdrawn(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]WithdrawnEntry, 0, len(list))
	for _, w := range list {
		name := w.Prefix + w.FirstName
		if w.LastName != "" {
			name += " " + w.LastName
		}
		out = append(out, WithdrawnEntry{
			ApplicationNo: w.ApplicationNo, FullName: name, Nickname: w.Nickname, Phone: w.Phone,
			School: w.School, Province: w.Province, Status: w.Status,
			CreatedAt:   w.CreatedAt.UTC().Format(time.RFC3339),
			WithdrawnAt: w.WithdrawnAt.UTC().Format(time.RFC3339),
			Reason:      w.Reason,
		})
	}
	return out, nil
}

// PurgeWithdrawn permanently deletes an application its applicant withdrew (staff clearing test or
// duplicate sign-ups from the withdrawn list), with its payments, status history and slip files.
// Only self-withdrawn rows qualify: a live application must be withdrawn or deleted first, and a
// staff-deleted row is not offered. Seats are unaffected (a withdrawn row holds none). The audit
// entry names only the code: the personal data it would repeat is what is being erased.
func (s *ApplicantService) PurgeWithdrawn(ctx context.Context, applicationNo string, adminID int64, ip string) error {
	code := normalizeAppNo(applicationNo)
	audit := &domain.AuditEntry{
		AdminID:    &adminID,
		Action:     domain.AuditApplicantPurge,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   code,
		Details:    map[string]any{"deletedReason": domain.DeletedReasonSelfWithdrawn},
		IPAddress:  ip,
	}
	slipURLs, err := s.appRepo.PurgeWithdrawn(ctx, code, audit)
	if err != nil {
		return notFoundOr(err)
	}
	if s.removeSlipFile != nil {
		for _, u := range slipURLs {
			s.removeSlipFile(u)
		}
	}
	return nil
}

// AdminProfileRequest is the staff edit. A nil field keeps its stored value, so a client may send
// only what changed; the merged result is validated as a whole.
type AdminProfileRequest struct {
	FullName          *string `json:"fullName,omitempty"`
	Nickname          *string `json:"nickname,omitempty"`
	Phone             *string `json:"phone,omitempty"`
	Email             *string `json:"email,omitempty"`
	ParentName        *string `json:"parentName,omitempty"`
	ParentRelation    *string `json:"parentRelation,omitempty"`
	ParentPhone       *string `json:"parentPhone,omitempty"`
	School            *string `json:"school,omitempty"`
	Province          *string `json:"province,omitempty"`
	Grade             *string `json:"grade,omitempty"`
	ShirtSize         *string `json:"shirtSize,omitempty"`
	Motivation        *string `json:"motivation,omitempty"`
	Allergies         *string `json:"allergies,omitempty"`
	MedicalConditions *string `json:"medicalConditions,omitempty"`
	// ReferralSources replaces the whole list when present (an empty array clears it).
	ReferralSources *[]string `json:"referralSources,omitempty"`
	ReferralOther   *string   `json:"referralOther,omitempty"`
	// FacebookURL / FacebookName: "" clears the value. The audit row names them, never their values.
	FacebookURL  *string `json:"facebookUrl,omitempty"`
	FacebookName *string `json:"facebookName,omitempty"`
	// ConfirmShirtSize clears the old-chart size (migration 000022) once staff confirmed the
	// current size with the applicant; changing ShirtSize clears it as well.
	ConfirmShirtSize bool   `json:"confirmShirtSize,omitempty"`
	Reason           string `json:"reason,omitempty"`
}

// profileOf is the stored profile as the shared validators see it.
func profileOf(a *domain.Applicant) profileInput {
	full := a.FirstName
	if a.LastName != "" {
		full += " " + a.LastName
	}
	p := profileInput{
		FullName: full, Nickname: a.Nickname, Phone: a.Phone, Email: a.Email,
		School: a.School, Province: a.Province, Grade: a.Grade, ShirtSize: a.ShirtSize,
		ReferralSources: a.ReferralSources, ReferralOther: a.ReferralOther,
	}
	if a.ParentName != nil {
		p.ParentName = *a.ParentName
	}
	if a.ParentRelation != nil {
		p.ParentRelation = *a.ParentRelation
	}
	if a.ParentPhone != nil {
		p.ParentPhone = *a.ParentPhone
	}
	if a.Motivation != nil {
		p.Motivation = *a.Motivation
	}
	if a.Allergies != nil {
		p.Allergies = *a.Allergies
	}
	if a.MedicalConditions != nil {
		p.MedicalConditions = *a.MedicalConditions
	}
	if a.FacebookURL != nil {
		p.FacebookURL = *a.FacebookURL
	}
	if a.FacebookName != nil {
		p.FacebookName = *a.FacebookName
	}
	return p
}

// profileChanges lists the fields whose value differs, as {"field": {"old": ..., "new": ...}} for
// the audit log.
func profileChanges(before, after profileInput) map[string]map[string]string {
	changes := map[string]map[string]string{}
	for _, f := range []struct{ name, old, new string }{
		{"fullName", before.FullName, after.FullName},
		{"nickname", before.Nickname, after.Nickname},
		{"phone", before.Phone, after.Phone},
		{"email", before.Email, after.Email},
		{"parentName", before.ParentName, after.ParentName},
		{"parentRelation", before.ParentRelation, after.ParentRelation},
		{"parentPhone", before.ParentPhone, after.ParentPhone},
		{"school", before.School, after.School},
		{"province", before.Province, after.Province},
		{"grade", before.Grade, after.Grade},
		{"shirtSize", before.ShirtSize, after.ShirtSize},
		{"motivation", before.Motivation, after.Motivation},
		{"allergies", before.Allergies, after.Allergies},
		{"medicalConditions", before.MedicalConditions, after.MedicalConditions},
		{"referralSources", strings.Join(before.ReferralSources, ","), strings.Join(after.ReferralSources, ",")},
		{"referralOther", before.ReferralOther, after.ReferralOther},
	} {
		if f.old != f.new {
			changes[f.name] = map[string]string{"old": f.old, "new": f.new}
		}
	}
	// The Facebook profile is named as changed with an empty entry: its values never enter the
	// audit log (owner's ruling for migration 000023, like the sponsor tax fields).
	for _, f := range []struct{ name, old, new string }{
		{"facebookUrl", before.FacebookURL, after.FacebookURL},
		{"facebookName", before.FacebookName, after.FacebookName},
	} {
		if f.old != f.new {
			changes[f.name] = map[string]string{}
		}
	}
	return changes
}

// profileFieldsOf converts a validated profile to the repository column set.
func profileFieldsOf(p profileInput) (domain.ProfileFields, error) {
	first, last, err := splitFullName(p.FullName)
	if err != nil {
		return domain.ProfileFields{}, err
	}
	motivation := p.Motivation
	allergies := p.Allergies
	medicalConditions := p.MedicalConditions
	emergencyContact, emergencyPhone := emergencyContactFallback(p.ParentName, p.ParentPhone, p.Phone)
	return domain.ProfileFields{
		FirstName: first, LastName: last, Nickname: p.Nickname,
		Phone: p.Phone, Email: p.Email, School: p.School, Province: p.Province, Grade: p.Grade,
		ShirtSize: p.ShirtSize, Motivation: &motivation, Allergies: &allergies,
		MedicalConditions: &medicalConditions,
		ParentName:        nonEmptyPtr(p.ParentName),
		ParentRelation:    nonEmptyPtr(p.ParentRelation),
		ParentPhone:       nonEmptyPtr(p.ParentPhone),
		EmergencyContact:  emergencyContact,
		EmergencyPhone:    emergencyPhone,
		ReferralSources:   p.ReferralSources,
		ReferralOther:     p.ReferralOther,
		FacebookURL:       nonEmptyPtr(p.FacebookURL),
		FacebookName:      nonEmptyPtr(p.FacebookName),
	}, nil
}

// AdminUpdateProfile is the staff edit of any application (any status). The merged profile gets
// the same full validation as registration, a collision with another live applicant's phone or
// email is ErrDuplicateApplicant, and keeping the applicant's own identifiers is fine. The change
// and its audit row (old -> new per field, plus the reason; the Facebook profile by name only)
// commit together.
func (s *ApplicantService) AdminUpdateProfile(ctx context.Context, applicationNo string, req AdminProfileRequest, adminID *int64, ip string) (*ApplicationResponse, error) {
	reason := strings.TrimSpace(stripZeroWidth(req.Reason))
	if utf8.RuneCountInString(reason) > maxReasonRunes {
		return nil, newValidationError(fmt.Sprintf("reason is too long (max %d characters)", maxReasonRunes))
	}

	applicant, err := s.appRepo.GetByApplicationNo(ctx, normalizeAppNo(applicationNo))
	if err != nil {
		return nil, notFoundOr(err)
	}

	before := profileOf(applicant)
	merged := before
	for _, f := range []struct {
		dst *string
		src *string
	}{
		{&merged.FullName, req.FullName}, {&merged.Nickname, req.Nickname},
		{&merged.Phone, req.Phone}, {&merged.Email, req.Email},
		{&merged.ParentName, req.ParentName}, {&merged.ParentRelation, req.ParentRelation}, {&merged.ParentPhone, req.ParentPhone},
		{&merged.School, req.School}, {&merged.Province, req.Province}, {&merged.Grade, req.Grade}, {&merged.ShirtSize, req.ShirtSize},
		{&merged.Motivation, req.Motivation}, {&merged.Allergies, req.Allergies}, {&merged.MedicalConditions, req.MedicalConditions},
	} {
		if f.src != nil {
			*f.dst = *f.src
		}
	}
	if req.ReferralSources != nil {
		merged.ReferralSources = *req.ReferralSources
	}
	if req.ReferralOther != nil {
		merged.ReferralOther = *req.ReferralOther
	}
	if req.FacebookURL != nil {
		merged.FacebookURL = *req.FacebookURL
	}
	if req.FacebookName != nil {
		merged.FacebookName = *req.FacebookName
	}
	after := normalizeProfile(merged)
	stored := normalizeProfile(before)
	if err := validateProfile(after, &stored); err != nil {
		return nil, err
	}
	if after.Province == "" {
		return nil, ErrRequiredFields
	}

	changes := profileChanges(before, after)
	clearLegacy := applicant.ShirtSizeLegacy != nil && (req.ConfirmShirtSize || before.ShirtSize != after.ShirtSize)
	if clearLegacy {
		changes["shirtSizeLegacy"] = map[string]string{"old": *applicant.ShirtSizeLegacy, "new": ""}
	}
	if len(changes) == 0 {
		return s.toAdmin(ctx, applicant)
	}
	fields, err := profileFieldsOf(after)
	if err != nil {
		return nil, err
	}
	fields.ClearShirtSizeLegacy = clearLegacy
	audit := &domain.AuditEntry{
		AdminID:    adminID,
		Action:     domain.AuditProfileUpdate,
		TargetType: domain.AuditTargetApplicant,
		TargetID:   applicant.ApplicationNo,
		Details:    map[string]any{"changes": changes, "reason": reason, "ip": ip},
		IPAddress:  ip,
	}
	if err := s.appRepo.UpdateProfile(ctx, applicant.ID, fields, false, audit); err != nil {
		return nil, notFoundOr(err)
	}
	s.InvalidatePublicList() // prefix, name, school and province are listed publicly

	updated, err := s.appRepo.GetByID(ctx, applicant.ID)
	if err != nil {
		return nil, notFoundOr(err)
	}
	return s.toAdmin(ctx, updated)
}

func (s *ApplicantService) latestPayment(ctx context.Context, applicantID uuid.UUID) (*domain.Payment, error) {
	if s.paymentRepo == nil {
		return nil, nil
	}
	p, err := s.paymentRepo.GetLatestByApplicantID(ctx, applicantID)
	if errors.Is(err, domain.ErrNotFound) {
		return nil, nil
	}
	return p, err
}

func (s *ApplicantService) baseResponse(a *domain.Applicant) *ApplicationResponse {
	fullName := a.FirstName
	if a.LastName != "" {
		fullName += " " + a.LastName
	}
	return &ApplicationResponse{
		ID:                   a.ApplicationNo,
		FullName:             fullName,
		Nickname:             a.Nickname,
		Phone:                a.Phone,
		Email:                a.Email,
		School:               a.School,
		Grade:                a.Grade,
		ShirtSize:            a.ShirtSize,
		Province:             a.Province,
		Status:               a.Status,
		AttendanceConfirmed:  a.AttendanceConfirmed,
		CreatedAt:            a.CreatedAt.Format(time.RFC3339),
		UpdatedAt:            a.UpdatedAt.Format(time.RFC3339),
		PaymentExtendedUntil: formatOptionalTime(a.PaymentExtendedUntil),
		ShirtSizeLegacy:      a.ShirtSizeLegacy,
	}
}

// toPublic masks identifiers and drops free text. It carries the application code, so it is only
// for callers who proved they hold that code (see ApplicationResponse). A failed payment lookup
// only hides the slip state; it must not fail a status check.
func (s *ApplicantService) toPublic(ctx context.Context, a *domain.Applicant) *ApplicationResponse {
	res := s.baseResponse(a)
	res.FullName = MaskName(a.FirstName, a.LastName)
	res.Phone = MaskPhone(a.Phone)
	res.Email = MaskEmail(a.Email)
	if p, _ := s.latestPayment(ctx, a.ID); p != nil {
		res.HasSlip = true
		st := p.Status
		res.SlipStatus = &st
	}
	return res
}

// toPhoneLookup is the answer to someone who only knows the phone number: masked display data and
// the state, never the application code (see PhoneLookupResponse).
func (s *ApplicantService) toPhoneLookup(ctx context.Context, a *domain.Applicant) *PhoneLookupResponse {
	res := &PhoneLookupResponse{
		Lookup:       LookupPhone,
		CodeRequired: true,
		FullName:     MaskName(a.FirstName, a.LastName),
		Phone:        MaskPhone(a.Phone),
		Email:        MaskEmail(a.Email),
		Status:       a.Status,
		CreatedAt:    a.CreatedAt.Format(time.RFC3339),
		UpdatedAt:    a.UpdatedAt.Format(time.RFC3339),

		PaymentExtendedUntil: formatOptionalTime(a.PaymentExtendedUntil),
	}
	if p, _ := s.latestPayment(ctx, a.ID); p != nil {
		res.HasSlip = true
		st := p.Status
		res.SlipStatus = &st
	}
	return res
}

func (s *ApplicantService) toAdmin(ctx context.Context, a *domain.Applicant) (*ApplicationResponse, error) {
	p, err := s.latestPayment(ctx, a.ID)
	if err != nil {
		return nil, err
	}
	res := s.toAdminWithPayment(a, p)
	followUps, err := s.appRepo.ListFollowUps(ctx, []uuid.UUID{a.ID})
	if err != nil {
		return nil, err
	}
	res.FollowUp = followUpResponse(followUps[a.ID])
	return res, nil
}

func (s *ApplicantService) toAdminWithPayment(a *domain.Applicant, p *domain.Payment) *ApplicationResponse {
	res := s.baseResponse(a)
	res.Prefix = a.Prefix
	if a.ParentName != nil {
		res.ParentName = *a.ParentName
	}
	if a.ParentRelation != nil {
		res.ParentRelation = *a.ParentRelation
	}
	if a.ParentPhone != nil {
		res.ParentPhone = *a.ParentPhone
	}
	if a.Motivation != nil {
		res.Motivation = *a.Motivation
	}
	if a.Allergies != nil {
		res.Allergies = *a.Allergies
	}
	if a.MedicalConditions != nil {
		res.MedicalConditions = *a.MedicalConditions
	}
	res.ReferralSources = a.ReferralSources
	res.ReferralOther = a.ReferralOther
	if a.FacebookURL != nil {
		res.FacebookURL = *a.FacebookURL
	}
	if a.FacebookName != nil {
		res.FacebookName = *a.FacebookName
	}
	if p != nil {
		res.HasSlip = true
		st := p.Status
		res.SlipStatus = &st
		url := AdminSlipPath(a.ApplicationNo)
		res.SlipURL = &url
		pid := p.ID.String()
		res.SlipPaymentID = &pid
		if p.AdminNote != nil {
			note := *p.AdminNote
			res.AdminNote = &note
		}
		if p.RejectionReason != nil {
			reason := *p.RejectionReason
			res.RejectionReason = &reason
		}
		if p.VerifiedAt != nil {
			ts := p.VerifiedAt.UTC().Format(time.RFC3339)
			res.VerifiedAt = &ts
		}
	}
	return res
}

// AdminSlipPath is the authenticated endpoint that streams an applicant's latest slip image.
func AdminSlipPath(applicationNo string) string {
	return "/api/admin/applications/" + applicationNo + "/slip"
}

func notFoundOr(err error) error {
	if errors.Is(err, domain.ErrNotFound) {
		return ErrApplicantNotFound
	}
	return err
}

// normalizeAppNo accepts an application code as a student might paste it: with zero-width
// characters, Thai numerals, lower case, a space or a Unicode dash instead of the hyphen, or
// without it ("cc๒๕e85b53" → "CC25-E85B53").
func normalizeAppNo(s string) string {
	s = strings.ToUpper(NormalizeDigitsAndIdentifier(s))
	if m := looseAppNoRe.FindStringSubmatch(s); m != nil {
		return "CC25-" + m[1]
	}
	return s
}

var looseAppNoRe = regexp.MustCompile(`^CC25[-\s\x{2010}-\x{2015}\x{2212}]?([0-9A-F]{6})$`)

// normalizeThaiDigit maps Unicode Thai digits (U+0E50 '๐'–U+0E59 '๙') to ASCII '0'–'9'.
func normalizeThaiDigit(r rune) rune {
	if r >= '\u0E50' && r <= '\u0E59' {
		return '0' + (r - '\u0E50')
	}
	return r
}

// NormalizeDigitsAndIdentifier strips zero-width characters, trims surrounding whitespace, and
// normalizes Thai Unicode numerals ('๐'–'๙') to ASCII '0'–'9'.
// Use only for identifiers/numeric fields — never for free-text fields (fullName, school, motivation).
func NormalizeDigitsAndIdentifier(s string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if isZeroWidth(r) {
			return -1
		}
		return normalizeThaiDigit(r)
	}, s))
}

// isZeroWidth reports the invisible characters LINE and Facebook leave in copied text:
// ZERO WIDTH SPACE / NON-JOINER / JOINER (U+200B–U+200D), WORD JOINER (U+2060) and the
// byte-order mark / ZERO WIDTH NO-BREAK SPACE (U+FEFF).
func isZeroWidth(r rune) bool {
	return (r >= '\u200B' && r <= '\u200D') || r == '\u2060' || r == '\uFEFF'
}

// isNumberSeparator reports characters people put inside IDs and phone numbers: spaces and
// hyphens, including the Unicode dashes and minus sign a phone keyboard may substitute.
func isNumberSeparator(r rune) bool {
	return r == '-' || (r >= '\u2010' && r <= '\u2015') || r == '\u2212' || unicode.IsSpace(r)
}

func stripZeroWidth(s string) string {
	return strings.Map(func(r rune) rune {
		if isZeroWidth(r) {
			return -1
		}
		return r
	}, s)
}

// cleanNumber removes zero-width characters, hyphens and spaces from a phone number and converts
// Thai numerals ('๐'–'๙') to ASCII '0'–'9'.
// Anything else (letters, other symbols) is kept so validation still rejects it.
func cleanNumber(s string) string {
	return strings.Map(func(r rune) rune {
		if isZeroWidth(r) || isNumberSeparator(r) {
			return -1
		}
		return normalizeThaiDigit(r)
	}, s)
}

// normalizeLookupQuery prepares the public status query. A phone number written with Thai digits
// or hyphens/spaces ("๐๘๑ ๒๓๔ ๕๖๗๘") becomes ASCII digits only; anything else is treated as an
// application code (see normalizeAppNo).
func normalizeLookupQuery(q string) string {
	q = NormalizeDigitsAndIdentifier(q)
	if digits := cleanNumber(q); digits != "" && isNumeric(digits) {
		return digits
	}
	return normalizeAppNo(q)
}

var numericRe = regexp.MustCompile(`^[0-9]+$`)

func isNumeric(s string) bool {
	return numericRe.MatchString(s)
}

// namePrefixes are the titles the registration form offers (kept in sync with NAME_PREFIXES in
// frontend/src/components/register/model.ts).
var namePrefixes = []string{"นาย", "นางสาว", "นาง", "เด็กชาย", "เด็กหญิง"}

func isValidNamePrefix(prefix string) bool {
	for _, p := range namePrefixes {
		if prefix == p {
			return true
		}
	}
	return false
}

func isValidShirtSize(size string) bool {
	switch size {
	case "S", "M", "L", "XL", "2XL", "3XL", "4XL": // factory chart v2 (migration 000022)
		return true
	}
	return false
}

func generateAppNo() string {
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return fmt.Sprintf("CC25-%X", b)
}

// MaxExportAuditIDs bounds one export record. The JSON body limit is 64 KB, and a camp of at most
// 1000 seats (plus rejected and refunded history) stays well below this.
const MaxExportAuditIDs = 2000

var (
	ErrEmptyExport   = newValidationError("applicationIds must contain at least 1 item")
	ErrInvalidExport = newValidationError("applicationIds must be a list of at most 2000 application IDs (CC25-XXXXXX)")
	// ErrAuditUnavailable means the service was built without WithAudit; the export is refused.
	ErrAuditUnavailable = errors.New("audit log is not configured")
)

// ExportRecord describes one CSV export from the staff dashboard.
type ExportRecord struct {
	// ApplicationIDs are the rows in the file, in the order the dashboard shows them.
	ApplicationIDs []string
	// StatusFilter is the dashboard's status tab, "" for all.
	StatusFilter string
	// SearchFiltered reports that a search narrowed the list. The search text itself is not
	// recorded: staff search by phone number, name or application code.
	SearchFiltered bool
}

// RecordExport writes the application.export.csv audit row (count, application IDs, filter, admin
// and IP) for a CSV the dashboard is about to build. The dashboard builds the file only after this
// succeeds, so every export it makes leaves a trace. It cannot stop someone who already holds the
// list in the browser from copying it another way: the row records honest exports, it is not a
// control on the data itself.
func (s *ApplicantService) RecordExport(ctx context.Context, adminID int64, rec ExportRecord, ip string) (int, error) {
	if s.audit == nil {
		return 0, ErrAuditUnavailable
	}
	if len(rec.ApplicationIDs) == 0 {
		return 0, ErrEmptyExport
	}
	if len(rec.ApplicationIDs) > MaxExportAuditIDs {
		return 0, ErrInvalidExport
	}
	ids := make([]string, 0, len(rec.ApplicationIDs))
	seen := make(map[string]struct{}, len(rec.ApplicationIDs))
	for _, id := range rec.ApplicationIDs {
		n := normalizeAppNo(id)
		if n == "" || !looseAppNoRe.MatchString(n) {
			return 0, ErrInvalidExport
		}
		if _, dup := seen[n]; dup {
			continue
		}
		seen[n] = struct{}{}
		ids = append(ids, n)
	}
	details := map[string]any{
		"count":          len(ids),
		"applicationIds": ids,
		"searchFiltered": rec.SearchFiltered,
	}
	if rec.StatusFilter != "" {
		st := domain.ApplicationStatus(rec.StatusFilter)
		if !st.IsValid() {
			return 0, ErrInvalidStatus
		}
		details["statusFilter"] = st
	}
	entry := &domain.AuditEntry{
		Action:     domain.AuditApplicantExportCSV,
		TargetType: domain.AuditTargetApplicant,
		Details:    details,
		IPAddress:  ip,
	}
	if adminID != 0 {
		entry.AdminID = &adminID
	}
	if err := s.audit.Log(ctx, entry); err != nil {
		return 0, fmt.Errorf("record export: %w", err)
	}
	return len(ids), nil
}
