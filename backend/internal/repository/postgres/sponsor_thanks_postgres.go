package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"comcamp25-backend/internal/domain"
)

// sponsorThanksLockKey serialises poster mutations (create/update/delete/reorder) so sort_order
// assignment and full-set reorder checks cannot interleave.
const sponsorThanksLockKey int64 = 25_000_003

var _ domain.SponsorThanksRepository = (*SponsorThanksPostgresRepo)(nil)

type SponsorThanksPostgresRepo struct {
	pool *pgxpool.Pool
}

func NewSponsorThanksPostgresRepo(pool *pgxpool.Pool) *SponsorThanksPostgresRepo {
	return &SponsorThanksPostgresRepo{pool: pool}
}

const sponsorThanksColumns = `id::text, alt_text, image_path, image_mime, image_hash, width, height, sort_order, created_at, updated_at`

func scanSponsorThanks(s scannable) (*domain.SponsorThanks, error) {
	var (
		p  domain.SponsorThanks
		id string
	)
	err := s.Scan(
		&id, &p.AltText, &p.ImagePath, &p.ImageMIME, &p.ImageHash,
		&p.Width, &p.Height, &p.SortOrder, &p.CreatedAt, &p.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, err
	}
	parsed, err := uuid.Parse(id)
	if err != nil {
		return nil, fmt.Errorf("parse sponsor thanks id %q: %w", id, err)
	}
	p.ID = parsed
	return &p, nil
}

func (r *SponsorThanksPostgresRepo) List(ctx context.Context) ([]*domain.SponsorThanks, error) {
	rows, err := r.pool.Query(ctx, `SELECT `+sponsorThanksColumns+` FROM sponsor_thanks ORDER BY sort_order ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("list sponsor thanks: %w", err)
	}
	defer rows.Close()

	list := make([]*domain.SponsorThanks, 0)
	for rows.Next() {
		p, err := scanSponsorThanks(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (r *SponsorThanksPostgresRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.SponsorThanks, error) {
	return scanSponsorThanks(r.pool.QueryRow(ctx,
		`SELECT `+sponsorThanksColumns+` FROM sponsor_thanks WHERE id = $1::uuid`, id.String()))
}

func (r *SponsorThanksPostgresRepo) Create(ctx context.Context, p *domain.SponsorThanks, audit *domain.AuditEntry) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, sponsorThanksLockKey); err != nil {
		return fmt.Errorf("lock sponsor thanks: %w", err)
	}

	var nextOrder int
	if err := tx.QueryRow(ctx, `SELECT COALESCE(MAX(sort_order) + 1, 0) FROM sponsor_thanks`).Scan(&nextOrder); err != nil {
		return fmt.Errorf("compute next sponsor thanks sort_order: %w", err)
	}

	now := time.Now().UTC()
	var idText string
	err = tx.QueryRow(ctx, `
		INSERT INTO sponsor_thanks (alt_text, image_path, image_mime, image_hash, width, height, sort_order, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		RETURNING id::text
	`, p.AltText, p.ImagePath, p.ImageMIME, p.ImageHash, p.Width, p.Height, nextOrder, now, now).Scan(&idText)
	if err != nil {
		return fmt.Errorf("insert sponsor thanks: %w", err)
	}

	id, err := uuid.Parse(idText)
	if err != nil {
		return fmt.Errorf("parse inserted sponsor thanks id %q: %w", idText, err)
	}

	p.ID = id
	p.SortOrder = nextOrder
	p.CreatedAt = now
	p.UpdatedAt = now

	if audit != nil {
		entry := cloneAuditEntry(audit)
		if entry.TargetID == "" {
			entry.TargetID = id.String()
		}
		entry.Details["id"] = id.String()
		if err := insertAudit(ctx, tx, entry); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

func (r *SponsorThanksPostgresRepo) Update(ctx context.Context, id uuid.UUID, patch domain.SponsorThanksPatch, audit *domain.AuditEntry) (*domain.SponsorThanks, string, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, "", err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, sponsorThanksLockKey); err != nil {
		return nil, "", fmt.Errorf("lock sponsor thanks: %w", err)
	}

	existing, err := scanSponsorThanks(tx.QueryRow(ctx,
		`SELECT `+sponsorThanksColumns+` FROM sponsor_thanks WHERE id = $1::uuid FOR UPDATE`, id.String()))
	if err != nil {
		return nil, "", err
	}

	next := *existing
	details := map[string]any{"id": id.String()}
	if audit != nil {
		for k, v := range audit.Details {
			details[k] = v
		}
	}

	changed := false
	if patch.AltText != nil && *patch.AltText != existing.AltText {
		next.AltText = *patch.AltText
		changed = true
	}
	oldImagePath := ""
	imageReplaced := false
	if patch.ImagePath != nil && patch.ImageMIME != nil && patch.ImageHash != nil && patch.Width != nil && patch.Height != nil {
		oldImagePath = existing.ImagePath
		next.ImagePath = *patch.ImagePath
		next.ImageMIME = *patch.ImageMIME
		next.ImageHash = *patch.ImageHash
		next.Width = *patch.Width
		next.Height = *patch.Height
		imageReplaced = true
		changed = true
	}
	details["imageReplaced"] = imageReplaced

	if !changed {
		return existing, "", nil
	}

	now := time.Now().UTC()
	next.UpdatedAt = now
	_, err = tx.Exec(ctx, `
		UPDATE sponsor_thanks
		SET alt_text = $1, image_path = $2, image_mime = $3, image_hash = $4,
		    width = $5, height = $6, updated_at = $7
		WHERE id = $8::uuid
	`, next.AltText, next.ImagePath, next.ImageMIME, next.ImageHash, next.Width, next.Height, now, id.String())
	if err != nil {
		return nil, "", fmt.Errorf("update sponsor thanks: %w", err)
	}

	if audit != nil {
		entry := cloneAuditEntry(audit)
		if entry.TargetID == "" {
			entry.TargetID = id.String()
		}
		entry.Details = details
		if err := insertAudit(ctx, tx, entry); err != nil {
			return nil, "", err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, "", err
	}
	return &next, oldImagePath, nil
}

func (r *SponsorThanksPostgresRepo) Delete(ctx context.Context, id uuid.UUID, audit *domain.AuditEntry) (*domain.SponsorThanks, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, sponsorThanksLockKey); err != nil {
		return nil, fmt.Errorf("lock sponsor thanks: %w", err)
	}

	existing, err := scanSponsorThanks(tx.QueryRow(ctx,
		`SELECT `+sponsorThanksColumns+` FROM sponsor_thanks WHERE id = $1::uuid FOR UPDATE`, id.String()))
	if err != nil {
		return nil, err
	}

	if _, err := tx.Exec(ctx, `DELETE FROM sponsor_thanks WHERE id = $1::uuid`, id.String()); err != nil {
		return nil, fmt.Errorf("delete sponsor thanks: %w", err)
	}

	if audit != nil {
		entry := cloneAuditEntry(audit)
		if entry.TargetID == "" {
			entry.TargetID = id.String()
		}
		entry.Details["id"] = id.String()
		if err := insertAudit(ctx, tx, entry); err != nil {
			return nil, err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return existing, nil
}

func (r *SponsorThanksPostgresRepo) Reorder(ctx context.Context, ids []uuid.UUID, audit *domain.AuditEntry) ([]*domain.SponsorThanks, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, sponsorThanksLockKey); err != nil {
		return nil, fmt.Errorf("lock sponsor thanks: %w", err)
	}

	rows, err := tx.Query(ctx, `SELECT id::text FROM sponsor_thanks ORDER BY sort_order ASC, id ASC FOR UPDATE`)
	if err != nil {
		return nil, fmt.Errorf("read sponsor thanks ids: %w", err)
	}
	existingIDs := make([]uuid.UUID, 0)
	existingSet := make(map[uuid.UUID]bool)
	for rows.Next() {
		var idText string
		if err := rows.Scan(&idText); err != nil {
			rows.Close()
			return nil, err
		}
		id, err := uuid.Parse(idText)
		if err != nil {
			rows.Close()
			return nil, fmt.Errorf("parse sponsor thanks id %q: %w", idText, err)
		}
		existingIDs = append(existingIDs, id)
		existingSet[id] = true
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if len(ids) != len(existingIDs) {
		return nil, domain.ErrSponsorThanksOrderMismatch
	}
	seen := make(map[uuid.UUID]bool, len(ids))
	for _, id := range ids {
		if !existingSet[id] || seen[id] {
			return nil, domain.ErrSponsorThanksOrderMismatch
		}
		seen[id] = true
	}

	now := time.Now().UTC()
	for idx, id := range ids {
		if _, err := tx.Exec(ctx, `UPDATE sponsor_thanks SET sort_order = $1, updated_at = $2 WHERE id = $3::uuid`, idx, now, id.String()); err != nil {
			return nil, fmt.Errorf("reorder sponsor thanks %s: %w", id, err)
		}
	}

	if audit != nil {
		entry := cloneAuditEntry(audit)
		idsText := make([]string, len(ids))
		for i, id := range ids {
			idsText[i] = id.String()
		}
		prevText := make([]string, len(existingIDs))
		for i, id := range existingIDs {
			prevText[i] = id.String()
		}
		entry.Details["ids"] = idsText
		entry.Details["previousIds"] = prevText
		if err := insertAudit(ctx, tx, entry); err != nil {
			return nil, err
		}
	}

	outRows, err := tx.Query(ctx, `SELECT `+sponsorThanksColumns+` FROM sponsor_thanks ORDER BY sort_order ASC, id ASC`)
	if err != nil {
		return nil, fmt.Errorf("list reordered sponsor thanks: %w", err)
	}
	defer outRows.Close()

	list := make([]*domain.SponsorThanks, 0, len(ids))
	for outRows.Next() {
		p, err := scanSponsorThanks(outRows)
		if err != nil {
			return nil, err
		}
		list = append(list, p)
	}
	if err := outRows.Err(); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return list, nil
}
