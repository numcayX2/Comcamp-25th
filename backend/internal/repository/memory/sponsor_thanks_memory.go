package memory

import (
	"context"
	"sort"
	"sync"
	"time"

	"github.com/google/uuid"

	"comcamp25-backend/internal/domain"
)

var _ domain.SponsorThanksRepository = (*MemorySponsorThanksRepo)(nil)

// MemorySponsorThanksRepo provides thread-safe in-memory storage for sponsor thank-you posters
// (development and tests).
type MemorySponsorThanksRepo struct {
	mu    sync.RWMutex
	data  map[uuid.UUID]*domain.SponsorThanks
	audit *MemoryAuditRepo
}

// NewMemorySponsorThanksRepo creates a poster repository backed by audit (a fresh
// MemoryAuditRepo is created when audit is nil).
func NewMemorySponsorThanksRepo(audit *MemoryAuditRepo) *MemorySponsorThanksRepo {
	if audit == nil {
		audit = NewMemoryAuditRepo()
	}
	return &MemorySponsorThanksRepo{
		data:  make(map[uuid.UUID]*domain.SponsorThanks),
		audit: audit,
	}
}

// Audit returns the audit store this repository writes to.
func (m *MemorySponsorThanksRepo) Audit() *MemoryAuditRepo { return m.audit }

func (m *MemorySponsorThanksRepo) List(ctx context.Context) ([]*domain.SponsorThanks, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.listLocked(), nil
}

func (m *MemorySponsorThanksRepo) listLocked() []*domain.SponsorThanks {
	out := make([]*domain.SponsorThanks, 0, len(m.data))
	for _, p := range m.data {
		clone := *p
		out = append(out, &clone)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].SortOrder != out[j].SortOrder {
			return out[i].SortOrder < out[j].SortOrder
		}
		return out[i].ID.String() < out[j].ID.String()
	})
	return out
}

func (m *MemorySponsorThanksRepo) GetByID(ctx context.Context, id uuid.UUID) (*domain.SponsorThanks, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	p, ok := m.data[id]
	if !ok {
		return nil, domain.ErrNotFound
	}
	clone := *p
	return &clone, nil
}

func (m *MemorySponsorThanksRepo) Create(ctx context.Context, p *domain.SponsorThanks, audit *domain.AuditEntry) error {
	if err := checkAuditDetails(audit); err != nil {
		return err
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	nextOrder := 0
	for _, existing := range m.data {
		if existing.SortOrder+1 > nextOrder {
			nextOrder = existing.SortOrder + 1
		}
	}

	now := time.Now().UTC()
	p.ID = uuid.New()
	p.SortOrder = nextOrder
	p.CreatedAt = now
	p.UpdatedAt = now

	clone := *p
	m.data[p.ID] = &clone

	if audit != nil {
		entry := cloneSponsorThanksAudit(audit)
		if entry.TargetID == "" {
			entry.TargetID = p.ID.String()
		}
		entry.Details["id"] = p.ID.String()
		if err := m.audit.Log(ctx, entry); err != nil {
			delete(m.data, p.ID)
			return err
		}
	}
	return nil
}

func (m *MemorySponsorThanksRepo) Update(ctx context.Context, id uuid.UUID, patch domain.SponsorThanksPatch, audit *domain.AuditEntry) (*domain.SponsorThanks, string, error) {
	if err := checkAuditDetails(audit); err != nil {
		return nil, "", err
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	existing, ok := m.data[id]
	if !ok {
		return nil, "", domain.ErrNotFound
	}

	prev := *existing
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
		return &prev, "", nil
	}

	next.UpdatedAt = time.Now().UTC()
	stored := next
	m.data[id] = &stored

	if audit != nil {
		entry := cloneSponsorThanksAudit(audit)
		if entry.TargetID == "" {
			entry.TargetID = id.String()
		}
		entry.Details = details
		if err := m.audit.Log(ctx, entry); err != nil {
			m.data[id] = &prev
			return nil, "", err
		}
	}

	out := next
	return &out, oldImagePath, nil
}

func (m *MemorySponsorThanksRepo) Delete(ctx context.Context, id uuid.UUID, audit *domain.AuditEntry) (*domain.SponsorThanks, error) {
	if err := checkAuditDetails(audit); err != nil {
		return nil, err
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	existing, ok := m.data[id]
	if !ok {
		return nil, domain.ErrNotFound
	}
	prev := *existing
	delete(m.data, id)

	if audit != nil {
		entry := cloneSponsorThanksAudit(audit)
		if entry.TargetID == "" {
			entry.TargetID = id.String()
		}
		entry.Details["id"] = id.String()
		if err := m.audit.Log(ctx, entry); err != nil {
			m.data[id] = &prev
			return nil, err
		}
	}

	return &prev, nil
}

func (m *MemorySponsorThanksRepo) Reorder(ctx context.Context, ids []uuid.UUID, audit *domain.AuditEntry) ([]*domain.SponsorThanks, error) {
	if err := checkAuditDetails(audit); err != nil {
		return nil, err
	}

	m.mu.Lock()
	defer m.mu.Unlock()

	if len(ids) != len(m.data) {
		return nil, domain.ErrSponsorThanksOrderMismatch
	}
	seen := make(map[uuid.UUID]bool, len(ids))
	for _, id := range ids {
		if _, ok := m.data[id]; !ok || seen[id] {
			return nil, domain.ErrSponsorThanksOrderMismatch
		}
		seen[id] = true
	}

	current := m.listLocked()
	previousIDs := make([]string, len(current))
	prevOrders := make(map[uuid.UUID]int, len(current))
	prevUpdated := make(map[uuid.UUID]time.Time, len(current))
	for i, p := range current {
		previousIDs[i] = p.ID.String()
		prevOrders[p.ID] = p.SortOrder
		prevUpdated[p.ID] = p.UpdatedAt
	}

	now := time.Now().UTC()
	for idx, id := range ids {
		p := m.data[id]
		p.SortOrder = idx
		p.UpdatedAt = now
	}

	if audit != nil {
		entry := cloneSponsorThanksAudit(audit)
		idsText := make([]string, len(ids))
		for i, id := range ids {
			idsText[i] = id.String()
		}
		entry.Details["ids"] = idsText
		entry.Details["previousIds"] = previousIDs
		if err := m.audit.Log(ctx, entry); err != nil {
			for id, ord := range prevOrders {
				m.data[id].SortOrder = ord
				m.data[id].UpdatedAt = prevUpdated[id]
			}
			return nil, err
		}
	}

	return m.listLocked(), nil
}

func cloneSponsorThanksAudit(e *domain.AuditEntry) *domain.AuditEntry {
	clone := *e
	clone.Details = make(map[string]any, len(e.Details)+4)
	for k, v := range e.Details {
		clone.Details[k] = v
	}
	return &clone
}
