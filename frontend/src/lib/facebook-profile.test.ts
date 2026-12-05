import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  FACEBOOK_URL_MAX,
  facebookHref,
  facebookNameError,
  facebookUrlError,
  normalizeFacebookName,
  normalizeFacebookUrl,
} from './facebook-profile.ts';

type Case = { in: string; out?: string; error?: boolean };
const vectors = JSON.parse(
  readFileSync(new URL('../../../backend/internal/service/testdata/facebook_url_cases.json', import.meta.url), 'utf8'),
) as { url: Case[]; name: Case[] };

test('normalizeFacebookUrl matches the Go validator on every shared vector', () => {
  assert.ok(vectors.url.length > 50);
  for (const c of vectors.url) {
    const r = normalizeFacebookUrl(c.in);
    if (c.error) {
      assert.equal(r.ok, false, `${JSON.stringify(c.in)} must be refused, got ${JSON.stringify(r)}`);
      continue;
    }
    assert.deepEqual(r, { ok: true, value: c.out }, JSON.stringify(c.in));
    // The stored form is a fixed point.
    assert.deepEqual(normalizeFacebookUrl(c.out ?? ''), { ok: true, value: c.out }, `fixed point ${c.out}`);
  }
});

test('normalizeFacebookName matches the Go validator on every shared vector', () => {
  for (const c of vectors.name) {
    const r = normalizeFacebookName(c.in);
    if (c.error) assert.equal(r.ok, false, JSON.stringify(c.in));
    else assert.deepEqual(r, { ok: true, value: c.out }, JSON.stringify(c.in));
  }
});

test('length limits: long tracking parameters are dropped, over-long input is refused', () => {
  const tracked = `facebook.com/somchai?mibextid=${'x'.repeat(900)}`;
  assert.deepEqual(normalizeFacebookUrl(tracked), { ok: true, value: 'https://www.facebook.com/somchai' });
  assert.deepEqual(normalizeFacebookUrl(`facebook.com/somchai?x=${'y'.repeat(1000)}`), { ok: false, error: 'too_long' });
  const longest = normalizeFacebookUrl(`facebook.com/people/${'ก'.repeat(100)}/${'9'.repeat(20)}`);
  assert.ok(longest.ok && Array.from(longest.value).length <= FACEBOOK_URL_MAX);
});

test('unpaired surrogates are refused (they cannot be sent as UTF-8)', () => {
  assert.equal(normalizeFacebookUrl('facebook.com/somchai\uD800').ok, false);
  assert.equal(normalizeFacebookName('Somchai \uDC00').ok, false);
  assert.deepEqual(normalizeFacebookName('Somchai 😀'), { ok: true, value: 'Somchai 😀' });
});

test('facebookHref only ever returns an https://www.facebook.com/ profile link', () => {
  assert.equal(facebookHref('https://www.facebook.com/somchai'), 'https://www.facebook.com/somchai');
  assert.equal(facebookHref('m.facebook.com/somchai'), 'https://www.facebook.com/somchai');
  for (const bad of ['', null, undefined, 'javascript:alert(1)', 'https://evil.com/somchai', 'https://www.facebook.com/']) {
    assert.equal(facebookHref(bad), null, String(bad));
  }
});

test('form messages are Thai and empty for valid or blank input', () => {
  assert.equal(facebookUrlError(''), '');
  assert.equal(facebookUrlError('facebook.com/somchai'), '');
  assert.match(facebookUrlError('instagram.com/somchai'), /facebook\.com/);
  assert.match(facebookUrlError(`facebook.com/a?x=${'y'.repeat(1000)}`), /ยาวเกินไป/);
  assert.equal(facebookNameError('สมชาย ใจดี'), '');
  assert.match(facebookNameError('ก'.repeat(101)), /100/);
  assert.match(facebookNameError('a\u0001b'), /อักขระ/);
});
