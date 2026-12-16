package docs

import (
	"encoding/json"
	"strings"
	"testing"
)

// The optional profile picture (migration 000026) is documented on the upload body, the admin
// inquiry schema, its own admin route, and none of the public answers.
func TestOpenAPISpec_SponsorInquiryPhoto(t *testing.T) {
	var spec struct {
		Paths      map[string]json.RawMessage `json:"paths"`
		Components struct {
			Schemas map[string]struct {
				Required   []string                   `json:"required"`
				Properties map[string]json.RawMessage `json:"properties"`
			} `json:"schemas"`
		} `json:"components"`
	}
	if err := json.Unmarshal(OpenAPISpec, &spec); err != nil {
		t.Fatalf("openapi.json is not valid JSON: %v", err)
	}

	upload := string(spec.Paths["/sponsor-inquiries/upload"])
	for _, key := range []string{`"photo"`, `"photoConsent"`} {
		if !strings.Contains(upload, key) {
			t.Errorf("the multipart /sponsor-inquiries/upload body is missing %s", key)
		}
	}

	inq := spec.Components.Schemas["SponsorInquiry"]
	for _, key := range []string{"photo", "photoConsent"} {
		if _, ok := inq.Properties[key]; !ok {
			t.Errorf("SponsorInquiry is missing %s", key)
		}
	}
	req := strings.Join(inq.Required, ",")
	if !strings.Contains(req, "photo") || !strings.Contains(req, "photoConsent") {
		t.Errorf("SponsorInquiry always carries photo (null when absent) and photoConsent; required = %s", req)
	}

	var photoPath map[string]json.RawMessage
	if err := json.Unmarshal(spec.Paths["/admin/sponsor-inquiries/{id}/photo"], &photoPath); err != nil {
		t.Fatalf("decode the photo path: %v", err)
	}
	if _, ok := photoPath["get"]; !ok {
		t.Error("GET /admin/sponsor-inquiries/{id}/photo is missing")
	}

	if public := string(spec.Paths["/sponsors"]); strings.Contains(public, `"photo"`) || strings.Contains(public, "photoConsent") {
		t.Error("the public sponsor list must not document a photo")
	}
}
