package service

import (
	"net/url"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Optional Facebook profile (link + display name) on applications and sponsor records (migration
// 000023). Staff use it to reach someone who does not answer the phone; it is admin-only data and
// never appears in a public response, an email or an audit value.
//
// frontend/src/lib/facebook-profile.ts implements the same rules for the form hint; both are tested
// against testdata/facebook_url_cases.json, so change the two together.
const (
	// maxFacebookURLRunes bounds the stored link (applicants/sponsor_* CHECK constraints).
	maxFacebookURLRunes = 200
	// maxFacebookURLInputRunes bounds what we are willing to parse: a link copied from the app can
	// carry long tracking parameters that normalization drops.
	maxFacebookURLInputRunes = 1000
	maxFacebookNameRunes     = 100
	// maxFacebookPeopleNameRunes bounds the decoded name of a /people/ link. With usernames ≤ 80,
	// share tokens ≤ 40 and ids ≤ 20 digits (the regexps below) every stored form fits 200.
	maxFacebookPeopleNameRunes = 100
)

var (
	errFacebookURL      = newValidationError("facebookUrl must be a link to a profile on facebook.com")
	errFacebookURLLong  = newValidationError("facebookUrl is too long (max 1000 characters)")
	errFacebookNameLong = newValidationError("facebookName is too long (max 100 characters)")
	errFacebookNameText = newValidationError("facebookName must be plain text without control characters")

	facebookSchemeRe   = regexp.MustCompile(`^([A-Za-z][A-Za-z0-9+.\-]*):`)
	facebookUsernameRe = regexp.MustCompile(`^[A-Za-z0-9._\-]{1,80}$`)
	facebookAlnumRe    = regexp.MustCompile(`[A-Za-z0-9]`)
	facebookTokenRe    = regexp.MustCompile(`^[A-Za-z0-9]{1,40}$`)
	facebookIDRe       = regexp.MustCompile(`^[0-9]{1,20}$`)
)

// facebookHosts are the only hosts a stored link may come from (www., m., web. or bare, on
// facebook.com or fb.com). Every one is rewritten to www.facebook.com.
var facebookHosts = map[string]bool{
	"facebook.com": true, "www.facebook.com": true, "m.facebook.com": true, "web.facebook.com": true,
	"fb.com": true, "www.fb.com": true, "m.fb.com": true, "web.fb.com": true,
}

// facebookReservedPaths are single path segments that are Facebook pages, not profiles. "me" would
// open the profile of whoever clicks the link (a staff member), so it is refused too.
var facebookReservedPaths = map[string]bool{
	"home": true, "login": true, "logout": true, "me": true, "groups": true, "watch": true,
	"marketplace": true, "events": true, "pages": true, "gaming": true, "reel": true, "reels": true,
	"share": true, "sharer": true, "hashtag": true, "help": true, "settings": true, "messages": true,
	"notifications": true, "friends": true, "search": true, "stories": true, "photo": true,
	"photos": true, "videos": true, "people": true, "profile": true, "bookmarks": true,
	"saved": true, "memories": true,
}

// normalizeFacebookURL validates a pasted Facebook profile link and returns its stored form ("" when
// blank). Accepted, with or without http(s)://:
//
//	facebook.com/<username>                  → https://www.facebook.com/<username>
//	facebook.com/profile.php?id=<digits>     → https://www.facebook.com/profile.php?id=<digits>
//	facebook.com/people/<name>/<digits>      → https://www.facebook.com/people/<name>/<digits>
//	facebook.com/share/<token>               → https://www.facebook.com/share/<token>/
//
// Hosts are facebook.com / fb.com with an optional www., m. or web. prefix. The scheme becomes
// https, the query is dropped (except profile.php's id), the fragment and trailing slashes too, and
// a percent-encoded /people/ name is decoded to plain text. Anything else is refused: other hosts
// (including look-alikes), schemes other than http(s), user info, ports, backslashes, whitespace and
// control characters. The result is a fixed point (normalizing it again returns it unchanged).
func normalizeFacebookURL(raw string) (string, error) {
	s := strings.TrimSpace(stripZeroWidth(raw))
	if s == "" {
		return "", nil
	}
	if !utf8.ValidString(s) {
		return "", errFacebookURL
	}
	if utf8.RuneCountInString(s) > maxFacebookURLInputRunes {
		return "", errFacebookURLLong
	}
	for _, r := range s {
		if unicode.IsSpace(r) || unicode.IsControl(r) || r == '\\' {
			return "", errFacebookURL
		}
	}

	rest := s
	if m := facebookSchemeRe.FindStringSubmatch(s); m != nil {
		if scheme := strings.ToLower(m[1]); scheme != "http" && scheme != "https" {
			return "", errFacebookURL
		}
		after, ok := strings.CutPrefix(s[len(m[0]):], "//")
		if !ok {
			return "", errFacebookURL
		}
		rest = after
	}

	host, tail := rest, ""
	if i := strings.IndexAny(rest, "/?#"); i >= 0 {
		host, tail = rest[:i], rest[i:]
	}
	// User info ("a@") and ports (":443") never match the set. Only ASCII letters are folded, so a
	// look-alike such as the Kelvin sign (which strings.ToLower maps to "k") is refused.
	if !facebookHosts[asciiLower(host)] {
		return "", errFacebookURL
	}
	if i := strings.IndexByte(tail, '#'); i >= 0 {
		tail = tail[:i]
	}
	path, query := tail, ""
	if i := strings.IndexByte(tail, '?'); i >= 0 {
		path, query = tail[:i], tail[i+1:]
	}
	var segs []string
	for _, seg := range strings.Split(path, "/") {
		if seg != "" {
			segs = append(segs, seg)
		}
	}

	var out string
	switch {
	case len(segs) == 1 && asciiLower(segs[0]) == "profile.php":
		id := facebookQueryID(query)
		if !facebookIDRe.MatchString(id) {
			return "", errFacebookURL
		}
		out = "/profile.php?id=" + id
	case len(segs) == 1:
		if !isFacebookUsername(segs[0]) {
			return "", errFacebookURL
		}
		out = "/" + segs[0]
	case len(segs) == 2 && asciiLower(segs[0]) == "share":
		if !facebookTokenRe.MatchString(segs[1]) {
			return "", errFacebookURL
		}
		out = "/share/" + segs[1] + "/"
	case len(segs) == 3 && asciiLower(segs[0]) == "people":
		name, ok := facebookPeopleName(segs[1])
		if !ok || !facebookIDRe.MatchString(segs[2]) {
			return "", errFacebookURL
		}
		out = "/people/" + name + "/" + segs[2]
	default:
		return "", errFacebookURL
	}

	full := "https://www.facebook.com" + out
	if utf8.RuneCountInString(full) > maxFacebookURLRunes {
		return "", errFacebookURLLong
	}
	return full, nil
}

// asciiLower lowercases A–Z only. Unicode case mapping would let "ſ" (long s) match "s" in
// strings.EqualFold and the Kelvin sign become "k", and JavaScript's toLowerCase differs from Go's
// on characters such as "İ"; ASCII-only folding keeps the two validators identical.
func asciiLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if 'A' <= c && c <= 'Z' {
			b[i] = c + ('a' - 'A')
		}
	}
	return string(b)
}

// isFacebookUsername accepts a vanity name: letters, digits, ".", "_" and "-" with at least one
// letter or digit, not a reserved Facebook page and not a *.php script.
func isFacebookUsername(seg string) bool {
	lower := asciiLower(seg)
	return facebookUsernameRe.MatchString(seg) && facebookAlnumRe.MatchString(seg) &&
		!facebookReservedPaths[lower] && !strings.HasSuffix(lower, ".php")
}

// facebookQueryID returns the value of the first "id" parameter ("" when there is none).
func facebookQueryID(query string) string {
	for _, part := range strings.Split(query, "&") {
		if k, v, _ := strings.Cut(part, "="); k == "id" {
			return v
		}
	}
	return ""
}

// facebookPeopleName decodes the display-name segment of a /people/ link (it is often pasted
// percent-encoded) and accepts letters, combining marks, digits, ".", "_" and "-" only.
func facebookPeopleName(seg string) (string, bool) {
	name, err := url.PathUnescape(seg)
	if err != nil || !utf8.ValidString(name) {
		return "", false
	}
	n, alnum := 0, false
	for _, r := range name {
		n++
		switch {
		case unicode.IsLetter(r) || unicode.IsNumber(r):
			alnum = true
		case unicode.IsMark(r) || r == '.' || r == '_' || r == '-':
		default:
			return "", false
		}
	}
	return name, alnum && n <= maxFacebookPeopleNameRunes
}

// normalizeFacebookName is the display name as typed: zero-width characters dropped, whitespace
// collapsed, at most 100 characters, no control characters ("" when blank).
func normalizeFacebookName(raw string) (string, error) {
	if !utf8.ValidString(raw) {
		return "", errFacebookNameText
	}
	v := cleanText(raw)
	for _, r := range v {
		if unicode.IsControl(r) {
			return "", errFacebookNameText
		}
	}
	if utf8.RuneCountInString(v) > maxFacebookNameRunes {
		return "", errFacebookNameLong
	}
	return v, nil
}
