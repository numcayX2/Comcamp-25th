package service

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"os"
	"path/filepath"
	"testing"

	"comcamp25-backend/internal/domain"
	"comcamp25-backend/internal/repository/memory"
)

// pngHeader declares a w×h PNG in its IHDR chunk only: enough for the header-only dimension check.
func pngHeader(w, h uint32) []byte {
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:4], w)
	binary.BigEndian.PutUint32(ihdr[4:8], h)
	ihdr[8], ihdr[9] = 8, 2 // 8-bit RGB
	var b bytes.Buffer
	b.WriteString("\x89PNG\r\n\x1a\n")
	_ = binary.Write(&b, binary.BigEndian, uint32(len(ihdr)))
	b.WriteString("IHDR")
	b.Write(ihdr)
	_ = binary.Write(&b, binary.BigEndian, crc32.ChecksumIEEE(append([]byte("IHDR"), ihdr...)))
	return b.Bytes()
}

func TestValidSponsorPhotoDimensions(t *testing.T) {
	for _, c := range []struct {
		w, h int
		ok   bool
	}{
		{200, 200, true}, {2048, 2048, true},
		{800, 801, true}, {801, 800, true}, // 1 px rounding is allowed
		{800, 802, false}, {800, 600, false},
		{199, 199, false}, {2049, 2049, false},
		{150, 150, false}, {0, 200, false}, {-1, 200, false},
		{4096, 4096, false},
	} {
		if got := validSponsorPhotoDimensions(c.w, c.h); got != c.ok {
			t.Errorf("%d×%d: got %v, want %v", c.w, c.h, got, c.ok)
		}
	}
}

func TestPrepareInquiryPhoto(t *testing.T) {
	t.Run("a 1024 square PNG is accepted and hashed", func(t *testing.T) {
		doc, err := prepareInquiryPhoto(pngHeader(1024, 1024))
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if doc.mime != "image/png" || doc.ext != "png" || doc.sha256 == "" {
			t.Fatalf("doc = %+v", doc)
		}
	})
	t.Run("non-square is refused", func(t *testing.T) {
		if _, err := prepareInquiryPhoto(pngHeader(800, 600)); err == nil {
			t.Fatal("expected a square error")
		}
	})
	t.Run("too small and too large are refused", func(t *testing.T) {
		if _, err := prepareInquiryPhoto(pngHeader(150, 150)); err == nil {
			t.Fatal("150 px must be refused")
		}
		if _, err := prepareInquiryPhoto(pngHeader(2049, 2049)); err == nil {
			t.Fatal("2049 px must be refused")
		}
	})
	t.Run("PDF and GIF are refused as photo types", func(t *testing.T) {
		for name, data := range map[string][]byte{
			"pdf": []byte("%PDF-1.4\n%%EOF\n"),
			"gif": []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;"),
		} {
			if _, err := prepareInquiryPhoto(data); err == nil {
				t.Errorf("%s must be refused", name)
			}
		}
	})
	t.Run("empty is refused", func(t *testing.T) {
		if _, err := prepareInquiryPhoto(nil); err == nil {
			t.Fatal("empty photo must be refused")
		}
	})
	t.Run("over 1.5 MB is refused", func(t *testing.T) {
		big := append(pngHeader(1024, 1024), bytes.Repeat([]byte{0}, MaxSponsorPhotoBytes)...)
		if _, err := prepareInquiryPhoto(big); err == nil {
			t.Fatal("oversized photo must be refused")
		}
	})
}

type failingInquiryRepo struct {
	*memory.MemorySponsorInquiryRepo
	err error
}

func (r *failingInquiryRepo) Create(context.Context, *domain.SponsorInquiry, *domain.AuditEntry) error {
	return r.err
}

// P1: a failed insert must remove the picture (and every other file) written before it.
func TestSponsorInquiryPhoto_InsertFailureRemovesFile(t *testing.T) {
	dir := t.TempDir()
	repo := &failingInquiryRepo{MemorySponsorInquiryRepo: memory.NewMemorySponsorInquiryRepo(nil), err: errors.New("boom")}
	svc := NewSponsorInquiryService(repo, nil, dir)

	req := SponsorInquiryRequest{Name: "ร้าน", Phone: "0812345678", Kind: domain.SponsorKindGoods, PhotoConsent: "true"}
	upload := &SponsorInquiryUpload{Photo: pngHeader(512, 512)}
	if err := svc.Submit(context.Background(), req, upload); err == nil {
		t.Fatal("expected the insert failure to surface")
	}

	entries, err := os.ReadDir(filepath.Join(dir, sponsorDocsSubdir))
	if err != nil {
		t.Fatalf("read docs dir: %v", err)
	}
	if len(entries) != 0 {
		t.Fatalf("insert failure left files behind: %v", entries)
	}
}
