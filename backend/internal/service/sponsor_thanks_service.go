package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"golang.org/x/sync/singleflight"

	"comcamp25-backend/internal/domain"
)

// Sponsor thank-you poster bounds (PLAN.md S1).
const (
	MaxSponsorThanksBytes    = 3 << 20 // 3 MB
	MinSponsorThanksDim      = 400
	MaxSponsorThanksDim      = 4096
	maxSponsorThanksAltRunes = 160
	sponsorThanksCacheTTL    = 5 * time.Second
)

var (
	ErrSponsorThanksNotFound       = errors.New("sponsor thanks poster not found")
	ErrSponsorThanksImageTooLarge  = errors.New("poster image must not exceed 3 MB")
	ErrSponsorThanksImageEmpty     = newValidationError("image file is required")
	ErrInvalidSponsorThanksType    = newValidationError("invalid file type: only JPG, PNG, and WebP images are allowed")
	ErrSponsorThanksImageDims      = newValidationError("image width and height must be between 400 and 4096 pixels")
	ErrSponsorThanksImageNotSquare = newValidationError("image must be square: width and height may differ by at most 3%")
)

// allowedSponsorThanksTypes maps sniffed magic-byte MIME types to stored extensions.
// SVG and GIF are deliberately excluded (XSS / animation).
var allowedSponsorThanksTypes = map[string]string{
	"image/jpeg": ".jpg",
	"image/png":  ".png",
	"image/webp": ".webp",
}

// PublicSponsorThanksEntry is one row of GET /api/sponsor-thanks. Its JSON key set is strictly
// id, alt, imageUrl, width, height (no path, hash, sort order or timestamps).
type PublicSponsorThanksEntry struct {
	ID       string `json:"id"`
	Alt      string `json:"alt"`
	ImageURL string `json:"imageUrl"`
	Width    int    `json:"width"`
	Height   int    `json:"height"`
}

// PublicSponsorThanksResponse is the body of GET /api/sponsor-thanks. Posters is never nil.
type PublicSponsorThanksResponse struct {
	Posters []PublicSponsorThanksEntry `json:"posters"`
}

// AdminSponsorThanksEntry is one poster returned by /api/admin/sponsor-thanks endpoints.
type AdminSponsorThanksEntry struct {
	ID        string `json:"id"`
	Alt       string `json:"alt"`
	ImageURL  string `json:"imageUrl"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	SortOrder int    `json:"sortOrder"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

// AdminSponsorThanksResponse is the body of GET /api/admin/sponsor-thanks and PUT .../order.
type AdminSponsorThanksResponse struct {
	Posters []AdminSponsorThanksEntry `json:"posters"`
}

// CreateSponsorThanksRequest is the validated input to SponsorThanksService.Create. The image is
// required for a poster (unlike sponsor logos, there is no text-only variant).
type CreateSponsorThanksRequest struct {
	Alt       string
	ImageData []byte
}

// UpdateSponsorThanksRequest is the partial input to SponsorThanksService.Update. Nil Alt keeps
// the current text; HasImage replaces the image and keeps every other field.
type UpdateSponsorThanksRequest struct {
	Alt       *string
	HasImage  bool
	ImageData []byte
}

// SponsorThanksImageFile describes a validated poster image ready to stream on
// GET /api/sponsor-thanks/{id}/image.
type SponsorThanksImageFile struct {
	Path        string
	ContentType string
	Name        string
}

type sponsorThanksCache struct {
	mu        sync.RWMutex
	rows      []PublicSponsorThanksEntry
	expiresAt time.Time
	ver       atomic.Uint64
	group     singleflight.Group
}

type SponsorThanksService struct {
	repo     domain.SponsorThanksRepository
	imageDir string
	cache    sponsorThanksCache
}

// NewSponsorThanksService stores poster images under uploadDir/sponsor-thanks.
func NewSponsorThanksService(repo domain.SponsorThanksRepository, uploadDir string) *SponsorThanksService {
	imageDir := filepath.Join(uploadDir, "sponsor-thanks")
	if err := os.MkdirAll(imageDir, 0o700); err != nil {
		log.Printf("WARNING: cannot create sponsor thanks directory %s: %v", imageDir, err)
	}
	return &SponsorThanksService{repo: repo, imageDir: imageDir}
}

// InvalidatePublicCache drops the cached GET /api/sponsor-thanks snapshot so the next read queries
// fresh rows. Bumping ver prevents an in-flight read from writing stale rows back into the cache.
func (s *SponsorThanksService) InvalidatePublicCache() {
	c := &s.cache
	c.ver.Add(1)
	c.mu.Lock()
	c.rows = nil
	c.expiresAt = time.Time{}
	c.mu.Unlock()
}

// ListPublic returns the public poster list ordered by sort_order, id. Results are cached for 5s
// with singleflight coalescing and invalidated immediately on every admin mutation.
func (s *SponsorThanksService) ListPublic(ctx context.Context) (*PublicSponsorThanksResponse, error) {
	c := &s.cache
	c.mu.RLock()
	if c.rows != nil && time.Now().Before(c.expiresAt) {
		out := copyPublicSponsorThanks(c.rows)
		c.mu.RUnlock()
		return &PublicSponsorThanksResponse{Posters: out}, nil
	}
	c.mu.RUnlock()

	startVer := c.ver.Load()
	ch := c.group.DoChan("sponsor-thanks-public-"+strconv.FormatUint(startVer, 10), func() (any, error) {
		qCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		rows, err := s.repo.List(qCtx)
		if err != nil {
			return nil, err
		}
		entries := make([]PublicSponsorThanksEntry, 0, len(rows))
		for _, r := range rows {
			entries = append(entries, toPublicSponsorThanks(r))
		}

		if c.ver.Load() == startVer {
			c.mu.Lock()
			if c.ver.Load() == startVer {
				c.rows = entries
				c.expiresAt = time.Now().Add(sponsorThanksCacheTTL)
			}
			c.mu.Unlock()
		}
		return entries, nil
	})

	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		return &PublicSponsorThanksResponse{Posters: copyPublicSponsorThanks(res.Val.([]PublicSponsorThanksEntry))}, nil
	}
}

// ListAdmin returns all posters with admin metadata, ordered by sort_order, id.
func (s *SponsorThanksService) ListAdmin(ctx context.Context) (*AdminSponsorThanksResponse, error) {
	rows, err := s.repo.List(ctx)
	if err != nil {
		return nil, err
	}
	entries := make([]AdminSponsorThanksEntry, 0, len(rows))
	for _, r := range rows {
		entries = append(entries, toAdminSponsorThanks(r))
	}
	return &AdminSponsorThanksResponse{Posters: entries}, nil
}

// Create validates the alt text and the image, writes the image exclusively and fsyncs it before the
// DB transaction, inserts the poster with an audit row in the same transaction, and removes the
// written file if the transaction fails.
func (s *SponsorThanksService) Create(ctx context.Context, req CreateSponsorThanksRequest, adminID int64, ip string) (*AdminSponsorThanksEntry, error) {
	alt, err := validateSponsorThanksAlt(req.Alt)
	if err != nil {
		return nil, err
	}

	imageBytes, mimeType, ext, imageHash, width, height, err := prepareSponsorThanksImage(req.ImageData)
	if err != nil {
		return nil, err
	}

	fileName := uuid.NewString() + ext
	destPath := filepath.Join(s.imageDir, fileName)
	if err := writeFileExclusive(destPath, imageBytes); err != nil {
		return nil, fmt.Errorf("save sponsor thanks image: %w", err)
	}

	poster := &domain.SponsorThanks{
		AltText:   alt,
		ImagePath: "sponsor-thanks/" + fileName,
		ImageMIME: mimeType,
		ImageHash: imageHash,
		Width:     width,
		Height:    height,
	}
	audit := &domain.AuditEntry{
		AdminID:    &adminID,
		Action:     domain.AuditSponsorThanksCreate,
		TargetType: domain.AuditTargetSponsorThanks,
		Details:    map[string]any{"mime": mimeType, "size": len(imageBytes)},
		IPAddress:  ip,
	}
	if err := s.repo.Create(ctx, poster, audit); err != nil {
		_ = os.Remove(destPath)
		return nil, fmt.Errorf("create sponsor thanks: %w", err)
	}

	s.InvalidatePublicCache()
	entry := toAdminSponsorThanks(poster)
	return &entry, nil
}

// Update validates any provided fields (and an optional replacement image), writes a replacement
// image before the DB transaction, applies the update + audit row atomically, removes the new file
// on tx failure, and deletes the replaced file only after a successful commit.
func (s *SponsorThanksService) Update(ctx context.Context, id uuid.UUID, req UpdateSponsorThanksRequest, adminID int64, ip string) (*AdminSponsorThanksEntry, error) {
	var patch domain.SponsorThanksPatch
	if req.Alt != nil {
		alt, err := validateSponsorThanksAlt(*req.Alt)
		if err != nil {
			return nil, err
		}
		patch.AltText = &alt
	}

	var (
		imageBytes []byte
		mimeType   string
		ext        string
		imageHash  string
		width      int
		height     int
	)
	if req.HasImage {
		var err error
		imageBytes, mimeType, ext, imageHash, width, height, err = prepareSponsorThanksImage(req.ImageData)
		if err != nil {
			return nil, err
		}
	}

	if patch.AltText == nil && !req.HasImage {
		existing, err := s.repo.GetByID(ctx, id)
		if err != nil {
			return nil, sponsorThanksNotFoundOr(err)
		}
		entry := toAdminSponsorThanks(existing)
		return &entry, nil
	}

	// Verify existence before writing a replacement file to disk so a missing id never creates an
	// unnecessary file. The repository re-checks under FOR UPDATE inside the transaction.
	if _, err := s.repo.GetByID(ctx, id); err != nil {
		return nil, sponsorThanksNotFoundOr(err)
	}

	newDestPath := ""
	auditDetails := map[string]any{}
	if req.HasImage {
		fileName := uuid.NewString() + ext
		newDestPath = filepath.Join(s.imageDir, fileName)
		if err := writeFileExclusive(newDestPath, imageBytes); err != nil {
			return nil, fmt.Errorf("save sponsor thanks image: %w", err)
		}
		relPath := "sponsor-thanks/" + fileName
		patch.ImagePath = &relPath
		patch.ImageMIME = &mimeType
		patch.ImageHash = &imageHash
		patch.Width = &width
		patch.Height = &height
		auditDetails["mime"] = mimeType
		auditDetails["size"] = len(imageBytes)
	}

	audit := &domain.AuditEntry{
		AdminID:    &adminID,
		Action:     domain.AuditSponsorThanksUpdate,
		TargetType: domain.AuditTargetSponsorThanks,
		TargetID:   id.String(),
		Details:    auditDetails,
		IPAddress:  ip,
	}
	updated, oldImagePath, err := s.repo.Update(ctx, id, patch, audit)
	if err != nil {
		if newDestPath != "" {
			_ = os.Remove(newDestPath)
		}
		return nil, sponsorThanksNotFoundOr(err)
	}

	s.InvalidatePublicCache()
	if oldImagePath != "" && oldImagePath != updated.ImagePath {
		s.removeImageFile(oldImagePath)
	}

	entry := toAdminSponsorThanks(updated)
	return &entry, nil
}

// Delete removes poster id + writes the audit row atomically, then deletes its image file only
// after the commit succeeds.
func (s *SponsorThanksService) Delete(ctx context.Context, id uuid.UUID, adminID int64, ip string) error {
	audit := &domain.AuditEntry{
		AdminID:    &adminID,
		Action:     domain.AuditSponsorThanksDelete,
		TargetType: domain.AuditTargetSponsorThanks,
		TargetID:   id.String(),
		Details:    map[string]any{},
		IPAddress:  ip,
	}
	deleted, err := s.repo.Delete(ctx, id, audit)
	if err != nil {
		return sponsorThanksNotFoundOr(err)
	}

	s.InvalidatePublicCache()
	s.removeImageFile(deleted.ImagePath)
	return nil
}

// Reorder updates sort_order across all posters to match ids (which must be the exact set of
// existing ids) and records an audit row in the same transaction.
func (s *SponsorThanksService) Reorder(ctx context.Context, ids []uuid.UUID, adminID int64, ip string) (*AdminSponsorThanksResponse, error) {
	if ids == nil {
		return nil, newValidationError("ids is required")
	}
	seen := make(map[uuid.UUID]bool, len(ids))
	for _, id := range ids {
		if id == uuid.Nil {
			return nil, newValidationError("ids must contain poster ids")
		}
		if seen[id] {
			return nil, newValidationError("ids must not contain duplicates")
		}
		seen[id] = true
	}

	audit := &domain.AuditEntry{
		AdminID:    &adminID,
		Action:     domain.AuditSponsorThanksReorder,
		TargetType: domain.AuditTargetSponsorThanks,
		Details:    map[string]any{},
		IPAddress:  ip,
	}
	rows, err := s.repo.Reorder(ctx, ids, audit)
	if err != nil {
		if errors.Is(err, domain.ErrSponsorThanksOrderMismatch) {
			return nil, newValidationError(domain.ErrSponsorThanksOrderMismatch.Error())
		}
		return nil, err
	}

	s.InvalidatePublicCache()
	entries := make([]AdminSponsorThanksEntry, 0, len(rows))
	for _, r := range rows {
		entries = append(entries, toAdminSponsorThanks(r))
	}
	return &AdminSponsorThanksResponse{Posters: entries}, nil
}

// OpenImage resolves the poster's image path strictly from the DB image_path and verifies it stays
// inside UPLOAD_DIR/sponsor-thanks/.
func (s *SponsorThanksService) OpenImage(ctx context.Context, id uuid.UUID) (*SponsorThanksImageFile, error) {
	poster, err := s.repo.GetByID(ctx, id)
	if err != nil {
		return nil, sponsorThanksNotFoundOr(err)
	}
	if _, ok := allowedSponsorThanksTypes[poster.ImageMIME]; !ok {
		return nil, ErrSponsorThanksNotFound
	}
	fullPath, name, ok := s.resolveImagePath(poster.ImagePath)
	if !ok {
		log.Printf("sponsor thanks: unusable image_path %q for poster %s", poster.ImagePath, poster.ID)
		return nil, ErrSponsorThanksNotFound
	}
	return &SponsorThanksImageFile{
		Path:        fullPath,
		ContentType: poster.ImageMIME,
		Name:        name,
	}, nil
}

// resolveImagePath validates imagePath (from the DB) and guarantees the returned absolute path stays
// directly inside s.imageDir (no path traversal, no subdirectories).
func (s *SponsorThanksService) resolveImagePath(imagePath string) (fullPath, name string, ok bool) {
	if imagePath == "" || strings.ContainsRune(imagePath, '\x00') {
		return "", "", false
	}
	slash := filepath.ToSlash(imagePath)
	if !strings.HasPrefix(slash, "sponsor-thanks/") {
		return "", "", false
	}
	name = strings.TrimPrefix(slash, "sponsor-thanks/")
	if name == "" || name == "." || name == ".." ||
		strings.Contains(name, "/") || strings.Contains(name, "\\") || strings.Contains(name, "..") {
		return "", "", false
	}

	baseDir, err := filepath.Abs(s.imageDir)
	if err != nil {
		return "", "", false
	}
	candidate, err := filepath.Abs(filepath.Join(baseDir, name))
	if err != nil {
		return "", "", false
	}
	rel, err := filepath.Rel(baseDir, candidate)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return "", "", false
	}
	return candidate, name, true
}

func (s *SponsorThanksService) removeImageFile(imagePath string) {
	fullPath, name, ok := s.resolveImagePath(imagePath)
	if !ok {
		log.Printf("sponsor thanks: unusable image_path %q, file not removed", imagePath)
		return
	}
	if err := os.Remove(fullPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("sponsor thanks: cannot remove %s: %v", name, err)
	}
}

func prepareSponsorThanksImage(data []byte) (cleaned []byte, mimeType, ext, hash string, width, height int, err error) {
	if len(data) == 0 {
		return nil, "", "", "", 0, 0, ErrSponsorThanksImageEmpty
	}
	if len(data) > MaxSponsorThanksBytes {
		return nil, "", "", "", 0, 0, ErrSponsorThanksImageTooLarge
	}

	mimeType = http.DetectContentType(data)
	ext, ok := allowedSponsorThanksTypes[mimeType]
	if !ok {
		return nil, "", "", "", 0, 0, ErrInvalidSponsorThanksType
	}

	width, height, dimErr := slipDimensions(data, mimeType)
	if dimErr != nil {
		return nil, "", "", "", 0, 0, ErrInvalidSponsorThanksType
	}
	if width < MinSponsorThanksDim || height < MinSponsorThanksDim || width > MaxSponsorThanksDim || height > MaxSponsorThanksDim {
		return nil, "", "", "", 0, 0, ErrSponsorThanksImageDims
	}
	maxSide := width
	if height > maxSide {
		maxSide = height
	}
	diff := width - height
	if diff < 0 {
		diff = -diff
	}
	// |w-h| <= 3% of the longer side: diff*100 <= 3*max, compared with integers only.
	if diff*100 > 3*maxSide {
		return nil, "", "", "", 0, 0, ErrSponsorThanksImageNotSquare
	}

	cleaned = data
	if mimeType == "image/jpeg" {
		cleaned = stripJPEGExif(data)
	}
	sum := sha256.Sum256(cleaned)
	hash = hex.EncodeToString(sum[:])
	return cleaned, mimeType, ext, hash, width, height, nil
}

func validateSponsorThanksAlt(raw string) (string, error) {
	alt := strings.TrimSpace(raw)
	if !utf8.ValidString(alt) {
		return "", newValidationError("alt must be valid UTF-8")
	}
	n := utf8.RuneCountInString(alt)
	if n < 1 || n > maxSponsorThanksAltRunes {
		return "", newValidationError(fmt.Sprintf("alt must be 1-%d characters", maxSponsorThanksAltRunes))
	}
	for _, r := range alt {
		if unicode.IsControl(r) {
			return "", newValidationError("alt must not contain control characters")
		}
	}
	return alt, nil
}

// sponsorThanksImageURL is the cache-busted public image URL (the hash changes when the image does).
func sponsorThanksImageURL(p *domain.SponsorThanks) string {
	v := p.ImageHash
	if len(v) > 12 {
		v = v[:12]
	}
	return fmt.Sprintf("/api/sponsor-thanks/%s/image?v=%s", p.ID, v)
}

func toPublicSponsorThanks(p *domain.SponsorThanks) PublicSponsorThanksEntry {
	return PublicSponsorThanksEntry{
		ID:       p.ID.String(),
		Alt:      p.AltText,
		ImageURL: sponsorThanksImageURL(p),
		Width:    p.Width,
		Height:   p.Height,
	}
}

func toAdminSponsorThanks(p *domain.SponsorThanks) AdminSponsorThanksEntry {
	return AdminSponsorThanksEntry{
		ID:        p.ID.String(),
		Alt:       p.AltText,
		ImageURL:  sponsorThanksImageURL(p),
		Width:     p.Width,
		Height:    p.Height,
		SortOrder: p.SortOrder,
		CreatedAt: p.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt: p.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

func copyPublicSponsorThanks(src []PublicSponsorThanksEntry) []PublicSponsorThanksEntry {
	out := make([]PublicSponsorThanksEntry, len(src))
	copy(out, src)
	return out
}

func sponsorThanksNotFoundOr(err error) error {
	if errors.Is(err, domain.ErrNotFound) {
		return ErrSponsorThanksNotFound
	}
	return err
}
