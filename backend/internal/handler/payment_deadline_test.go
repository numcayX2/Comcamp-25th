package handler_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/pkg/response"
)

// PATCH /api/admin/applications/{id}/payment-deadline (migration 000021): staff grant an unpaid
// applicant a later payment deadline so the unpaid sweep keeps the seat until then.

func (a *testApp) patchDeadline(t *testing.T, token, id, body string) *httptest.ResponseRecorder {
	t.Helper()
	return a.do(t, http.MethodPatch, "/api/admin/applications/"+id+"/payment-deadline", bytes.NewBufferString(body), bearer(token))
}

func deadlineBody(until time.Time, reason string) string {
	return fmt.Sprintf(`{"extendedUntil":%q,"reason":%q}`, until.Format(time.RFC3339), reason)
}

func TestPaymentDeadline_ExtensionHoldsTheSeatAndClearingRestoresTheSweep(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	created := app.submit(t, "0810002101", "deadline1@example.com")

	// Both normal deadlines are long gone: created + 120h and updated + 24h.
	row, err := app.applicant(t, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	backdatedUpdate := now.Add(-30 * time.Hour).Truncate(time.Second)
	if err := app.appRepo.SetTimestampsForTest(row.ID, now.Add(-130*time.Hour), backdatedUpdate); err != nil {
		t.Fatal(err)
	}

	// Sent in Bangkok time, stored and returned as UTC.
	until := now.Add(48 * time.Hour).Truncate(time.Second)
	rec := app.patchDeadline(t, token, strings.ToLower(created.ID), deadlineBody(until.In(time.FixedZone("ICT", 7*3600)), "ผู้ปกครองขอเลื่อน"))
	if rec.Code != http.StatusOK {
		t.Fatalf("grant: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var res map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	want := until.UTC().Format(time.RFC3339)
	if res["paymentExtendedUntil"] != want || res["id"] != created.ID || res["phone"] != "0810002101" {
		t.Fatalf("grant response: want admin view with paymentExtendedUntil %s, got %s", want, rec.Body.String())
	}

	// updated_at untouched (bumping it would silently add the 24h grace).
	if row, _ := app.applicant(t, created.ID); !row.UpdatedAt.Equal(backdatedUpdate) {
		t.Fatalf("updated_at changed: %v, want %v", row.UpdatedAt, backdatedUpdate)
	}

	// Audited with old, new, reason, ip, status and the acting admin.
	entries := auditEntries(app, domain.AuditPaymentDeadlineUpdate, created.ID)
	if len(entries) != 1 {
		t.Fatalf("expected 1 audit entry, got %d", len(entries))
	}
	d := entries[0].Details
	if entries[0].AdminID == nil || d["new"] != want || d["old"] != nil || d["reason"] != "ผู้ปกครองขอเลื่อน" ||
		d["status"] != domain.StatusPassed || d["ip"] == nil {
		t.Fatalf("unexpected audit entry: %+v", entries[0])
	}

	// The field is in the admin list, the lookup by code and the lookup by phone.
	if v := app.adminView(t, token, created.ID); v.PaymentExtendedUntil == nil || *v.PaymentExtendedUntil != want {
		t.Fatalf("admin list: paymentExtendedUntil = %v, want %s", v.PaymentExtendedUntil, want)
	}
	// The lookups run the sweep first: the extension keeps the application PASSED.
	byCode := app.status(t, created.ID)
	if byCode.Status != domain.StatusPassed || byCode.PaymentExtendedUntil == nil || *byCode.PaymentExtendedUntil != want {
		t.Fatalf("code lookup: %+v", byCode)
	}
	byPhone := app.phoneStatus(t, "0810002101")
	if byPhone.Status != domain.StatusPassed || byPhone.PaymentExtendedUntil == nil || *byPhone.PaymentExtendedUntil != want {
		t.Fatalf("phone lookup: %+v", byPhone)
	}

	// Never on the public applicants list.
	pub := app.do(t, http.MethodGet, "/api/applications/public", nil, nil)
	if pub.Code != http.StatusOK {
		t.Fatalf("public list: %d", pub.Code)
	}
	if strings.Contains(pub.Body.String(), "paymentExtendedUntil") || strings.Contains(pub.Body.String(), want) {
		t.Fatalf("public list leaks the payment deadline: %s", pub.Body.String())
	}

	// Clearing (null) brings back the normal deadline, which has passed: the next sweep forfeits.
	rec = app.patchDeadline(t, token, created.ID, `{"extendedUntil":null,"reason":"ยกเลิกการขยาย"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "paymentExtendedUntil") {
		t.Fatalf("clear: the field must be gone, got %s", rec.Body.String())
	}
	if row, _ := app.applicant(t, created.ID); !row.UpdatedAt.Equal(backdatedUpdate) || row.PaymentExtendedUntil != nil {
		t.Fatalf("clear: updated_at %v (want %v), extension %v", row.UpdatedAt, backdatedUpdate, row.PaymentExtendedUntil)
	}
	if entries := auditEntries(app, domain.AuditPaymentDeadlineUpdate, created.ID); len(entries) != 2 ||
		entries[1].Details["old"] != want || entries[1].Details["new"] != nil {
		t.Fatalf("clear audit: %+v", entries)
	}
	if got := app.status(t, created.ID); got.Status != domain.StatusForfeited {
		t.Fatalf("after clearing, the overdue application must be forfeited, got %s", got.Status)
	}

	// A forfeited application cannot get an extension (409, like the other state conflicts).
	wantCode(t, app.patchDeadline(t, token, created.ID, deadlineBody(until, "")), http.StatusConflict, response.CodeForbidden)
}

func TestPaymentDeadline_Validation(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	created := app.submit(t, "0810002102", "deadline2@example.com")
	now := time.Now().UTC()

	for name, body := range map[string]string{
		"absent key":       `{"reason":"x"}`,
		"empty object":     `{}`,
		"past":             deadlineBody(now.Add(-time.Hour), ""),
		"one second ago":   deadlineBody(now.Add(-time.Second), ""),
		"over 30 days":     deadlineBody(now.Add(31*24*time.Hour), ""),
		"not RFC3339":      `{"extendedUntil":"2026-12-05 23:59"}`,
		"date only":        `{"extendedUntil":"2026-12-05"}`,
		"empty string":     `{"extendedUntil":""}`,
		"number":           `{"extendedUntil":1767225600}`,
		"object":           `{"extendedUntil":{}}`,
		"reason too long":  fmt.Sprintf(`{"extendedUntil":%q,"reason":%q}`, now.Add(time.Hour).Format(time.RFC3339), strings.Repeat("ก", 501)),
		"malformed json":   `{"extendedUntil":`,
		"wrong type array": `[]`,
	} {
		t.Run(name, func(t *testing.T) {
			wantCode(t, app.patchDeadline(t, token, created.ID, body), http.StatusBadRequest, response.CodeValidation)
		})
	}
	if row, _ := app.applicant(t, created.ID); row.PaymentExtendedUntil != nil {
		t.Fatalf("a refused request must not change anything, got %v", row.PaymentExtendedUntil)
	}
	if n := len(auditEntries(app, domain.AuditPaymentDeadlineUpdate, created.ID)); n != 0 {
		t.Fatalf("a refused request must not be audited as a change, got %d entries", n)
	}

	// 30 days is the limit, inclusive.
	if rec := app.patchDeadline(t, token, created.ID, deadlineBody(now.Add(30*24*time.Hour-time.Minute), "")); rec.Code != http.StatusOK {
		t.Fatalf("29d23h59m: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}

	// Unknown code: 404.
	wantCode(t, app.patchDeadline(t, token, "CC25-000000", deadlineBody(now.Add(time.Hour), "")), http.StatusNotFound, response.CodeNotFound)

	// Not unpaid-active any more: 409.
	rejected := app.submit(t, "0810002103", "deadline3@example.com")
	if rec := app.patchStatus(t, token, rejected.ID, domain.StatusRejected); rec.Code != http.StatusOK {
		t.Fatalf("reject: %d (%s)", rec.Code, rec.Body.String())
	}
	wantCode(t, app.patchDeadline(t, token, rejected.ID, deadlineBody(now.Add(time.Hour), "")), http.StatusConflict, response.CodeForbidden)
	confirmed := app.submit(t, "0810002104", "deadline4@example.com")
	if rec := app.patchStatus(t, token, confirmed.ID, domain.StatusConfirmed); rec.Code != http.StatusOK {
		t.Fatalf("confirm: %d (%s)", rec.Code, rec.Body.String())
	}
	wantCode(t, app.patchDeadline(t, token, confirmed.ID, deadlineBody(now.Add(time.Hour), "")), http.StatusConflict, response.CodeForbidden)
}

func TestPaymentDeadline_RequiresAnAdmin(t *testing.T) {
	app := setupUnlimitedApp(t)
	created := app.submit(t, "0810002105", "deadline5@example.com")
	body := deadlineBody(time.Now().Add(time.Hour), "")

	if rec := app.do(t, http.MethodPatch, "/api/admin/applications/"+created.ID+"/payment-deadline", bytes.NewBufferString(body), nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no token: expected 401, got %d", rec.Code)
	}
	token, _ := app.loginAs(t, "deadline-auditor", domain.AdminRole("auditor"))
	wantCode(t, app.patchDeadline(t, token, created.ID, body), http.StatusForbidden, response.CodeForbidden)
	if row, _ := app.applicant(t, created.ID); row.PaymentExtendedUntil != nil {
		t.Fatalf("a refused request changed the deadline: %v", row.PaymentExtendedUntil)
	}
}
