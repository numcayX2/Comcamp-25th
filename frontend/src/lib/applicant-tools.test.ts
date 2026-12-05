import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ApiHttpError,
  isApplicationCodeQuery,
  isPhoneQuery,
  normalizeLookupQuery,
  REFERRAL_LABELS,
  verifyPaymentSlip,
  type ApplicantRecord,
} from './api.ts';
import {
  CSV_HEADERS,
  buildApplicantsCsv,
  csvField,
  listShirtFollowUps,
  matchesApplicantQuery,
  sanitizeCsvCell,
} from './applicant-tools.ts';
import {
  PAYMENT_GRACE_HOURS,
  PAYMENT_WINDOW_DAYS,
  PAYMENT_WINDOW_HOURS,
  PAYMENT_WINDOW_MS,
  PAYMENT_EXTENSION_MAX_DAYS,
  bangkokLocalInputToIso,
  describeApplicantPaymentDeadline,
  describeStaffPaymentDeadline,
  extensionTargetMs,
  hasActivePaymentExtension,
  paymentDueMs,
  toBangkokLocalInput,
} from './payment.ts';

function sampleApplication(overrides: Partial<ApplicantRecord> = {}): ApplicantRecord {
  return {
    id: 'CC25-TEST01',
    fullName: 'สมชาย ใจดี',
    nickname: 'ชาย',
    phone: '0812345678',
    email: 'test@example.com',
    school: 'โรงเรียนแม่โจ้',
    grade: 'ม.5',
    province: 'เชียงใหม่',
    shirtSize: 'L',
    motivation: 'อยากเข้าค่าย\nเพราะสนใจ IoT',
    allergies: '',
    medicalConditions: '',
    status: 'PENDING',
    attendanceConfirmed: false,
    hasSlip: false,
    slipStatus: null,
    slipPaymentId: null,
    createdAt: '2026-11-16T01:00:00+07:00',
    ...overrides,
  };
}

test('F-04 sanitizeCsvCell neutralizes dangerous formula prefixes including leading whitespace and controls', () => {
  const dangerous: Array<[string, string]> = [
    ['=1+1', "'=1+1"],
    [' =1+1', "' =1+1"],
    ['\n=1+1', "'\n=1+1"],
    ['\t=1+1', "'\t=1+1"],
    ['\r=1+1', "'\r=1+1"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\u200B=1+1', "'=1+1"],
    ['\u200C \uFEFF+1+1', "' +1+1"],
    ['-1+1', "'-1+1"],
    ['+1+1', "'+1+1"],
    ['|cmd', "'|cmd"],
    ['\u0007=cmd', "'\u0007=cmd"],
    ['\tleading-tab', "'\tleading-tab"],
    ['\rleading-cr', "'\rleading-cr"],
  ];

  for (const [input, expected] of dangerous) {
    assert.equal(sanitizeCsvCell(input), expected, `expected prefix for ${JSON.stringify(input)}`);
  }
});

test('F-04 sanitizeCsvCell & csvField keep safe free-text and multiline Thai text intact', () => {
  const multiline = 'อยากเข้าค่าย\nเพราะสนใจ IoT';
  assert.equal(sanitizeCsvCell(multiline), multiline);
  assert.equal(csvField(multiline), `"${multiline}"`);

  assert.equal(csvField('สมชาย - ม.5'), 'สมชาย - ม.5');
  assert.equal(csvField('ข้อความ "มีคำพูด"'), '"ข้อความ ""มีคำพูด"""');
  assert.equal(csvField('\n=1+1'), '"\'\n=1+1"');
  assert.equal(csvField('\r=1+1'), '"\'\r=1+1"');
});

test('F-04 buildApplicantsCsv applies BOM, RFC 4180 quoting, and formula escaping end-to-end', () => {
  const csv = buildApplicantsCsv([
    sampleApplication({
      fullName: '\n=HYPERLINK("https://evil.example","Click")',
      nickname: ' =1+1',
      school: '\t+1+1',
      province: '\u200B@SUM(A1)',
      motivation: 'อยากเข้าค่าย\nเพราะสนใจ IoT',
      allergies: '=cmd|calc',
      medicalConditions: 'หอบหืด\nพกยาพ่น',
      // An unknown code (e.g. from an old export) must be dropped, not printed.
      referralSources: ['other', 'social_facebook', 'not_a_code'] as ApplicantRecord['referralSources'],
      referralOther: '=HYPERLINK("x")',
    }),
  ]);

  assert.ok(csv.startsWith('\uFEFF'), 'expected UTF-8 BOM for Excel');
  assert.ok(csv.includes('"\'\n=HYPERLINK(""https://evil.example"",""Click"")"'));
  assert.ok(csv.includes(",' =1+1,"));
  assert.ok(csv.includes(",'\t+1+1,"));
  assert.ok(csv.includes(",'@SUM(A1),"));
  assert.ok(csv.includes(',"อยากเข้าค่าย\nเพราะสนใจ IoT",\'=cmd|calc,"หอบหืด\nพกยาพ่น",'));
  // Before the trailing old-chart size, Facebook and follow-up columns: referral labels (known
  // codes only, form order) and the free-text "other" answer, formula-escaped.
  const row = csv.split('\r\n')[1];
  const [labels, other] = row.split(',').slice(-8, -6);
  assert.equal(labels, `${REFERRAL_LABELS.social_facebook}; ${REFERRAL_LABELS.other}`);
  assert.equal(other, '"\'=HYPERLINK(""x"")"');
  assert.deepEqual(row.split(',').slice(-3), ['รอติดต่อ', 'ยังไม่ระบุ', '']);
  assert.ok(csv.endsWith('\r\n'));
});

test('follow-up columns export labels and keep a formula-like multiline note inside quotes', () => {
  const csv = buildApplicantsCsv([
    sampleApplication({
      followUp: {
        contactStatus: 'CONTACTED',
        forfeitDecision: 'AGREED',
        note: '=HYPERLINK("x")\nน้องขอเวลา 3 วัน จะรีบโอน',
        updatedAt: '2026-12-04T03:00:00Z',
        updatedBy: 'staff1',
      },
    }),
    sampleApplication({
      id: 'CC25-TEST02',
      followUp: {
        contactStatus: 'PENDING',
        forfeitDecision: 'NOT_YET',
        note: '',
        updatedAt: '2026-12-04T03:00:00Z',
        updatedBy: 'staff1',
      },
    }),
    sampleApplication({ id: 'CC25-TEST03' }),
  ]);

  assert.deepEqual(CSV_HEADERS.slice(-3), ['การติดต่อ', 'การสละสิทธิ์', 'บันทึกของพี่ค่าย']);

  const [, ...rows] = csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n');
  assert.ok(rows[0].endsWith(',ติดต่อแล้ว,ตกลงสละสิทธิ์,"\'=HYPERLINK(""x"")\nน้องขอเวลา 3 วัน จะรีบโอน"'));
  assert.ok(rows[1].endsWith(',รอติดต่อ,ยังไม่สละสิทธิ์,'));
  // No follow-up row at all: the defaults, never an empty contact/forfeit cell.
  assert.ok(rows[2].endsWith(',รอติดต่อ,ยังไม่ระบุ,'));
});

test('F-01 verifyPaymentSlip rejects missing or malformed paymentId before issuing a request', async () => {
  const origFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    throw new Error('fetch should not be called');
  }) as typeof fetch;

  try {
    for (const bad of ['', '   ', 'not-a-uuid', '12345678-1234-1234-1234-12345678901']) {
      await assert.rejects(
        () => verifyPaymentSlip('token', 'CC25-TEST01', true, 'ok', bad),
        (err: unknown) => err instanceof ApiHttpError && err.status === 400 && err.code === 'VALIDATION_ERROR',
      );
    }
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('parent contact fields work in matchesApplicantQuery and buildApplicantsCsv', () => {
  const app = sampleApplication({
    parentName: 'สมศรี ใจดี',
    parentRelation: 'มารดา',
    parentPhone: '0898765432',
  });

  assert.equal(matchesApplicantQuery(app, 'สมศรี'), true);
  assert.equal(matchesApplicantQuery(app, '\u200Bมารดา'), true);
  assert.equal(matchesApplicantQuery(app, '089-876-5432'), true);
  assert.equal(matchesApplicantQuery(app, '๐๘๙๘๗๖'), true);
  assert.equal(matchesApplicantQuery(app, '0999999999'), false);

  const emailHeaderIdx = CSV_HEADERS.indexOf('อีเมล');
  assert.equal(CSV_HEADERS[emailHeaderIdx + 1], 'ชื่อผู้ปกครอง');
  assert.equal(CSV_HEADERS[emailHeaderIdx + 2], 'ความสัมพันธ์ผู้ปกครอง');
  assert.equal(CSV_HEADERS[emailHeaderIdx + 3], 'เบอร์โทรผู้ปกครอง');
  assert.equal(CSV_HEADERS[emailHeaderIdx + 4], 'โรงเรียน');

  const csv = buildApplicantsCsv([
    app,
    sampleApplication({
      id: 'CC25-TEST02',
      parentName: '=SUM(1,1)',
      parentRelation: 'บิดา',
      parentPhone: '',
    }),
  ]);

  assert.ok(csv.includes('อีเมล,ชื่อผู้ปกครอง,ความสัมพันธ์ผู้ปกครอง,เบอร์โทรผู้ปกครอง,โรงเรียน'));
  assert.ok(csv.includes(',test@example.com,สมศรี ใจดี,มารดา,"=""0898765432""",โรงเรียนแม่โจ้,'));
  assert.ok(csv.includes(',test@example.com,"\'=SUM(1,1)",บิดา,,โรงเรียนแม่โจ้,'));
});

test('Phase 5.1: no national ID column in the CSV; staff search by phone, code or name still works', () => {
  assert.deepEqual(CSV_HEADERS.slice(0, 5), ['รหัสใบสมัคร', 'ชื่อ-นามสกุล', 'ชื่อเล่น', 'เบอร์โทรศัพท์', 'อีเมล']);
  assert.ok(!CSV_HEADERS.some((h) => /ประชาชน|บัตร/.test(h)), 'no national ID header');

  const app = sampleApplication();
  const csv = buildApplicantsCsv([app]);
  const [header, row] = csv.replace(/^\uFEFF/, '').split('\r\n');
  assert.equal(header.split(',').length, CSV_HEADERS.length);
  assert.ok(row.startsWith('CC25-TEST01,สมชาย ใจดี,ชาย,"=""0812345678""",test@example.com,'));

  assert.equal(matchesApplicantQuery(app, 'cc25-test01'), true);
  assert.equal(matchesApplicantQuery(app, 'CC25-TEST01'), true);
  assert.equal(matchesApplicantQuery(app, '081-234-5678'), true);
  assert.equal(matchesApplicantQuery(app, '๐๘๑๒๓๔'), true);
  assert.equal(matchesApplicantQuery(app, 'สมชาย'), true);
  assert.equal(matchesApplicantQuery(app, 'ชาย'), true);
  assert.equal(matchesApplicantQuery(app, '1100500000018'), false);
});

test('normalizeLookupQuery canonicalizes CC25 codes like the backend and keeps phones digit-only', () => {
  const cases: Array<[string, string]> = [
    ['CC25-1A2B3C', 'CC25-1A2B3C'],
    ['cc25-1a2b3c', 'CC25-1A2B3C'],
    ['CC25 1A2B3C', 'CC25-1A2B3C'],
    ['cc251a2b3c', 'CC25-1A2B3C'],
    [' CC25\u20101A2B3C ', 'CC25-1A2B3C'],
    ['CC25\u22121A2B3C', 'CC25-1A2B3C'],
    ['\u200BCC25-1A2B3C', 'CC25-1A2B3C'],
    ['CC25-๑A๒B๓C', 'CC25-1A2B3C'],
    ['081-234-5678', '0812345678'],
    ['๐๘๑ ๒๓๔ ๕๖๗๘', '0812345678'],
  ];
  for (const [raw, want] of cases) assert.equal(normalizeLookupQuery(raw), want, JSON.stringify(raw));
  assert.equal(isApplicationCodeQuery(normalizeLookupQuery('cc251a2b3c')), true);
  assert.equal(isPhoneQuery(normalizeLookupQuery('081 234 5678')), true);
  assert.equal(isPhoneQuery(normalizeLookupQuery('1100500000018')), false);
  assert.equal(isApplicationCodeQuery(normalizeLookupQuery('CC25-1A2B3')), false);
});

const HOUR = 60 * 60 * 1000;

test('payment window is 5 days (120h) with a 24h grace, matching the server sweep', () => {
  assert.equal(PAYMENT_WINDOW_HOURS, 120);
  assert.equal(PAYMENT_WINDOW_DAYS, 5);
  assert.equal(PAYMENT_GRACE_HOURS, 24);
  assert.equal(PAYMENT_WINDOW_MS, 120 * HOUR);
});

test('paymentDueMs = max(created + 120h, updated + 24h, rejected slip + 24h)', () => {
  const created = Date.parse('2026-11-19T02:00:00Z'); // 09:00 Asia/Bangkok, registration opening
  const iso = (ms: number) => new Date(ms).toISOString();
  assert.equal(paymentDueMs(iso(created)), created + 120 * HOUR);
  assert.equal(paymentDueMs(iso(created), iso(created)), created + 120 * HOUR);
  // A staff change at +90h ends its 24h grace before the 5-day window does: no shift.
  assert.equal(paymentDueMs(iso(created), iso(created + 90 * HOUR)), created + 120 * HOUR);
  // A staff change at +100h pushes the deadline to +124h.
  assert.equal(paymentDueMs(iso(created), iso(created + 100 * HOUR)), created + 124 * HOUR);
  // A slip rejected at +110h pushes it to +134h; a later updatedAt still wins when it is later.
  assert.equal(paymentDueMs(iso(created), iso(created), iso(created + 110 * HOUR)), created + 134 * HOUR);
  assert.equal(paymentDueMs(iso(created), iso(created + 115 * HOUR), iso(created + 110 * HOUR)), created + 139 * HOUR);
  assert.ok(Number.isNaN(paymentDueMs('not a date')));
});

test('describeApplicantPaymentDeadline pins the 120h boundary and the 24h grace', () => {
  const now = Date.parse('2026-12-01T05:00:00Z');
  const ago = (h: number) => new Date(now - h * HOUR).toISOString();

  assert.equal(describeApplicantPaymentDeadline(ago(120), ago(120), now).isOverdue, true);
  assert.equal(describeApplicantPaymentDeadline(ago(119 + 59 / 60), ago(119 + 59 / 60), now).isOverdue, false);
  assert.equal(describeApplicantPaymentDeadline(ago(130), ago(23), now).isOverdue, false);
  assert.equal(describeApplicantPaymentDeadline(ago(130), ago(25), now).isOverdue, true);

  // Same rule for staff, who also see the 24h grace after a rejected slip.
  assert.equal(describeStaffPaymentDeadline(ago(130), ago(130), ago(23), now).isOverdue, false);
  assert.equal(describeStaffPaymentDeadline(ago(130), ago(130), ago(25), now).isOverdue, true);
  assert.equal(describeStaffPaymentDeadline(ago(130), ago(130), null, now).isOverdue, true);

  const overdue = describeApplicantPaymentDeadline(ago(121), ago(121), now);
  assert.equal(overdue.remainingText, 'ครบกำหนดชำระเงินแล้ว');
  assert.doesNotMatch(overdue.remainingText, /72|3 วัน|5 วัน/);

  // Registered 19 Nov 2026 09:00 (Bangkok) -> due 24 Nov 2026 09:00 (Bangkok).
  const fresh = describeApplicantPaymentDeadline('2026-11-19T02:00:00Z', '2026-11-19T02:00:00Z', Date.parse('2026-11-19T02:00:00Z'));
  assert.match(fresh.deadlineText, /24/);
  assert.match(fresh.deadlineText, /09:00/);
  assert.equal(fresh.remainingText, 'เหลือเวลาโอนอีก 5 วัน');
});

test('paymentDueMs honours a staff extension (4th argument) as an absolute deadline', () => {
  const created = Date.parse('2026-11-19T02:00:00Z');
  const iso = (ms: number) => new Date(ms).toISOString();
  // A later extension wins outright, with no grace added on top.
  assert.equal(paymentDueMs(iso(created), iso(created), null, iso(created + 200 * HOUR)), created + 200 * HOUR);
  // An extension earlier than the normal rule changes nothing.
  assert.equal(paymentDueMs(iso(created), iso(created), null, iso(created + 50 * HOUR)), created + 120 * HOUR);
  // A rejected slip's grace still wins when it is later than the extension.
  assert.equal(
    paymentDueMs(iso(created), iso(created), iso(created + 130 * HOUR), iso(created + 140 * HOUR)),
    created + 154 * HOUR,
  );
  // Missing / null / invalid extension behaves like the 3-argument call.
  assert.equal(paymentDueMs(iso(created), iso(created), null, null), created + 120 * HOUR);
  assert.equal(paymentDueMs(iso(created), iso(created), null, undefined), created + 120 * HOUR);
  assert.equal(paymentDueMs(iso(created), iso(created), null, 'garbage'), created + 120 * HOUR);
  // RFC3339 with the +07:00 offset the admin form sends.
  assert.equal(paymentDueMs(iso(created), null, null, '2026-12-01T09:00:00+07:00'), Date.parse('2026-12-01T02:00:00Z'));
  // Still NaN without a createdAt, even with an extension.
  assert.ok(Number.isNaN(paymentDueMs(null, null, null, iso(created))));
});

test('describe*PaymentDeadline thread the extension through as the last argument', () => {
  const now = Date.parse('2026-12-01T05:00:00Z');
  const ago = (h: number) => new Date(now - h * HOUR).toISOString();
  const ahead = (h: number) => new Date(now + h * HOUR).toISOString();
  // Overdue by the normal rule, saved by an extension 48h ahead.
  assert.equal(describeApplicantPaymentDeadline(ago(130), ago(130), now).isOverdue, true);
  const ext = describeApplicantPaymentDeadline(ago(130), ago(130), now, ahead(48));
  assert.equal(ext.isOverdue, false);
  assert.equal(ext.remainingText, 'เหลือเวลาโอนอีก 2 วัน');
  assert.equal(describeStaffPaymentDeadline(ago(130), ago(130), null, now, ahead(48)).isOverdue, false);
  // An extension already in the past does not help.
  assert.equal(describeStaffPaymentDeadline(ago(130), ago(130), null, now, ago(1)).isOverdue, true);
  assert.equal(hasActivePaymentExtension(ahead(1), now), true);
  assert.equal(hasActivePaymentExtension(ago(1), now), false);
  assert.equal(hasActivePaymentExtension(null, now), false);
});

test('Bangkok datetime-local helpers ignore the browser timezone', () => {
  // 02:00Z = 09:00 in Bangkok.
  assert.equal(toBangkokLocalInput(Date.parse('2026-11-19T02:00:59Z')), '2026-11-19T09:00');
  // Crosses midnight in Bangkok while still the previous day in UTC.
  assert.equal(toBangkokLocalInput(Date.parse('2026-11-30T18:30:00Z')), '2026-12-01T01:30');
  assert.equal(toBangkokLocalInput(Number.NaN), '');
  assert.equal(bangkokLocalInputToIso('2026-12-01T01:30'), '2026-12-01T01:30:00+07:00');
  assert.equal(Date.parse(bangkokLocalInputToIso('2026-12-01T01:30')!), Date.parse('2026-11-30T18:30:00Z'));
  assert.equal(bangkokLocalInputToIso('2026-12-01T01:30:15'), '2026-12-01T01:30:15+07:00');
  assert.equal(bangkokLocalInputToIso(''), null);
  assert.equal(bangkokLocalInputToIso('2026-02-31T10:00'), null);
  assert.equal(bangkokLocalInputToIso('2026-12-01T25:00'), null);
  // Round trip.
  const ms = Date.parse('2026-12-05T11:45:00Z');
  assert.equal(Date.parse(bangkokLocalInputToIso(toBangkokLocalInput(ms))!), ms);
});

test('extensionTargetMs adds days to max(deadline, now) and caps at now + 30 days', () => {
  const now = Date.parse('2026-12-01T05:00:00Z');
  const DAY = 24 * HOUR;
  assert.equal(PAYMENT_EXTENSION_MAX_DAYS, 30);
  // Deadline still ahead: count from the deadline.
  assert.equal(extensionTargetMs(now + 2 * DAY, now, 3), now + 5 * DAY);
  // Deadline already passed: count from now.
  assert.equal(extensionTargetMs(now - 5 * DAY, now, 1), now + DAY);
  assert.equal(extensionTargetMs(Number.NaN, now, 7), now + 7 * DAY);
  // Capped.
  assert.equal(extensionTargetMs(now + 28 * DAY, now, 7), now + 30 * DAY);
});

test('listShirtFollowUps: seat holders whose chest changed with chart v2, oldest first', () => {
  const apps = [
    sampleApplication({ id: 'CC25-F4XL01', status: 'PASSED', shirtSize: '4XL', shirtSizeLegacy: '4XL', phone: '0810000003', createdAt: '2026-11-21T10:00:00Z' }),
    sampleApplication({ id: 'CC25-FSSS01', status: 'CONFIRMED', shirtSize: 'S', shirtSizeLegacy: 'SSS', phone: '0810000002', createdAt: '2026-11-20T10:00:00Z' }),
    sampleApplication({ id: 'CC25-FSS001', status: 'PASSED', shirtSize: 'S', shirtSizeLegacy: 'SS', createdAt: '2026-11-22T10:00:00Z' }),
    // Same chest: no call needed.
    sampleApplication({ id: 'CC25-SAME01', status: 'PASSED', shirtSize: 'XL', shirtSizeLegacy: 'L' }),
    // No seat: no shirt.
    sampleApplication({ id: 'CC25-GONE01', status: 'FORFEITED', shirtSize: 'S', shirtSizeLegacy: 'SSS' }),
    // Chosen from the new chart, or staff already confirmed.
    sampleApplication({ id: 'CC25-NEW001', status: 'PASSED', shirtSize: 'S' }),
  ];
  const list = listShirtFollowUps(apps);
  assert.deepEqual(
    list.map((x) => x.id),
    ['CC25-FSSS01', 'CC25-F4XL01', 'CC25-FSS001'],
  );
  assert.equal(list[0].phone, '0810000002');
  assert.equal(list[0].nickname, 'ชาย');
  assert.deepEqual(list[0].resize, { from: 'SSS', to: 'S', fromChest: 30, toChest: 34, needsFollowUp: true });
  assert.deepEqual(list[1].resize, { from: '4XL', to: '4XL', fromChest: 60, toChest: 56, needsFollowUp: true });
});

test('CSV has the old-chart size column before the Facebook columns (empty when there is none)', () => {
  assert.equal(CSV_HEADERS[CSV_HEADERS.length - 6], 'ไซส์เดิม (ตารางเก่า)');
  const csv = buildApplicantsCsv([
    sampleApplication({ id: 'CC25-LEG001', shirtSize: 'XL', shirtSizeLegacy: 'L', referralOther: '' }),
    sampleApplication({ id: 'CC25-NEW002', shirtSize: 'M', referralOther: '' }),
  ]);
  const [, moved, fresh] = csv.replace(/^﻿/, '').split('\r\n');
  assert.ok(moved.endsWith(',L,,,รอติดต่อ,ยังไม่ระบุ,'), moved);
  assert.ok(fresh.endsWith(',,,,รอติดต่อ,ยังไม่ระบุ,'), fresh);
  assert.equal(fresh.split(',').length, CSV_HEADERS.length);
});

test('CSV ends with the staff-only Facebook link and name, formula-safe', () => {
  assert.deepEqual(CSV_HEADERS.slice(-5, -3), ['Facebook (ลิงก์)', 'Facebook (ชื่อ)']);
  const csv = buildApplicantsCsv([
    sampleApplication({
      id: 'CC25-FB0001',
      referralOther: '',
      facebookUrl: 'https://www.facebook.com/somchai.test',
      facebookName: 'Somchai, Test',
    }),
    // A name typed by the applicant can start with a formula trigger.
    sampleApplication({ id: 'CC25-FB0002', referralOther: '', facebookName: '=HYPERLINK("x")' }),
    sampleApplication({ id: 'CC25-FB0003', referralOther: '' }),
  ]);
  const [header, withFb, formula, none] = csv.replace(/^﻿/, '').split('\r\n');
  assert.ok(header.includes(',ไซส์เดิม (ตารางเก่า),Facebook (ลิงก์),Facebook (ชื่อ),การติดต่อ,การสละสิทธิ์,บันทึกของพี่ค่าย'), header);
  assert.ok(withFb.endsWith(',https://www.facebook.com/somchai.test,"Somchai, Test",รอติดต่อ,ยังไม่ระบุ,'), withFb);
  assert.ok(formula.endsWith(',,"\'=HYPERLINK(""x"")",รอติดต่อ,ยังไม่ระบุ,'), formula);
  assert.ok(none.endsWith(',,,,รอติดต่อ,ยังไม่ระบุ,'), none);
});
