package postgres_test

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/postgres"
)

// Migration 000023 (optional Facebook profile) on a schema of its own that already holds an
// applicant: up adds nullable columns (old rows read NULL) and is safe to run twice; the CHECK
// constraints refuse an empty string (blank is NULL), a link that is not a normalized www.facebook.com link,
// and over-long values; down drops the columns; up again restores them.
func TestPostgres_Migration000023AddsFacebookColumns(t *testing.T) {
	pool := openTestPool(t)
	ctx := context.Background()
	pc, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	conn := pc.Hijack() // search_path changes below must never go back into the pool
	t.Cleanup(func() { _ = conn.Close(context.Background()) })

	suffix := make([]byte, 4)
	_, _ = rand.Read(suffix)
	schema := "mig_023_" + hex.EncodeToString(suffix)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := conn.Exec(ctx, sql, args...); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}
	exec(`CREATE SCHEMA ` + schema)
	t.Cleanup(func() { _, _ = conn.Exec(context.Background(), `DROP SCHEMA `+schema+` CASCADE`) })
	exec(`SET search_path TO ` + schema + `, public`)

	dir := filepath.Join("..", "..", "..", "migrations")
	files, err := filepath.Glob(filepath.Join(dir, "*.up.sql"))
	if err != nil || len(files) < 23 {
		t.Fatalf("migrations not found in %s (%d files): %v", dir, len(files), err)
	}
	sort.Strings(files)
	run := func(path string) {
		t.Helper()
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := conn.Exec(ctx, string(b), pgx.QueryExecModeSimpleProtocol); err != nil {
			t.Fatalf("%s: %v", filepath.Base(path), err)
		}
	}
	for _, f := range files {
		if strings.HasPrefix(filepath.Base(f), "000023_") {
			break
		}
		run(f)
	}
	exec(`INSERT INTO applicants (application_no, prefix, first_name, last_name, nickname, birth_date,
		gender, school, grade, phone, email, province, emergency_contact, emergency_phone, shirt_size, status)
		VALUES ('CC25-M23A01', '-', 'a', 'b', 'a', '2008-01-01', 'unspecified', 's', 'ม.5', '0800023001', '', 'p', 'x',
		'0800023001', 'M', 'PASSED')`)

	up := filepath.Join(dir, "000023_facebook_profile.up.sql")
	down := filepath.Join(dir, "000023_facebook_profile.down.sql")
	run(up)
	run(up) // additive and idempotent

	var url, name *string
	if err := conn.QueryRow(ctx, `SELECT facebook_url, facebook_name FROM applicants WHERE application_no = 'CC25-M23A01'`).Scan(&url, &name); err != nil {
		t.Fatal(err)
	}
	if url != nil || name != nil {
		t.Fatalf("an existing row must read NULL, got %v / %v", url, name)
	}

	valid := "https://www.facebook.com/somchai"
	for _, table := range []struct{ name, update string }{
		{"applicants", `UPDATE applicants SET facebook_url = $1, facebook_name = $2 WHERE application_no = 'CC25-M23A01'`},
		{"sponsor_inquiries", `INSERT INTO sponsor_inquiries (name, phone, kind, facebook_url, facebook_name) VALUES ('ร้าน', '0812345678', 'goods', $1, $2)`},
		{"sponsor_donations", `INSERT INTO sponsor_donations (donor_name, kind, goods_description, facebook_url, facebook_name) VALUES ('ร้าน', 'goods', 'น้ำ', $1, $2)`},
	} {
		if _, err := conn.Exec(ctx, table.update, valid, "Somchai"); err != nil {
			t.Fatalf("%s: a normalized link must be accepted: %v", table.name, err)
		}
		if _, err := conn.Exec(ctx, table.update, nil, nil); err != nil {
			t.Fatalf("%s: NULL must be accepted: %v", table.name, err)
		}
		for _, bad := range []struct {
			url, name any
			check     string
		}{
			{"", nil, "facebook_url"},
			{"https://evil.com/somchai", nil, "facebook_url"},
			{"javascript:alert(1)//https://www.facebook.com/x", nil, "facebook_url"},
			{"https://www.facebook.com/", nil, "facebook_url"},
			{"https://www.facebook.com/" + strings.Repeat("a", 176), nil, "facebook_url"},
			{nil, "", "facebook_name"},
			{nil, strings.Repeat("ก", 101), "facebook_name"},
		} {
			_, err := conn.Exec(ctx, table.update, bad.url, bad.name)
			if err == nil || !strings.Contains(err.Error(), table.name+"_"+bad.check+"_check") {
				t.Fatalf("%s: %v / %v must violate %s_%s_check, got %v", table.name, bad.url, bad.name, table.name, bad.check, err)
			}
		}
		if _, err := conn.Exec(ctx, table.update, "https://www.facebook.com/"+strings.Repeat("a", 175), strings.Repeat("ก", 100)); err != nil {
			t.Fatalf("%s: 200/100 characters must fit: %v", table.name, err)
		}
	}

	columns := func() int {
		t.Helper()
		var n int
		if err := conn.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns
			WHERE table_schema = $1 AND column_name IN ('facebook_url', 'facebook_name')`, schema).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := columns(); n != 6 {
		t.Fatalf("after up: %d facebook columns, want 6", n)
	}
	run(down)
	if n := columns(); n != 0 {
		t.Fatalf("after down: %d facebook columns, want 0", n)
	}
	run(up)
	if n := columns(); n != 6 {
		t.Fatalf("after up again: %d facebook columns, want 6", n)
	}
}

func TestPostgres_ApplicantFacebookProfile(t *testing.T) {
	pool := openTestPool(t)
	repo := postgres.NewApplicantPostgresRepo(pool)
	ctx := context.Background()
	const tag = "623"
	cleanupApplicants(t, pool, tag)

	fbURL, fbName := "https://www.facebook.com/people/สมชาย-ใจดี/100089999999999", "สมชาย ใจดี"
	a := newApplicant(1, tag)
	a.Status = domain.StatusPassed
	a.FacebookURL, a.FacebookName = &fbURL, &fbName
	if err := repo.Create(ctx, a); err != nil {
		t.Fatal(err)
	}
	plain := newApplicant(2, tag)
	if err := repo.Create(ctx, plain); err != nil {
		t.Fatal(err)
	}

	got, err := repo.GetByID(ctx, a.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.FacebookURL == nil || *got.FacebookURL != fbURL || got.FacebookName == nil || *got.FacebookName != fbName {
		t.Fatalf("read back = %v / %v", got.FacebookURL, got.FacebookName)
	}
	if got, err := repo.GetByID(ctx, plain.ID); err != nil || got.FacebookURL != nil || got.FacebookName != nil {
		t.Fatalf("an applicant without a profile must read nil, got %v / %v (%v)", got.FacebookURL, got.FacebookName, err)
	}
	list, err := repo.ListAll(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, row := range list {
		if row.ID == a.ID {
			found = row.FacebookURL != nil && *row.FacebookURL == fbURL
		}
	}
	if !found {
		t.Fatal("ListAll must carry the Facebook profile")
	}

	p := profileOfRow(a)
	p.FacebookURL, p.FacebookName = &fbURL, &fbName
	newURL := "https://www.facebook.com/profile.php?id=42"
	p.FacebookURL = &newURL
	if err := repo.UpdateProfile(ctx, a.ID, p, false, nil); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.GetByID(ctx, a.ID); got.FacebookURL == nil || *got.FacebookURL != newURL || got.FacebookName == nil || *got.FacebookName != fbName {
		t.Fatalf("after edit = %v / %v", got.FacebookURL, got.FacebookName)
	}
	p.FacebookURL, p.FacebookName = nil, nil
	if err := repo.UpdateProfile(ctx, a.ID, p, false, nil); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.GetByID(ctx, a.ID); got.FacebookURL != nil || got.FacebookName != nil {
		t.Fatalf("clearing must store NULL, got %v / %v", got.FacebookURL, got.FacebookName)
	}
}

func TestSponsorDeskPostgres_FacebookProfile(t *testing.T) {
	inq, don, _ := setupSponsorDeskRepos(t)
	ctx := context.Background()
	pool := openTestPool(t)
	isNull := func(table string, id int64) bool {
		t.Helper()
		var null bool
		if err := pool.QueryRow(ctx, `SELECT facebook_url IS NULL AND facebook_name IS NULL FROM `+table+` WHERE id = $1`, id).Scan(&null); err != nil {
			t.Fatal(err)
		}
		return null
	}

	with := &domain.SponsorInquiry{Name: "ร้าน ก", Phone: "0812345678", Kind: domain.SponsorKindGoods,
		FacebookURL: "https://www.facebook.com/share/1AbCdEfGhJ/", FacebookName: "ร้าน ก"}
	without := &domain.SponsorInquiry{Name: "ร้าน ข", Phone: "0812345679", Kind: domain.SponsorKindGoods}
	for _, i := range []*domain.SponsorInquiry{with, without} {
		if err := inq.Create(ctx, i, nil); err != nil {
			t.Fatal(err)
		}
	}
	if got, err := inq.GetByID(ctx, with.ID); err != nil || got.FacebookURL != with.FacebookURL || got.FacebookName != with.FacebookName {
		t.Fatalf("inquiry read back = %+v (%v)", got, err)
	}
	if got, err := inq.GetByID(ctx, without.ID); err != nil || got.FacebookURL != "" || got.FacebookName != "" || !isNull("sponsor_inquiries", without.ID) {
		t.Fatalf("an inquiry without a profile must store NULL and read \"\": %+v (%v)", got, err)
	}
	if list, err := inq.List(ctx); err != nil || len(list) != 2 {
		t.Fatalf("list = %d (%v)", len(list), err)
	}

	f := domain.SponsorDonationFields{DonorName: "ร้าน ก", Kind: domain.SponsorKindGoods, GoodsDescription: "น้ำดื่ม",
		FacebookURL: "https://www.facebook.com/somchai", FacebookName: "Somchai"}
	audit := func() *domain.AuditEntry {
		return &domain.AuditEntry{Action: domain.AuditSponsorDonationUpdate, TargetType: domain.AuditTargetSponsorDonation, Details: map[string]any{}}
	}
	d, err := don.Create(ctx, f, nil)
	if err != nil || d.FacebookURL != f.FacebookURL || d.FacebookName != f.FacebookName {
		t.Fatalf("created donation = %+v (%v)", d, err)
	}
	f.FacebookURL = "https://www.facebook.com/profile.php?id=42"
	updated, err := don.Update(ctx, d.ID, f, audit())
	if err != nil || updated.FacebookURL != f.FacebookURL {
		t.Fatalf("updated donation = %+v (%v)", updated, err)
	}
	var fields []string
	if err := pool.QueryRow(ctx, `SELECT ARRAY(SELECT jsonb_array_elements_text(details->'fields')) FROM audit_logs
		WHERE action = $1 AND target_id = $2 ORDER BY id DESC LIMIT 1`, string(domain.AuditSponsorDonationUpdate), strconv.FormatInt(d.ID, 10)).Scan(&fields); err != nil {
		t.Fatal(err)
	}
	if strings.Join(fields, ",") != "facebookUrl" {
		t.Fatalf("audit fields = %v, want [facebookUrl]", fields)
	}
	f.FacebookURL, f.FacebookName = "", ""
	if cleared, err := don.Update(ctx, d.ID, f, audit()); err != nil || cleared.FacebookURL != "" || !isNull("sponsor_donations", d.ID) {
		t.Fatalf("clearing must store NULL: %+v (%v)", cleared, err)
	}
}
