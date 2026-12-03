package handler_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/pkg/response"
	"comcamp25-backend/internal/repository/memory"
	"comcamp25-backend/internal/server"
	"comcamp25-backend/internal/service"
)

type sponsorThanksTestApp struct {
	http.Handler
	thanksRepo *memory.MemorySponsorThanksRepo
	auditRepo  *memory.MemoryAuditRepo
	imageDir   string
	adminID    int64
}

func setupSponsorThanksTestApp(t *testing.T) *sponsorThanksTestApp {
	t.Helper()

	appRepo := memory.NewMemoryApplicantRepo()
	setRepo := memory.NewMemorySettingRepo()
	admRepo := memory.NewMemoryAdminRepo()
	payRepo := memory.NewMemoryPaymentRepo(appRepo)
	thanksRepo := memory.NewMemorySponsorThanksRepo(appRepo.Audit())

	hash, err := service.HashPassword(testAdminPass)
	if err != nil {
		t.Fatal(err)
	}
	admin := &domain.Admin{
		Username:     testAdminUser,
		PasswordHash: hash,
		FullName:     "Thanks Admin",
		Role:         domain.RoleAdmin,
		IsActive:     true,
	}
	if err := admRepo.Create(context.Background(), admin); err != nil {
		t.Fatal(err)
	}

	uploadDir := t.TempDir()
	jwtSecret := "test-jwt-secret-key-32-characters-long"
	settingSvc := service.NewSettingService(setRepo, appRepo, appRepo.Audit())
	applicantSvc := service.NewApplicantService(appRepo, setRepo, payRepo).
		WithAudit(appRepo.Audit()).
		WithOnSeatChange(settingSvc.InvalidatePublicCache)
	paymentSvc := service.NewPaymentService(payRepo, appRepo, setRepo, appRepo.Audit(), uploadDir).
		WithOnStatusChange(applicantSvc.InvalidatePublicList)

	router := server.NewRouter(server.Services{
		Auth:          service.NewAuthService(admRepo, appRepo.Audit(), jwtSecret),
		Applicant:     applicantSvc,
		Setting:       settingSvc,
		Payment:       paymentSvc,
		SponsorThanks: service.NewSponsorThanksService(thanksRepo, uploadDir),
	}, server.Options{
		AllowedOrigins: []string{"http://localhost:4321"},
		RateLimits:     server.DefaultRateLimits(),
	})

	return &sponsorThanksTestApp{
		Handler:    router,
		thanksRepo: thanksRepo,
		auditRepo:  appRepo.Audit(),
		imageDir:   filepath.Join(uploadDir, "sponsor-thanks"),
		adminID:    admin.ID,
	}
}

func (a *sponsorThanksTestApp) do(t *testing.T, method, target string, body io.Reader, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, body)
	if body != nil && headers["Content-Type"] == "" {
		req.Header.Set("Content-Type", "application/json")
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	a.ServeHTTP(rec, req)
	return rec
}

func (a *sponsorThanksTestApp) login(t *testing.T) string {
	t.Helper()
	body := fmt.Sprintf(`{"username":%q,"password":%q}`, testAdminUser, testAdminPass)
	rec := a.do(t, http.MethodPost, "/api/auth/login", bytes.NewBufferString(body), nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("login: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	var res struct {
		Token string `json:"token"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &res)
	if res.Token == "" {
		t.Fatal("login: empty token")
	}
	return res.Token
}

func sponsorThanksMultipart(t *testing.T, fields map[string]string, fileName string, fileData []byte) (*bytes.Buffer, string) {
	t.Helper()
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	for k, v := range fields {
		if err := w.WriteField(k, v); err != nil {
			t.Fatal(err)
		}
	}
	if fileName != "" {
		part, err := w.CreateFormFile("image", fileName)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := part.Write(fileData); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return &buf, w.FormDataContentType()
}

func (a *sponsorThanksTestApp) create(t *testing.T, token string, fields map[string]string, fileName string, fileData []byte) *httptest.ResponseRecorder {
	t.Helper()
	body, ct := sponsorThanksMultipart(t, fields, fileName, fileData)
	headers := map[string]string{"Content-Type": ct}
	if token != "" {
		headers["Authorization"] = "Bearer " + token
	}
	return a.do(t, http.MethodPost, "/api/admin/sponsor-thanks", body, headers)
}

func (a *sponsorThanksTestApp) patch(t *testing.T, token, id string, fields map[string]string, fileName string, fileData []byte) *httptest.ResponseRecorder {
	t.Helper()
	body, ct := sponsorThanksMultipart(t, fields, fileName, fileData)
	headers := map[string]string{"Content-Type": ct}
	if token != "" {
		headers["Authorization"] = "Bearer " + token
	}
	return a.do(t, http.MethodPatch, "/api/admin/sponsor-thanks/"+id, body, headers)
}

func (a *sponsorThanksTestApp) imageFiles(t *testing.T) []string {
	t.Helper()
	entries, err := os.ReadDir(a.imageDir)
	if err != nil {
		t.Fatalf("read poster dir: %v", err)
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	return names
}

func TestSponsorThanks_PublicListEmpty(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	rec := app.do(t, http.MethodGet, "/api/sponsor-thanks", nil, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/sponsor-thanks: expected 200, got %d (%s)", rec.Code, rec.Body.String())
	}
	if got := strings.TrimSpace(rec.Body.String()); got != `{"posters":[]}` {
		t.Fatalf("empty posters body = %q, want %q", got, `{"posters":[]}`)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", cc)
	}
}

func TestSponsorThanks_CreateListImageAndAudit(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	token := app.login(t)

	poster := encodePNG(526, 526)
	alt := "ขอบคุณ ร้าน ทีเอส.อิเล็คทริค ร่วมสมทบทุนสนับสนุนงบประมาณ"
	rec := app.create(t, token, map[string]string{"alt": "  " + alt + "  "}, "poster.png", poster)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /api/admin/sponsor-thanks: expected 201, got %d (%s)", rec.Code, rec.Body.String())
	}

	var created service.AdminSponsorThanksEntry
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created: %v", err)
	}
	if created.Alt != alt || created.Width != 526 || created.Height != 526 || created.SortOrder != 0 {
		t.Fatalf("unexpected created poster: %+v", created)
	}
	if !strings.HasPrefix(created.ImageURL, "/api/sponsor-thanks/"+created.ID+"/image?v=") || len(strings.TrimPrefix(created.ImageURL, "/api/sponsor-thanks/"+created.ID+"/image?v=")) != 12 {
		t.Fatalf("unexpected imageUrl: %q", created.ImageURL)
	}

	pub := app.do(t, http.MethodGet, "/api/sponsor-thanks", nil, nil)
	if pub.Code != http.StatusOK {
		t.Fatalf("GET list: expected 200, got %d", pub.Code)
	}
	var publicBody struct {
		Posters []service.PublicSponsorThanksEntry `json:"posters"`
	}
	if err := json.Unmarshal(pub.Body.Bytes(), &publicBody); err != nil {
		t.Fatalf("decode public list: %v", err)
	}
	if len(publicBody.Posters) != 1 {
		t.Fatalf("expected 1 poster, got %+v", publicBody.Posters)
	}
	if publicBody.Posters[0].Alt != alt || publicBody.Posters[0].ID != created.ID || publicBody.Posters[0].Width != 526 {
		t.Fatalf("unexpected public poster: %+v", publicBody.Posters[0])
	}

	imageRec := app.do(t, http.MethodGet, created.ImageURL, nil, nil)
	if imageRec.Code != http.StatusOK {
		t.Fatalf("GET image: expected 200, got %d (%s)", imageRec.Code, imageRec.Body.String())
	}
	if !bytes.Equal(imageRec.Body.Bytes(), poster) {
		t.Fatalf("image bytes mismatch: got %d bytes, want %d bytes", imageRec.Body.Len(), len(poster))
	}
	if ct := imageRec.Header().Get("Content-Type"); ct != "image/png" {
		t.Errorf("Content-Type = %q, want image/png", ct)
	}
	if cc := imageRec.Header().Get("Cache-Control"); cc != "public, max-age=86400" {
		t.Errorf("Cache-Control = %q, want public, max-age=86400", cc)
	}
	if nosniff := imageRec.Header().Get("X-Content-Type-Options"); nosniff != "nosniff" {
		t.Errorf("X-Content-Type-Options = %q, want nosniff", nosniff)
	}

	var found bool
	for _, e := range app.auditRepo.Entries() {
		if e.Action == domain.AuditSponsorThanksCreate && e.TargetType == domain.AuditTargetSponsorThanks && e.TargetID == created.ID {
			found = true
			if e.AdminID == nil || *e.AdminID != app.adminID {
				t.Errorf("audit AdminID = %v, want %d", e.AdminID, app.adminID)
			}
			if e.Details["mime"] != "image/png" {
				t.Errorf("audit mime = %v, want image/png", e.Details["mime"])
			}
		}
	}
	if !found {
		t.Fatalf("expected sponsor.thanks.create audit row, got %+v", app.auditRepo.Entries())
	}
}

func TestSponsorThanks_PublicJSONKeySetIsExact(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	token := app.login(t)

	rec := app.create(t, token, map[string]string{"alt": "Key Check"}, "poster.png", encodePNG(400, 400))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: expected 201, got %d (%s)", rec.Code, rec.Body.String())
	}

	pub := app.do(t, http.MethodGet, "/api/sponsor-thanks", nil, nil)
	if pub.Code != http.StatusOK {
		t.Fatalf("GET /api/sponsor-thanks: expected 200, got %d", pub.Code)
	}

	var top map[string]any
	if err := json.Unmarshal(pub.Body.Bytes(), &top); err != nil {
		t.Fatalf("decode public list: %v", err)
	}
	if got := keysOf(top); strings.Join(got, ",") != "posters" {
		t.Fatalf("top-level keys = %v, want [posters]", got)
	}
	list, ok := top["posters"].([]any)
	if !ok || len(list) != 1 {
		t.Fatalf("expected 1 poster, got %v", top["posters"])
	}
	row, ok := list[0].(map[string]any)
	if !ok {
		t.Fatalf("row is %T, want object", list[0])
	}
	wantKeys := "alt,height,id,imageUrl,width"
	if got := strings.Join(keysOf(row), ","); got != wantKeys {
		t.Fatalf("public poster keys = %q, want exact %q", got, wantKeys)
	}

	raw := pub.Body.String()
	for _, forbidden := range []string{"imagePath", "imageHash", "imageMime", "sortOrder", "createdAt", "updatedAt", `"sponsor-thanks/`, ".png", ".jpg", ".webp"} {
		if strings.Contains(raw, forbidden) {
			t.Errorf("public posters response leaks %q: %s", forbidden, raw)
		}
	}
}

func TestSponsorThanks_RejectsNonSquareSVGAndDims(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	token := app.login(t)

	svg := []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)
	cases := []struct {
		name string
		w, h int
		file string
		data []byte
		code string
	}{
		{name: "non-square", file: "poster.png", data: encodePNG(526, 400), code: response.CodeValidation},
		{name: "too-small", file: "poster.png", data: encodePNG(399, 399), code: response.CodeValidation},
		{name: "svg", file: "poster.svg", data: svg, code: response.CodeValidation},
		{name: "svg-as-png-name", file: "poster.png", data: svg, code: response.CodeValidation},
		{name: "gif", file: "poster.gif", data: gifBytes, code: response.CodeValidation},
	}
	for _, tc := range cases {
		rec := app.create(t, token, map[string]string{"alt": "Bad Poster"}, tc.file, tc.data)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: expected 400, got %d (%s)", tc.name, rec.Code, rec.Body.String())
			continue
		}
		if e := decodeErr(t, rec.Body.Bytes()); e.Code != tc.code {
			t.Errorf("%s: code = %q, want %s", tc.name, e.Code, tc.code)
		}
	}
	if files := app.imageFiles(t); len(files) != 0 {
		t.Fatalf("rejected uploads left %d files", len(files))
	}

	if rec := app.create(t, token, map[string]string{"alt": "No Image"}, "", nil); rec.Code != http.StatusBadRequest {
		t.Fatalf("missing image: expected 400, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := app.create(t, token, map[string]string{"alt": ""}, "poster.png", encodePNG(400, 400)); rec.Code != http.StatusBadRequest {
		t.Fatalf("empty alt: expected 400, got %d (%s)", rec.Code, rec.Body.String())
	}
	if rec := app.create(t, token, map[string]string{"alt": strings.Repeat("ก", 161)}, "poster.png", encodePNG(400, 400)); rec.Code != http.StatusBadRequest {
		t.Fatalf("alt too long: expected 400, got %d (%s)", rec.Code, rec.Body.String())
	}
}

func TestSponsorThanks_RejectsOver3MB(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	token := app.login(t)

	for _, size := range []int{(3 << 20) + 1, (3 << 20) + (256 << 10)} {
		big := make([]byte, size)
		copy(big, encodePNG(526, 526))
		rec := app.create(t, token, map[string]string{"alt": "Huge Poster"}, "big.png", big)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("size=%d: expected 413, got %d (%s)", size, rec.Code, rec.Body.String())
		}
		if e := decodeErr(t, rec.Body.Bytes()); e.Code != response.CodePayloadTooLarge {
			t.Fatalf("size=%d: code = %q, want %s", size, e.Code, response.CodePayloadTooLarge)
		}
	}
	if files := app.imageFiles(t); len(files) != 0 {
		t.Fatalf("oversize uploads left %d files", len(files))
	}
}

func TestSponsorThanks_ReorderAndPatchAlt(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	token := app.login(t)

	var ids []string
	for _, alt := range []string{"First", "Second", "Third"} {
		rec := app.create(t, token, map[string]string{"alt": alt}, "poster.png", encodePNG(400, 400))
		if rec.Code != http.StatusCreated {
			t.Fatalf("create %s: %d (%s)", alt, rec.Code, rec.Body.String())
		}
		var created service.AdminSponsorThanksEntry
		_ = json.Unmarshal(rec.Body.Bytes(), &created)
		ids = append(ids, created.ID)
	}

	badMissing := app.do(t, http.MethodPut, "/api/admin/sponsor-thanks/order",
		bytes.NewBufferString(fmt.Sprintf(`{"ids":["%s","%s"]}`, ids[0], ids[1])), bearer(token))
	if badMissing.Code != http.StatusBadRequest {
		t.Fatalf("reorder missing id: expected 400, got %d (%s)", badMissing.Code, badMissing.Body.String())
	}
	badDup := app.do(t, http.MethodPut, "/api/admin/sponsor-thanks/order",
		bytes.NewBufferString(fmt.Sprintf(`{"ids":["%s","%s","%s"]}`, ids[0], ids[0], ids[1])), bearer(token))
	if badDup.Code != http.StatusBadRequest {
		t.Fatalf("reorder duplicate id: expected 400, got %d (%s)", badDup.Code, badDup.Body.String())
	}
	badUnknown := app.do(t, http.MethodPut, "/api/admin/sponsor-thanks/order",
		bytes.NewBufferString(`{"ids":["00000000-0000-4000-8000-000000000000"]}`), bearer(token))
	if badUnknown.Code != http.StatusBadRequest {
		t.Fatalf("reorder unknown id: expected 400, got %d (%s)", badUnknown.Code, badUnknown.Body.String())
	}

	okBody := fmt.Sprintf(`{"ids":["%s","%s","%s"]}`, ids[2], ids[0], ids[1])
	okRec := app.do(t, http.MethodPut, "/api/admin/sponsor-thanks/order", bytes.NewBufferString(okBody), bearer(token))
	if okRec.Code != http.StatusOK {
		t.Fatalf("reorder valid: expected 200, got %d (%s)", okRec.Code, okRec.Body.String())
	}
	var reordered service.AdminSponsorThanksResponse
	_ = json.Unmarshal(okRec.Body.Bytes(), &reordered)
	if len(reordered.Posters) != 3 || reordered.Posters[0].ID != ids[2] || reordered.Posters[1].ID != ids[0] || reordered.Posters[2].ID != ids[1] {
		t.Fatalf("unexpected reordered list: %+v", reordered.Posters)
	}

	pubRec := app.do(t, http.MethodGet, "/api/sponsor-thanks", nil, nil)
	var pub service.PublicSponsorThanksResponse
	_ = json.Unmarshal(pubRec.Body.Bytes(), &pub)
	if len(pub.Posters) != 3 || pub.Posters[0].Alt != "Third" || pub.Posters[1].Alt != "First" || pub.Posters[2].Alt != "Second" {
		t.Fatalf("public list did not reflect reorder: %+v", pub.Posters)
	}

	newAlt := "ขอบคุณผู้สนับสนุน (แก้ไขแล้ว)"
	patchRec := app.patch(t, token, ids[0], map[string]string{"alt": newAlt}, "", nil)
	if patchRec.Code != http.StatusOK {
		t.Fatalf("patch alt: expected 200, got %d (%s)", patchRec.Code, patchRec.Body.String())
	}
	pubRec = app.do(t, http.MethodGet, "/api/sponsor-thanks", nil, nil)
	pub = service.PublicSponsorThanksResponse{}
	_ = json.Unmarshal(pubRec.Body.Bytes(), &pub)
	if len(pub.Posters) != 3 || pub.Posters[1].Alt != newAlt {
		t.Fatalf("public list did not show new alt: %+v", pub.Posters)
	}

	var sawReorder bool
	for _, e := range app.auditRepo.Entries() {
		if e.Action == domain.AuditSponsorThanksReorder {
			sawReorder = true
		}
	}
	if !sawReorder {
		t.Fatal("expected sponsor.thanks.reorder audit entry")
	}
}

func TestSponsorThanks_ReplaceImageDeletesOldFile(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	token := app.login(t)

	oldPNG := encodePNG(400, 400)
	rec := app.create(t, token, map[string]string{"alt": "Replace Me"}, "old.png", oldPNG)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create: %d (%s)", rec.Code, rec.Body.String())
	}
	var created service.AdminSponsorThanksEntry
	_ = json.Unmarshal(rec.Body.Bytes(), &created)

	filesBefore := app.imageFiles(t)
	if len(filesBefore) != 1 {
		t.Fatalf("expected 1 file before patch, got %v", filesBefore)
	}

	newPNG := encodePNG(600, 600)
	p := app.patch(t, token, created.ID, nil, "new.png", newPNG)
	if p.Code != http.StatusOK {
		t.Fatalf("patch image: expected 200, got %d (%s)", p.Code, p.Body.String())
	}
	var after service.AdminSponsorThanksEntry
	_ = json.Unmarshal(p.Body.Bytes(), &after)
	if after.ImageURL == created.ImageURL || after.Width != 600 || after.Height != 600 {
		t.Fatalf("image was not replaced: %+v", after)
	}
	filesAfter := app.imageFiles(t)
	if len(filesAfter) != 1 || filesAfter[0] == filesBefore[0] {
		t.Fatalf("old file not replaced: before %v after %v", filesBefore, filesAfter)
	}
	imgRec := app.do(t, http.MethodGet, after.ImageURL, nil, nil)
	if imgRec.Code != http.StatusOK || !bytes.Equal(imgRec.Body.Bytes(), newPNG) {
		t.Fatalf("replaced image mismatch: code=%d len=%d", imgRec.Code, imgRec.Body.Len())
	}
}

func TestSponsorThanks_DeleteRemovesRowAndFile(t *testing.T) {
	app := setupSponsorThanksTestApp(t)
	token := app.login(t)

	var ids []string
	for i := range 2 {
		rec := app.create(t, token, map[string]string{"alt": fmt.Sprintf("Poster %d", i)}, "poster.png", encodePNG(400, 400))
		if rec.Code != http.StatusCreated {
			t.Fatalf("create: %d (%s)", rec.Code, rec.Body.String())
		}
		var created service.AdminSponsorThanksEntry
		_ = json.Unmarshal(rec.Body.Bytes(), &created)
		ids = append(ids, created.ID)
	}
	if files := app.imageFiles(t); len(files) != 2 {
		t.Fatalf("expected 2 files, got %v", files)
	}

	for _, id := range ids {
		del := app.do(t, http.MethodDelete, "/api/admin/sponsor-thanks/"+id, nil, bearer(token))
		if del.Code != http.StatusNoContent {
			t.Fatalf("DELETE %s: expected 204, got %d (%s)", id, del.Code, del.Body.String())
		}
	}

	pubRec := app.do(t, http.MethodGet, "/api/sponsor-thanks", nil, nil)
	if got := strings.TrimSpace(pubRec.Body.String()); got != `{"posters":[]}` {
		t.Fatalf("public list after delete = %q, want empty", got)
	}
	if files := app.imageFiles(t); len(files) != 0 {
		t.Fatalf("expected poster files removed, got %v", files)
	}

	imgRec := app.do(t, http.MethodGet, "/api/sponsor-thanks/"+ids[0]+"/image", nil, nil)
	if imgRec.Code != http.StatusNotFound {
		t.Fatalf("GET deleted image: expected 404, got %d (%s)", imgRec.Code, imgRec.Body.String())
	}
	if cc := imgRec.Header().Get("Cache-Control"); cc != "no-store" {
		t.Errorf("404 image Cache-Control = %q, want no-store", cc)
	}

	var deletes int
	for _, e := range app.auditRepo.Entries() {
		if e.Action == domain.AuditSponsorThanksDelete {
			deletes++
		}
	}
	if deletes != 2 {
		t.Fatalf("expected 2 sponsor.thanks.delete audit rows, got %d", deletes)
	}
}

func TestSponsorThanks_NonAdminGets401(t *testing.T) {
	app := setupSponsorThanksTestApp(t)

	cases := []struct {
		method, path string
		body         io.Reader
	}{
		{http.MethodGet, "/api/admin/sponsor-thanks", nil},
		{http.MethodPost, "/api/admin/sponsor-thanks", bytes.NewBufferString("")},
		{http.MethodPatch, "/api/admin/sponsor-thanks/00000000-0000-4000-8000-000000000000", bytes.NewBufferString("")},
		{http.MethodDelete, "/api/admin/sponsor-thanks/00000000-0000-4000-8000-000000000000", nil},
		{http.MethodPut, "/api/admin/sponsor-thanks/order", bytes.NewBufferString(`{"ids":[]}`)},
	}
	for _, tc := range cases {
		rec := app.do(t, tc.method, tc.path, tc.body, nil)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s without auth: expected 401, got %d (%s)", tc.method, tc.path, rec.Code, rec.Body.String())
		}
	}
}

func TestDefaultRateLimits_SponsorThanksBucketsAreIndependent(t *testing.T) {
	l := server.DefaultRateLimits()
	if l.SponsorThanksPublic == nil || l.SponsorThanksImage == nil {
		t.Fatal("sponsor thanks rate limiters must not be nil")
	}
	if l.SponsorThanksPublic == l.SponsorThanksImage {
		t.Fatal("SponsorThanksPublic and SponsorThanksImage must not share a limiter")
	}
	for name, other := range map[string]any{
		"publicList": l.PublicList, "status": l.StatusQuery, "submit": l.Submit, "login": l.Login,
		"sponsorsPublic": l.SponsorsPublic, "sponsorLogo": l.SponsorLogo,
	} {
		if other == any(l.SponsorThanksPublic) || other == any(l.SponsorThanksImage) {
			t.Fatalf("sponsor thanks limiter shares bucket with %s", name)
		}
	}
}
