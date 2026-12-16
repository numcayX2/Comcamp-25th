/**
 * Pure helpers for the /admin ledger: search matching, the CSV export and shared labels.
 * Kept out of the component so they can be checked without rendering React.
 */
import {
  REFERRAL_CODES,
  REFERRAL_GROUPS,
  REFERRAL_LABELS,
  hasSlip,
  holdsSeat,
  sanitizeDigits,
  stripZeroWidth,
  type Application,
  type ApplicationStatus,
  type ContactStatus,
  type ForfeitDecision,
  type ReferralCode,
  type SlipStatus,
  type WithdrawnApplicant,
} from './api.ts';
import { describeShirtResize, type ShirtResize } from './shirt-size.ts';

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  PENDING: 'รอพิจารณา',
  PASSED: 'ได้สิทธิ์แล้ว',
  RESERVE: 'ตัวสำรอง',
  CONFIRMED: 'ยืนยันสิทธิ์สมบูรณ์',
  REJECTED: 'สละสิทธิ์',
  REFUND_PENDING: 'รอคืนเงิน',
  REFUNDED: 'คืนเงินแล้ว',
  FORFEITED: 'หมดสิทธิ์ (ไม่ชำระตามกำหนด)',
};

/** Payment-slip state as staff read it. */
export const SLIP_LABELS: Record<SlipStatus, string> = {
  PENDING: 'รอตรวจ',
  APPROVED: 'อนุมัติแล้ว',
  REJECTED: 'ถูกปฏิเสธ',
};

export const NO_SLIP_LABEL = 'ยังไม่มีสลิป';

/** Slip column text: a missing slip is reported as such, not as a pending one. */
export function slipLabel(app: Application): string {
  if (!hasSlip(app)) return NO_SLIP_LABEL;
  return SLIP_LABELS[app.slipStatus ?? 'PENDING'];
}

/**
 * Case-insensitive match on the fields staff search by: ID, name, nickname, phone, email, parent
 * contact, school, province, grade and shirt size. Zero-width characters, Thai numerals and
 * surrounding spaces are normalised. A query made only of digits, spaces and hyphens also matches
 * phone and parentPhone written without them (081-234 finds 0812345678).
 */
export function matchesApplicantQuery(app: Application, rawQuery: string): boolean {
  const q = stripZeroWidth(rawQuery).trim().toLowerCase();
  if (!q) return true;

  const fields = [
    app.id,
    app.fullName,
    app.nickname ?? '',
    app.phone,
    app.email ?? '',
    app.parentName ?? '',
    app.parentRelation ?? '',
    app.parentPhone ?? '',
    app.school,
    app.province ?? '',
    app.grade ?? '',
    app.shirtSize ?? '',
    app.allergies ?? '',
    app.medicalConditions ?? '',
  ];
  if (fields.some((f) => stripZeroWidth(f).toLowerCase().includes(q))) return true;

  const digits = sanitizeDigits(q);
  if (digits.length > 0 && /^[\d๐-๙\s-]+$/.test(q)) {
    const phoneMatch = sanitizeDigits(app.phone).includes(digits);
    const parentPhoneMatch = app.parentPhone ? sanitizeDigits(app.parentPhone).includes(digits) : false;
    return phoneMatch || parentPhoneMatch;
  }
  return false;
}

/**
 * Search matching for the read-only withdrawn tab: matches id, fullName, nickname, phone and
 * school, with the same zero-width and digit normalisation as matchesApplicantQuery.
 */
export function matchesWithdrawnQuery(w: WithdrawnApplicant, rawQuery: string): boolean {
  const q = stripZeroWidth(rawQuery).trim().toLowerCase();
  if (!q) return true;

  const fields = [w.id, w.fullName, w.nickname ?? '', w.phone, w.school];
  if (fields.some((f) => stripZeroWidth(f).toLowerCase().includes(q))) return true;

  const digits = sanitizeDigits(q);
  if (digits.length > 0 && /^[\d๐-๙\s-]+$/.test(q)) {
    return sanitizeDigits(w.phone).includes(digits);
  }
  return false;
}

/* ── Referral helpers ─────────────────────────────────────────────────── */

/** Keeps only known referral codes, deduplicated and ordered by REFERRAL_CODES. */
export function normalizeReferralCodes(raw?: readonly string[] | null): ReferralCode[] {
  if (!raw || raw.length === 0) return [];
  const seen = new Set<string>(raw);
  return REFERRAL_CODES.filter((code) => seen.has(code));
}

export const EMPTY_REFERRAL_LABEL = '— ไม่ได้ระบุ (สมัครก่อนมีคำถามนี้) —';

/** Formats referral answers for the admin detail view in REFERRAL_CODES order. */
export function formatReferralLabels(sources?: readonly string[] | null, other?: string | null): string {
  const codes = normalizeReferralCodes(sources);
  if (codes.length === 0) return EMPTY_REFERRAL_LABEL;
  const otherText = stripZeroWidth(other ?? '').trim();
  return codes
    .map((code) => (code === 'other' && otherText ? `อื่นๆ: ${otherText}` : REFERRAL_LABELS[code]))
    .join(', ');
}

export interface ReferralGroupSummary {
  id: string;
  label: string;
  count: number;
  options: { code: ReferralCode; label: string; count: number }[];
}

export interface ReferralSummary {
  total: number;
  answered: number;
  groups: ReferralGroupSummary[];
}

/** Summarizes referral answers across all loaded applications (every status included). */
export function summarizeReferrals(apps: readonly Application[]): ReferralSummary {
  const codeCounts = new Map<ReferralCode, number>();
  const groupCounts = new Map<string, number>();
  let answered = 0;

  for (const app of apps) {
    const codes = normalizeReferralCodes(app.referralSources);
    if (codes.length === 0) continue;
    answered += 1;
    const codeSet = new Set<ReferralCode>(codes);
    for (const code of codeSet) {
      codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
    }
    for (const group of REFERRAL_GROUPS) {
      if (group.options.some((opt) => codeSet.has(opt.code))) {
        groupCounts.set(group.id, (groupCounts.get(group.id) ?? 0) + 1);
      }
    }
  }

  return {
    total: apps.length,
    answered,
    groups: REFERRAL_GROUPS.map((group) => ({
      id: group.id,
      label: group.label,
      count: groupCounts.get(group.id) ?? 0,
      options:
        group.options.length > 1
          ? group.options.map((opt) => ({
              code: opt.code,
              label: opt.label,
              count: codeCounts.get(opt.code) ?? 0,
            }))
          : [],
    })),
  };
}

/* ── Shirt sizes ──────────────────────────────────────────────────────── */

export interface ShirtSizeRow {
  size: string;
  confirmed: number;
  awaiting: number;
  total: number;
  /** Seat holders who picked this size, in application order (oldest first). */
  people: { id: string; fullName: string; nickname: string; confirmed: boolean }[];
}

export interface ShirtSizeSummary {
  rows: ShirtSizeRow[];
  confirmed: number;
  awaiting: number;
  total: number;
}

/**
 * Shirt orders of the applications that hold a seat (CONFIRMED, or still waiting for payment),
 * one row per size in `order`; a stored size outside `order` (legacy rows) gets its own row after
 * them. Released applications (rejected, refunded, forfeited, deleted) need no shirt.
 */
export function summarizeShirtSizes(apps: readonly Application[], order: readonly string[]): ShirtSizeSummary {
  const bySize = new Map<string, ShirtSizeRow>();
  for (const size of order) {
    bySize.set(size, { size, confirmed: 0, awaiting: 0, total: 0, people: [] });
  }
  const seated = apps
    .filter((a) => holdsSeat(a.status))
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  for (const a of seated) {
    const size = (a.shirtSize || '').trim() || '—';
    let row = bySize.get(size);
    if (!row) {
      row = { size, confirmed: 0, awaiting: 0, total: 0, people: [] };
      bySize.set(size, row);
    }
    const confirmed = a.status === 'CONFIRMED';
    if (confirmed) row.confirmed += 1;
    else row.awaiting += 1;
    row.total += 1;
    row.people.push({ id: a.id, fullName: a.fullName, nickname: a.nickname ?? '', confirmed });
  }
  const rows = [...bySize.values()];
  return {
    rows,
    confirmed: rows.reduce((n, r) => n + r.confirmed, 0),
    awaiting: rows.reduce((n, r) => n + r.awaiting, 0),
    total: rows.reduce((n, r) => n + r.total, 0),
  };
}

export interface ShirtFollowUp {
  id: string;
  fullName: string;
  nickname: string;
  phone: string;
  resize: ShirtResize;
}

/**
 * Seat holders whose shirt chest changed when migration 000022 moved them to the new chart (old
 * SSS, SS, 4XL): staff call each one to confirm a size. Oldest application first. Confirming or
 * changing the size in /admin clears shirtSizeLegacy, which takes them off this list.
 */
export function listShirtFollowUps(apps: readonly Application[]): ShirtFollowUp[] {
  const out: Array<ShirtFollowUp & { createdAt: string }> = [];
  for (const a of apps) {
    if (!holdsSeat(a.status)) continue;
    const resize = describeShirtResize(a.shirtSizeLegacy, a.shirtSize);
    if (!resize?.needsFollowUp) continue;
    out.push({ id: a.id, fullName: a.fullName, nickname: a.nickname ?? '', phone: a.phone, resize, createdAt: a.createdAt });
  }
  out.sort((x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id));
  return out.map(({ createdAt: _createdAt, ...rest }) => rest);
}

/* ── CSV export ───────────────────────────────────────────────────────── */

export const CSV_HEADERS = [
  'รหัสใบสมัคร',
  'ชื่อ-นามสกุล',
  'ชื่อเล่น',
  'เบอร์โทรศัพท์',
  'อีเมล',
  'ชื่อผู้ปกครอง',
  'ความสัมพันธ์ผู้ปกครอง',
  'เบอร์โทรผู้ปกครอง',
  'โรงเรียน',
  'ระดับชั้น',
  'จังหวัด',
  'ไซส์เสื้อ',
  'สถานะ',
  'ยืนยันสิทธิ์',
  'สถานะสลิป',
  'วันที่สมัคร',
  'เหตุผลการสมัคร',
  'การแพ้อาหาร',
  'โรคประจำตัว',
  'รู้จักค่ายจาก',
  'รู้จักค่ายจาก (อื่นๆ)',
  'ไซส์เดิม (ตารางเก่า)',
  'Facebook (ลิงก์)',
  'Facebook (ชื่อ)',
  'การติดต่อ',
  'การสละสิทธิ์',
  'บันทึกของพี่ค่าย',
] as const;

/** Follow-up contact state as it reads in the CSV. */
export const CONTACT_LABELS: Record<ContactStatus, string> = {
  PENDING: 'รอติดต่อ',
  CONTACTED: 'ติดต่อแล้ว',
};

/** Follow-up forfeit answer as it reads in the CSV; null = not answered. */
export const FORFEIT_LABELS: Record<ForfeitDecision, string> = {
  AGREED: 'ตกลงสละสิทธิ์',
  NOT_YET: 'ยังไม่สละสิทธิ์',
};
export const EMPTY_FORFEIT_LABEL = 'ยังไม่ระบุ';

/**
 * A leading formula trigger (= + - @ |) even after whitespace/control characters,
 * or a leading tab/CR makes spreadsheet apps evaluate/split the cell unexpectedly (CSV injection).
 */
export const CSV_DANGEROUS_PREFIX = /^[\s\u0000-\u001F]*[=+\-@|]/;
const CSV_LEADING_CONTROL_CHAR = /^[\t\r]/;

/** Neutralize dangerous CSV formula prefixes without altering safe free-text cells. */
export function sanitizeCsvCell(value: string): string {
  const cleaned = stripZeroWidth(value);
  if (CSV_DANGEROUS_PREFIX.test(cleaned) || CSV_LEADING_CONTROL_CHAR.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

/** One CSV text field, quoted per RFC 4180 when needed. Formula-like text gets a leading apostrophe. */
export function csvField(value: string): string {
  const s = sanitizeCsvCell(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Phone numbers are digit strings that Excel would otherwise mangle (the leading 0 disappears).
 * Writing them as ="…" keeps them as text.
 */
function csvDigits(value: string): string {
  const d = sanitizeDigits(value);
  return d ? `"=""${d}"""` : '';
}


const BANGKOK_DATETIME = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function formatCreated(iso: string): string {
  const t = new Date(iso);
  return Number.isNaN(t.getTime()) ? '' : BANGKOK_DATETIME.format(t);
}

/**
 * Builds the export. The string starts with a UTF-8 BOM (U+FEFF) so Excel on Windows reads the
 * Thai text as UTF-8 instead of guessing a code page. Rows end in CRLF, which Excel expects.
 */
export function buildApplicantsCsv(rows: Application[]): string {
  const lines: string[] = [CSV_HEADERS.map(csvField).join(',')];
  for (const a of rows) {
    const referralLabels = normalizeReferralCodes(a.referralSources)
      .map((code) => REFERRAL_LABELS[code])
      .join('; ');
    lines.push(
      [
        csvField(a.id),
        csvField(`${a.prefix ?? ''}${a.fullName}`),
        csvField(a.nickname ?? ''),
        csvDigits(a.phone),
        csvField(a.email ?? ''),
        csvField(a.parentName ?? ''),
        csvField(a.parentRelation ?? ''),
        csvDigits(a.parentPhone ?? ''),
        csvField(a.school),
        csvField(a.grade),
        csvField(a.province ?? ''),
        csvField(a.shirtSize),
        csvField(STATUS_LABELS[a.status]),
        csvField(a.attendanceConfirmed ? 'ยืนยันแล้ว' : 'ยังไม่ยืนยัน'),
        csvField(slipLabel(a)),
        csvField(formatCreated(a.createdAt)),
        csvField(a.motivation ?? ''),
        csvField(a.allergies ?? ''),
        csvField(a.medicalConditions ?? ''),
        csvField(referralLabels),
        csvField(a.referralOther ?? ''),
        csvField(a.shirtSizeLegacy ?? ''),
        csvField(a.facebookUrl ?? ''),
        csvField(a.facebookName ?? ''),
        csvField(CONTACT_LABELS[a.followUp?.contactStatus ?? 'PENDING']),
        csvField(a.followUp?.forfeitDecision ? FORFEIT_LABELS[a.followUp.forfeitDecision] : EMPTY_FORFEIT_LABEL),
        csvField(a.followUp?.note ?? ''),
      ].join(','),
    );
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** comcamp25-applicants-YYYY-MM-DD.csv, dated by the staff member's clock. */
export function csvFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `comcamp25-applicants-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
}

/** Saves the content as a file through a temporary link. */
export function downloadCsv(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
