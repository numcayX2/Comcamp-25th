package service

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
)

// The vectors are shared with frontend/src/lib/facebook-profile.test.ts so both validators agree.
type facebookCase struct {
	In    string `json:"in"`
	Out   string `json:"out"`
	Error bool   `json:"error"`
}

func loadFacebookCases(t *testing.T) (urls, names []facebookCase) {
	t.Helper()
	raw, err := os.ReadFile("testdata/facebook_url_cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		URL  []facebookCase `json:"url"`
		Name []facebookCase `json:"name"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.URL) < 50 || len(doc.Name) < 5 {
		t.Fatalf("too few vectors: %d url, %d name", len(doc.URL), len(doc.Name))
	}
	return doc.URL, doc.Name
}

func TestNormalizeFacebookURL_SharedVectors(t *testing.T) {
	urls, _ := loadFacebookCases(t)
	for _, c := range urls {
		got, err := normalizeFacebookURL(c.In)
		if c.Error {
			if err == nil {
				t.Errorf("%q: want error, got %q", c.In, got)
				continue
			}
			var ve *ValidationError
			if !errors.As(err, &ve) {
				t.Errorf("%q: want a ValidationError, got %T %v", c.In, err, err)
			}
			if msg := strings.ToLower(err.Error()); !strings.Contains(msg, "facebook") {
				t.Errorf("%q: error must name the facebook field, got %q", c.In, err)
			}
			continue
		}
		if err != nil {
			t.Errorf("%q: unexpected error %v", c.In, err)
			continue
		}
		if got != c.Out {
			t.Errorf("%q: got %q, want %q", c.In, got, c.Out)
		}
		// The stored form is a fixed point: re-validating it (staff edit, client re-check) keeps it.
		again, err := normalizeFacebookURL(got)
		if err != nil || again != got {
			t.Errorf("%q: normalizing %q again gave %q, %v", c.In, got, again, err)
		}
	}
}

func TestNormalizeFacebookURL_LengthLimits(t *testing.T) {
	// A pasted link carrying long tracking parameters is fine: only the stored form is bounded.
	long := "https://m.facebook.com/somchai?mibextid=" + strings.Repeat("x", 900)
	if got, err := normalizeFacebookURL(long); err != nil || got != "https://www.facebook.com/somchai" {
		t.Fatalf("long tracking link: got %q, %v", got, err)
	}
	if _, err := normalizeFacebookURL("https://m.facebook.com/somchai?mibextid=" + strings.Repeat("x", 1000)); err == nil {
		t.Fatal("input over 1000 characters must be refused")
	}
	// The longest stored forms the segment limits allow still fit the 200-character column.
	for _, in := range []string{
		"facebook.com/" + strings.Repeat("a", 80),
		"facebook.com/people/" + strings.Repeat("ส", 100) + "/" + strings.Repeat("9", 20),
		"facebook.com/share/" + strings.Repeat("A", 40),
		"facebook.com/profile.php?id=" + strings.Repeat("9", 20),
	} {
		got, err := normalizeFacebookURL(in)
		if err != nil {
			t.Fatalf("%q: %v", in, err)
		}
		if n := len([]rune(got)); n > maxFacebookURLRunes {
			t.Fatalf("%q: stored form has %d characters", in, n)
		}
	}
}

func TestNormalizeFacebookName_SharedVectors(t *testing.T) {
	_, names := loadFacebookCases(t)
	for _, c := range names {
		got, err := normalizeFacebookName(c.In)
		if c.Error {
			if err == nil {
				t.Errorf("%q: want error, got %q", c.In, got)
			} else if !strings.Contains(strings.ToLower(err.Error()), "facebook") {
				t.Errorf("%q: error must name the facebook field, got %q", c.In, err)
			}
			continue
		}
		if err != nil || got != c.Out {
			t.Errorf("%q: got %q, %v; want %q", c.In, got, err, c.Out)
		}
	}
}
