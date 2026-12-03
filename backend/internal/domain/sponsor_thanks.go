package domain

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

// ErrSponsorThanksOrderMismatch is returned by SponsorThanksRepository.Reorder when the supplied
// id slice does not match the exact set of existing posters (missing, duplicate, or unknown id).
var ErrSponsorThanksOrderMismatch = errors.New("sponsor thanks order ids must match the exact set of existing posters")

// SponsorThanks is one square thank-you poster shown after the gallery on the public home page.
// ImagePath, ImageMIME and ImageHash are internal storage fields and are never serialized directly.
type SponsorThanks struct {
	ID        uuid.UUID `db:"id" json:"id"`
	AltText   string    `db:"alt_text" json:"alt"`
	ImagePath string    `db:"image_path" json:"-"`
	ImageMIME string    `db:"image_mime" json:"-"`
	ImageHash string    `db:"image_hash" json:"-"`
	Width     int       `db:"width" json:"width"`
	Height    int       `db:"height" json:"height"`
	SortOrder int       `db:"sort_order" json:"sortOrder"`
	CreatedAt time.Time `db:"created_at" json:"createdAt"`
	UpdatedAt time.Time `db:"updated_at" json:"updatedAt"`
}

// SponsorThanksPatch carries optional fields for an atomic poster update. Nil fields remain unchanged.
// ImagePath, ImageMIME, ImageHash, Width and Height move together when the image is replaced.
type SponsorThanksPatch struct {
	AltText   *string
	ImagePath *string
	ImageMIME *string
	ImageHash *string
	Width     *int
	Height    *int
}

type SponsorThanksRepository interface {
	// List returns every poster ordered by sort_order ASC, id ASC.
	List(ctx context.Context) ([]*SponsorThanks, error)
	// GetByID returns one poster or ErrNotFound.
	GetByID(ctx context.Context, id uuid.UUID) (*SponsorThanks, error)
	// Create appends p at sort_order = max+1 (0 when empty) and writes the audit row in the
	// same transaction. On success p.ID, p.SortOrder, p.CreatedAt and p.UpdatedAt are populated.
	Create(ctx context.Context, p *SponsorThanks, audit *AuditEntry) error
	// Update atomically applies patch to poster id and writes the audit row in the same transaction.
	// When the image is replaced, oldImagePath holds the previous image_path so the caller can remove
	// the old file after commit.
	Update(ctx context.Context, id uuid.UUID, patch SponsorThanksPatch, audit *AuditEntry) (updated *SponsorThanks, oldImagePath string, err error)
	// Delete removes poster id and writes the audit row in the same transaction, returning the
	// deleted row so the caller can remove its image file after commit.
	Delete(ctx context.Context, id uuid.UUID, audit *AuditEntry) (deleted *SponsorThanks, err error)
	// Reorder assigns sort_order = 0..n-1 according to ids and writes the audit row in the same
	// transaction. Returns ErrSponsorThanksOrderMismatch when ids is not the exact set of existing ids.
	Reorder(ctx context.Context, ids []uuid.UUID, audit *AuditEntry) ([]*SponsorThanks, error)
}
