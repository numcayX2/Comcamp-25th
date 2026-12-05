package handler_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/pkg/response"
)

// Shirt size chart v2 (migration 000022): applicants moved to the new label keep their old one in
// shirt_size_legacy. It is shown to the code holder and to staff, never on the phone lookup or the
// public list, and it is cleared when staff change the size or confirm it with the applicant.

// withLegacy submits an application and stores legacy as its old-chart size, as 000022 would.
func (a *testApp) withLegacy(t *testing.T, phone, email, legacy string) string {
	t.Helper()
	created := a.submit(t, phone, email)
	row, err := a.applicant(t, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := a.appRepo.SetShirtSizeLegacyForTest(row.ID, &legacy); err != nil {
		t.Fatal(err)
	}
	return created.ID
}

func (a *testApp) legacyOf(t *testing.T, id string) *string {
	t.Helper()
	row, err := a.applicant(t, id)
	if err != nil {
		t.Fatal(err)
	}
	return row.ShirtSizeLegacy
}

func TestShirtLegacy_VisibleToCodeAndAdminOnly(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	id := app.withLegacy(t, "0810002201", "legacy1@example.com", "L")

	if got := app.status(t, id); got.ShirtSizeLegacy == nil || *got.ShirtSizeLegacy != "L" {
		t.Fatalf("code lookup: shirtSizeLegacy = %v, want L", got.ShirtSizeLegacy)
	}
	if got := app.adminView(t, token, id); got.ShirtSizeLegacy == nil || *got.ShirtSizeLegacy != "L" {
		t.Fatalf("admin list: shirtSizeLegacy = %v, want L", got.ShirtSizeLegacy)
	}
	phone := app.do(t, http.MethodGet, "/api/applications/status?q=0810002201", nil, nil)
	if phone.Code != http.StatusOK || strings.Contains(phone.Body.String(), "shirtSizeLegacy") {
		t.Fatalf("phone lookup must not carry shirtSizeLegacy: %d %s", phone.Code, phone.Body.String())
	}
	pub := app.do(t, http.MethodGet, "/api/applications/public", nil, nil)
	if pub.Code != http.StatusOK || strings.Contains(pub.Body.String(), "shirtSizeLegacy") {
		t.Fatalf("public list must not carry shirtSizeLegacy: %d %s", pub.Code, pub.Body.String())
	}
}

func TestShirtLegacy_KeptOnUnrelatedEdit(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	id := app.withLegacy(t, "0810002202", "legacy2@example.com", "L")

	rec := app.adminEdit(t, token, id, `{"school":"โรงเรียนใหม่"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("edit: %d %s", rec.Code, rec.Body.String())
	}
	if got := app.legacyOf(t, id); got == nil || *got != "L" {
		t.Fatalf("an unrelated edit must keep the legacy size, got %v", got)
	}
}

func TestShirtLegacy_ClearedOnSizeChange(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	id := app.withLegacy(t, "0810002203", "legacy3@example.com", "L")

	rec := app.adminEdit(t, token, id, `{"shirtSize":"2XL"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("edit: %d %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "shirtSizeLegacy") {
		t.Fatalf("response must drop shirtSizeLegacy after a size change: %s", rec.Body.String())
	}
	if got := app.legacyOf(t, id); got != nil {
		t.Fatalf("a size change must clear the legacy size, got %q", *got)
	}
	entries := auditEntries(app, domain.AuditProfileUpdate, id)
	if len(entries) != 1 {
		t.Fatalf("expected 1 audit entry, got %d", len(entries))
	}
	changes, _ := entries[0].Details["changes"].(map[string]map[string]string)
	if c := changes["shirtSizeLegacy"]; c["old"] != "L" || c["new"] != "" {
		t.Fatalf("audit must record shirtSizeLegacy L → \"\", got %+v", entries[0].Details["changes"])
	}
	if c := changes["shirtSize"]; c["old"] != "XL" || c["new"] != "2XL" {
		t.Fatalf("audit must record shirtSize XL → 2XL, got %+v", entries[0].Details["changes"])
	}
}

func TestShirtLegacy_ClearedOnConfirm(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	id := app.withLegacy(t, "0810002204", "legacy4@example.com", "SSS")

	rec := app.adminEdit(t, token, id, `{"confirmShirtSize":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("confirm: %d %s", rec.Code, rec.Body.String())
	}
	if got := app.legacyOf(t, id); got != nil {
		t.Fatalf("confirming must clear the legacy size, got %q", *got)
	}
	if entries := auditEntries(app, domain.AuditProfileUpdate, id); len(entries) != 1 {
		t.Fatalf("confirming must write one audit entry, got %d", len(entries))
	}

	// Nothing left to confirm: no audit row.
	plain := app.submit(t, "0810002205", "legacy5@example.com")
	rec = app.adminEdit(t, token, plain.ID, `{"confirmShirtSize":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("confirm without legacy: %d %s", rec.Code, rec.Body.String())
	}
	if entries := auditEntries(app, domain.AuditProfileUpdate, plain.ID); len(entries) != 0 {
		t.Fatalf("confirming with no legacy size must be a no-op, got %d audit entries", len(entries))
	}
}

func TestShirtSize_RejectsLegacyLabelOnSubmit(t *testing.T) {
	app := setupRelaxedApp(t)
	body := strings.Replace(applicationJSON("0810002206", "legacy6@example.com").String(), `"shirtSize":"XL"`, `"shirtSize":"SS"`, 1)
	if !strings.Contains(body, `"shirtSize":"SS"`) {
		t.Fatalf("test setup: shirtSize not replaced in %s", body)
	}
	rec := app.do(t, http.MethodPost, "/api/applications", bytes.NewBufferString(body), nil)
	wantCode(t, rec, http.StatusBadRequest, response.CodeValidation)
	var e struct{ Error string }
	_ = json.Unmarshal(rec.Body.Bytes(), &e)
	if !strings.Contains(e.Error, "S, M, L, XL, 2XL, 3XL, 4XL") {
		t.Fatalf("error must list the new sizes, got %q", e.Error)
	}
}

// A /register tab opened before migration 000022 still shows the old chart (S = 36"). Its labels
// S–4XL are valid on the new chart with a smaller chest, so the server must refuse any submission
// that does not declare the new chart instead of saving the smaller size silently.
func TestShirtSize_SubmitRequiresChartMarker(t *testing.T) {
	app := setupRelaxedApp(t)
	post := func(phone, email string, chart any) *httptest.ResponseRecorder {
		var m map[string]any
		if err := json.Unmarshal(applicationJSON(phone, email).Bytes(), &m); err != nil {
			t.Fatalf("test setup: %v", err)
		}
		delete(m, "shirtChart")
		if chart != nil {
			m["shirtChart"] = chart
		}
		b, _ := json.Marshal(m)
		return app.do(t, http.MethodPost, "/api/applications", bytes.NewBuffer(b), nil)
	}

	for _, c := range []struct {
		name  string
		chart any
	}{{"missing", nil}, {"old", 1}, {"unknown", 3}} {
		rec := post("08100022"+map[string]string{"missing": "10", "old": "11", "unknown": "12"}[c.name], c.name+"@example.com", c.chart)
		wantCode(t, rec, http.StatusBadRequest, response.CodeValidation)
		var e struct{ Error string }
		_ = json.Unmarshal(rec.Body.Bytes(), &e)
		msg := strings.ToLower(e.Error)
		// The stale bundle maps a VALIDATION_ERROR by keyword: "idempotency" shows its
		// "refresh this page" text, while "shirt" (checked earlier) would loop on "pick a size again".
		if !strings.Contains(msg, "outdated") || !strings.Contains(msg, "idempotency") {
			t.Fatalf("%s: error must say outdated + idempotency (stale tab refresh copy), got %q", c.name, e.Error)
		}
		for _, k := range []string{"shirt", "phone", "email", "grade", "province", "referral"} {
			if strings.Contains(msg, k) {
				t.Fatalf("%s: error must not contain %q (stale bundle would show the wrong copy): %q", c.name, k, e.Error)
			}
		}
	}

	rec := post("0810002213", "current@example.com", 2)
	if rec.Code != http.StatusCreated {
		t.Fatalf("shirtChart 2 must be accepted, got %d %s", rec.Code, rec.Body.String())
	}
}
