package service_test

import (
	"reflect"
	"strings"
	"testing"

	"comcamp25-backend/internal/service"
)

// The Facebook profile (migration 000023) is staff-only. Every type that leaves the server through
// an email or a public answer is an explicit allowlist; none of them may grow a Facebook field.
func TestFacebookProfile_NotInEmailsOrPublicAnswers(t *testing.T) {
	for _, v := range []any{
		service.RegistrationEmailData{},
		service.ConfirmedEmailData{},
		service.StaffRegistrationEmailData{},
		service.SponsorInquiryEmailData{},
		service.PublicApplicantEntry{},
		service.PhoneLookupResponse{},
	} {
		typ := reflect.TypeOf(v)
		for i := range typ.NumField() {
			f := typ.Field(i)
			if strings.Contains(strings.ToLower(f.Name+" "+string(f.Tag)), "facebook") {
				t.Errorf("%s.%s carries the Facebook profile", typ.Name(), f.Name)
			}
		}
	}
}
