package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"comcamp25-backend/internal/config"
	"comcamp25-backend/internal/docs"
	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository"
	"comcamp25-backend/internal/repository/memory"
	"comcamp25-backend/internal/repository/postgres"
	"comcamp25-backend/internal/server"
	"comcamp25-backend/internal/service"
)

func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("Refusing to start: %v", err)
	}
	log.Printf("Starting ComCamp 25 backend (APP_ENV=%s)", cfg.Env)

	// 1. Initialize Repositories
	var (
		appRepo      domain.ApplicantRepository
		settingRepo  domain.SettingRepository
		adminRepo    domain.AdminRepository
		paymentRepo  domain.PaymentRepository
		auditRepo    domain.AuditRepository
		sponsorRepo  domain.SponsorRepository
		thanksRepo   domain.SponsorThanksRepository
		inquiryRepo  domain.SponsorInquiryRepository
		donationRepo domain.SponsorDonationRepository
	)

	ctxPing, cancelPing := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancelPing()

	pool, err := repository.NewPool(ctxPing, repository.DefaultPoolConfig(cfg.DSN()))
	switch {
	case err == nil:
		log.Println("Database connection established: using PostgreSQL repositories")
		// Deploy-order safety net for migration 000011 (deploy/RUNBOOK.md, Phase 5 deploy).
		schemaCtx, cancelSchema := context.WithTimeout(context.Background(), 3*time.Second)
		present, probeErr := postgres.LegacyNationalIDColumnPresent(schemaCtx, pool)
		cancelSchema()
		if fatal, warning := checkSchemaForStartup(present, probeErr, cfg.IsProduction()); fatal != nil {
			pool.Close()
			log.Fatalf("Refusing to start: %v", fatal)
		} else if warning != "" {
			log.Print(warning)
		}
		appRepo = postgres.NewApplicantPostgresRepo(pool)
		settingRepo = postgres.NewSettingPostgresRepo(pool)
		adminRepo = postgres.NewAdminPostgresRepo(pool)
		paymentRepo = postgres.NewPaymentPostgresRepo(pool)
		auditRepo = postgres.NewAuditPostgresRepo(pool)
		sponsorRepo = postgres.NewSponsorPostgresRepo(pool)
		thanksRepo = postgres.NewSponsorThanksPostgresRepo(pool)
		inquiryRepo = postgres.NewSponsorInquiryPostgresRepo(pool)
		donationRepo = postgres.NewSponsorDonationPostgresRepo(pool)
		defer pool.Close()

	case cfg.IsProduction():
		// Fail closed: silently switching to memory would lose every application submitted
		// during a database outage (AGENTS.md P0).
		log.Fatalf("PostgreSQL not reachable in production, refusing to start: %v", err)

	default:
		log.Printf("PostgreSQL not reachable (%v): using In-Memory repositories (APP_ENV=development only, data is lost on restart)", err)
		memApp := memory.NewMemoryApplicantRepo()
		memAdm := memory.NewMemoryAdminRepo()

		// A dev admin exists only when DEV_ADMIN_PASSWORD is set; there is no built-in password.
		if cfg.DevAdminPassword != "" {
			hash, err := service.HashPassword(cfg.DevAdminPassword)
			if err != nil {
				log.Fatalf("hash dev admin password: %v", err)
			}
			_ = memAdm.Create(context.Background(), &domain.Admin{
				Username:     cfg.DevAdminUsername,
				PasswordHash: hash,
				FullName:     "Development Administrator",
				Role:         domain.RoleAdmin,
				IsActive:     true,
			})
			log.Printf("Seeded in-memory dev admin %q from DEV_ADMIN_PASSWORD", cfg.DevAdminUsername)
		} else {
			log.Println("No dev admin seeded: set DEV_ADMIN_PASSWORD in .env to log in to /admin")
		}

		appRepo = memApp
		settingRepo = memory.NewMemorySettingRepo()
		adminRepo = memAdm
		paymentRepo = memory.NewMemoryPaymentRepo(memApp)
		auditRepo = memApp.Audit()
		sponsorRepo = memory.NewMemorySponsorRepo(memApp.Audit())
		thanksRepo = memory.NewMemorySponsorThanksRepo(memApp.Audit())
		inquiryRepo = memory.NewMemorySponsorInquiryRepo(memApp.Audit())
		donationRepo = memory.NewMemorySponsorDonationRepo(memApp.Audit())
	}

	// 2. Initialize Services
	applicantSvc := service.NewApplicantService(appRepo, settingRepo, paymentRepo)
	inquirySvc := service.NewSponsorInquiryService(inquiryRepo, auditRepo, cfg.UploadDir)
	var verifier service.TurnstileVerifier
	if cfg.TurnstileSecretKey != "" {
		verifier = service.NewTurnstileVerifier(cfg.TurnstileSecretKey, cfg.TurnstileAllowedHosts())
		applicantSvc.WithTurnstile(verifier)
		inquirySvc.WithTurnstile(verifier)
		log.Println("Cloudflare Turnstile verification is ON for POST /api/applications, /api/sponsor-inquiries and the application-code ceilings")
	} else if cfg.IsProduction() {
		// config.Load already refuses this; kept as a second lock so a future refactor cannot
		// silently ship an unprotected registration endpoint.
		log.Fatal("Refusing to start: TURNSTILE_SECRET_KEY is empty in production")
	}
	// One application-code guard for every public endpoint keyed by CC25-XXXXXX (status lookup by
	// code, confirm, slip, withdraw), so unknown codes count per client and globally across all of
	// them (AGENTS.md §13.5). With the verifier, a global ceiling asks for a Turnstile challenge
	// instead of refusing everyone.
	codeGuard := service.NewCodeGuard(auditRepo)
	if verifier != nil {
		codeGuard.WithTurnstile(verifier)
	}
	settingSvc := service.NewSettingService(settingRepo, appRepo, auditRepo)
	mailer := service.NewAsyncSMTPMailer(service.SMTPConfig{
		Host:        cfg.SMTPHost,
		Port:        cfg.SMTPPort,
		Username:    cfg.SMTPUsername,
		Password:    cfg.SMTPPassword,
		From:        cfg.SMTPFrom,
		FrontendURL: cfg.FrontendURL,
	}, auditRepo)
	paymentSvc := service.NewPaymentService(paymentRepo, appRepo, settingRepo, auditRepo, cfg.UploadDir).
		WithCodeGuard(codeGuard).
		WithMailer(mailer).
		// A slip verdict moves PASSED <-> CONFIRMED, which the public applicants list shows.
		WithOnStatusChange(applicantSvc.InvalidatePublicList)
	applicantSvc.WithCodeGuard(codeGuard).
		WithAudit(auditRepo).
		WithOnSeatChange(settingSvc.InvalidatePublicCache).
		WithMailer(mailer).
		WithSlipFileRemover(paymentSvc.RemoveSlipFile)
	sponsorSvc := service.NewSponsorService(sponsorRepo, cfg.UploadDir)
	thanksSvc := service.NewSponsorThanksService(thanksRepo, cfg.UploadDir)
	inquirySvc.WithNotifier(mailer)
	// New applications go to the same staff list as sponsor inquiries (/admin → ผู้สนับสนุน → อีเมลแจ้งเตือน).
	applicantSvc.WithStaffNotify(mailer, inquirySvc.NotifyEmails)
	services := server.Services{
		Auth:            service.NewAuthService(adminRepo, auditRepo, cfg.JWTSecret),
		Applicant:       applicantSvc,
		Setting:         settingSvc,
		Payment:         paymentSvc,
		Sponsor:         sponsorSvc,
		SponsorThanks:   thanksSvc,
		SponsorInquiry:  inquirySvc,
		SponsorDonation: service.NewSponsorDonationService(donationRepo, auditRepo, cfg.UploadDir).WithInquiries(inquiryRepo),
	}

	// 3. Router (all security middleware lives in internal/server)
	var healthCheck func(context.Context) error
	if pool != nil {
		healthCheck = pool.Ping
	}

	router := server.NewRouter(services, server.Options{
		AllowedOrigins: cfg.AllowedOrigins,
		TrustedProxies: cfg.TrustedProxies,
		EnableSwagger:  cfg.EnableSwagger,
		OpenAPISpec:    docs.OpenAPISpec,
		RateLimits:     server.DefaultRateLimits(),
		HealthCheck:    healthCheck,
	})

	httpServer := &http.Server{
		Addr:              fmt.Sprintf(":%s", cfg.Port),
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second, // a 5 MB slip over a slow mobile connection
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    32 << 10,
	}

	expiryCtx, cancelExpiry := context.WithCancel(context.Background())
	defer cancelExpiry()

	runExpirySweep := func() {
		sweepCtx, cancelSweep := context.WithTimeout(expiryCtx, 10*time.Second)
		defer cancelSweep()
		expired, err := applicantSvc.ExpireOverdueUnpaid(sweepCtx, time.Now().UTC())
		if err != nil {
			log.Printf("Unpaid expiry sweep error: %v", err)
			return
		}
		if len(expired) > 0 {
			log.Printf("Expired %d overdue unpaid application(s) (>%s): %v", len(expired), service.UnpaidExpiryWindow, expired)
		}
	}
	runExpirySweep()
	go func() {
		ticker := time.NewTicker(1 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-expiryCtx.Done():
				return
			case <-ticker.C:
				runExpirySweep()
			}
		}
	}()

	serverErrors := make(chan error, 1)
	go func() {
		log.Printf("ComCamp 25 Backend API running on port :%s", cfg.Port)
		if cfg.EnableSwagger {
			log.Printf("Swagger UI documentation available at: http://localhost:%s/swagger", cfg.Port)
		}
		serverErrors <- httpServer.ListenAndServe()
	}()

	shutdown := make(chan os.Signal, 1)
	signal.Notify(shutdown, os.Interrupt, syscall.SIGTERM)

	select {
	case err := <-serverErrors:
		cancelExpiry()
		ctxShutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = mailer.Shutdown(ctxShutdown)
		cancel()
		if !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("Fatal server error: %v", err)
		}
	case sig := <-shutdown:
		log.Printf("Received signal %v, shutting down gracefully...", sig)
		cancelExpiry()
		ctxShutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()

		if err := httpServer.Shutdown(ctxShutdown); err != nil {
			log.Printf("Graceful shutdown failed: %v, forcing close", err)
			_ = httpServer.Close()
		}
		if err := mailer.Shutdown(ctxShutdown); err != nil {
			log.Printf("Mailer shutdown timed out: %v", err)
		}
		log.Println("Server exited cleanly.")
	}
}
