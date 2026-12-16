package memory

import (
	"context"
	"time"

	"github.com/google/uuid"

	"comcamp25-backend/internal/domain"
)

// UpsertFollowUp mirrors the PostgreSQL store: it replaces the whole record of a live application,
// leaves the applicant row (and its updated_at, which feeds the payment deadline) untouched, and
// writes the audit entry with noteChanged in the same critical section.
func (m *MemoryApplicantRepo) UpsertFollowUp(ctx context.Context, id uuid.UUID, f domain.FollowUpFields, adminID *int64, adminName string, audit *domain.AuditEntry) (*domain.ApplicantFollowUp, error) {
	if err := checkAuditDetails(audit); err != nil {
		return nil, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()

	a, ok := m.data[id]
	if !ok || a.DeletedAt != nil {
		return nil, domain.ErrNotFound
	}

	oldNote := ""
	if prev, ok := m.followUps[id]; ok {
		oldNote = prev.Note
	}
	saved := &domain.ApplicantFollowUp{
		ApplicantID:     id,
		ContactStatus:   f.ContactStatus,
		ForfeitDecision: f.ForfeitDecision,
		Note:            f.Note,
		UpdatedBy:       adminName,
		UpdatedAt:       time.Now().UTC(),
	}
	m.followUps[id] = saved

	if audit != nil {
		if err := m.audit.Log(ctx, withDetail(audit, "noteChanged", f.Note != oldNote)); err != nil {
			return nil, err
		}
	}
	clone := *saved
	return &clone, nil
}

// ListFollowUps returns a copy of each record so callers cannot mutate the store through it.
func (m *MemoryApplicantRepo) ListFollowUps(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]*domain.ApplicantFollowUp, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make(map[uuid.UUID]*domain.ApplicantFollowUp, len(ids))
	for _, id := range ids {
		if f, ok := m.followUps[id]; ok {
			clone := *f
			out[id] = &clone
		}
	}
	return out, nil
}
