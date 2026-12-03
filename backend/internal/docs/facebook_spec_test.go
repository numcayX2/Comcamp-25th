package docs

import (
	"encoding/json"
	"strings"
	"testing"
)

// The optional Facebook profile (migration 000023) is documented on every request and staff-only
// response that carries it, and on none of the public answers.
func TestOpenAPISpec_FacebookProfile(t *testing.T) {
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
	for _, name := range []string{"ApplicationCreateRequest", "ApplicationResponse", "AdminProfileRequest",
		"SponsorInquiryRequest", "SponsorInquiry", "SponsorDonation", "SponsorDonationInput"} {
		props := spec.Components.Schemas[name].Properties
		for _, key := range []string{"facebookUrl", "facebookName"} {
			if _, ok := props[key]; !ok {
				t.Errorf("%s is missing %s", name, key)
			}
		}
	}
	for _, name := range []string{"SponsorInquiry", "SponsorDonation"} {
		req := strings.Join(spec.Components.Schemas[name].Required, ",")
		if !strings.Contains(req, "facebookUrl") || !strings.Contains(req, "facebookName") {
			t.Errorf("%s always carries the Facebook fields (\"\" when absent); required = %s", name, req)
		}
	}
	if upload := string(spec.Paths["/sponsor-inquiries/upload"]); !strings.Contains(upload, `"facebookUrl"`) || !strings.Contains(upload, `"facebookName"`) {
		t.Error("the multipart /sponsor-inquiries/upload body is missing the Facebook fields")
	}
	for _, name := range []string{"PublicApplicant", "PhoneLookupResponse", "PublicSponsor"} {
		for key := range spec.Components.Schemas[name].Properties {
			if strings.Contains(strings.ToLower(key), "facebook") {
				t.Errorf("public schema %s must not carry %s", name, key)
			}
		}
	}
}
