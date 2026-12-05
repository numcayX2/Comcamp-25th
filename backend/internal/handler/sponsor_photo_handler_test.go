package handler_test

// Migration 000026: an optional, consented, square profile picture (logo) on a public sponsor
// inquiry, for the money and the goods route alike. The picture is staff-only: the public list,
// the JSON admin list metadata and the email never expose its stored path.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/pkg/response"
	"comcamp25-backend/internal/service"
)

func photoPart(name string, data []byte) uploadPart { return uploadPart{"photo", name, data} }

func goodsUploadFields() map[string]string {
	return map[string]string{"name": "ร้านของ", "phone": "0812345678", "kind": "goods"}
}

func TestSponsorInquiryPhoto_UploadValidation(t *testing.T) {
	consent := func(fields map[string]string) map[string]string {
		out := map[string]string{"photoConsent": "true"}
		for k, v := range fields {
			out[k] = v
		}
		return out
	}
	pdf := []byte("%PDF-1.4\n%%EOF\n")
	gif := []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")
	bigPhoto := append(pngHeader(1024, 1024), bytes.Repeat([]byte{0}, service.MaxSponsorPhotoBytes)...)

	for name, tc := range map[string]struct {
		fields map[string]string
		parts  []uploadPart
		status int
		code   string
		msg    string
	}{
		"square 1024":            {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(1024, 1024))}, http.StatusCreated, "", ""},
		"non-square 800x600":     {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(800, 600))}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"side 150":               {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(150, 150))}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"side 199":               {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(199, 199))}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"side 200":               {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(200, 200))}, http.StatusCreated, "", ""},
		"side 2048":              {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(2048, 2048))}, http.StatusCreated, "", ""},
		"side 2049":              {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(2049, 2049))}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"over 4096":              {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(5000, 5000))}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"off by one 800x801":     {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(800, 801))}, http.StatusCreated, "", ""},
		"photo pdf":              {consent(goodsUploadFields()), []uploadPart{photoPart("logo.pdf", pdf)}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"photo gif":              {consent(goodsUploadFields()), []uploadPart{photoPart("logo.gif", gif)}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"photo empty":            {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", nil)}, http.StatusBadRequest, response.CodeValidation, "photo"},
		"photo too large":        {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", bigPhoto)}, http.StatusRequestEntityTooLarge, response.CodePayloadTooLarge, ""},
		"photo without consent":  {goodsUploadFields(), []uploadPart{photoPart("logo.png", pngHeader(512, 512))}, http.StatusBadRequest, response.CodeValidation, "photoConsent"},
		"two photos":             {consent(goodsUploadFields()), []uploadPart{photoPart("a.png", pngHeader(512, 512)), photoPart("b.png", pngHeader(512, 512))}, http.StatusBadRequest, response.CodeValidation, ""},
		"goods with photo+slip":  {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(512, 512)), validSlip()}, http.StatusBadRequest, response.CodeValidation, ""},
		"goods with photo+file":  {consent(goodsUploadFields()), []uploadPart{photoPart("logo.png", pngHeader(512, 512)), formPart("form.pdf", pdf)}, http.StatusBadRequest, response.CodeValidation, ""},
		"goods with amount":      {consent(func() map[string]string { f := goodsUploadFields(); f["amount"] = "100"; return f }()), []uploadPart{photoPart("logo.png", pngHeader(512, 512))}, http.StatusBadRequest, response.CodeValidation, ""},
		"goods with taxId":       {consent(func() map[string]string { f := goodsUploadFields(); f["taxId"] = "1101700203450"; return f }()), []uploadPart{photoPart("logo.png", pngHeader(512, 512))}, http.StatusBadRequest, response.CodeValidation, ""},
		"money with photo":       {consent(moneyWebFields()), []uploadPart{photoPart("logo.png", pngHeader(512, 512)), validSlip()}, http.StatusCreated, "", ""},
		"money photo no consent": {moneyWebFields(), []uploadPart{photoPart("logo.png", pngHeader(512, 512)), validSlip()}, http.StatusBadRequest, response.CodeValidation, "photoConsent"},
	} {
		t.Run(name, func(t *testing.T) {
			// A fresh app per case, so "rejected uploads leave nothing behind" is a real assertion.
			app := setupSponsorDeskApp(t, nil)
			rec := app.postInquiryUpload(t, tc.fields, tc.parts...)
			expectCode(t, rec, tc.status, tc.code)
			if tc.msg != "" {
				if e := decodeErr(t, rec.Body.Bytes()); !strings.Contains(e.Error, tc.msg) {
					t.Fatalf("error %q must mention %q", e.Error, tc.msg)
				}
			}
			if tc.status != http.StatusCreated {
				if list, _ := app.inquiryRepo.List(context.Background()); len(list) != 0 {
					t.Fatalf("rejected upload stored an inquiry: %+v", list)
				}
				if files := app.docFiles(t); len(files) != 0 {
					t.Fatalf("rejected upload left files: %v", files)
				}
			}
		})
	}
}

func TestSponsorInquiryPhoto_ConsentWithoutPhotoIsStoredFalse(t *testing.T) {
	app := setupSponsorDeskApp(t, nil)
	fields := goodsUploadFields()
	fields["photoConsent"] = "true"
	expectCode(t, app.postInquiryUpload(t, fields), http.StatusCreated, "")

	list, _ := app.inquiryRepo.List(context.Background())
	if len(list) != 1 || list[0].Photo != nil || list[0].PhotoConsent {
		t.Fatalf("consent without a photo must be stored false and without a file: %+v", list)
	}
	if files := app.docFiles(t); len(files) != 0 {
		t.Fatalf("consent without a photo left files: %v", files)
	}
}

func TestSponsorInquiryPhoto_GoodsWithPhotoIsStored(t *testing.T) {
	app := setupSponsorDeskApp(t, nil)
	photo := pngHeader(512, 512)
	fields := goodsUploadFields()
	fields["photoConsent"] = "true"
	expectCode(t, app.postInquiryUpload(t, fields, photoPart("logo.png", photo)), http.StatusCreated, "")

	list, _ := app.inquiryRepo.List(context.Background())
	if len(list) != 1 {
		t.Fatalf("stored inquiries = %d, want 1", len(list))
	}
	got := list[0]
	if got.Kind != domain.SponsorKindGoods || got.Photo == nil || got.Photo.MIME != "image/png" ||
		got.Photo.SizeBytes != len(photo) || !got.PhotoConsent || got.Slip != nil || got.File != nil {
		t.Fatalf("goods photo inquiry = %+v (photo %+v)", got, got.Photo)
	}
	files := app.docFiles(t)
	if len(files) != 1 || !strings.HasPrefix(files[0], "inquiry-photo-") || !strings.HasSuffix(files[0], ".png") {
		t.Fatalf("files on disk = %v", files)
	}
}

func TestSponsorInquiryPhoto_AdminViewAuditAndDelete(t *testing.T) {
	app := setupSponsorDeskApp(t, nil)
	token := app.login(t)
	expectCode(t, app.authed(t, token, http.MethodPut, "/api/admin/sponsor-notify-emails", `{"emails":["staff@example.com"]}`), http.StatusOK, "")

	photo := pngHeader(1024, 1024)
	fields := moneyWebFields()
	fields["photoConsent"] = "true"
	rec := app.postInquiryUpload(t, fields, slipPart("slip.png", encodePNG(20, 10)), photoPart("logo.png", photo))
	expectCode(t, rec, http.StatusCreated, "")

	rec = app.authed(t, token, http.MethodGet, "/api/admin/sponsor-inquiries", "")
	expectCode(t, rec, http.StatusOK, "")
	var res struct {
		Inquiries []service.SponsorInquiryEntry `json:"inquiries"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &res)
	if len(res.Inquiries) != 1 {
		t.Fatalf("admin list = %+v", res.Inquiries)
	}
	inq := res.Inquiries[0]
	if inq.Photo == nil || inq.Photo.MIME != "image/png" || inq.Photo.Size != len(photo) ||
		!inq.Photo.UploadedAt.Equal(inq.CreatedAt) || !inq.PhotoConsent {
		t.Fatalf("admin list photo = %+v (consent %v)", inq.Photo, inq.PhotoConsent)
	}
	if body := rec.Body.String(); strings.Contains(body, "sponsor-docs") || strings.Contains(body, "inquiry-photo-") {
		t.Fatal("admin list leaks the stored photo path")
	}

	// The picture itself is streamed privately and audited.
	rec = app.authed(t, token, http.MethodGet, fmt.Sprintf("/api/admin/sponsor-inquiries/%d/photo", inq.ID), "")
	expectCode(t, rec, http.StatusOK, "")
	if !bytes.Equal(rec.Body.Bytes(), photo) {
		t.Fatal("served photo differs from the upload")
	}
	for h, want := range map[string]string{
		"Content-Type":           "image/png",
		"Cache-Control":          "private, no-store",
		"X-Content-Type-Options": "nosniff",
		"Content-Disposition":    fmt.Sprintf(`inline; filename="sponsor-inquiry-photo-%d.png"`, inq.ID),
	} {
		if got := rec.Header().Get(h); got != want {
			t.Fatalf("%s = %q, want %q", h, got, want)
		}
	}
	if app.auditCount(domain.AuditSponsorInquiryPhotoView) != 1 {
		t.Fatal("photo view not audited")
	}

	// An inquiry without a picture answers 404.
	expectCode(t, app.postInquiry(t, `{"name":"ร้าน ง","phone":"0812345679","kind":"goods"}`), http.StatusCreated, "")
	var plain service.SponsorInquiryEntry
	for _, e := range app.listInquiries(t, token) {
		if e.Name == "ร้าน ง" {
			plain = e
		}
	}
	if plain.Photo != nil || plain.PhotoConsent {
		t.Fatalf("plain inquiry must have no photo: %+v", plain)
	}
	expectCode(t, app.authed(t, token, http.MethodGet, fmt.Sprintf("/api/admin/sponsor-inquiries/%d/photo", plain.ID), ""), http.StatusNotFound, response.CodeNotFound)

	// Neither the public list nor the staff email leaks the stored path.
	public := app.do(t, http.MethodGet, "/api/sponsors", nil, nil)
	expectCode(t, public, http.StatusOK, "")
	if strings.Contains(public.Body.String(), "inquiry-photo") || strings.Contains(public.Body.String(), "sponsor-docs") {
		t.Fatal("public sponsor list leaks a photo path")
	}
	app.notifier.mu.Lock()
	sent := append([]service.SponsorInquiryEmailData{}, app.notifier.sent...)
	app.notifier.mu.Unlock()
	var withPhoto []service.SponsorInquiryEmailData
	for _, n := range sent {
		if n.HasPhoto {
			withPhoto = append(withPhoto, n)
		}
	}
	if len(withPhoto) != 1 || withPhoto[0].InquiryID != inq.ID {
		t.Fatalf("photo notification = %+v (all %+v)", withPhoto, sent)
	}
	raw, _ := json.Marshal(withPhoto[0])
	if strings.Contains(string(raw), "sponsor-docs") || strings.Contains(string(raw), "inquiry-photo-") {
		t.Fatalf("email payload leaks the photo path: %s", string(raw))
	}

	// DELETE removes the picture (and the slip) after commit.
	expectCode(t, app.authed(t, token, http.MethodDelete, fmt.Sprintf("/api/admin/sponsor-inquiries/%d", inq.ID), ""), http.StatusNoContent, "")
	if files := app.docFiles(t); len(files) != 0 {
		t.Fatalf("inquiry delete must remove its photo and slip: %v", files)
	}
	expectCode(t, app.authed(t, token, http.MethodGet, fmt.Sprintf("/api/admin/sponsor-inquiries/%d/photo", inq.ID), ""), http.StatusNotFound, response.CodeNotFound)
}

func TestSponsorInquiryPhoto_AuditStoresOnlyHasPhoto(t *testing.T) {
	app := setupSponsorDeskApp(t, nil)
	fields := goodsUploadFields()
	fields["photoConsent"] = "true"
	expectCode(t, app.postInquiryUpload(t, fields, photoPart("logo.png", pngHeader(512, 512))), http.StatusCreated, "")

	for _, e := range app.auditRepo.Entries() {
		if e.Action != domain.AuditSponsorInquiryCreate {
			continue
		}
		if e.Details["hasPhoto"] != true {
			t.Fatalf("audit details must carry hasPhoto: %+v", e.Details)
		}
		raw, _ := json.Marshal(e.Details)
		if strings.Contains(string(raw), "sponsor-docs") || strings.Contains(string(raw), "image/png") {
			t.Fatalf("audit details leaked photo metadata: %s", string(raw))
		}
	}
}
