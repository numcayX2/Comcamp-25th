package handler_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/pkg/response"
	"comcamp25-backend/internal/service"
)

// PATCH /api/admin/applications/{id}/follow-up (migration 000025): staff record whether they have
// contacted an applicant, whether that applicant agreed to give up the seat, and a private note.
// The record lives in its own table, so the applicant row (and its updated_at, which feeds the
// payment deadline) never moves.

func (a *testApp) patchFollowUp(t *testing.T, token, id, body string) *httptest.ResponseRecorder {
	t.Helper()
	return a.do(t, http.MethodPatch, "/api/admin/applications/"+id+"/follow-up", bytes.NewBufferString(body), bearer(token))
}

func followUpBody(contactStatus string, forfeit string, note string) string {
	var fd any
	if forfeit != "" {
		fd = forfeit
	}
	b, _ := json.Marshal(map[string]any{
		"contactStatus":   contactStatus,
		"forfeitDecision": fd,
		"note":            note,
	})
	return string(b)
}

const followUpNote = "น้องขอเวลา 3 วัน จะรีบโอน"

func TestFollowUp_SaveShowsInAdminListAndLeavesThePaymentDeadlineAlone(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	created := app.submit(t, "0810002501", "followup1@example.com")

	before, err := app.applicant(t, created.ID)
	if err != nil {
		t.Fatalf("load before: %v", err)
	}

	rec := app.patchFollowUp(t, token, created.ID, followUpBody("CONTACTED", "AGREED", followUpNote))
	if rec.Code != http.StatusOK {
		t.Fatalf("save: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var saved service.ApplicationResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &saved); err != nil {
		t.Fatalf("decode save response: %v", err)
	}
	if saved.FollowUp == nil {
		t.Fatal("save response has no followUp block")
	}
	if saved.FollowUp.ContactStatus != domain.ContactStatusContacted {
		t.Errorf("contactStatus = %q, want CONTACTED", saved.FollowUp.ContactStatus)
	}
	if saved.FollowUp.ForfeitDecision == nil || *saved.FollowUp.ForfeitDecision != domain.ForfeitDecisionAgreed {
		t.Errorf("forfeitDecision = %v, want AGREED", saved.FollowUp.ForfeitDecision)
	}
	if saved.FollowUp.Note != followUpNote {
		t.Errorf("note = %q, want %q", saved.FollowUp.Note, followUpNote)
	}
	if saved.FollowUp.UpdatedBy != testAdminUser {
		t.Errorf("updatedBy = %q, want %q", saved.FollowUp.UpdatedBy, testAdminUser)
	}
	if _, err := time.Parse(time.RFC3339, saved.FollowUp.UpdatedAt); err != nil {
		t.Errorf("updatedAt %q is not RFC 3339: %v", saved.FollowUp.UpdatedAt, err)
	}

	// AGREED is a staff note only: the application status does not change.
	if saved.Status != created.Status {
		t.Errorf("status = %q after AGREED, want unchanged %q", saved.Status, created.Status)
	}

	// The admin list carries the block too.
	listed := app.adminView(t, token, created.ID)
	if listed.FollowUp == nil || listed.FollowUp.Note != followUpNote || listed.FollowUp.UpdatedBy != testAdminUser {
		t.Errorf("admin list followUp = %+v, want the saved record", listed.FollowUp)
	}

	// Saving must not move applicants.updated_at (it decides the 24h payment grace).
	after, err := app.applicant(t, created.ID)
	if err != nil {
		t.Fatalf("load after: %v", err)
	}
	if !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Errorf("applicants.updated_at moved: %v -> %v", before.UpdatedAt, after.UpdatedAt)
	}
	if after.PaymentExtendedUntil != nil {
		t.Errorf("a follow-up save must not grant a payment extension, got %v", after.PaymentExtendedUntil)
	}

	// A second save replaces the whole record; noteChanged tracks the text.
	rec = app.patchFollowUp(t, token, created.ID, followUpBody("PENDING", "", "ปิดการติดตาม"))
	if rec.Code != http.StatusOK {
		t.Fatalf("second save: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	after, _ = app.applicant(t, created.ID)
	if !after.UpdatedAt.Equal(before.UpdatedAt) {
		t.Errorf("applicants.updated_at moved on the second save: %v -> %v", before.UpdatedAt, after.UpdatedAt)
	}
	entries := auditEntries(app, domain.AuditFollowUpUpdate, created.ID)
	if len(entries) != 2 {
		t.Fatalf("audit rows = %d, want 2", len(entries))
	}
	if entries[0].Details["noteChanged"] != true {
		t.Errorf("first save noteChanged = %v, want true", entries[0].Details["noteChanged"])
	}
	if entries[1].Details["noteChanged"] != true {
		t.Errorf("changed note noteChanged = %v, want true", entries[1].Details["noteChanged"])
	}
	if entries[0].Details["contactStatus"] != "CONTACTED" || entries[0].Details["forfeitDecision"] != "AGREED" {
		t.Errorf("audit details = %v, want contactStatus/forfeitDecision", entries[0].Details)
	}
	// The note text is never part of an audit value (it is personal free text).
	details, _ := json.Marshal(entries[0].Details)
	if strings.Contains(string(details), followUpNote) || strings.Contains(string(details), "ปิดการติดตาม") {
		t.Errorf("audit details leaked the note text: %s", details)
	}

	// Saving the same note again does not count as a change.
	if rec := app.patchFollowUp(t, token, created.ID, followUpBody("PENDING", "", "ปิดการติดตาม")); rec.Code != http.StatusOK {
		t.Fatalf("third save: %d (%s)", rec.Code, rec.Body.String())
	}
	entries = auditEntries(app, domain.AuditFollowUpUpdate, created.ID)
	if entries[len(entries)-1].Details["noteChanged"] != false {
		t.Errorf("unchanged note noteChanged = %v, want false", entries[len(entries)-1].Details["noteChanged"])
	}
}

func TestFollowUp_Validation(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	created := app.submit(t, "0810002502", "followup2@example.com")

	tooLong := strings.Repeat("ก", 501)
	for name, body := range map[string]string{
		"bad contact status":    followUpBody("MAYBE", "", ""),
		"bad forfeit decision":  followUpBody("PENDING", "YES", ""),
		"note too long":         followUpBody("PENDING", "", tooLong),
		"control character":     followUpBody("PENDING", "", "บรรทัดหนึ่ง\u0007บรรทัดสอง"),
		"missing contactStatus": `{"forfeitDecision":null,"note":""}`,
		"missing forfeit":       `{"contactStatus":"PENDING","note":""}`,
		"missing note":          `{"contactStatus":"PENDING","forfeitDecision":null}`,
	} {
		t.Run(name, func(t *testing.T) {
			wantCode(t, app.patchFollowUp(t, token, created.ID, body), http.StatusBadRequest, response.CodeValidation)
		})
	}

	// 500 characters is allowed (the column limit), including line breaks.
	if rec := app.patchFollowUp(t, token, created.ID, followUpBody("CONTACTED", "NOT_YET", strings.Repeat("ก", 500))); rec.Code != http.StatusOK {
		t.Fatalf("500-char note: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := app.patchFollowUp(t, token, created.ID, followUpBody("CONTACTED", "", "บรรทัดหนึ่ง\nบรรทัดสอง")); rec.Code != http.StatusOK {
		t.Fatalf("newline note: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Nothing above a refused request changed anything: the record is the last accepted save.
	view := app.adminView(t, token, created.ID)
	if view.FollowUp == nil || view.FollowUp.Note != "บรรทัดหนึ่ง\nบรรทัดสอง" {
		t.Errorf("followUp after refused requests = %+v, want the last accepted note", view.FollowUp)
	}

	// Unknown code: 404. A soft-deleted application: 404 as well.
	wantCode(t, app.patchFollowUp(t, token, "CC25-000000", followUpBody("PENDING", "", "")), http.StatusNotFound, response.CodeNotFound)
	deleted := app.submit(t, "0810002503", "followup3@example.com")
	rec := app.do(t, http.MethodDelete, "/api/admin/applications/"+deleted.ID, bytes.NewBufferString(`{"reason":"test"}`), bearer(token))
	if rec.Code != http.StatusOK {
		t.Fatalf("delete: %d (%s)", rec.Code, rec.Body.String())
	}
	wantCode(t, app.patchFollowUp(t, token, deleted.ID, followUpBody("PENDING", "", "")), http.StatusNotFound, response.CodeNotFound)
}

func TestFollowUp_RequiresAnAdmin(t *testing.T) {
	app := setupTestApp(t)
	created := app.submit(t, "0810002504", "followup4@example.com")
	rec := app.do(t, http.MethodPatch, "/api/admin/applications/"+created.ID+"/follow-up",
		bytes.NewBufferString(followUpBody("PENDING", "", "")), nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("without a token: expected 401, got %d (%s)", rec.Code, rec.Body.String())
	}
}

func TestFollowUp_NeverAppearsInPublicResponses(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	created := app.submit(t, "0810002505", "followup5@example.com")
	if rec := app.patchFollowUp(t, token, created.ID, followUpBody("CONTACTED", "AGREED", followUpNote)); rec.Code != http.StatusOK {
		t.Fatalf("save: %d (%s)", rec.Code, rec.Body.String())
	}

	leaks := []string{"followUp", "contactStatus", "forfeitDecision", followUpNote}
	for name, target := range map[string]string{
		"status by code":  "/api/applications/status?q=" + created.ID,
		"status by phone": "/api/applications/status?q=0810002505",
		"public list":     "/api/applications/public",
	} {
		t.Run(name, func(t *testing.T) {
			rec := app.do(t, http.MethodGet, target, nil, nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("%s: expected 200, got %d (%s)", target, rec.Code, rec.Body.String())
			}
			body := rec.Body.String()
			for _, needle := range leaks {
				if strings.Contains(body, needle) {
					t.Errorf("%s leaks %q: %s", target, needle, body)
				}
			}
		})
	}
}
