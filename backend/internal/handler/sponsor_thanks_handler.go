package handler

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"comcamp25-backend/internal/middleware"
	"comcamp25-backend/internal/pkg/response"
	"comcamp25-backend/internal/service"
)

// MaxSponsorThanksRequestBytes is the whole multipart request cap for poster uploads:
// the 3 MB image plus 64 KB for form fields and multipart framing.
const MaxSponsorThanksRequestBytes = service.MaxSponsorThanksBytes + 64<<10

type SponsorThanksHandler struct {
	service *service.SponsorThanksService
}

func NewSponsorThanksHandler(svc *service.SponsorThanksService) *SponsorThanksHandler {
	return &SponsorThanksHandler{service: svc}
}

func writeSponsorThanksError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, service.ErrSponsorThanksNotFound):
		response.ErrorCode(w, http.StatusNotFound, response.CodeNotFound, "Sponsor thanks poster not found")
	case errors.Is(err, service.ErrSponsorThanksImageTooLarge):
		response.ErrorCode(w, http.StatusRequestEntityTooLarge, response.CodePayloadTooLarge, err.Error())
	default:
		writeServiceError(w, r, err)
	}
}

func parseSponsorThanksID(raw string) (uuid.UUID, error) {
	id, err := uuid.Parse(raw)
	if err != nil || id == uuid.Nil {
		return uuid.Nil, errors.New("invalid sponsor thanks id")
	}
	return id, nil
}

func (h *SponsorThanksHandler) parseMultipart(w http.ResponseWriter, r *http.Request) bool {
	if r.ContentLength > MaxSponsorThanksRequestBytes {
		response.ErrorCode(w, http.StatusRequestEntityTooLarge, response.CodePayloadTooLarge, service.ErrSponsorThanksImageTooLarge.Error())
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, MaxSponsorThanksRequestBytes)

	if err := r.ParseMultipartForm(1 << 20); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			response.ErrorCode(w, http.StatusRequestEntityTooLarge, response.CodePayloadTooLarge, service.ErrSponsorThanksImageTooLarge.Error())
			return false
		}
		response.ErrorCode(w, http.StatusBadRequest, response.CodeValidation, "invalid multipart form")
		return false
	}
	return true
}

// readImagePart reads and size-caps the "image" multipart part. It returns ok=false when the request
// must be rejected, and present=false when the part is absent (allowed on PATCH only).
func readImagePart(w http.ResponseWriter, r *http.Request) (data []byte, present, ok bool) {
	file, header, err := r.FormFile("image")
	if err != nil {
		if errors.Is(err, http.ErrMissingFile) {
			return nil, false, true
		}
		response.ErrorCode(w, http.StatusBadRequest, response.CodeValidation, "invalid image field")
		return nil, false, false
	}
	defer file.Close()
	if header.Size > service.MaxSponsorThanksBytes {
		response.ErrorCode(w, http.StatusRequestEntityTooLarge, response.CodePayloadTooLarge, service.ErrSponsorThanksImageTooLarge.Error())
		return nil, true, false
	}
	fileBytes, readErr := io.ReadAll(io.LimitReader(file, service.MaxSponsorThanksBytes+1))
	if readErr != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(readErr, &tooLarge) {
			response.ErrorCode(w, http.StatusRequestEntityTooLarge, response.CodePayloadTooLarge, service.ErrSponsorThanksImageTooLarge.Error())
			return nil, true, false
		}
		response.Internal(w, r, fmt.Errorf("read sponsor thanks image: %w", readErr))
		return nil, true, false
	}
	return fileBytes, true, true
}

// ListPublic handles GET /api/sponsor-thanks: the cached public poster list.
func (h *SponsorThanksHandler) ListPublic(w http.ResponseWriter, r *http.Request) {
	res, err := h.service.ListPublic(r.Context())
	if err != nil {
		if clientGone(r, err) {
			return
		}
		response.Internal(w, r, err)
		return
	}
	response.OK(w, res)
}

// GetImage handles GET /api/sponsor-thanks/{id}/image: streams the stored poster resolved from the
// DB image_path only, with public 24h caching (overriding APIHeaders no-store for this route only).
func (h *SponsorThanksHandler) GetImage(w http.ResponseWriter, r *http.Request) {
	id, err := parseSponsorThanksID(chi.URLParam(r, "id"))
	if err != nil {
		writeSponsorThanksError(w, r, service.ErrSponsorThanksNotFound)
		return
	}

	image, err := h.service.OpenImage(r.Context(), id)
	if err != nil {
		writeSponsorThanksError(w, r, err)
		return
	}

	f, err := os.Open(image.Path)
	if errors.Is(err, os.ErrNotExist) {
		writeSponsorThanksError(w, r, service.ErrSponsorThanksNotFound)
		return
	}
	if err != nil {
		response.Internal(w, r, err)
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil {
		response.Internal(w, r, err)
		return
	}
	if stat.IsDir() {
		writeSponsorThanksError(w, r, service.ErrSponsorThanksNotFound)
		return
	}

	w.Header().Set("Content-Type", image.ContentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	w.Header().Set("Content-Disposition", "inline")
	http.ServeContent(w, r, image.Name, stat.ModTime(), f)
}

// AdminList handles GET /api/admin/sponsor-thanks.
func (h *SponsorThanksHandler) AdminList(w http.ResponseWriter, r *http.Request) {
	res, err := h.service.ListAdmin(r.Context())
	if err != nil {
		response.Internal(w, r, err)
		return
	}
	response.OK(w, res)
}

// AdminCreate handles POST /api/admin/sponsor-thanks (multipart/form-data: alt, image).
func (h *SponsorThanksHandler) AdminCreate(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetAdminClaims(r.Context())
	if claims == nil {
		response.ErrorCode(w, http.StatusUnauthorized, response.CodeUnauthorized, "missing admin identity")
		return
	}

	if !h.parseMultipart(w, r) {
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()

	data, present, ok := readImagePart(w, r)
	if !ok {
		return
	}
	if !present {
		response.ErrorCode(w, http.StatusBadRequest, response.CodeValidation, "image file is required")
		return
	}

	created, err := h.service.Create(r.Context(), service.CreateSponsorThanksRequest{
		Alt:       r.FormValue("alt"),
		ImageData: data,
	}, claims.AdminID, middleware.RemoteIP(r))
	if err != nil {
		writeSponsorThanksError(w, r, err)
		return
	}
	response.Created(w, created)
}

// AdminUpdate handles PATCH /api/admin/sponsor-thanks/{id} (multipart/form-data; every field is
// optional; sending image replaces it).
func (h *SponsorThanksHandler) AdminUpdate(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetAdminClaims(r.Context())
	if claims == nil {
		response.ErrorCode(w, http.StatusUnauthorized, response.CodeUnauthorized, "missing admin identity")
		return
	}

	id, err := parseSponsorThanksID(chi.URLParam(r, "id"))
	if err != nil {
		response.ErrorCode(w, http.StatusBadRequest, response.CodeValidation, "invalid sponsor thanks id")
		return
	}

	if !h.parseMultipart(w, r) {
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()

	var req service.UpdateSponsorThanksRequest
	if r.MultipartForm != nil {
		if vals, ok := r.MultipartForm.Value["alt"]; ok && len(vals) > 0 {
			v := vals[0]
			req.Alt = &v
		}
	}

	data, present, ok := readImagePart(w, r)
	if !ok {
		return
	}
	if present {
		req.HasImage = true
		req.ImageData = data
	}

	updated, err := h.service.Update(r.Context(), id, req, claims.AdminID, middleware.RemoteIP(r))
	if err != nil {
		writeSponsorThanksError(w, r, err)
		return
	}
	response.OK(w, updated)
}

// AdminDelete handles DELETE /api/admin/sponsor-thanks/{id}.
func (h *SponsorThanksHandler) AdminDelete(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetAdminClaims(r.Context())
	if claims == nil {
		response.ErrorCode(w, http.StatusUnauthorized, response.CodeUnauthorized, "missing admin identity")
		return
	}

	id, err := parseSponsorThanksID(chi.URLParam(r, "id"))
	if err != nil {
		response.ErrorCode(w, http.StatusBadRequest, response.CodeValidation, "invalid sponsor thanks id")
		return
	}

	if err := h.service.Delete(r.Context(), id, claims.AdminID, middleware.RemoteIP(r)); err != nil {
		writeSponsorThanksError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// AdminReorder handles PUT /api/admin/sponsor-thanks/order (JSON {"ids":["uuid",...]}).
func (h *SponsorThanksHandler) AdminReorder(w http.ResponseWriter, r *http.Request) {
	claims := middleware.GetAdminClaims(r.Context())
	if claims == nil {
		response.ErrorCode(w, http.StatusUnauthorized, response.CodeUnauthorized, "missing admin identity")
		return
	}

	var body struct {
		IDs []string `json:"ids"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}

	ids := make([]uuid.UUID, 0, len(body.IDs))
	seen := make(map[uuid.UUID]bool, len(body.IDs))
	for _, raw := range body.IDs {
		id, err := uuid.Parse(raw)
		if err != nil || id == uuid.Nil {
			response.ErrorCode(w, http.StatusBadRequest, response.CodeValidation, "ids must contain valid poster ids")
			return
		}
		if seen[id] {
			response.ErrorCode(w, http.StatusBadRequest, response.CodeValidation, "ids must not contain duplicates")
			return
		}
		seen[id] = true
		ids = append(ids, id)
	}

	res, err := h.service.Reorder(r.Context(), ids, claims.AdminID, middleware.RemoteIP(r))
	if err != nil {
		writeSponsorThanksError(w, r, err)
		return
	}
	response.OK(w, res)
}
