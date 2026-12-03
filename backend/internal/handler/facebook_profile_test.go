package handler_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/pkg/response"
	"comcamp25-backend/internal/service"
)

// Optional Facebook profile (migration 000023): staff-only contact data. It is stored normalized,
// returned by /api/admin/* only, and never appears in a public answer, an email or an audit value.

const (
	fbRawURL    = "m.facebook.com/somchai.fbprobe?mibextid=ZbWKwL"
	fbStoredURL = "https://www.facebook.com/somchai.fbprobe"
	fbName      = "Somchai FbProbe"
)

// submitWithFacebook registers an application whose JSON body carries extra fields.
func (a *testApp) submitWithFacebook(t *testing.T, phone, email string, extra map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(applicationJSON(phone, email).Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	for k, v := range extra {
		m[k] = v
	}
	body, _ := json.Marshal(m)
	return a.do(t, http.MethodPost, "/api/applications", bytes.NewBuffer(body), nil)
}

func wantNoFacebook(t *testing.T, where, body string) {
	t.Helper()
	for _, probe := range []string{"facebook", "fbprobe", "FbProbe"} {
		if strings.Contains(strings.ToLower(body), strings.ToLower(probe)) {
			t.Fatalf("%s must not carry the Facebook profile (%q found): %s", where, probe, body)
		}
	}
}

func TestFacebook_SubmitStoresNormalizedAndOnlyAdminSeesIt(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	rec := app.submitWithFacebook(t, "0810002301", "fb1@example.com", map[string]any{
		"facebookUrl": " ​" + fbRawURL + " ", "facebookName": "  Somchai ​  FbProbe ",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("submit: %d %s", rec.Code, rec.Body.String())
	}
	wantNoFacebook(t, "the receipt", rec.Body.String())
	var created service.ApplicationResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &created)

	row, err := app.applicant(t, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if row.FacebookURL == nil || *row.FacebookURL != fbStoredURL || row.FacebookName == nil || *row.FacebookName != fbName {
		t.Fatalf("stored facebook = %v / %v", row.FacebookURL, row.FacebookName)
	}

	byCode := app.do(t, http.MethodGet, "/api/applications/status?q="+created.ID, nil, nil)
	if byCode.Code != http.StatusOK {
		t.Fatalf("code lookup: %d %s", byCode.Code, byCode.Body.String())
	}
	wantNoFacebook(t, "the code lookup", byCode.Body.String())
	byPhone := app.do(t, http.MethodGet, "/api/applications/status?q=0810002301", nil, nil)
	if byPhone.Code != http.StatusOK {
		t.Fatalf("phone lookup: %d %s", byPhone.Code, byPhone.Body.String())
	}
	wantNoFacebook(t, "the phone lookup", byPhone.Body.String())
	pub := app.do(t, http.MethodGet, "/api/applications/public", nil, nil)
	if pub.Code != http.StatusOK {
		t.Fatalf("public list: %d", pub.Code)
	}
	wantNoFacebook(t, "the public list", pub.Body.String())
	confirm := app.do(t, http.MethodPost, "/api/applications/"+created.ID+"/confirm", bytes.NewBufferString(`{"confirmed":true}`), nil)
	wantNoFacebook(t, "the confirm answer", confirm.Body.String())

	got := app.adminView(t, token, created.ID)
	if got.FacebookURL != fbStoredURL || got.FacebookName != fbName {
		t.Fatalf("admin list facebook = %q / %q", got.FacebookURL, got.FacebookName)
	}
}

func TestFacebook_BlankOrMissingStoresNull(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	for i, extra := range []map[string]any{
		nil,
		{"facebookUrl": "", "facebookName": ""},
		{"facebookUrl": " ​ ", "facebookName": "​  "},
	} {
		phone := fmt.Sprintf("08100023%02d", 10+i)
		rec := app.submitWithFacebook(t, phone, fmt.Sprintf("fbblank%d@example.com", i), extra)
		if rec.Code != http.StatusCreated {
			t.Fatalf("%d: submit: %d %s", i, rec.Code, rec.Body.String())
		}
		var created service.ApplicationResponse
		_ = json.Unmarshal(rec.Body.Bytes(), &created)
		row, err := app.applicant(t, created.ID)
		if err != nil {
			t.Fatal(err)
		}
		if row.FacebookURL != nil || row.FacebookName != nil {
			t.Fatalf("%d: blank facebook must be NULL, got %v / %v", i, row.FacebookURL, row.FacebookName)
		}
		admin := app.do(t, http.MethodGet, "/api/admin/applications", nil, bearer(token))
		if strings.Contains(admin.Body.String(), `"facebookUrl"`) || strings.Contains(admin.Body.String(), `"facebookName"`) {
			t.Fatalf("%d: blank facebook must be omitted from the admin answer: %s", i, admin.Body.String())
		}
	}
}

func TestFacebook_SubmitRefusesInvalidValues(t *testing.T) {
	app := setupRelaxedApp(t)
	for i, extra := range []map[string]any{
		{"facebookUrl": "https://evil.com/somchai"},
		{"facebookUrl": "javascript:alert(1)"},
		{"facebookUrl": "https://facebook.com@evil.com/x"},
		{"facebookUrl": "https://facebook.com:8443/somchai"},
		{"facebookName": strings.Repeat("ก", 101)},
		{"facebookName": "Somchai\u0007"},
	} {
		phone := fmt.Sprintf("08100023%02d", 20+i)
		rec := app.submitWithFacebook(t, phone, fmt.Sprintf("fbbad%d@example.com", i), extra)
		wantCode(t, rec, http.StatusBadRequest, response.CodeValidation)
		var e struct{ Error string }
		_ = json.Unmarshal(rec.Body.Bytes(), &e)
		msg := strings.ToLower(e.Error)
		// /register maps VALIDATION_ERROR by keyword: it must land on the Facebook copy, not phone/email.
		if !strings.Contains(msg, "facebook") || strings.Contains(msg, "phone") || strings.Contains(msg, "email") {
			t.Fatalf("%d: error %q must name facebook only", i, e.Error)
		}
		if row, _ := app.appRepo.GetByPhone(context.Background(), phone); row != nil {
			t.Fatalf("%d: refused application was stored", i)
		}
	}
}

func TestFacebook_AdminEditNormalizesAndAuditsNamesOnly(t *testing.T) {
	app := setupRelaxedApp(t)
	token := app.login(t)
	rec := app.submitWithFacebook(t, "0810002330", "fbedit@example.com", map[string]any{
		"facebookUrl": "facebook.com/old.fbprobe", "facebookName": "Old FbProbe",
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("submit: %d %s", rec.Code, rec.Body.String())
	}
	var created service.ApplicationResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &created)

	edit := app.adminEdit(t, token, created.ID, `{"facebookUrl":"fb.com/profile.php?id=100012345678901&sk=about","facebookName":" New  FbProbe "}`)
	if edit.Code != http.StatusOK {
		t.Fatalf("edit: %d %s", edit.Code, edit.Body.String())
	}
	var res service.ApplicationResponse
	_ = json.Unmarshal(edit.Body.Bytes(), &res)
	if res.FacebookURL != "https://www.facebook.com/profile.php?id=100012345678901" || res.FacebookName != "New FbProbe" {
		t.Fatalf("edit answer facebook = %q / %q", res.FacebookURL, res.FacebookName)
	}

	entries := auditEntries(app, domain.AuditProfileUpdate, created.ID)
	if len(entries) != 1 {
		t.Fatalf("audit entries = %d, want 1", len(entries))
	}
	changes, _ := entries[0].Details["changes"].(map[string]map[string]string)
	for _, f := range []string{"facebookUrl", "facebookName"} {
		c, ok := changes[f]
		if !ok {
			t.Fatalf("audit must name %s as changed: %+v", f, entries[0].Details)
		}
		if len(c) != 0 {
			t.Fatalf("audit must not carry %s values: %+v", f, c)
		}
	}
	details, _ := json.Marshal(entries[0].Details)
	wantNoFacebookValue := func(s string) {
		for _, v := range []string{"fbprobe", "FbProbe", "100012345678901", "facebook.com"} {
			if strings.Contains(s, v) {
				t.Fatalf("audit leaked %q: %s", v, s)
			}
		}
	}
	wantNoFacebookValue(string(details))

	// An unrelated edit keeps the profile; a blank value clears it to NULL.
	if rec := app.adminEdit(t, token, created.ID, `{"school":"โรงเรียนใหม่"}`); rec.Code != http.StatusOK {
		t.Fatalf("unrelated edit: %d %s", rec.Code, rec.Body.String())
	}
	if row, _ := app.applicant(t, created.ID); row.FacebookURL == nil || row.FacebookName == nil {
		t.Fatal("an unrelated edit must keep the Facebook profile")
	}
	if rec := app.adminEdit(t, token, created.ID, `{"facebookUrl":"","facebookName":" "}`); rec.Code != http.StatusOK {
		t.Fatalf("clear: %d %s", rec.Code, rec.Body.String())
	}
	if row, _ := app.applicant(t, created.ID); row.FacebookURL != nil || row.FacebookName != nil {
		t.Fatalf("clearing must store NULL, got %v / %v", row.FacebookURL, row.FacebookName)
	}
	for _, e := range auditEntries(app, domain.AuditProfileUpdate, created.ID) {
		b, _ := json.Marshal(e.Details)
		wantNoFacebookValue(string(b))
	}

	bad := app.adminEdit(t, token, created.ID, `{"facebookUrl":"https://evil.com/x"}`)
	wantCode(t, bad, http.StatusBadRequest, response.CodeValidation)
}

// ---- sponsors ----

func TestFacebook_SponsorInquiryAllRoutesStoreItAndEmailsOmitIt(t *testing.T) {
	app := setupSponsorDeskApp(t, nil)
	token := app.login(t)
	expectCode(t, app.authed(t, token, http.MethodPut, "/api/admin/sponsor-notify-emails", `{"emails":["staff@example.com"]}`), http.StatusOK, "")

	// Goods through the JSON route.
	expectCode(t, app.postInquiry(t, `{"name":"ร้าน ก","phone":"0812345678","kind":"goods","facebookUrl":"`+fbRawURL+`","facebookName":" Somchai  FbProbe "}`), http.StatusCreated, "")
	// Money, web mode (typed tax ID + address).
	web := moneyWebFields()
	web["facebookUrl"], web["facebookName"] = "https://web.facebook.com/shop.fbprobe#x", "Shop FbProbe"
	expectCode(t, app.postInquiryUpload(t, web, validSlip()), http.StatusCreated, "")
	// Money with the filled form attached: unlike the tax fields, the profile is kept.
	expectCode(t, app.postInquiryUpload(t, map[string]string{
		"name": "ร้าน ข", "phone": "0812345670", "amount": "500",
		"facebookUrl": "facebook.com/share/1AbCdEfGhJ?mibextid=wwXIfr", "facebookName": "Form FbProbe",
	}, formPart("form.pdf", []byte("%PDF-1.4\n%%EOF\n")), validSlip()), http.StatusCreated, "")

	want := map[string][2]string{
		"ร้าน ก": {fbStoredURL, fbName},
		"ร้าน":   {"https://www.facebook.com/shop.fbprobe", "Shop FbProbe"},
		"ร้าน ข": {"https://www.facebook.com/share/1AbCdEfGhJ/", "Form FbProbe"},
	}
	list := app.listInquiries(t, token)
	if len(list) != 3 {
		t.Fatalf("inquiries = %d, want 3", len(list))
	}
	for _, e := range list {
		w, ok := want[e.Name]
		if !ok || e.FacebookURL != w[0] || e.FacebookName != w[1] {
			t.Fatalf("inquiry %q facebook = %q / %q, want %v", e.Name, e.FacebookURL, e.FacebookName, w)
		}
	}

	app.notifier.mu.Lock()
	defer app.notifier.mu.Unlock()
	if len(app.notifier.sent) != 3 {
		t.Fatalf("notifications = %d, want 3", len(app.notifier.sent))
	}
	for _, n := range app.notifier.sent {
		raw, _ := json.Marshal(n)
		wantNoFacebook(t, "the sponsor notification", string(raw))
	}
	for _, e := range app.auditRepo.Entries() {
		if e.Action == domain.AuditSponsorInquiryCreate {
			raw, _ := json.Marshal(e.Details)
			wantNoFacebook(t, "the inquiry audit", string(raw))
		}
	}
}

func TestFacebook_SponsorInquiryRefusesInvalidLinkWithoutFiles(t *testing.T) {
	app := setupSponsorDeskApp(t, nil)
	expectCode(t, app.postInquiry(t, `{"name":"ร้าน","phone":"0812345678","kind":"goods","facebookUrl":"https://evil.com/x"}`),
		http.StatusBadRequest, response.CodeValidation)
	expectCode(t, app.postInquiry(t, `{"name":"ร้าน","phone":"0812345678","kind":"goods","facebookName":"`+strings.Repeat("a", 101)+`"}`),
		http.StatusBadRequest, response.CodeValidation)
	web := moneyWebFields()
	web["facebookUrl"] = "javascript:alert(1)"
	expectCode(t, app.postInquiryUpload(t, web, validSlip()), http.StatusBadRequest, response.CodeValidation)
	if list, _ := app.inquiryRepo.List(context.Background()); len(list) != 0 {
		t.Fatalf("refused inquiries were stored: %d", len(list))
	}
	if files := app.docFiles(t); len(files) != 0 {
		t.Fatalf("a refused upload left files: %v", files)
	}
}

func TestFacebook_SponsorDonationCreateUpdateAuditNamesOnly(t *testing.T) {
	app := setupSponsorDeskApp(t, nil)
	token := app.login(t)
	d := app.createDonation(t, token, `{"donorName":"ร้าน","kind":"goods","goodsDescription":"น้ำดื่ม","facebookUrl":"`+fbRawURL+`","facebookName":"Somchai FbProbe"}`)
	if d.FacebookURL != fbStoredURL || d.FacebookName != fbName {
		t.Fatalf("created donation facebook = %q / %q", d.FacebookURL, d.FacebookName)
	}

	rec := app.authed(t, token, http.MethodPatch, fmt.Sprintf("/api/admin/sponsor-donations/%d", d.ID),
		`{"donorName":"ร้าน","kind":"goods","goodsDescription":"น้ำดื่ม","facebookUrl":"facebook.com/profile.php?id=42","facebookName":"New FbProbe"}`)
	expectCode(t, rec, http.StatusOK, "")
	var updated service.SponsorDonationEntry
	_ = json.Unmarshal(rec.Body.Bytes(), &updated)
	if updated.FacebookURL != "https://www.facebook.com/profile.php?id=42" || updated.FacebookName != "New FbProbe" {
		t.Fatalf("updated donation facebook = %q / %q", updated.FacebookURL, updated.FacebookName)
	}
	var fields []string
	for _, e := range app.auditRepo.Entries() {
		if e.Action == domain.AuditSponsorDonationUpdate {
			raw, _ := json.Marshal(e.Details)
			wantNoFacebook(t, "the donation audit values", strings.ReplaceAll(strings.ReplaceAll(string(raw), `"facebookUrl"`, ""), `"facebookName"`, ""))
			fields, _ = e.Details["fields"].([]string)
		}
	}
	if strings.Join(fields, ",") != "facebookUrl,facebookName" {
		t.Fatalf("audit fields = %v, want facebookUrl,facebookName", fields)
	}

	// PATCH replaces every field: leaving them out clears them.
	rec = app.authed(t, token, http.MethodPatch, fmt.Sprintf("/api/admin/sponsor-donations/%d", d.ID),
		`{"donorName":"ร้าน","kind":"goods","goodsDescription":"น้ำดื่ม"}`)
	expectCode(t, rec, http.StatusOK, "")
	stored, _ := app.donationRepo.GetByID(context.Background(), d.ID)
	if stored.FacebookURL != "" || stored.FacebookName != "" {
		t.Fatalf("PATCH without the profile must clear it, got %q / %q", stored.FacebookURL, stored.FacebookName)
	}

	expectCode(t, app.authed(t, token, http.MethodPost, "/api/admin/sponsor-donations",
		`{"donorName":"ร้าน","kind":"money","amount":"1","facebookUrl":"https://evil.com/x"}`), http.StatusBadRequest, response.CodeValidation)
}
