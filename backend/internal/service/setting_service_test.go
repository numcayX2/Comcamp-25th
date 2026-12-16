package service_test

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/memory"
	"comcamp25-backend/internal/service"
)

type countingSettingRepo struct {
	*memory.MemorySettingRepo
	gets atomic.Int64
	hook func(ctx context.Context)
}

func (r *countingSettingRepo) Get(ctx context.Context) (*domain.Settings, error) {
	r.gets.Add(1)
	if r.hook != nil {
		r.hook(ctx)
	}
	return r.MemorySettingRepo.Get(ctx)
}

type countingApplicantRepo struct {
	*memory.MemoryApplicantRepo
	counts   atomic.Int64
	countErr error
}

func (r *countingApplicantRepo) CountActive(ctx context.Context) (int, error) {
	r.counts.Add(1)
	if r.countErr != nil {
		return 0, r.countErr
	}
	return r.MemoryApplicantRepo.CountActive(ctx)
}

func TestSettingService_GetPublicSettings_CoalescesAndCaches(t *testing.T) {
	setRepo := &countingSettingRepo{MemorySettingRepo: memory.NewMemorySettingRepo()}
	appRepo := &countingApplicantRepo{MemoryApplicantRepo: memory.NewMemoryApplicantRepo()}
	svc := service.NewSettingService(setRepo, appRepo, appRepo.Audit())

	setRepo.hook = func(context.Context) {
		time.Sleep(25 * time.Millisecond)
	}

	const burst = 40
	var wg sync.WaitGroup
	errs := make(chan error, burst)
	results := make([]*domain.PublicSettingsResponse, burst)
	for i := 0; i < burst; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			res, err := svc.GetPublicSettings(context.Background())
			if err != nil {
				errs <- err
				return
			}
			results[i] = res
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("concurrent GetPublicSettings failed: %v", err)
	}

	if got := setRepo.gets.Load(); got != 1 {
		t.Fatalf("expected 1 setting Get for %d concurrent callers, got %d", burst, got)
	}
	if got := appRepo.counts.Load(); got != 1 {
		t.Fatalf("expected 1 CountActive for %d concurrent callers, got %d", burst, got)
	}

	// Sequential reads inside the 1s TTL reuse the cached snapshot with zero DB hits.
	setRepo.hook = nil
	for i := 0; i < 5; i++ {
		if _, err := svc.GetPublicSettings(context.Background()); err != nil {
			t.Fatalf("cached GetPublicSettings failed: %v", err)
		}
	}
	if got := setRepo.gets.Load(); got != 1 {
		t.Fatalf("expected cache hit with 1 total Get, got %d", got)
	}

	// Mutating a caller's response pointer does not corrupt cached data for the next caller.
	*results[0].CampFee = results[0].CampFee.Add(results[0].CampFee.Abs())
	freshCopy, err := svc.GetPublicSettings(context.Background())
	if err != nil {
		t.Fatalf("GetPublicSettings after caller mutation failed: %v", err)
	}
	if !freshCopy.CampFee.Equal(results[1].CampFee.Abs()) {
		t.Fatalf("cached CampFee mutated by caller: got %s, want %s", freshCopy.CampFee, results[1].CampFee)
	}
}

func TestSettingService_GetPublicSettings_InvalidationAndBoundary(t *testing.T) {
	setRepo := &countingSettingRepo{MemorySettingRepo: memory.NewMemorySettingRepo()}
	appRepo := &countingApplicantRepo{MemoryApplicantRepo: memory.NewMemoryApplicantRepo()}
	svc := service.NewSettingService(setRepo, appRepo, appRepo.Audit())

	// Opening boundary 90ms ahead (< 1s cache TTL) must still flip isOpen on time.
	openSoon := time.Now().UTC().Add(90 * time.Millisecond).Format(time.RFC3339Nano)
	closeLater := time.Now().UTC().Add(time.Hour).Format(time.RFC3339Nano)
	if _, err := svc.UpdateSettings(context.Background(), service.UpdateSettingsRequest{
		RegistrationOpenAt:  &openSoon,
		RegistrationCloseAt: &closeLater,
	}, 1, "127.0.0.1"); err != nil {
		t.Fatalf("UpdateSettings setup failed: %v", err)
	}
	// Reset counters after UpdateSettings.
	setRepo.gets.Store(0)

	before, err := svc.GetPublicSettings(context.Background())
	if err != nil {
		t.Fatalf("GetPublicSettings before open failed: %v", err)
	}
	if before.IsOpen {
		t.Fatal("expected IsOpen=false before RegistrationOpenAt")
	}

	time.Sleep(110 * time.Millisecond)
	after, err := svc.GetPublicSettings(context.Background())
	if err != nil {
		t.Fatalf("GetPublicSettings after open failed: %v", err)
	}
	if !after.IsOpen {
		t.Fatal("expected cache to expire at RegistrationOpenAt boundary and flip IsOpen=true")
	}

	// An invalidation during an in-flight read must prevent the stale snapshot from being cached.
	queryEntered := make(chan struct{}, 1)
	releaseQuery := make(chan struct{})
	setRepo.hook = func(context.Context) {
		select {
		case queryEntered <- struct{}{}:
		default:
		}
		<-releaseQuery
	}
	svc.InvalidatePublicCache()

	done := make(chan error, 1)
	go func() {
		_, err := svc.GetPublicSettings(context.Background())
		done <- err
	}()
	<-queryEntered
	svc.InvalidatePublicCache()
	close(releaseQuery)
	if err := <-done; err != nil {
		t.Fatalf("in-flight GetPublicSettings failed: %v", err)
	}

	setRepo.hook = nil
	prevGets := setRepo.gets.Load()
	if _, err := svc.GetPublicSettings(context.Background()); err != nil {
		t.Fatalf("post-invalidation GetPublicSettings failed: %v", err)
	}
	if setRepo.gets.Load() != prevGets+1 {
		t.Fatalf("expected stale in-flight snapshot not to populate cache (gets=%d, want %d)", setRepo.gets.Load(), prevGets+1)
	}
}

func TestSettingService_GetPublicSettings_CallerCancelDoesNotAbortPeer(t *testing.T) {
	setRepo := &countingSettingRepo{MemorySettingRepo: memory.NewMemorySettingRepo()}
	appRepo := &countingApplicantRepo{MemoryApplicantRepo: memory.NewMemoryApplicantRepo()}
	svc := service.NewSettingService(setRepo, appRepo, appRepo.Audit())

	entered := make(chan struct{}, 1)
	release := make(chan struct{})
	setRepo.hook = func(context.Context) {
		select {
		case entered <- struct{}{}:
		default:
		}
		<-release
	}

	cancelledCtx, cancel := context.WithCancel(context.Background())
	cancelledErr := make(chan error, 1)
	go func() {
		_, err := svc.GetPublicSettings(cancelledCtx)
		cancelledErr <- err
	}()
	<-entered

	peerRes := make(chan error, 1)
	go func() {
		_, err := svc.GetPublicSettings(context.Background())
		peerRes <- err
	}()
	time.Sleep(15 * time.Millisecond)

	// Cancel the first caller while the DB lookup is in flight; peer must still succeed.
	cancel()
	if err := <-cancelledErr; err != context.Canceled {
		t.Fatalf("expected context.Canceled for aborted caller, got %v", err)
	}
	close(release)
	if err := <-peerRes; err != nil {
		t.Fatalf("peer caller failed after first caller cancelled: %v", err)
	}
}

func TestSettingService_GetPublicSettings_CountActiveErrorNotSwallowed(t *testing.T) {
	setRepo := &countingSettingRepo{MemorySettingRepo: memory.NewMemorySettingRepo()}
	appRepo := &countingApplicantRepo{
		MemoryApplicantRepo: memory.NewMemoryApplicantRepo(),
		countErr:            errors.New("db unavailable"),
	}
	svc := service.NewSettingService(setRepo, appRepo, appRepo.Audit())

	if res, err := svc.GetPublicSettings(context.Background()); err == nil || res != nil {
		t.Fatalf("expected error and nil response when CountActive fails, got res=%+v err=%v", res, err)
	}

	// Clear the error and ensure the failed lookup was not cached.
	appRepo.countErr = nil
	res, err := svc.GetPublicSettings(context.Background())
	if err != nil {
		t.Fatalf("expected recovery after CountActive succeeds, got %v", err)
	}
	if res == nil {
		t.Fatal("expected non-nil response after recovery")
	}
}

func TestSettingService_UpdateSettings_InvalidTimeExampleUses20261118(t *testing.T) {
	setRepo := memory.NewMemorySettingRepo()
	appRepo := memory.NewMemoryApplicantRepo()
	svc := service.NewSettingService(setRepo, appRepo, appRepo.Audit())

	bad := "not-a-timestamp"
	_, err := svc.UpdateSettings(context.Background(), service.UpdateSettingsRequest{
		RegistrationOpenAt: &bad,
	}, 1, "127.0.0.1")
	if err == nil {
		t.Fatal("expected error for invalid RFC3339 timestamp")
	}
	if !strings.Contains(err.Error(), "2026-11-18T00:00:00+07:00") {
		t.Fatalf("expected error example 2026-11-18T00:00:00+07:00, got %q", err.Error())
	}
}

func TestSettingService_UpdateSettings_HomeHeroModeOnly(t *testing.T) {
	ctx := context.Background()
	setRepo := memory.NewMemorySettingRepo()
	appRepo := memory.NewMemoryApplicantRepo()
	audit := appRepo.Audit()
	svc := service.NewSettingService(setRepo, appRepo, audit)

	before, err := svc.GetAdminSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	// Seed optional times so a mode-only patch cannot accidentally clear them.
	announcement := before.RegistrationCloseAt.Add(time.Hour)
	paymentOpen := announcement.Add(time.Hour)
	paymentDeadline := paymentOpen.Add(24 * time.Hour)
	certificateRelease := before.CampStartAt.Add(48 * time.Hour)
	before.AnnouncementAt = &announcement
	before.PaymentOpenAt = &paymentOpen
	before.PaymentDeadline = &paymentDeadline
	before.CertificateReleaseAt = &certificateRelease
	if err := setRepo.Update(ctx, before); err != nil {
		t.Fatal(err)
	}
	cached, err := svc.GetPublicSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if cached.HomeHeroMode != "hero" {
		t.Fatalf("default public mode = %q, want hero", cached.HomeHeroMode)
	}

	mode, adminID := "countdown", int64(1)
	if _, err := svc.UpdateSettings(ctx, service.UpdateSettingsRequest{HomeHeroMode: &mode}, adminID, "127.0.0.1"); err != nil {
		t.Fatal(err)
	}
	saved, err := svc.GetAdminSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := *before
	want.HomeHeroMode = mode
	want.UpdatedByAdminID = &adminID
	want.UpdatedAt = saved.UpdatedAt
	if !reflect.DeepEqual(*saved, want) {
		t.Fatalf("saved settings = %+v, want %+v", *saved, want)
	}
	pub, err := svc.GetPublicSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if pub.HomeHeroMode != mode || pub.CampStartAt != cached.CampStartAt {
		t.Fatalf("public home settings = (%q, %q), want (%q, %q)", pub.HomeHeroMode, pub.CampStartAt, mode, cached.CampStartAt)
	}

	entries := audit.Entries()
	wantDetails := map[string]any{"homeHeroMode": map[string]string{"old": "hero", "new": "countdown"}}
	if len(entries) != 1 || entries[0].Action != domain.AuditSettingsUpdate || !reflect.DeepEqual(entries[0].Details, wantDetails) {
		t.Fatalf("audit entries = %+v, want settings.update with %v", entries, wantDetails)
	}
}

func TestSettingService_UpdateSettings_CampStartAt(t *testing.T) {
	ctx := context.Background()
	setRepo := memory.NewMemorySettingRepo()
	appRepo := memory.NewMemoryApplicantRepo()
	audit := appRepo.Audit()
	svc := service.NewSettingService(setRepo, appRepo, audit)

	cached, err := svc.GetPublicSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defaultStart, err := time.Parse(time.RFC3339, cached.CampStartAt)
	if err != nil || !defaultStart.Equal(time.Date(2027, time.February, 5, 1, 0, 0, 0, time.UTC)) {
		t.Fatalf("default public campStartAt = %q, want 2027-02-05 08:00 +07", cached.CampStartAt)
	}

	openAt, closeAt, startAt := "2026-11-19T09:00:00+07:00", "2026-12-19T23:59:00+07:00", "2027-02-07T08:30:00+07:00"
	const wantStart = "2027-02-07T01:30:00Z"
	if _, err := svc.UpdateSettings(ctx, service.UpdateSettingsRequest{
		RegistrationOpenAt:  &openAt,
		RegistrationCloseAt: &closeAt,
		CampStartAt:         &startAt,
	}, 1, "127.0.0.1"); err != nil {
		t.Fatal(err)
	}
	saved, err := svc.GetAdminSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got := saved.CampStartAt.Format(time.RFC3339); got != wantStart {
		t.Fatalf("saved campStartAt = %q, want %q", got, wantStart)
	}
	pub, err := svc.GetPublicSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if pub.CampStartAt != wantStart {
		t.Fatalf("public campStartAt = %q, want %q", pub.CampStartAt, wantStart)
	}

	entries := audit.Entries()
	if len(entries) != 1 || entries[0].Action != domain.AuditSettingsUpdate || entries[0].Details["campStartAt"] != wantStart {
		t.Fatalf("audit entries = %+v, want settings.update with campStartAt %q", entries, wantStart)
	}
}

func TestSettingService_UpdateSettings_InvalidHomeSettings(t *testing.T) {
	ctx := context.Background()
	setRepo := memory.NewMemorySettingRepo()
	appRepo := memory.NewMemoryApplicantRepo()
	svc := service.NewSettingService(setRepo, appRepo, appRepo.Audit())

	openAt, closeAt := "2026-11-19T09:00:00+07:00", "2026-12-19T23:59:00+07:00"
	if _, err := svc.UpdateSettings(ctx, service.UpdateSettingsRequest{
		RegistrationOpenAt:  &openAt,
		RegistrationCloseAt: &closeAt,
	}, 1, "127.0.0.1"); err != nil {
		t.Fatal(err)
	}

	badMode, badTime := "unknown", "not-a-timestamp"
	beforeOpen, laterOpen, start := "2026-11-19T01:59:59Z", "2026-12-01T02:00:00Z", "2026-11-30T02:00:00Z"
	for _, tc := range []struct {
		name string
		req  service.UpdateSettingsRequest
		want string
	}{
		{"unknown mode", service.UpdateSettingsRequest{HomeHeroMode: &badMode}, "homeHeroMode must be hero or countdown"},
		{"malformed timestamp", service.UpdateSettingsRequest{CampStartAt: &badTime}, "campStartAt must be an RFC 3339 time, e.g. 2026-11-18T00:00:00+07:00"},
		{"before registration opens", service.UpdateSettingsRequest{CampStartAt: &beforeOpen}, "campStartAt must be after registrationOpenAt"},
		{"equal to registration open", service.UpdateSettingsRequest{CampStartAt: &openAt}, "campStartAt must be after registrationOpenAt"},
		{"before registration open from the same patch", service.UpdateSettingsRequest{RegistrationOpenAt: &laterOpen, CampStartAt: &start}, "campStartAt must be after registrationOpenAt"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := svc.UpdateSettings(ctx, tc.req, 1, "127.0.0.1")
			var validationErr *service.ValidationError
			if !errors.As(err, &validationErr) || validationErr.Error() != tc.want {
				t.Fatalf("UpdateSettings error = %v, want validation error %q", err, tc.want)
			}
		})
	}
}
