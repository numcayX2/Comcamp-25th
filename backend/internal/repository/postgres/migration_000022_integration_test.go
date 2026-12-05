package postgres_test

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

// Migration 000022 (shirt size chart v2) on a schema of its own that already holds applicants:
// up keeps the old label in shirt_size_legacy and moves every row (soft-deleted ones too) to the
// new label with the same chest; a second up must not move anyone again; the new CHECK refuses
// the old small labels; down puts the old labels back and drops the column.
func TestPostgres_Migration000022RemapsByChest(t *testing.T) {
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
	schema := "mig_022_" + hex.EncodeToString(suffix)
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
	if err != nil || len(files) < 22 {
		t.Fatalf("migrations not found in %s: %v", dir, err)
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
		if strings.HasPrefix(filepath.Base(f), "000022_") {
			break
		}
		run(f)
	}

	insert := func(no, size string, deleted bool) error {
		phone := "08000220" + no[len(no)-2:]
		_, err := conn.Exec(ctx, `INSERT INTO applicants (application_no, prefix, first_name, last_name, nickname, birth_date,
			gender, school, grade, phone, email, province, emergency_contact, emergency_phone, shirt_size, status, deleted_at)
			VALUES ($1, '-', 'a', 'b', 'a', '2008-01-01', 'unspecified', 's', 'ม.5', $2, '', 'p', 'x', $2, $3, 'PASSED',
			CASE WHEN $4::bool THEN now() END)`, no, phone, size, deleted)
		return err
	}
	// Old label → new label with the same chest (owner's choice, 2026-12-03).
	want := map[string]string{
		"CC25-M22A01": "S",   // SSS 30"
		"CC25-M22A02": "S",   // SS 32"
		"CC25-M22A03": "M",   // S 36"
		"CC25-M22A04": "L",   // M 40"
		"CC25-M22A05": "XL",  // L 44"
		"CC25-M22A06": "2XL", // XL 48"
		"CC25-M22A07": "3XL", // 2XL 52"
		"CC25-M22A08": "4XL", // 3XL 56"
		"CC25-M22A09": "4XL", // 4XL 60"
		"CC25-M22A10": "S",   // XS (allowed by the old CHECK, not offered by the form)
		"CC25-M22A11": "S",   // SSS, soft-deleted
	}
	old := map[string]string{
		"CC25-M22A01": "SSS", "CC25-M22A02": "SS", "CC25-M22A03": "S", "CC25-M22A04": "M",
		"CC25-M22A05": "L", "CC25-M22A06": "XL", "CC25-M22A07": "2XL", "CC25-M22A08": "3XL",
		"CC25-M22A09": "4XL", "CC25-M22A10": "XS", "CC25-M22A11": "SSS",
	}
	for no, size := range old {
		if err := insert(no, size, no == "CC25-M22A11"); err != nil {
			t.Fatalf("insert %s (%s) under the old CHECK: %v", no, size, err)
		}
	}

	check := func(stage string) {
		t.Helper()
		rows, err := conn.Query(ctx, `SELECT application_no, shirt_size, coalesce(shirt_size_legacy, '') FROM applicants`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		n := 0
		for rows.Next() {
			var no, size, legacy string
			if err := rows.Scan(&no, &size, &legacy); err != nil {
				t.Fatal(err)
			}
			n++
			if size != want[no] || legacy != old[no] {
				t.Errorf("%s %s: got size %q legacy %q, want size %q legacy %q", stage, no, size, legacy, want[no], old[no])
			}
		}
		if n != len(old) {
			t.Fatalf("%s: %d rows, want %d", stage, n, len(old))
		}
	}

	up := filepath.Join(dir, "000022_shirt_size_chart_v2.up.sql")
	down := filepath.Join(dir, "000022_shirt_size_chart_v2.down.sql")

	run(up)
	check("after up")
	run(up)
	check("after a second up") // must not move L→XL→2XL

	for i, size := range []string{"SSS", "SS", "XS"} {
		err := insert("CC25-M22B0"+string(rune('1'+i)), size, false)
		if err == nil || !strings.Contains(err.Error(), "applicants_shirt_size_check") {
			t.Fatalf("the new CHECK must refuse %s, got %v", size, err)
		}
	}
	if err := insert("CC25-M22B99", "M", false); err != nil {
		t.Fatalf("a new-chart size must be accepted: %v", err)
	}

	run(down)
	var hasColumn bool
	if err := conn.QueryRow(ctx, `SELECT count(*) = 1 FROM information_schema.columns
		WHERE table_schema = $1 AND table_name = 'applicants' AND column_name = 'shirt_size_legacy'`, schema).Scan(&hasColumn); err != nil {
		t.Fatal(err)
	}
	if hasColumn {
		t.Fatal("down must drop shirt_size_legacy")
	}
	rows, err := conn.Query(ctx, `SELECT application_no, shirt_size FROM applicants`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var no, size string
		if err := rows.Scan(&no, &size); err != nil {
			t.Fatal(err)
		}
		if no == "CC25-M22B99" {
			if size != "M" {
				t.Errorf("down: a row chosen from the new chart keeps its label, got %q", size)
			}
			continue
		}
		if size != old[no] {
			t.Errorf("down %s: got %q, want the old label %q", no, size, old[no])
		}
	}
	if err := insert("CC25-M22C91", "SSS", false); err != nil {
		t.Fatalf("down must restore the 000009 CHECK (SSS allowed): %v", err)
	}
}
