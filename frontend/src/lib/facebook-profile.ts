/**
 * Optional Facebook profile (link + display name) on /register, /sponsor and /admin (migration
 * 000023). Staff-only data: it is never shown on a public page, in /status or in an email.
 *
 * Same rules as backend/internal/service/facebook.go (the backend is authoritative; this copy gives
 * the form an early hint and lets /admin re-check a link before rendering it). Both are tested
 * against backend/internal/service/testdata/facebook_url_cases.json, so change them together.
 * Pure functions, no DOM: unit-tested with `node --test`.
 */

/** Longest stored link (the database CHECK). */
export const FACEBOOK_URL_MAX = 200;
/** Longest pasted link we parse: app links carry tracking parameters that are dropped. */
export const FACEBOOK_URL_INPUT_MAX = 1000;
export const FACEBOOK_NAME_MAX = 100;
const PEOPLE_NAME_MAX = 100;

export type FacebookResult = { ok: true; value: string } | { ok: false; error: 'invalid' | 'too_long' };

const ZERO_WIDTH_RE = /[​-‍⁠﻿]/g;
// Go's unicode.IsSpace is the Unicode White_Space property; unicode.IsControl is category Cc.
const EDGE_SPACE_RE = /^\p{White_Space}+|\p{White_Space}+$/gu;
const SPACE_RUN_RE = /\p{White_Space}+/u;
const CONTROL_RE = /\p{Cc}/u;
const FORBIDDEN_URL_CHAR_RE = /[\p{White_Space}\p{Cc}\\]/u;
const SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const USERNAME_RE = /^[A-Za-z0-9._-]{1,80}$/;
const ALNUM_RE = /[A-Za-z0-9]/;
const TOKEN_RE = /^[A-Za-z0-9]{1,40}$/;
const ID_RE = /^[0-9]{1,20}$/;
const PEOPLE_CHAR_RE = /^[\p{L}\p{N}\p{M}._-]$/u;
const PEOPLE_ALNUM_RE = /^[\p{L}\p{N}]$/u;

const HOSTS = new Set([
  'facebook.com', 'www.facebook.com', 'm.facebook.com', 'web.facebook.com',
  'fb.com', 'www.fb.com', 'm.fb.com', 'web.fb.com',
]);

// Single path segments that are Facebook pages, not profiles. "me" would open the profile of
// whoever clicks the link (a staff member).
const RESERVED = new Set([
  'home', 'login', 'logout', 'me', 'groups', 'watch', 'marketplace', 'events', 'pages', 'gaming',
  'reel', 'reels', 'share', 'sharer', 'hashtag', 'help', 'settings', 'messages', 'notifications',
  'friends', 'search', 'stories', 'photo', 'photos', 'videos', 'people', 'profile', 'bookmarks',
  'saved', 'memories',
]);

const invalid: FacebookResult = { ok: false, error: 'invalid' };
const tooLong: FacebookResult = { ok: false, error: 'too_long' };

/** A string with an unpaired UTF-16 surrogate cannot be sent as UTF-8 (Go: !utf8.ValidString). */
function hasLoneSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

/** Code points, like Go's utf8.RuneCountInString. */
function runeCount(s: string): number {
  return Array.from(s).length;
}

/** Lowercases A–Z only (see asciiLower in facebook.go: Unicode case mapping differs from Go's). */
function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
}

function isUsername(seg: string): boolean {
  const lower = asciiLower(seg);
  return USERNAME_RE.test(seg) && ALNUM_RE.test(seg) && !RESERVED.has(lower) && !lower.endsWith('.php');
}

function queryId(query: string): string {
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    const key = eq >= 0 ? part.slice(0, eq) : part;
    if (key === 'id') return eq >= 0 ? part.slice(eq + 1) : '';
  }
  return '';
}

function peopleName(seg: string): string | null {
  let name: string;
  try {
    name = decodeURIComponent(seg);
  } catch {
    return null;
  }
  let count = 0;
  let alnum = false;
  for (const ch of name) {
    count++;
    if (PEOPLE_ALNUM_RE.test(ch)) alnum = true;
    else if (!PEOPLE_CHAR_RE.test(ch)) return null;
  }
  return alnum && count <= PEOPLE_NAME_MAX ? name : null;
}

/**
 * Validates a pasted Facebook profile link and returns its stored form ('' when blank):
 * facebook.com/<username>, profile.php?id=<digits>, people/<name>/<digits> or share/<token>, on
 * facebook.com / fb.com with an optional www., m. or web. prefix, with or without http(s)://.
 * The result is always https://www.facebook.com/… without tracking parameters or fragment.
 */
export function normalizeFacebookUrl(raw: string): FacebookResult {
  const s = raw.replace(ZERO_WIDTH_RE, '').replace(EDGE_SPACE_RE, '');
  if (s === '') return { ok: true, value: '' };
  if (hasLoneSurrogate(s)) return invalid;
  if (runeCount(s) > FACEBOOK_URL_INPUT_MAX) return tooLong;
  if (FORBIDDEN_URL_CHAR_RE.test(s)) return invalid;

  let rest = s;
  const scheme = SCHEME_RE.exec(s);
  if (scheme) {
    const name = asciiLower(scheme[1]);
    if (name !== 'http' && name !== 'https') return invalid;
    const after = s.slice(scheme[0].length);
    if (!after.startsWith('//')) return invalid;
    rest = after.slice(2);
  }

  const cut = rest.search(/[/?#]/);
  const host = cut >= 0 ? rest.slice(0, cut) : rest;
  let tail = cut >= 0 ? rest.slice(cut) : '';
  if (!HOSTS.has(asciiLower(host))) return invalid;
  const hash = tail.indexOf('#');
  if (hash >= 0) tail = tail.slice(0, hash);
  const q = tail.indexOf('?');
  const path = q >= 0 ? tail.slice(0, q) : tail;
  const query = q >= 0 ? tail.slice(q + 1) : '';
  const segs = path.split('/').filter((seg) => seg !== '');

  let out: string;
  if (segs.length === 1 && asciiLower(segs[0]) === 'profile.php') {
    const id = queryId(query);
    if (!ID_RE.test(id)) return invalid;
    out = `/profile.php?id=${id}`;
  } else if (segs.length === 1) {
    if (!isUsername(segs[0])) return invalid;
    out = `/${segs[0]}`;
  } else if (segs.length === 2 && asciiLower(segs[0]) === 'share') {
    if (!TOKEN_RE.test(segs[1])) return invalid;
    out = `/share/${segs[1]}/`;
  } else if (segs.length === 3 && asciiLower(segs[0]) === 'people') {
    const name = peopleName(segs[1]);
    if (name === null || !ID_RE.test(segs[2])) return invalid;
    out = `/people/${name}/${segs[2]}`;
  } else {
    return invalid;
  }

  const full = `https://www.facebook.com${out}`;
  return runeCount(full) > FACEBOOK_URL_MAX ? tooLong : { ok: true, value: full };
}

/** The display name as typed: zero-width chars dropped, whitespace collapsed, ≤ 100, no controls. */
export function normalizeFacebookName(raw: string): FacebookResult {
  if (hasLoneSurrogate(raw)) return invalid;
  const v = raw
    .replace(ZERO_WIDTH_RE, '')
    .split(SPACE_RUN_RE)
    .filter((part) => part !== '')
    .join(' ');
  if (CONTROL_RE.test(v)) return invalid;
  if (runeCount(v) > FACEBOOK_NAME_MAX) return tooLong;
  return { ok: true, value: v };
}

/**
 * The link to render in /admin, or null. A stored value is re-validated before it becomes an
 * href so that nothing but an https://www.facebook.com/ profile link is ever clickable.
 */
export function facebookHref(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const r = normalizeFacebookUrl(stored);
  return r.ok && r.value !== '' ? r.value : null;
}

/** Thai form message for a link ('' when valid or blank). */
export function facebookUrlError(raw: string): string {
  const r = normalizeFacebookUrl(raw);
  if (r.ok) return '';
  return r.error === 'too_long'
    ? 'ลิงก์ยาวเกินไป ลองคัดลอกลิงก์โปรไฟล์ใหม่จากแอป Facebook'
    : 'ต้องเป็นลิงก์โปรไฟล์บน facebook.com เช่น facebook.com/ชื่อผู้ใช้ หรือเว้นว่างไว้';
}

/** Thai form message for a display name ('' when valid or blank). */
export function facebookNameError(raw: string): string {
  const r = normalizeFacebookName(raw);
  if (r.ok) return '';
  return r.error === 'too_long'
    ? `ชื่อใน Facebook ยาวได้ไม่เกิน ${FACEBOOK_NAME_MAX} ตัวอักษร`
    : 'ชื่อใน Facebook มีอักขระที่ใช้ไม่ได้';
}
