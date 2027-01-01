import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  GraduationCap,
  HeartPulse,
  HeartHandshake,
  LayoutDashboard,
  Mail,
  Maximize2,
  Megaphone,
  Pencil,
  Phone,
  RotateCcw,
  Settings2,
  Shirt,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  UserRound,
  Users,
  UserX,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  ApiHttpError,
  adminLogin,
  adminPermissions,
  deleteApplication,
  purgeWithdrawnApplication,
  fetchAdminSlipInfo,
  fetchWithdrawnApplicants,
  hasSlip,
  holdsSeat,
  isAdminRole,
  listApplications,
  recordCsvExport,
  roleFromToken,
  stripZeroWidth,
  updateApplicationStatus,
  verifyPaymentSlip,
  type AdminSettings,
  type Application,
  type ApplicationStatus,
  type ApiSource,
  type SlipStatus,
  type WithdrawnApplicant,
} from '../lib/api';
import {
  SLIP_LABELS,
  STATUS_LABELS,
  buildApplicantsCsv,
  csvFileName,
  downloadCsv,
  formatReferralLabels,
  matchesApplicantQuery,
  matchesWithdrawnQuery,
  slipLabel,
} from '../lib/applicant-tools';
import {
  PAYMENT_WINDOW_DAYS,
  describeStaffPaymentDeadline,
  type PaymentDeadlineInfo,
} from './register/model';
import { hasActivePaymentExtension } from '../lib/payment';
import { AdminProfileEditor } from './AdminProfileEditor';
import { AdminSettingsPanel } from './AdminSettingsPanel';
import { AdminSponsorHub } from './admin/AdminSponsorHub';
import { AdminOverview } from './admin/AdminOverview';
import { AdminLogistics, isMeaningfulNote } from './admin/AdminLogistics';
import { AdminSideMenu } from './admin/AdminSideMenu';
import { AdminFilterTabs } from './admin/AdminFilterTabs';
import { AdminPaymentDeadline, canExtendPaymentDeadline } from './admin/AdminPaymentDeadline';
import { FacebookProfileLink } from './admin/FacebookProfileLink';
import { AdminFollowUp } from './admin/AdminFollowUp';
import { ProfileEditSheet } from './admin/ProfileEditSheet';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { StatefulButton } from './admin/ui/StatefulButton';
import { VanishSearchInput } from './admin/ui/VanishSearchInput';
import { RevealPanel } from './admin/ui/RevealPanel';
import { SectionHeading } from './admin/ui/SectionHeading';
import { usePickerMotion } from './admin/ui/usePickerMotion';
import { EASE_OUT, EXPAND, FADE_EXIT, PILL_SPRING, SIZE_SPRING, useDoneSignal, useMediaQuery } from './admin/ui/motion';
import { SlipLightbox } from './slip/SlipLightbox';
import {
  BG_CANVAS,
  BG_CARD,
  BTN_DARK,
  BTN_DARK_TEXT,
  DANGER,
  FOCUS,
  INK,
  INK_2,
  INK_3,
  INPUT_BASE,
  INPUT_BORDER,
  PILL_DANGER,
  PILL_GHOST,
  RULE,
  SUCCESS,
  SURFACE_SUBTLE,
  TECH,
  WARNING,
  AMBER_TEXT,
  AMBER_ON,
} from './admin-ui';

const STATUSES: ApplicationStatus[] = ['PASSED', 'CONFIRMED', 'REJECTED', 'FORFEITED', 'REFUND_PENDING', 'REFUNDED'];
/** The status picker groups its options by whether the status keeps a seat. */
const STATUS_GROUPS: { label: string; statuses: ApplicationStatus[] }[] = [
  { label: 'ถือที่นั่ง', statuses: ['PASSED', 'CONFIRMED'] },
  { label: 'ไม่ถือที่นั่ง', statuses: ['REJECTED', 'FORFEITED', 'REFUND_PENDING', 'REFUNDED'] },
];
const LEGACY_STATUSES: ApplicationStatus[] = ['PENDING', 'RESERVE'];

type FilterKey = 'ALL' | 'SLIP_PENDING' | 'AWAITING_PAY' | ApplicationStatus | 'WITHDRAWN';
type SortKey = 'newest' | 'slip_queue' | 'updated_desc';
type SortDir = 'asc' | 'desc';
/** Ledger columns a header can sort by; overrides the SortKey select while set. */
type ColumnSortKey = 'createdAt' | 'fullName' | 'school' | 'status';
type ColumnSort = { key: ColumnSortKey; dir: SortDir };

/** Views of the staff dashboard; the active one lives in `location.hash` so refresh and Back keep it. */
type AdminView = 'overview' | 'applications' | 'withdrawn' | 'logistics' | 'sponsors' | 'settings';
const ADMIN_VIEWS: readonly AdminView[] = ['overview', 'applications', 'withdrawn', 'logistics', 'sponsors', 'settings'];

function viewFromHash(): AdminView {
  const h = window.location.hash.replace(/^#/, '');
  return (ADMIN_VIEWS as readonly string[]).includes(h) ? (h as AdminView) : 'overview';
}

/** Raised panel on the warm canvas (home-page elevation tokens; no panel is nested in another). */
const PANEL = 'rounded-[24px] bg-[var(--bg-card)] p-[clamp(20px,2.4vw,28px)] [box-shadow:var(--shadow-card)]';

/** Quiet ledger metadata: a 6px colour dot and inline text, never a bordered chip. */
function MetaNote({ dot, title, children }: { dot: string; title?: string; children: ReactNode }) {
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 text-[11px] leading-4"
      style={{ color: INK_2 }}
      title={title}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: dot }} />
      <span className="truncate">{children}</span>
    </span>
  );
}

function ContactStatusPill({ contacted, title }: { contacted: boolean; title?: string }) {
  return (
    <MetaNote dot={contacted ? SUCCESS : WARNING} title={title}>
      {contacted ? 'ติดต่อแล้ว' : 'รอติดต่อ'}
    </MetaNote>
  );
}

function ViewHeading({ title, sub }: { title: string; sub?: string }) {
  return (
    <header className="mb-5">
      <h2
        tabIndex={-1}
        data-view-heading
        className="text-balance text-[1.375rem] font-bold leading-[1.3] outline-none sm:text-[1.625rem]"
        style={{ color: INK }}
      >
        {title}
      </h2>
      {sub && (
        <p className="mt-1 max-w-[72ch] text-sm leading-[1.7]" style={{ color: INK_2 }}>
          {sub}
        </p>
      )}
    </header>
  );
}

type LocalSlipVerdict = {
  approved: boolean;
  note: string;
  verifiedAt: string;
  paymentId?: string | null;
};

const BANGKOK_DATETIME = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatBangkokDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : BANGKOK_DATETIME.format(d);
}

/** Resolves the admin role from login response or JWT payload; fails closed unless `'admin'`. */
function resolveAdminRole(token: string, explicitRole?: string | null): 'admin' | null {
  if (explicitRole !== undefined && explicitRole !== null) {
    return isAdminRole(explicitRole) ? explicitRole : null;
  }
  const fromJwt = roleFromToken(token);
  if (isAdminRole(fromJwt)) return fromJwt;
  if (import.meta.env.DEV && token === 'mock-jwt-token') return 'admin';
  return null;
}

/* Editorial ledger: no cards, no shadows. Structure comes from whitespace and 1px rules; colour
   appears only as a small status dot (AGENTS §4.1 master tokens). */
const STATUS_DOT: Record<ApplicationStatus, string> = {
  PENDING: WARNING,
  PASSED: TECH,
  RESERVE: INK_3,
  CONFIRMED: SUCCESS,
  REJECTED: DANGER,
  REFUND_PENDING: WARNING,
  REFUNDED: INK_3,
  FORFEITED: DANGER,
};

const SLIP_DOT: Record<SlipStatus, string> = {
  PENDING: WARNING,
  APPROVED: SUCCESS,
  REJECTED: DANGER,
};

/* The admin JWT lives in sessionStorage: it survives a refresh but not closing the tab, so it is
   gone from shared camp-office computers once the browser closes (8h expiry server-side). */
const TOKEN_KEY = 'comcamp-admin-token';
const tokenStore = {
  get: (): string | null => {
    try {
      return sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (t: string) => {
    try {
      sessionStorage.setItem(TOKEN_KEY, t);
    } catch {
      /* storage blocked: the session lasts until refresh */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY); // older builds kept it in localStorage
    } catch {
      /* ignore */
    }
  },
};

const VERIFY_NOTE_MAX = 500;

/** Separated Approve vs Reject quick notes so staff never pick the wrong verdict wording by mistake. */
function approveNoteTemplates(feeBaht: number | null): string[] {
  return [
    feeBaht === null
      ? 'ยอดเงินถูกต้องครบถ้วน'
      : `ยอดเงิน ${feeBaht.toLocaleString('en-US')} บาท ถูกต้องครบถ้วน`,
    'ตรวจสอบเวลาโอนและบัญชีปลายทางตรงกับระบบแล้ว',
  ];
}

const REJECT_NOTE_TEMPLATES: string[] = [
  'สลิปไม่ชัดเจน กรุณาอัปโหลดใหม่',
  'ยอดเงินในสลิปไม่ตรงกับค่าสมัคร กรุณาตรวจสอบและโอนใหม่',
  'ข้อมูลบัญชีผู้รับหรือวัน-เวลาโอนไม่ถูกต้อง กรุณาอัปโหลดสลิปที่ถูกต้อง',
  'สลิปซ้ำหรือไม่ใช่หลักฐานการโอนเงิน กรุณาอัปโหลดใหม่',
];

function isSlipPending(a: Application): boolean {
  return hasSlip(a) && (a.slipStatus ?? 'PENDING') === 'PENDING';
}

/** A slip staff can settle now. A released seat (FORFEITED, REJECTED, ...) may keep a PENDING slip that cannot be. */
function needsSlipReview(a: Application): boolean {
  return isSlipPending(a) && holdsSeat(a.status);
}

/** Holds a PASSED seat with nothing under review or approved: still owes the transfer + slip. */
function isAwaitingPayment(a: Application): boolean {
  if (a.status !== 'PASSED') return false;
  if (!hasSlip(a)) return true;
  return (a.slipStatus ?? 'PENDING') === 'REJECTED';
}

/**
 * The transfer deadline the server actually enforces (ExpireOverdueUnpaid): 120h (5 days) after
 * registration, but never earlier than 24h after the last staff change (updatedAt, for example a
 * restored seat) or 24h after a slip was rejected (verifiedAt), and never earlier than a staff
 * extension (paymentExtendedUntil). Computing it from createdAt alone would flag people the sweep
 * deliberately leaves alone, so staff could reject someone who still has time.
 */
function paymentDeadline(a: Application, nowMs: number): PaymentDeadlineInfo {
  return describeStaffPaymentDeadline(
    a.createdAt,
    a.updatedAt,
    a.slipStatus === 'REJECTED' ? a.verifiedAt : null,
    nowMs,
    a.paymentExtendedUntil,
  );
}

function isPaymentOverdue(a: Application, nowMs: number): boolean {
  return isAwaitingPayment(a) && paymentDeadline(a, nowMs).isOverdue;
}

function slipSortTier(a: Application): number {
  if (!hasSlip(a)) return 3;
  const s = a.slipStatus ?? 'PENDING';
  if (s === 'PENDING') return 0;
  if (s === 'REJECTED') return 1;
  return 2;
}

function sortApplications(list: Application[], sortBy: SortKey): Application[] {
  const copy = [...list];
  if (sortBy === 'updated_desc') {
    return copy.sort(
      (x, y) =>
        (y.updatedAt ?? y.createdAt ?? '').localeCompare(x.updatedAt ?? x.createdAt ?? '') ||
        x.id.localeCompare(y.id),
    );
  }
  if (sortBy === 'slip_queue') {
    return copy.sort((x, y) => {
      const tx = slipSortTier(x);
      const ty = slipSortTier(y);
      if (tx !== ty) return tx - ty;
      if (tx === 0) {
        // Pending slips: FIFO (oldest upload/update first) so earliest payers get reviewed first.
        return (
          (x.updatedAt ?? x.createdAt ?? '').localeCompare(y.updatedAt ?? y.createdAt ?? '') ||
          (x.createdAt ?? '').localeCompare(y.createdAt ?? '') ||
          x.id.localeCompare(y.id)
        );
      }
      return (y.updatedAt ?? y.createdAt ?? '').localeCompare(x.updatedAt ?? x.createdAt ?? '') || x.id.localeCompare(y.id);
    });
  }
  // 'newest': newest createdAt first, ties broken by id.
  return copy.sort((x, y) => (y.createdAt ?? '').localeCompare(x.createdAt ?? '') || x.id.localeCompare(y.id));
}

/**
 * A header click sorts by that column: ascending, then descending, then off (back to the SortKey
 * select's order). Ties keep the select's order, so applying it over the sorted list is stable.
 */
function sortByColumn(list: Application[], sort: ColumnSort): Application[] {
  const dir = sort.dir === 'asc' ? 1 : -1;
  const compare = (x: Application, y: Application): number => {
    switch (sort.key) {
      case 'createdAt':
        return (x.createdAt ?? '').localeCompare(y.createdAt ?? '');
      case 'fullName':
        return `${x.prefix ?? ''}${x.fullName}`.localeCompare(`${y.prefix ?? ''}${y.fullName}`, 'th');
      case 'school':
        return (x.school ?? '').localeCompare(y.school ?? '', 'th');
      case 'status':
        return STATUS_LABELS[x.status].localeCompare(STATUS_LABELS[y.status], 'th');
    }
  };
  return [...list].sort((x, y) => compare(x, y) * dir);
}

/** Rests on the neutral glyph until the column is active; then it shows the direction. */
function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active)
    return (
      <ArrowUpDown
        aria-hidden="true"
        size={14}
        strokeWidth={1.5}
        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-60 group-focus-visible:opacity-60 motion-reduce:transition-none"
      />
    );
  // One arrow that turns over when the direction flips, instead of swapping glyphs.
  return (
    <motion.span
      aria-hidden="true"
      className="inline-flex shrink-0"
      initial={{ opacity: 0, scale: 0.6 }}
      animate={{ opacity: 1, scale: 1, rotate: dir === 'asc' ? 0 : 180 }}
      transition={PILL_SPRING}
    >
      <ArrowUp size={14} strokeWidth={1.5} />
    </motion.span>
  );
}

const NAME_PREFIXES = ['เด็กชาย', 'เด็กหญิง', 'นางสาว', 'นาย', 'นาง'];

/** First character of the given name; a Thai title prefix (นาย, นางสาว, ...) is skipped if present. */
function initialOf(prefix: string, fullName: string): string {
  let name = fullName.trim();
  if (prefix && name.startsWith(prefix)) name = name.slice(prefix.length).trim();
  for (const title of NAME_PREFIXES) {
    if (name.startsWith(title)) {
      name = name.slice(title.length).trim();
      break;
    }
  }
  return Array.from(name || fullName.trim())[0] ?? '?';
}

/** Round initial badge in the tech tint; the name stays next to it so the letter is never the only cue. */
function NameAvatar({ prefix, fullName }: { prefix?: string; fullName: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold leading-none"
      style={{ backgroundColor: `color-mix(in srgb, ${TECH} 8%, transparent)`, color: TECH }}
    >
      {initialOf(prefix ?? '', fullName)}
    </span>
  );
}

/** Applicant summary pinned at the top of the desktop edit sheet: avatar, name, code, status, contacts. */
function EditSheetHeader({ app, editing }: { app: Application; editing: boolean }) {
  const tone = statusTone(app.status);
  const createdAt = formatBangkokDateTime(app.createdAt);
  const metaLine = [
    app.school?.trim() ?? '',
    app.province?.trim() ?? '',
    createdAt === '—' ? '' : `สมัคร ${createdAt}`,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div>
      {/* pr-24 keeps the name clear of the sheet's edit and close buttons in the top-right corner. */}
      <div className="flex items-start gap-3 pr-24">
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-full text-base font-semibold leading-none"
          style={{ backgroundColor: `color-mix(in srgb, ${TECH} 8%, transparent)`, color: TECH }}
        >
          {initialOf(app.prefix ?? '', app.fullName)}
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={`sheet-title-${app.id}`} className="text-lg font-bold leading-[1.35]" style={{ color: INK }}>
            {app.prefix}
            {app.fullName}
            {app.nickname ? (
              <span className="font-normal" style={{ color: INK_3 }}>
                {' '}
                ({app.nickname})
              </span>
            ) : null}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-2">
            <span className="font-mono text-[13px] tabular-nums" style={{ color: INK_3 }}>
              {app.id}
            </span>
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
              style={{ backgroundColor: `color-mix(in srgb, ${tone.dot} 12%, transparent)`, color: tone.color }}
            >
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: tone.dot }} />
              {STATUS_LABELS[app.status]}
            </span>
            {editing && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                style={{ backgroundColor: `color-mix(in srgb, ${TECH} 12%, transparent)`, color: TECH }}
              >
                <Pencil aria-hidden="true" size={12} strokeWidth={1.75} />
                กำลังแก้ไข
              </span>
            )}
          </p>
          {metaLine && (
            <p className="mt-1 text-sm" style={{ color: INK_3 }}>
              {metaLine}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 rounded-[24px] border" style={{ borderColor: RULE }}>
        <div className="flex items-center gap-3 px-4 py-3">
          <Phone aria-hidden="true" size={16} strokeWidth={1.5} className="shrink-0" style={{ color: INK_3 }} />
          <div className="min-w-0">
            <p className="text-xs" style={{ color: INK_3 }}>
              เบอร์โทร
            </p>
            <a
              href={`tel:${app.phone}`}
              className="block font-mono text-sm font-semibold tabular-nums hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-tech)]"
              style={{ color: INK }}
            >
              {app.phone}
            </a>
          </div>
        </div>
        <div className="flex items-center gap-3 border-l px-4 py-3" style={{ borderColor: RULE }}>
          <Mail aria-hidden="true" size={16} strokeWidth={1.5} className="shrink-0" style={{ color: INK_3 }} />
          <div className="min-w-0 flex-1">
            <p className="text-xs" style={{ color: INK_3 }}>
              อีเมล
            </p>
            {app.email ? (
              <a
                href={`mailto:${app.email}`}
                title={app.email}
                className="block truncate text-sm font-semibold hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-tech)]"
                style={{ color: INK }}
              >
                {app.email}
              </a>
            ) : (
              <p className="text-sm font-semibold" style={{ color: INK }}>
                —
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The details button's eye: grows a little and blinks once on hover or keyboard focus. */
/** ~200ms spring with a little overshoot: quick, but not a straight-line tween. */
const EYE_SPRING = { type: 'spring' as const, duration: 0.2, bounce: 0.35 };

const EYE_VARIANTS = {
  rest: { scale: 1, scaleY: 1, transition: EYE_SPRING },
  hover: {
    scale: 1.15,
    scaleY: [1, 0.1, 1],
    transition: {
      scale: EYE_SPRING,
      // Springs take two keyframes only, so the blink uses a curved ease-in-out (snap shut, ease open).
      scaleY: { duration: 0.2, times: [0, 0.4, 1], ease: [0.65, 0, 0.35, 1] as const },
    },
  },
};

type StatusTone = { color: string; dot: string };

/** Dot + text colour per status, mixed from the theme tokens so both modes stay readable. */
function statusTone(status: ApplicationStatus): StatusTone {
  if (status === 'CONFIRMED') {
    return { color: INK, dot: SUCCESS };
  }
  if (status === 'PASSED' || status === 'PENDING') {
    return { color: AMBER_TEXT, dot: WARNING };
  }
  if (status === 'FORFEITED' || status === 'REJECTED') {
    return { color: DANGER, dot: DANGER };
  }
  // Refunds are bookkeeping, not a verdict: amber while money is owed back, grey once it is done
  // (same dots as STATUS_DOT).
  if (status === 'REFUND_PENDING') {
    return { color: AMBER_TEXT, dot: WARNING };
  }
  return { color: INK_2, dot: INK_3 };
}

/** asc → desc → off, so a third click hands the order back to the SortKey select. */
function cycleColumnSort(current: ColumnSort | null, key: ColumnSortKey): ColumnSort | null {
  if (!current || current.key !== key) return { key, dir: 'asc' };
  return current.dir === 'asc' ? { key, dir: 'desc' } : null;
}

/** Table header definition shared by the ledger; only the marked columns start a column sort. */
const LEDGER_HEADERS: { key: ColumnSortKey | null; label: string; className?: string }[] = [
  { key: 'createdAt', label: 'รหัส / วันที่สมัคร' },
  { key: 'fullName', label: 'ผู้สมัคร' },
  { key: 'school', label: 'โรงเรียน' },
  { key: null, label: 'หลักฐานการโอน' },
  { key: 'status', label: 'สถานะใบสมัคร' },
  { key: null, label: 'การจัดการ', className: 'lg:text-right' },
];

/** Ledger columns (lg and up): code, slip and status are fixed, the name and school share the free
 *  space, and the actions column fits its two buttons. The wide template applies once the ledger
 *  itself is >= 68rem, so the xl sidebar does not squeeze the name. The sticky header uses the same
 *  template, so its labels stay above their cells. */
const ROW_GRID =
  'lg:grid-cols-[7rem_minmax(11rem,1.6fr)_minmax(8rem,1.1fr)_8rem_10rem_auto] @min-[68rem]/ledger:grid-cols-[8.5rem_minmax(15rem,1.7fr)_minmax(10rem,1.1fr)_9.5rem_11.5rem_auto]';

/** Column template shared by the sticky header and rows of the read-only withdrawn tab (lg and up). */
const WITHDRAWN_GRID =
  'lg:grid-cols-[6rem_minmax(11rem,1.6fr)_minmax(7rem,1.1fr)_8.5rem_8rem_minmax(0,1.1fr)_auto] @min-[68rem]/ledger:grid-cols-[6.5rem_minmax(14rem,1.7fr)_minmax(9rem,1.1fr)_9.5rem_9rem_minmax(10rem,1.2fr)_auto]';

/** Rotating hints for the ledger search (the first one is the static, reduced-motion hint). */
const SEARCH_HINTS = [
  'ค้นหารหัส ชื่อ เบอร์ อีเมล โรงเรียน จังหวัด',
  'ค้นหาด้วยรหัส CC25-…',
  'ค้นหาด้วยชื่อ หรือชื่อเล่น',
  'ค้นหาด้วยเบอร์โทร',
  'ค้นหาด้วยโรงเรียน หรือจังหวัด',
];
const WITHDRAWN_SEARCH_HINTS = [
  'ค้นหารหัส ชื่อ ชื่อเล่น เบอร์ โรงเรียน',
  'ค้นหาด้วยรหัส CC25-…',
  'ค้นหาด้วยชื่อ หรือชื่อเล่น',
  'ค้นหาด้วยเบอร์โทร',
];

/**
 * Seat-releasing changes, leaving CONFIRMED, and confirming without a slip review get a warning
 * (red copy and an outlined confirm) in the status confirmation; the others a plain confirm.
 */
function isRiskyTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  const releasesSeat = holdsSeat(from) && !holdsSeat(to);
  return releasesSeat || (from === 'CONFIRMED') !== (to === 'CONFIRMED');
}

/** Picking a value only proposes it (`pending`): the change is saved from the confirmation below the row. */
function StatusSelect({
  app,
  value,
  pending,
  disabled,
  onChange,
}: {
  app: Application;
  value: ApplicationStatus;
  pending: boolean;
  disabled: boolean;
  onChange: (status: ApplicationStatus) => void;
}) {
  const tone = statusTone(value);
  const selectRef = useRef<HTMLSelectElement>(null);
  const chevronRef = useRef<SVGSVGElement>(null);
  usePickerMotion(selectRef, chevronRef);
  return (
    <label
      className={`relative inline-flex min-h-11 max-w-full min-w-0 cursor-pointer items-center rounded-full py-1.5 pl-6 pr-7 text-sm leading-6 transition-colors hover:bg-[var(--bg-surface)] focus-within:bg-[var(--bg-surface)] lg:min-h-9 ${disabled ? 'opacity-50' : ''}`}
    >
      <span className="sr-only">เปลี่ยนสถานะของ {app.id}</span>
      {/* An invisible copy of the current label sizes the pill to its own text (not to the widest
          option); the select is laid over it so the visible value and the popup stay native. */}
      <span aria-hidden="true" className="invisible min-w-0 truncate">
        {STATUS_LABELS[value]}
      </span>
      {/* The dot eases to the new status colour, and breathes while a change waits for confirmation. */}
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute left-2 top-1/2 size-1.5 -translate-y-1/2 rounded-full"
        initial={false}
        animate={{ backgroundColor: pending ? TECH : tone.dot, scale: pending ? [1, 1.6, 1] : 1 }}
        transition={{
          backgroundColor: { duration: 0.24, ease: EASE_OUT },
          scale: pending ? { duration: 1.2, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.2 },
        }}
      />
      <select
        ref={selectRef}
        id={`status-select-${app.id}`}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as ApplicationStatus)}
        className={`cc-status-select absolute inset-0 size-full min-h-11 cursor-pointer items-center appearance-none rounded-full border-0 bg-transparent py-1.5 pl-6 pr-7 text-sm leading-6 lg:min-h-9 ${FOCUS}`}
        style={{
          color: tone.color,
          colorScheme: 'inherit',
        }}
      >
        {!STATUSES.includes(app.status) && (
          <option key={app.status} value={app.status} disabled>
            {STATUS_LABELS[app.status]} (สถานะเดิม)
          </option>
        )}
        {STATUS_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.statuses.map((s) => (
              <option key={s} value={s} style={{ '--dot': statusTone(s).dot } as CSSProperties}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <ChevronDown
        ref={chevronRef}
        aria-hidden="true"
        strokeWidth={1.5}
        size={14}
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2"
        style={{ color: INK_3 }}
      />
    </label>
  );
}

/** Time left on the 5-day transfer window; null unless the applicant still owes a slip. */
function paymentDue(app: Application, nowMs: number): { text: string; color: string; title: string } | null {
  if (!isAwaitingPayment(app)) return null;
  const d = paymentDeadline(app, nowMs);
  return {
    text: d.isOverdue
      ? app.paymentExtendedUntil
        ? 'เกินกำหนดโอนที่ขยายไว้แล้ว'
        : `เกินกำหนดโอน ${PAYMENT_WINDOW_DAYS} วันแล้ว`
      : d.remainingText.replace('เหลือเวลาโอนอีก', 'เหลือเวลาโอน'),
    color: d.isOverdue ? DANGER : d.isUrgent ? AMBER_TEXT : INK_3,
    title: `ครบกำหนดโอน ${d.deadlineText}`,
  };
}

function PaymentDue({ app, nowMs }: { app: Application; nowMs: number }) {
  const due = paymentDue(app, nowMs);
  if (!due) return null;
  return (
    <span className="mt-0.5 block text-xs font-semibold leading-5" style={{ color: due.color }} title={due.title}>
      {due.text}
    </span>
  );
}

/** Payment-slip state as a dot and its label: the dot carries the colour, the text carries the meaning. */
function SlipBadge({ app, nowMs }: { app: Application; nowMs: number }) {
  if (!hasSlip(app)) {
    return (
      <span className="block">
        <span className="text-xs leading-6" style={{ color: INK_3 }}>
          ยังไม่มีสลิป
        </span>
        <PaymentDue app={app} nowMs={nowMs} />
      </span>
    );
  }
  const s: SlipStatus = app.slipStatus ?? 'PENDING';
  return (
    <span className="block">
      <span className="inline-flex items-center gap-1.5 text-xs leading-6" style={{ color: INK }}>
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: SLIP_DOT[s] }} />
        {SLIP_LABELS[s]}
      </span>
      <PaymentDue app={app} nowMs={nowMs} />
    </span>
  );
}

function describeAdminError(err: unknown, fallback: string): string {
  if (err instanceof ApiHttpError) {
    if (err.status === 401 || err.code === 'UNAUTHORIZED') {
      return 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่';
    }
    if (err.status === 403) {
      return 'บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ (admin) กรุณาเข้าสู่ระบบด้วยบัญชีที่มีสิทธิ์';
    }
    if (err.status === 404 || err.code === 'NOT_FOUND') {
      return 'ไม่พบรายการใบสมัครหรือไฟล์สลิปนี้ในระบบ';
    }
    if (err.status === 429 || err.code === 'RATE_LIMITED') {
      return err.retryAfterSeconds
        ? `ทำรายการถี่เกินไป กรุณารอ ${err.retryAfterSeconds} วินาที แล้วลองใหม่`
        : 'ทำรายการถี่เกินไป กรุณารอสักครู่แล้วลองใหม่';
    }
    if (err.code === 'QUOTA_FULL') {
      return 'ที่นั่งเต็มแล้ว จึงคืนใบสมัครนี้กลับเป็นสถานะที่ถือที่นั่งไม่ได้ ต้องมีที่นั่งว่างหรือเพิ่มโควตาก่อน (ใบสมัครยังคงสถานะเดิม)';
    }
    if (err.code === 'DUPLICATE_APPLICATION') {
      return 'เบอร์โทรหรืออีเมลนี้ซ้ำกับผู้สมัครคนอื่นที่ยังอยู่ในระบบ';
    }
    if (err.code === 'SLIP_CHANGED') {
      return 'ผู้สมัครเพิ่งอัปโหลดสลิปใหม่ จึงยังไม่ได้บันทึกผล ระบบโหลดสลิปล่าสุดให้แล้ว กรุณาตรวจสอบอีกครั้ง';
    }
    if (err.code === 'ALREADY_VERIFIED') {
      return 'สลิปนี้ถูกตรวจสอบไปแล้ว รายการถูกโหลดใหม่ให้แล้ว';
    }
    if (err.code === 'DUPLICATE_SLIP') {
      return 'ไม่สามารถอนุมัติสลิปนี้ได้ เนื่องจากรูปสลิปซ้ำกับใบสมัครอื่นที่ยังใช้งานอยู่ในระบบ (สามารถระบุหมายเหตุแล้วปฏิเสธสลิปแทนได้)';
    }
    if (err.status === 409) {
      return 'สถานะของใบสมัครนี้ไม่อนุญาตให้ทำรายการนี้ (ใบสมัครที่รอคืนเงิน คืนเงินแล้ว หรือไม่ผ่านจะอนุมัติหรือปฏิเสธสลิปไม่ได้)';
    }
    if (err.code === 'VALIDATION_ERROR') {
      return 'ข้อมูลที่ส่งไม่ถูกต้องตามเงื่อนไข';
    }
    if (err.status >= 500) {
      return 'ระบบเซิร์ฟเวอร์ขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง';
    }
  }
  if (err instanceof Error) {
    if (err.message.includes('fetch') || err.message.includes('network') || err.message.includes('abort')) {
      return 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์ได้ กรุณาตรวจสอบสัญญาณอินเทอร์เน็ต';
    }
  }
  return fallback;
}

export function AdminSection() {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  /** The account's role, from the login response or the token payload: a UI hint only. */
  const [role, setRole] = useState<string | null>(null);
  const [source, setSource] = useState<ApiSource | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [withdrawnApps, setWithdrawnApps] = useState<WithdrawnApplicant[]>([]);
  const [withdrawnError, setWithdrawnError] = useState<string | null>(null);
  const [withdrawnLoading, setWithdrawnLoading] = useState(false);
  const [filter, setFilter] = useState<FilterKey>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  /** Header-column sort; null follows the SortKey select. */
  const [columnSort, setColumnSort] = useState<ColumnSort | null>(null);
  const [query, setQuery] = useState('');
  /** Camp fee in baht from the settings panel; used in the note templates. */
  const [feeBaht, setFeeBaht] = useState<number | null>(null);
  /** Seat quota from the settings panel; null until loaded (the over-capacity warning then omits numbers). */
  const [maxCapacity, setMaxCapacity] = useState<number | null>(null);
  /** Sponsor inquiries not yet contacted (side-menu badge); null until the sponsor view has loaded them. */
  const [sponsorInquiryCount, setSponsorInquiryCount] = useState<number | null>(null);
  /** Minute clock for the 5-day transfer countdowns. */
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const [settingsRefreshKey, setSettingsRefreshKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [patching, setPatching] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{ appId: string; step: 1 | 2 | 3 } | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  /** Withdrawn tab: the row whose permanent-delete confirmation is open, and the row being purged. */
  const [purgeConfirmId, setPurgeConfirmId] = useState<string | null>(null);
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Slip review state (an inline panel under the row). Store id and derive from apps so refreshes
  // keep slipPaymentId and status current.
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [slipRetryNonce, setSlipRetryNonce] = useState(0);
  /** The applicant and slip image that have been on screen long enough to judge: guards a double tap
   *  after auto-advance, when the next applicant's panel first renders with the previous image. */
  const [settledSlip, setSettledSlip] = useState<{ appId: string; url: string | null } | null>(null);
  /** True while the last input was a key press: what the keyboard triggers changes at once, without motion. */
  const viaKeyboard = useRef(false);
  useEffect(() => {
    const key = () => void (viaKeyboard.current = true);
    const pointer = () => void (viaKeyboard.current = false);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', pointer, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', pointer, true);
    };
  }, []);
  /** Where the next slip comes from: 1 = next (enters from the right), -1 = previous, 0 = opened from its row. */
  const slipDirection = useRef<-1 | 0 | 1>(0);
  /** Phones: the status, sort and export controls sit behind one button next to the search. */
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [autoAdvanceSlip, setAutoAdvanceSlip] = useState(true);
  const [localSlipVerdicts, setLocalSlipVerdicts] = useState<Record<string, LocalSlipVerdict>>({});

  // Detail drawer/panel and profile editor: inline panels too; at most one panel per row is open.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDirty, setEditingDirty] = useState(false);
  /** Desktop (>= 1024px) opens the profile editor as a side sheet; narrower viewports keep the inline panel. */
  const sheetEdit = useMediaQuery('(min-width: 1024px)');
  const editCloseRef = useRef<((then?: () => void) => void) | null>(null);

  const [pendingDiscardSwitch, setPendingDiscardSwitch] = useState<{ label: string; run: () => void } | null>(null);

  // Confirmation for risky / seat-releasing status transitions.
  const [pendingStatus, setPendingStatus] = useState<{ appId: string; from: ApplicationStatus; to: ApplicationStatus } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  /** The pending change that just failed with QUOTA_FULL (it retakes a seat); offers the over-capacity restore. */
  const [quotaFull, setQuotaFull] = useState<{ appId: string; from: ApplicationStatus; to: ApplicationStatus } | null>(null);
  const [overCapOpen, setOverCapOpen] = useState(false);
  const [overCapReason, setOverCapReason] = useState('');

  // Slip decision & note state: reject uses two-step inline confirmation; approve submits immediately.
  const [verificationNote, setVerificationNote] = useState('');
  const [verifyNoteError, setVerifyNoteError] = useState<string | null>(null);
  const [confirmRejectSlip, setConfirmRejectSlip] = useState(false);
  const [editingSlipVerdict, setEditingSlipVerdict] = useState(false);
  const [verifyingAction, setVerifyingAction] = useState<'approve' | 'reject' | null>(null);
  const [slipImage, setSlipImage] = useState<{
    /** Whose slip this is: the next applicant's panel renders once before the old image is dropped. */
    appId?: string;
    url: string | null;
    paymentId: string | null;
    error: string | null;
    loading: boolean;
  }>({ url: null, paymentId: null, error: null, loading: false });

  // Focus bookkeeping: avoid ever dropping focus to <body> when panels close or rows filter out.
  const prevSlipId = useRef<string | null>(null);
  const prevDetailId = useRef<string | null>(null);
  const prevEditId = useRef<string | null>(null);
  const prevPendingId = useRef<string | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const lastDeleteStepAtRef = useRef(0);
  const refocusDeleteBtnIdRef = useRef<string | null>(null);
  const focusListAfterDelete = useRef(false);
  const focusSlipPanelAfterAdvance = useRef(false);
  const listRef = useRef<HTMLUListElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const filterGroupRef = useRef<HTMLDivElement>(null);
  const emptyStateRef = useRef<HTMLDivElement>(null);
  const slipPanelRef = useRef<HTMLDivElement>(null);
  // Login: the submit button disables while busy, so focus is put back explicitly (password on failure).
  const passwordRef = useRef<HTMLInputElement>(null);
  // Synchronous in-flight locks prevent rapid double-clicks / Enter spam from firing duplicate requests before React re-renders.
  const loginBusyRef = useRef(false);
  const refreshBusyRef = useRef(false);
  const patchingRef = useRef<string | null>(null);
  const verifyingBusyRef = useRef(false);
  const [exportDone, bumpExportDone] = useDoneSignal();
  const deletingRef = useRef<string | null>(null);
  const exportBusyRef = useRef(false);
  const purgingRef = useRef<string | null>(null);

  const inspectingApp = inspectingId ? apps.find((a) => a.id === inspectingId) ?? null : null;
  const verifying = verifyingAction !== null;
  /* Fail closed when role is not `'admin'`. */
  const can = adminPermissions(role);

  const resetDeleteConfirm = useCallback((refocusButton = false) => {
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    setDeleteConfirm((cur) => {
      if (cur && refocusButton) {
        refocusDeleteBtnIdRef.current = cur.appId;
      }
      return null;
    });
    setDeleteReason('');
  }, []);

  const resetSessionState = useCallback(() => {
    tokenStore.clear();
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    refocusDeleteBtnIdRef.current = null;
    setToken(null);
    setRole(null);
    setSource(null);
    setApps([]);
    setWithdrawnApps([]);
    setWithdrawnError(null);
    setWithdrawnLoading(false);
    setFeeBaht(null);
    setMaxCapacity(null);
    setQuotaFull(null);
    setOverCapOpen(false);
    setOverCapReason('');
    setFilter('ALL');
    setSortBy('newest');
    setQuery('');
    setInspectingId(null);
    setLightboxOpen(false);
    setDetailId(null);
    setEditingId(null);
    setEditingDirty(false);
    setPendingDiscardSwitch(null);
    setDeleteConfirm(null);
    setDeleteReason('');
    setPendingStatus(null);
    setStatusReason('');
    setVerificationNote('');
    setVerifyNoteError(null);
    setConfirmRejectSlip(false);
    setEditingSlipVerdict(false);
    setVerifyingAction(null);
    setLocalSlipVerdicts({});
    setSlipImage({ url: null, paymentId: null, error: null, loading: false });
  }, []);

  /** Expired, deactivated, or unauthorized session: drop the token and show a clear banner on login. */
  const handleAuthError = useCallback(
    (err: unknown): boolean => {
      if (err instanceof ApiHttpError && (err.status === 401 || err.status === 403)) {
        resetSessionState();
        setActionSuccess(null);
        setSessionExpired(true);
        setError(
          err.status === 401
            ? 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'
            : 'เซสชันหมดอายุหรือบัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ กรุณาเข้าสู่ระบบใหม่',
        );
        return true;
      }
      return false;
    },
    [resetSessionState],
  );

  // Active dashboard view, mirrored in location.hash (pushState) so Back/refresh keep it.
  const [view, setView] = useState<AdminView>('overview');
  const [viewFocusNonce, setViewFocusNonce] = useState(0);
  const applyView = useCallback((v: AdminView, nextFilter?: FilterKey) => {
    setView(v);
    setFilter((f) => (v === 'withdrawn' ? 'WITHDRAWN' : (nextFilter ?? (f === 'WITHDRAWN' ? 'ALL' : f))));
  }, []);
  useEffect(() => {
    const sync = () => applyView(viewFromHash());
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, [applyView]);
  // A view switch from the menu scrolls to the top and moves focus to that view's heading.
  useEffect(() => {
    if (viewFocusNonce === 0) return;
    window.scrollTo({ top: 0 });
    document
      .querySelector<HTMLElement>(`[data-view="${view}"]:not([hidden]) [data-view-heading]`)
      ?.focus({ preventScroll: true });
  }, [viewFocusNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  async function refresh(t: string, alsoSettings = false) {
    if (refreshBusyRef.current) return;
    refreshBusyRef.current = true;
    setBusy(true);
    setWithdrawnLoading(true);
    if (alsoSettings) {
      setSettingsRefreshKey((k) => k + 1);
    }
    try {
      const [appsRes, withdrawnRes] = await Promise.allSettled([
        listApplications(t),
        fetchWithdrawnApplicants(t),
      ]);

      if (appsRes.status === 'rejected') {
        if (handleAuthError(appsRes.reason)) return;
        setError(describeAdminError(appsRes.reason, 'โหลดรายการใบสมัครไม่สำเร็จ'));
      } else {
        setApps(Array.isArray(appsRes.value.data) ? appsRes.value.data : []);
        setSource(appsRes.value.source);
        setError(null);
      }

      if (withdrawnRes.status === 'fulfilled') {
        setWithdrawnApps(Array.isArray(withdrawnRes.value.data) ? withdrawnRes.value.data : []);
        setWithdrawnError(null);
      } else {
        if (
          withdrawnRes.reason instanceof ApiHttpError &&
          withdrawnRes.reason.status === 401 &&
          handleAuthError(withdrawnRes.reason)
        ) {
          return;
        }
        setWithdrawnError(
          describeAdminError(withdrawnRes.reason, 'โหลดรายชื่อผู้สมัครที่ยกเลิกเองไม่สำเร็จ'),
        );
      }
    } finally {
      refreshBusyRef.current = false;
      setBusy(false);
      setWithdrawnLoading(false);
    }
  }

  function focusPasswordAfterFailure() {
    const el = passwordRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    if (loginBusyRef.current || busy) return;
    loginBusyRef.current = true;
    setBusy(true);
    setError(null);
    setActionSuccess(null);
    setSessionExpired(false);
    try {
      const res = await adminLogin(username.trim(), password);
      setPassword('');
      setShowPassword(false);
      const resolvedRole = resolveAdminRole(res.data.token, res.data.role);
      if (resolvedRole !== 'admin') {
        tokenStore.clear();
        setError('บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ (admin)');
        focusPasswordAfterFailure();
        return;
      }
      setToken(res.data.token);
      setRole(resolvedRole);
      setSource(res.source);
      await refresh(res.data.token);
      // Land keyboard and screen-reader users on the opened view's heading instead of <body>.
      setViewFocusNonce((n) => n + 1);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 401) {
          setError('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบแล้วลองอีกครั้ง');
        } else if (err.status === 403) {
          setError('บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ (admin)');
        } else {
          setError(describeAdminError(err, 'เข้าสู่ระบบไม่สำเร็จ'));
        }
      } else {
        setError(describeAdminError(err, 'ไม่สามารถเข้าสู่ระบบได้ กรุณาลองใหม่อีกครั้ง'));
      }
      focusPasswordAfterFailure();
    } finally {
      loginBusyRef.current = false;
      setBusy(false);
    }
  }

  function guardProfileEditSwitch(label: string, action: () => void) {
    if (editingId && editingDirty) {
      setPendingDiscardSwitch({ label, run: action });
      return;
    }
    action();
  }

  /** Proposes a status; it is saved only from the confirmation under the row. Picking the current one cancels. */
  function requestStatusChange(app: Application, to: ApplicationStatus) {
    setQuotaFull(null);
    setOverCapOpen(false);
    setOverCapReason('');
    if (to === app.status) {
      setPendingStatus(null);
      setStatusReason('');
      return;
    }
    resetDeleteConfirm(false);
    if (pendingStatus?.appId !== app.id) setStatusReason('');
    setPendingStatus({ appId: app.id, from: app.status, to });
  }

  /** Closes the row's status confirmation (and the over-capacity step); focus returns to the status select. */
  function cancelPendingStatus() {
    setPendingStatus(null);
    setStatusReason('');
    setQuotaFull(null);
    setOverCapOpen(false);
    setOverCapReason('');
  }

  /** Opens the over-capacity warning, prefilled with the reason already typed in the confirm. */
  function openOverCapacity() {
    setOverCapReason(statusReason);
    setOverCapOpen(true);
  }

  async function onStatus(id: string, status: ApplicationStatus, reason?: string, overCapacity = false) {
    if (!token || patchingRef.current === id) return;
    if (overCapacity && !reason) return;
    patchingRef.current = id;
    setPatching(id);
    setError(null);
    setActionSuccess(null);
    const from = apps.find((a) => a.id === id)?.status;
    try {
      const res = await updateApplicationStatus(token, id, status, reason, overCapacity);
      setApps((prev) => prev.map((a) => (a.id === id ? res.data : a)));
      setSource(res.source);
      setPendingStatus(null);
      setStatusReason('');
      setQuotaFull(null);
      setOverCapOpen(false);
      setOverCapReason('');
      setActionSuccess(
        `เปลี่ยนสถานะของ ${id} เป็น ${STATUS_LABELS[status]} สำเร็จ${overCapacity ? ' (รับกลับเกินโควตา)' : ''}`,
      );
    } catch (err) {
      if (handleAuthError(err)) return;
      const retakesSeat = from !== undefined && !holdsSeat(from) && holdsSeat(status);
      if (
        !overCapacity &&
        retakesSeat &&
        can.changeStatus &&
        err instanceof ApiHttpError &&
        err.code === 'QUOTA_FULL'
      ) {
        setQuotaFull({ appId: id, from, to: status });
        setError(
          'ที่นั่งเต็มแล้ว ใบสมัครนี้จึงยังคงสถานะเดิม เพิ่มโควตาก่อน หรือใช้ “รับกลับ (เกินโควตา)” ใต้แถวนี้ (ต้องระบุเหตุผล และจะถูกบันทึกใน audit)',
        );
        return;
      }
      setError(describeAdminError(err, 'เปลี่ยนสถานะไม่สำเร็จ'));
    } finally {
      patchingRef.current = null;
      setPatching(null);
    }
  }

  /* Compute sorted & filtered lists before handlers that need next-pending navigation. */
  const isWithdrawnTab = filter === 'WITHDRAWN';
  const selectSorted = sortApplications(apps, sortBy);
  const sorted = columnSort ? sortByColumn(selectSorted, columnSort) : selectSorted;
  const byTab =
    filter === 'ALL'
      ? sorted
      : filter === 'SLIP_PENDING'
        ? sorted.filter((a) => needsSlipReview(a))
        : filter === 'AWAITING_PAY'
          ? sorted.filter((a) => isAwaitingPayment(a))
          : filter === 'WITHDRAWN'
            ? []
            : sorted.filter((a) => a.status === filter);
  const visible = byTab.filter((a) => matchesApplicantQuery(a, query));
  const visibleWithdrawn = withdrawnApps.filter((w) => matchesWithdrawnQuery(w, query));
  const searching = stripZeroWidth(query).trim() !== '';

  function findNextPendingSlip(afterId: string, list: Application[]): Application | null {
    const withSlips = list.filter((x) => hasSlip(x) && can.viewSlip);
    const idx = withSlips.findIndex((x) => x.id === afterId);
    const ordered =
      idx >= 0 ? [...withSlips.slice(idx + 1), ...withSlips.slice(0, idx)] : withSlips;
    return ordered.find((x) => x.id !== afterId && needsSlipReview(x)) ?? null;
  }

  function switchToSlipApplicant(target: Application, switchFilterToPending = false) {
    const from = visible.findIndex((x) => x.id === inspectingId);
    slipDirection.current = visible.findIndex((x) => x.id === target.id) < from ? -1 : 1;
    if (switchFilterToPending) {
      setFilter('SLIP_PENDING');
    }
    resetDeleteConfirm(false);
    setEditingId(null);
    setDetailId(null);
    setLightboxOpen(false);
    setInspectingId(target.id);
    setVerificationNote('');
    setVerifyNoteError(null);
    setConfirmRejectSlip(false);
    setEditingSlipVerdict(false);
    focusSlipPanelAfterAdvance.current = true;
  }

  const resolvedSlipPaymentId = (slipImage.paymentId ?? inspectingApp?.slipPaymentId ?? '').trim();
  const slipReadyToVerify =
    Boolean(inspectingApp?.hasSlip) &&
    !slipImage.loading &&
    !slipImage.error &&
    Boolean(slipImage.url) &&
    settledSlip?.appId === inspectingId &&
    settledSlip?.url === slipImage.url &&
    Boolean(resolvedSlipPaymentId);
  const slipsLeft = apps.filter(needsSlipReview).length;

  /** Focuses the open slip panel and brings its applicant row to the top, again once a closing panel has collapsed. */
  function focusSlipPanel() {
    const panel = slipPanelRef.current;
    if (!panel) return;
    const align = () => (panel.closest('li') ?? panel).scrollIntoView({ block: 'start', behavior: 'instant' });
    panel.focus({ preventScroll: true });
    align();
    window.setTimeout(() => {
      if (slipPanelRef.current === panel) align();
    }, 320);
  }

  /** Moves to the note and scrolls it to the top, so the ready-made reasons below it clear the action bar. */
  function focusRejectReason() {
    document.getElementById('verify-note')?.focus({ preventScroll: true });
    const still = viaKeyboard.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById('verify-note-head')?.scrollIntoView({ block: 'start', behavior: still ? 'instant' : 'smooth' });
  }

  function initiateSlipReject() {
    if (!slipReadyToVerify) {
      setError('ยังโหลดสลิปไม่สำเร็จหรือไม่มีรหัสสลิป (paymentId) กรุณาโหลดสลิปใหม่อีกครั้ง');
      return;
    }
    const trimmed = stripZeroWidth(verificationNote).trim();
    if (!trimmed) {
      setVerifyNoteError('กรุณาระบุเหตุผลการปฏิเสธสลิป หรือเลือกข้อความสำเร็จรูปด้านล่าง');
      setConfirmRejectSlip(false);
      focusRejectReason();
      return;
    }
    setVerifyNoteError(null);
    setConfirmRejectSlip(true);
  }

  async function handleVerifySlip(approved: boolean) {
    if (!token || !inspectingApp || verifying || verifyingBusyRef.current) return;
    if (!slipReadyToVerify) {
      setError('ยังโหลดสลิปไม่สำเร็จหรือไม่มีรหัสสลิป (paymentId) กรุณาโหลดสลิปใหม่อีกครั้ง');
      return;
    }
    const trimmed = stripZeroWidth(verificationNote).trim();
    if (!approved && !trimmed) {
      setVerifyNoteError('กรุณาระบุเหตุผลการปฏิเสธสลิป หรือเลือกข้อความสำเร็จรูปด้านล่าง');
      setConfirmRejectSlip(false);
      focusRejectReason();
      return;
    }

    const currentId = inspectingApp.id;
    const nextPendingInView = autoAdvanceSlip ? findNextPendingSlip(currentId, visible) : null;
    const othersLeft = apps.filter((x) => x.id !== currentId && needsSlipReview(x)).length;

    verifyingBusyRef.current = true;
    setVerifyingAction(approved ? 'approve' : 'reject');
    setError(null);
    setActionSuccess(null);
    setVerifyNoteError(null);
    try {
      // slipPaymentId pins the verdict to the slip that is on screen: a slip swapped in meanwhile
      // is refused (SLIP_CHANGED) instead of being approved unseen. Prefer X-Slip-Payment-Id from the
      // loaded image response, falling back to the row's slipPaymentId.
      const res = await verifyPaymentSlip(
        token,
        currentId,
        approved,
        trimmed,
        resolvedSlipPaymentId,
      );
      setSource(res.source);

      const newStatus: ApplicationStatus = approved ? 'CONFIRMED' : 'PASSED';
      const newSlip: SlipStatus = approved ? 'APPROVED' : 'REJECTED';
      const recordedNote = trimmed || (approved ? 'ยอดเงินถูกต้องครบถ้วน' : '');
      const verifiedAt = new Date().toISOString();

      setLocalSlipVerdicts((prev) => ({
        ...prev,
        [currentId]: { approved, note: recordedNote, verifiedAt, paymentId: resolvedSlipPaymentId },
      }));
      setApps((prev) =>
        prev.map((a) =>
          a.id === currentId
            ? {
                ...a,
                status: newStatus,
                attendanceConfirmed: approved ? true : a.attendanceConfirmed,
                slipStatus: newSlip,
                adminNote: approved ? recordedNote : (a.adminNote ?? null),
                rejectionReason: approved ? null : recordedNote,
                verifiedAt,
                updatedAt: verifiedAt,
              }
            : a,
        ),
      );

      setActionSuccess(
        `${approved ? 'อนุมัติสลิปแล้ว' : 'ปฏิเสธสลิปแล้ว'}: ${inspectingApp.fullName} · ${
          nextPendingInView ? `ถัดไป ${nextPendingInView.fullName}` : othersLeft > 0 ? `เหลือรอตรวจ ${othersLeft} สลิป` : 'ตรวจครบทุกสลิปแล้ว'
        }`,
      );
      setLightboxOpen(false);
      setConfirmRejectSlip(false);
      setVerificationNote('');
      setEditingSlipVerdict(false);

      if (nextPendingInView) {
        slipDirection.current = 1;
        setInspectingId(nextPendingInView.id);
        focusSlipPanelAfterAdvance.current = true;
      } else {
        setInspectingId(null);
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      setConfirmRejectSlip(false);
      if (err instanceof ApiHttpError && err.code === 'SLIP_CHANGED') {
        // Keep the panel open, reload list & fetch the newly uploaded slip image without losing staff context.
        setEditingSlipVerdict(false);
        setLocalSlipVerdicts((prev) => {
          const next = { ...prev };
          delete next[currentId];
          return next;
        });
        setSlipRetryNonce((n) => n + 1);
        listApplications(token)
          .then((listRes) => {
            const nextList = Array.isArray(listRes.data) ? listRes.data : [];
            setApps(nextList);
            setSource(listRes.source);
            const refreshed = nextList.find((a) => a.id === currentId);
            if (!refreshed || !hasSlip(refreshed)) {
              setInspectingId(null);
            }
          })
          .catch((reloadErr) => {
            handleAuthError(reloadErr);
          });
      } else if (
        err instanceof ApiHttpError &&
        err.code !== 'DUPLICATE_SLIP' &&
        (err.code === 'ALREADY_VERIFIED' || err.status === 409 || err.status === 404)
      ) {
        setLightboxOpen(false);
        setInspectingId(null);
        setVerificationNote('');
        listApplications(token)
          .then((listRes) => {
            setApps(Array.isArray(listRes.data) ? listRes.data : []);
            setSource(listRes.source);
          })
          .catch((reloadErr) => {
            handleAuthError(reloadErr);
          });
      }
      setError(describeAdminError(err, 'การตรวจสอบสลิปล้มเหลว'));
    } finally {
      verifyingBusyRef.current = false;
      setVerifyingAction(null);
    }
  }

  async function handleDeleteApp(id: string, name: string) {
    if (!token || deletingRef.current === id) return;
    deletingRef.current = id;
    setDeletingId(id);
    setError(null);
    setActionSuccess(null);
    try {
      const res = await deleteApplication(token, id, deleteReason.trim() || undefined);
      setApps((prev) => prev.filter((a) => a.id !== id));
      focusListAfterDelete.current = true;
      if (inspectingId === id) {
        setLightboxOpen(false);
        setInspectingId(null);
      }
      if (detailId === id) setDetailId(null);
      if (editingId === id) {
        setEditingId(null);
        setEditingDirty(false);
      }
      if (pendingStatus?.appId === id) setPendingStatus(null);
      resetDeleteConfirm(false);
      setSource(res.source);
      setActionSuccess(`ลบใบสมัคร ${id} (${name}) สำเร็จ`);
    } catch (err) {
      if (handleAuthError(err)) return;
      setError(describeAdminError(err, 'ลบใบสมัครไม่สำเร็จ'));
    } finally {
      deletingRef.current = null;
      setDeletingId(null);
    }
  }

  /** Moves focus after a withdrawn row is purged: the next row's button, else the view heading. */
  function focusAfterPurge(nextId: string | null) {
    window.requestAnimationFrame(() => {
      const next = nextId ? document.getElementById(`purge-btn-${nextId}`) : null;
      const target =
        next ?? document.querySelector<HTMLElement>('[data-view="withdrawn"] [data-view-heading]') ?? null;
      target?.focus();
    });
  }

  async function handlePurgeWithdrawn(w: WithdrawnApplicant, nextId: string | null) {
    if (!token || purgingRef.current) return;
    purgingRef.current = w.id;
    setPurgingId(w.id);
    setError(null);
    setActionSuccess(null);
    try {
      await purgeWithdrawnApplication(token, w.id);
      setWithdrawnApps((prev) => prev.filter((x) => x.id !== w.id));
      setPurgeConfirmId(null);
      setActionSuccess(`ลบใบสมัคร ${w.id} (${w.fullName}) ออกจากระบบถาวรแล้ว`);
      focusAfterPurge(nextId);
    } catch (err) {
      if (handleAuthError(err)) return;
      setError(describeAdminError(err, 'ลบใบสมัครถาวรไม่สำเร็จ'));
    } finally {
      purgingRef.current = null;
      setPurgingId(null);
    }
  }

  function cancelPurge(id: string) {
    if (purgingRef.current === id) return;
    setPurgeConfirmId(null);
    window.requestAnimationFrame(() => document.getElementById(`purge-btn-${id}`)?.focus());
  }

  /** Minimum gap between delete steps, so a double or triple click cannot run all three confirmations. */
  const DELETE_STEP_GAP_MS = 400;

  function onDeleteButtonClick(a: Application) {
    if (deletingRef.current === a.id || deletingId === a.id) return;
    const now = Date.now();
    if (now - lastDeleteStepAtRef.current < DELETE_STEP_GAP_MS) return;
    lastDeleteStepAtRef.current = now;
    if (!deleteConfirm || deleteConfirm.appId !== a.id) {
      guardProfileEditSwitch(`ลบใบสมัคร ${a.id}`, () => {
        setPendingStatus(null);
        setStatusReason('');
        setDeleteReason('');
        setDeleteConfirm({ appId: a.id, step: 1 });
      });
      return;
    }
    if (deleteConfirm.step === 1) {
      setDeleteConfirm({ appId: a.id, step: 2 });
      return;
    }
    if (deleteConfirm.step === 2) {
      setDeleteConfirm({ appId: a.id, step: 3 });
      return;
    }
    void handleDeleteApp(a.id, a.fullName);
  }

  function openSlip(a: Application, moveToPanel = false) {
    const run = () => {
      focusSlipPanelAfterAdvance.current = moveToPanel && inspectingId !== a.id;
      slipDirection.current = 0;
      resetDeleteConfirm(false);
      setEditingId(null);
      setEditingDirty(false);
      setDetailId(null);
      setLightboxOpen(false);
      setConfirmRejectSlip(false);
      setVerifyNoteError(null);
      setVerificationNote('');
      setEditingSlipVerdict(false);
      setInspectingId((cur) => (cur === a.id ? null : a.id));
    };
    guardProfileEditSwitch(`เปิดตรวจสลิปของ ${a.id}`, run);
  }

  function toggleDetail(a: Application) {
    const run = () => {
      resetDeleteConfirm(false);
      setInspectingId(null);
      setLightboxOpen(false);
      setEditingId(null);
      setEditingDirty(false);
      setDetailId((cur) => (cur === a.id ? null : a.id));
      // Phones: details opened from a row low on the screen would unfold below the fold.
      if (!sheetEdit && detailId !== a.id) {
        window.setTimeout(() => {
          const row = document.getElementById(`detail-btn-${a.id}`)?.closest('li');
          const top = row?.getBoundingClientRect().top ?? 0;
          if (!row || (top > 60 && top < window.innerHeight * 0.4)) return;
          const still = viaKeyboard.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          row.scrollIntoView({ block: 'start', behavior: still ? 'instant' : 'smooth' });
        }, 140);
      }
    };
    guardProfileEditSwitch(`ดูรายละเอียดของ ${a.id}`, run);
  }

  /** Switches the open applicant (the sheet on desktop, the panel under the row on mobile) to edit mode. */
  function enterEdit(a: Application) {
    resetDeleteConfirm(false);
    setInspectingId(null);
    setLightboxOpen(false);
    setPendingStatus(null);
    setEditingDirty(false);
    setDetailId(a.id);
    setEditingId(a.id);
  }

  /** Leaves edit mode and goes back to the applicant's details (they stay open). */
  function exitEdit() {
    setEditingDirty(false);
    setEditingId(null);
  }

  /** Closes the applicant view entirely (and edit mode with it); callers guard unsaved edits first. */
  function closeApplicantView() {
    resetDeleteConfirm(false);
    setEditingDirty(false);
    setEditingId(null);
    setDetailId(null);
  }

  /** The deadline editor keeps its own inline feedback, so only the row is replaced. */
  function onPaymentDeadlineSaved(updated: Application) {
    setApps((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
  }

  /** The follow-up editor keeps its own inline feedback, so only the row is replaced. */
  function onFollowUpSaved(updated: Application) {
    setApps((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
  }

  function onProfileSaved(updated: Application) {
    setApps((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
    setActionSuccess(`บันทึกการแก้ไขข้อมูลของ ${updated.id} เรียบร้อยแล้ว`);
    setEditingDirty(false);
    setEditingId(null);
  }

  function logout() {
    const run = () => {
      resetSessionState();
      setSessionExpired(false);
      setError(null);
      setActionSuccess(null);
    };
    guardProfileEditSwitch('ออกจากระบบ', run);
  }

  /** Records the export in audit_logs first; the file is built only once that succeeded. */
  async function exportCsv() {
    if (!token || exporting || exportBusyRef.current || isWithdrawnTab || visible.length === 0) return;
    const rows = visible;
    exportBusyRef.current = true;
    setExporting(true);
    setActionSuccess(null);
    setError(null);
    try {
      const apiStatusFilter: ApplicationStatus | undefined =
        filter === 'ALL' || filter === 'SLIP_PENDING' || filter === 'AWAITING_PAY'
          ? undefined
          : filter;
      await recordCsvExport(token, {
        applicationIds: rows.map((a) => a.id),
        statusFilter: apiStatusFilter,
        searchFiltered: searching || filter === 'SLIP_PENDING' || filter === 'AWAITING_PAY',
      });
      downloadCsv(csvFileName(), buildApplicantsCsv(rows));
      setActionSuccess(`ส่งออก ${rows.length} รายการเป็นไฟล์ CSV แล้ว (บันทึกประวัติการส่งออกแล้ว)`);
      bumpExportDone();
    } catch (err) {
      if (handleAuthError(err)) return;
      setError(describeAdminError(err, 'บันทึกประวัติการส่งออกไม่สำเร็จ จึงยังไม่ได้สร้างไฟล์ CSV กรุณาลองใหม่อีกครั้ง'));
    } finally {
      exportBusyRef.current = false;
      setExporting(false);
    }
  }

  function applyNotePreset(preset: string) {
    const approveTemplates = approveNoteTemplates(feeBaht);
    const allTemplates = [...approveTemplates, ...REJECT_NOTE_TEMPLATES];
    const current = verificationNote.trim();
    setVerifyNoteError(null);
    if (current === preset) {
      setVerificationNote('');
      setConfirmRejectSlip(false);
      return;
    }

    if (!current || allTemplates.includes(current)) {
      setVerificationNote(preset.slice(0, VERIFY_NOTE_MAX));
      return;
    }
    if (current.includes(preset)) {
      return;
    }
    const combined = `${current}; ${preset}`;
    if (combined.length > VERIFY_NOTE_MAX) {
      setVerifyNoteError(`หมายเหตุยาวเกิน ${VERIFY_NOTE_MAX} ตัวอักษร กรุณาย่อข้อความก่อนเพิ่ม`);
      return;
    }
    setVerificationNote(combined);
  }

  useEffect(() => {
    try {
      localStorage.removeItem(TOKEN_KEY); // migrate away from the old persistent token
    } catch {
      /* ignore */
    }
    const saved = tokenStore.get();
    if (saved) {
      const savedRole = resolveAdminRole(saved);
      if (savedRole !== 'admin') {
        tokenStore.clear();
        return;
      }
      setToken(saved);
      setRole(savedRole);
      refresh(saved);
    }
  }, []);

  useEffect(() => {
    if (token) tokenStore.set(token);
  }, [token]);

  /* Auto-dismiss success toast after 6s with proper timer cleanup; errors stay until dismissed. */
  useEffect(() => {
    if (!actionSuccess) return;
    const timer = window.setTimeout(() => setActionSuccess(null), 6000);
    return () => window.clearTimeout(timer);
  }, [actionSuccess]);

  /* Reset slip re-verification edit mode whenever the inspected applicant changes or closes. */
  useEffect(() => {
    setEditingSlipVerdict(false);
  }, [inspectingId]);

  /* The reject button and its confirmation replace each other: carry keyboard focus across the swap. */
  const prevConfirmReject = useRef(false);
  useEffect(() => {
    if (confirmRejectSlip) document.getElementById('slip-reject-confirm')?.focus({ preventScroll: true });
    else if (prevConfirmReject.current && inspectingId && document.activeElement === document.body) {
      document.getElementById('slip-reject-btn')?.focus({ preventScroll: true });
    }
    prevConfirmReject.current = confirmRejectSlip;
  }, [confirmRejectSlip, inspectingId]);

  /* Slips are served only to an authenticated admin, so fetch the image with the token and show
     it from an object URL (revoked when the panel closes or retries). */
  useEffect(() => {
    if (!token || !inspectingId) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    setSlipImage({ url: null, paymentId: null, error: null, loading: true });
    fetchAdminSlipInfo(token, inspectingId)
      .then(({ url, paymentId }) => {
        if (cancelled) return URL.revokeObjectURL(url);
        objectUrl = url;
        setSlipImage({ appId: inspectingId, url, paymentId, error: null, loading: false });
      })
      .catch((err) => {
        if (cancelled || handleAuthError(err)) return;
        setSlipImage({
          url: null,
          paymentId: null,
          error: describeAdminError(err, 'โหลดรูปสลิปไม่สำเร็จ'),
          loading: false,
        });
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      // Drop the revoked URL too, so reopening the panel never renders an <img> pointing at it.
      setSlipImage({ url: null, paymentId: null, error: null, loading: false });
    };
  }, [token, inspectingId, slipRetryNonce, handleAuthError]);

  /* 3-step row delete: 8s idle reset (restarted by click/keydown/input inside button or strip) + outside pointerdown reset. */
  useEffect(() => {
    if (!deleteConfirm || deletingId === deleteConfirm.appId) {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
        deleteTimerRef.current = null;
      }
      return;
    }
    const appId = deleteConfirm.appId;
    const isInside = (node: Node | null): boolean => {
      if (!node) return false;
      const btn = document.getElementById(`delete-btn-${appId}`);
      const strip = document.getElementById(`delete-strip-${appId}`);
      return Boolean(btn?.contains(node) || strip?.contains(node));
    };
    const schedule = () => {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
      }
      deleteTimerRef.current = window.setTimeout(() => {
        deleteTimerRef.current = null;
        const active = document.activeElement;
        const shouldRefocus = !active || active === document.body || isInside(active);
        resetDeleteConfirm(shouldRefocus);
      }, 8000);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (deletingRef.current === appId) return;
      const target = e.target as Node | null;
      if (isInside(target)) {
        schedule();
        return;
      }
      const active = document.activeElement;
      const strip = document.getElementById(`delete-strip-${appId}`);
      const focusWasInStrip = Boolean(active && strip?.contains(active));
      const targetIsFocusable =
        target instanceof Element &&
        Boolean(target.closest('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'));
      resetDeleteConfirm(focusWasInStrip && !targetIsFocusable);
    };
    const onActivity = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape') return;
      if (isInside(e.target as Node | null)) {
        schedule();
      }
    };

    schedule();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('click', onActivity);
    document.addEventListener('keydown', onActivity);
    document.addEventListener('input', onActivity);

    return () => {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
        deleteTimerRef.current = null;
      }
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('click', onActivity);
      document.removeEventListener('keydown', onActivity);
      document.removeEventListener('input', onActivity);
    };
  }, [deleteConfirm, deletingId, resetDeleteConfirm]);

  /* Escape closes open inline panels or confirmations (when lightbox/mutation is not active). */
  useEffect(() => {
    if (!inspectingId && !detailId && !deleteConfirm && !pendingStatus && !pendingDiscardSwitch) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxOpen) return;
        if (pendingDiscardSwitch) {
          setPendingDiscardSwitch(null);
          return;
        }
        // Edit mode: Esc goes back to the details, through the editor's unsaved-changes guard.
        if (editingId) {
          e.preventDefault();
          editCloseRef.current?.();
          return;
        }
        if (confirmRejectSlip && !verifying) {
          setConfirmRejectSlip(false);
          return;
        }
        // Delete confirmation resets on Escape only when focus is inside the delete button or strip.
        if (deleteConfirm && !deletingId) {
          const btn = document.getElementById(`delete-btn-${deleteConfirm.appId}`);
          const strip = document.getElementById(`delete-strip-${deleteConfirm.appId}`);
          const active = document.activeElement;
          if (active && (btn?.contains(active) || strip?.contains(active))) {
            e.preventDefault();
            resetDeleteConfirm(true);
            return;
          }
        }
        if (pendingStatus && !patching) {
          setPendingStatus(null);
          setStatusReason('');
          setQuotaFull(null);
          setOverCapOpen(false);
          setOverCapReason('');
          return;
        }
        if (!verifying) setInspectingId(null);
        resetDeleteConfirm(false);
        setDetailId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    inspectingId,
    detailId,
    editingId,
    deleteConfirm,
    pendingStatus,
    pendingDiscardSwitch,
    confirmRejectSlip,
    lightboxOpen,
    verifying,
    deletingId,
    patching,
    resetDeleteConfirm,
  ]);

  /* Keyboard focus should never fall to <body>: returning from closed panels or moving into the next slip. */
  useEffect(() => {
    if (focusSlipPanelAfterAdvance.current && inspectingId) {
      focusSlipPanelAfterAdvance.current = false;
      focusSlipPanel();
    }
    if (prevSlipId.current && !inspectingId) {
      // Settled slips open from the details, so their row has no slip button to return to.
      const opener =
        document.getElementById(`slip-btn-${prevSlipId.current}`) ??
        document.getElementById(`detail-btn-${prevSlipId.current}`);
      if (opener) {
        opener.focus();
      } else if (listRef.current && visible.length > 0) {
        listRef.current.focus();
      } else if (emptyStateRef.current) {
        emptyStateRef.current.focus();
      } else {
        filterGroupRef.current?.focus();
      }
    }
    if (prevDetailId.current && !detailId && !inspectingId) {
      document.getElementById(`detail-btn-${prevDetailId.current}`)?.focus();
    }
    if (prevEditId.current && !editingId) {
      document.getElementById(`edit-btn-${prevEditId.current}`)?.focus();
    }
    prevSlipId.current = inspectingId;
    prevDetailId.current = detailId;
    prevEditId.current = editingId;
  }, [inspectingId, detailId, editingId, visible.length]);

  /* After a 3-step delete reset (Escape, Cancel, timeout, non-focusable outside click), keep focus on the delete button. */
  useEffect(() => {
    if (!deleteConfirm && refocusDeleteBtnIdRef.current && !focusListAfterDelete.current) {
      const id = refocusDeleteBtnIdRef.current;
      refocusDeleteBtnIdRef.current = null;
      document.getElementById(`delete-btn-${id}`)?.focus();
    }
  }, [deleteConfirm]);

  // A saved or cancelled status confirmation unmounts its buttons: put focus back on that row's select.
  useEffect(() => {
    const id = pendingStatus?.appId ?? null;
    if (prevPendingId.current && !id && (document.activeElement === document.body || !document.activeElement)) {
      document.getElementById(`status-select-${prevPendingId.current}`)?.focus();
    }
    prevPendingId.current = id;
  }, [pendingStatus]);

  // Phones pick a status inside the details, below the confirmation strip: bring the strip into view.
  useEffect(() => {
    if (!pendingStatus || sheetEdit) return;
    document.getElementById(`status-confirm-${pendingStatus.appId}`)?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [pendingStatus, sheetEdit]);

  // Opening the over-capacity warning moves focus to its required reason field.
  useEffect(() => {
    if (overCapOpen && quotaFull) {
      document.getElementById(`overcap-reason-${quotaFull.appId}`)?.focus();
    }
  }, [overCapOpen, quotaFull]);

  // The toolbar sticks under the site nav (md and up) and the sidebar under it (xl and up). The nav
  // height is published as --admin-nav-h; the page's scroll padding follows nav + toolbar, so rows
  // and panels scrolled into view are not hidden.
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>('.site-nav');
    const bar = toolbarRef.current;
    if (!token) return;
    const md = window.matchMedia('(min-width: 768px)');
    const root = document.documentElement;
    const sync = () => {
      const navH = nav ? nav.getBoundingClientRect().height : 0;
      root.style.setProperty('--admin-nav-h', `${navH}px`);
      const barH = bar && md.matches ? bar.offsetHeight : 0;
      root.style.scrollPaddingTop = `${navH + barH + 12}px`;
    };
    sync();
    const ro = new ResizeObserver(sync);
    if (nav) ro.observe(nav);
    if (bar) ro.observe(bar);
    md.addEventListener('change', sync);
    return () => {
      ro.disconnect();
      md.removeEventListener('change', sync);
      root.style.scrollPaddingTop = '';
      root.style.removeProperty('--admin-nav-h');
    };
  }, [token]);

  useEffect(() => {
    if (!focusListAfterDelete.current) return;
    focusListAfterDelete.current = false;
    if (visible.length > 0) {
      listRef.current?.focus();
    } else {
      emptyStateRef.current?.focus();
    }
  }, [apps, visible.length]);

  const count = (s: ApplicationStatus) => apps.filter((a) => a.status === s).length;
  const pendingSlipCount = slipsLeft;
  const awaitingPayCount = apps.filter((a) => isAwaitingPayment(a)).length;
  const overduePayCount = apps.filter((a) => isPaymentOverdue(a, nowMs)).length;
  /** Same rule the server uses for the seat quota: REJECTED, REFUND_PENDING and REFUNDED released theirs. */
  const currentCount = apps.filter((a) => holdsSeat(a.status)).length;
  const activeTotal = isWithdrawnTab ? withdrawnApps.length : byTab.length;
  const activeVisibleCount = isWithdrawnTab ? visibleWithdrawn.length : visible.length;
  const countLabel = searching
    ? `พบ ${activeVisibleCount} จาก ${activeTotal} รายการ`
    : `${activeTotal} รายการ`;
  const navItems: { key: AdminView; label: string; Icon: LucideIcon; n?: number; srCount?: string; alert?: boolean }[] = [
    { key: 'overview', label: 'ภาพรวม', Icon: LayoutDashboard },
    {
      key: 'applications',
      label: 'ใบสมัครและสลิป',
      Icon: ClipboardList,
      n: pendingSlipCount,
      srCount: `สลิปรอตรวจ ${pendingSlipCount} รายการ`,
      alert: pendingSlipCount > 0,
    },
    { key: 'withdrawn', label: 'ยกเลิกเอง', Icon: UserX, n: withdrawnApps.length, srCount: `${withdrawnApps.length} รายการ` },
    { key: 'logistics', label: 'เตรียมงานค่าย', Icon: Shirt },
    {
      key: 'sponsors',
      label: 'ผู้สนับสนุน',
      Icon: HeartHandshake,
      n: sponsorInquiryCount ?? 0,
      srCount: `ผู้สนใจสนับสนุนที่ยังไม่ได้ติดต่อ ${sponsorInquiryCount ?? 0} รายการ`,
      alert: (sponsorInquiryCount ?? 0) > 0,
    },
    { key: 'settings', label: 'ตั้งค่าค่าย', Icon: Settings2 },
  ];

  /** Menu click. Hidden views stay mounted, so unsaved edits survive a switch. */
  function openView(v: AdminView, nextFilter?: FilterKey) {
    resetDeleteConfirm(false);
    applyView(v, nextFilter);
    if (window.location.hash !== `#${v}`) window.history.pushState(null, '', `#${v}`);
    setViewFocusNonce((n) => n + 1);
  }

  const inputCls = `${INPUT_BASE} rounded-xl`;
  const pillGhost = PILL_GHOST;

  const legacyTabs: { key: FilterKey; label: string; n: number }[] = LEGACY_STATUSES
    .filter((s) => count(s) > 0)
    .map((s) => ({ key: s as FilterKey, label: STATUS_LABELS[s], n: count(s) }));

  const tabs: { key: FilterKey; label: string; n: number }[] = [
    { key: 'ALL', label: 'ทั้งหมด', n: apps.length },
    { key: 'SLIP_PENDING', label: 'สลิปรอตรวจ', n: pendingSlipCount },
    { key: 'AWAITING_PAY', label: 'รอโอน / ส่งสลิป', n: awaitingPayCount },
    ...STATUSES.map((s) => ({ key: s as FilterKey, label: STATUS_LABELS[s], n: count(s) })),
    ...legacyTabs,
  ];

  /** Zero-count status tabs are noise: keep the work queues and the active filter, hide the rest. */
  const visibleTabs = tabs.filter(
    (t) => t.n > 0 || t.key === filter || t.key === 'ALL' || t.key === 'SLIP_PENDING' || t.key === 'AWAITING_PAY',
  );

  const visibleWithSlip = visible.filter((x) => hasSlip(x) && can.viewSlip);
  const approvePresets = approveNoteTemplates(feeBaht);
  const detailApp = detailId ? apps.find((x) => x.id === detailId) ?? null : null;
  const sheetEditing = Boolean(detailApp && editingId === detailApp.id && can.editProfile);

  /** Read-only applicant details plus the staff tools that act on them (deadline, follow-up, delete). */
  /** Phones: the filter controls drop in from the search row (at once from the keyboard). */
  const filterEnter = viaKeyboard.current
    ? ''
    : 'transition-[opacity,translate] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] max-md:starting:-translate-y-1.5 max-md:starting:opacity-0 motion-reduce:transition-none';

  /** Row button for a slip that waits for review; while its panel is open it closes it. */
  function renderSlipButton(a: Application, open: boolean) {
    return (
      <button
        id={`slip-btn-${a.id}`}
        type="button"
        aria-expanded={open}
        onClick={() => openSlip(a, true)}
        className={`relative inline-flex min-h-11 shrink-0 items-center rounded-full text-xs font-semibold transition-colors lg:min-h-9 ${FOCUS} ${
          !open
            ? 'px-3 py-1 hover:opacity-90'
            : 'px-2 py-1 underline underline-offset-4 hover:bg-[var(--bg-surface)] focus-visible:bg-[var(--bg-surface)]'
        }`}
        style={
          !open
            ? { backgroundColor: AMBER_TEXT, color: AMBER_ON }
            : { color: TECH }
        }
      >
        {open ? 'ซ่อนสลิป' : 'ตรวจสลิป'}
      </button>
    );
  }

  /** Status picker (and the restore shortcut): in the row on desktop, in the details on phones. Never both. */
  function renderStatusControl(a: Application) {
    const pendingChange = pendingStatus?.appId === a.id ? pendingStatus : null;
    return (
      <div className="flex flex-col items-start gap-1.5">
        <StatusSelect
          app={a}
          value={pendingChange?.to ?? a.status}
          pending={Boolean(pendingChange)}
          disabled={patching === a.id || deletingId === a.id}
          onChange={(status) => requestStatusChange(a, status)}
        />
        {a.status === 'FORFEITED' && (
          <button
            type="button"
            disabled={patching === a.id || deletingId === a.id}
            aria-pressed={pendingChange?.from === 'FORFEITED' && pendingChange?.to === 'PASSED'}
            onClick={() => requestStatusChange(a, 'PASSED')}
            className={`inline-flex min-h-9 items-center gap-1 px-1 text-xs font-semibold underline underline-offset-4 transition-colors hover:bg-[var(--bg-surface)] focus-visible:bg-[var(--bg-surface)] disabled:opacity-50 ${FOCUS}`}
            style={{ color: INK_2 }}
          >
            <RotateCcw aria-hidden="true" size={14} strokeWidth={1.5} />
            กู้สิทธิ์
          </button>
        )}
      </div>
    );
  }

  function renderDetailBody(a: Application, layout: 'inline' | 'sheet') {
    const slip = hasSlip(a);
    const deleteStep = deleteConfirm?.appId === a.id ? deleteConfirm.step : 0;
    const rawLocalVerdict = localSlipVerdicts[a.id];
    const localVerdict =
      rawLocalVerdict &&
      (!rawLocalVerdict.paymentId || !a.slipPaymentId || rawLocalVerdict.paymentId === a.slipPaymentId)
        ? rawLocalVerdict
        : undefined;
    const persistedNote =
      a.slipStatus === 'REJECTED'
        ? (a.rejectionReason?.trim() || a.adminNote?.trim() || null)
        : (a.adminNote?.trim() || null);
    const savedNote = localVerdict?.note?.trim() || persistedNote;
    const savedVerifiedAt = localVerdict?.verifiedAt || a.verifiedAt || null;
    const grid =
      layout === 'sheet' ? 'mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2' : 'mt-4 grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3';
    const full = layout === 'sheet' ? 'sm:col-span-2' : 'sm:col-span-2 lg:col-span-3';
    const label = 'text-xs font-semibold';
    const section = 'mt-6 border-t pt-6';
    return (
      <>
        {layout === 'inline' && (
          <div className="mb-5 border-b pb-4" style={{ borderColor: RULE }}>
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <a
                href={`tel:${a.phone}`}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full font-mono text-base font-semibold tabular-nums ${FOCUS}`}
                style={{ color: INK }}
              >
                <Phone aria-hidden="true" size={16} strokeWidth={1.5} style={{ color: INK_3 }} />
                {a.phone}
              </a>
              <span className="font-mono text-[13px] tabular-nums" style={{ color: INK_3 }}>
                {a.id}
              </span>
            </div>
            {can.changeStatus && <div className="-ml-2 mt-1">{renderStatusControl(a)}</div>}
          </div>
        )}
        <section>
          <SectionHeading first span="" icon={UserRound} color={TECH} title="ข้อมูลผู้สมัคร" note="สถานะ ช่องทางติดต่อ และวันที่" />
          <div className={grid}>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                การยืนยันสิทธิ์เข้าร่วมค่าย
              </p>
              <p className="mt-1 text-sm" style={{ color: INK }}>
                {a.attendanceConfirmed ? 'ยืนยันสิทธิ์แล้ว' : 'ยังไม่ยืนยันสิทธิ์'}
              </p>
            </div>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                สถานะหลักฐานการโอนเงิน
              </p>
              <p className="mt-1 text-sm" style={{ color: INK }}>
                {slipLabel(a)}
              </p>
              {(a.slipStatus === 'APPROVED' || a.slipStatus === 'REJECTED') && (savedNote || savedVerifiedAt) && (
                <p className="mt-1 break-words text-xs leading-5" style={{ color: INK_3 }}>
                  {savedNote ? `หมายเหตุ: ${savedNote}` : ''}
                  {savedNote && savedVerifiedAt ? ' · ' : ''}
                  {savedVerifiedAt ? `ตรวจเมื่อ ${formatBangkokDateTime(savedVerifiedAt)}` : ''}
                </p>
              )}
              {/* On phones a slip that waits for review already has its button in the row right above. */}
              {slip && can.viewSlip && (layout === 'sheet' || !needsSlipReview(a)) && (
                <button
                  type="button"
                  onClick={() => openSlip(a, true)}
                  className={`mt-1 inline-flex min-h-11 items-center rounded-full text-sm font-semibold underline underline-offset-4 lg:min-h-9 ${FOCUS}`}
                  style={{ color: TECH }}
                >
                  {needsSlipReview(a) ? 'ตรวจสลิป' : holdsSeat(a.status) ? 'ดู/แก้ผลสลิป' : 'ดูสลิป'}
                </button>
              )}
            </div>
            {layout === 'inline' && (
              <div>
                <p className={label} style={{ color: INK_3 }}>
                  อีเมล
                </p>
                <p className="mt-1 break-all text-sm" style={{ color: INK }}>
                  {a.email || '—'}
                </p>
              </div>
            )}
            <div>
              <p className={label} style={{ color: INK_3 }}>
                Facebook
              </p>
              <p className="mt-1 text-sm leading-7" style={{ color: INK }}>
                {a.facebookUrl || a.facebookName ? <FacebookProfileLink url={a.facebookUrl} name={a.facebookName} /> : '—'}
              </p>
            </div>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                วันที่สมัคร
              </p>
              <p className="mt-1 text-sm" style={{ color: INK }}>
                {formatBangkokDateTime(a.createdAt)}
              </p>
            </div>
            {a.updatedAt && (
              <div>
                <p className={label} style={{ color: INK_3 }}>
                  อัปเดตล่าสุด
                </p>
                <p className="mt-1 text-sm" style={{ color: INK }}>
                  {formatBangkokDateTime(a.updatedAt)}
                </p>
              </div>
            )}
          </div>
        </section>

        <section className={section} style={{ borderColor: RULE }}>
          <SectionHeading first span="" icon={Users} color={SUCCESS} title="ผู้ปกครอง" />
          <div className={grid}>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                ชื่อ (ความสัมพันธ์)
              </p>
              <p className="mt-1 break-words text-sm" style={{ color: INK }}>
                {a.parentName || '—'}
                {a.parentRelation ? ` (${a.parentRelation})` : ''}
              </p>
            </div>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                เบอร์ติดต่อ
              </p>
              {a.parentPhone ? (
                <a
                  href={`tel:${a.parentPhone}`}
                  className={`mt-1 inline-block font-mono text-sm tabular-nums hover:underline ${FOCUS}`}
                  style={{ color: INK }}
                >
                  {a.parentPhone}
                </a>
              ) : (
                <p className="mt-1 text-sm" style={{ color: INK }}>
                  —
                </p>
              )}
            </div>
          </div>
        </section>

        <section className={section} style={{ borderColor: RULE }}>
          <SectionHeading first span="" icon={GraduationCap} color={AMBER_TEXT} title="การศึกษาและการสมัคร" />
          <div className={grid}>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                โรงเรียน
              </p>
              <p className="mt-1 break-words text-sm" style={{ color: INK }}>
                {a.school || '—'}
              </p>
            </div>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                จังหวัด · ระดับชั้น · ไซส์เสื้อ
              </p>
              <p className="mt-1 text-sm" style={{ color: INK }}>
                {[a.province, a.grade, a.shirtSize ? `เสื้อ ${a.shirtSize}` : ''].filter(Boolean).join(' · ') || '—'}
              </p>
            </div>
            <div className={full}>
              <p className={label} style={{ color: INK_3 }}>
                เหตุผลการสมัคร / แรงบันดาลใจ
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-7" style={{ color: INK_2 }}>
                {a.motivation?.trim() ? a.motivation : '— ไม่ได้ระบุ —'}
              </p>
            </div>
          </div>
        </section>

        <section className={section} style={{ borderColor: RULE }}>
          <SectionHeading first span="" icon={HeartPulse} color={DANGER} title="สุขภาพ" note="ข้อมูลอ่อนไหว เห็นเฉพาะพี่ค่าย" />
          <div className={grid}>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                การแพ้อาหาร
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-7" style={{ color: INK }}>
                {a.allergies?.trim() ? a.allergies : '— ไม่มี / ไม่ได้ระบุ —'}
              </p>
            </div>
            <div>
              <p className={label} style={{ color: INK_3 }}>
                โรคประจำตัว
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-7" style={{ color: INK }}>
                {a.medicalConditions?.trim() ? a.medicalConditions : '— ไม่มี / ไม่ได้ระบุ —'}
              </p>
            </div>
          </div>
        </section>

        <section className={section} style={{ borderColor: RULE }}>
          <SectionHeading first span="" icon={Megaphone} color={TECH} title="รู้จักค่ายจาก" />
          <p className="mt-3 break-words text-sm leading-7" style={{ color: INK }}>
            {formatReferralLabels(a.referralSources, a.referralOther)}
          </p>
        </section>

        {can.changeStatus && token && canExtendPaymentDeadline(a) && (
          <AdminPaymentDeadline
            key={a.id}
            app={a}
            token={token}
            nowMs={nowMs}
            onSaved={onPaymentDeadlineSaved}
            onAuthError={handleAuthError}
          />
        )}
        {can.changeStatus && token && (
          <AdminFollowUp
            key={`follow-up-${a.id}`}
            app={a}
            token={token}
            onSaved={onFollowUpSaved}
            onAuthError={handleAuthError}
          />
        )}
        {layout === 'inline' && (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {can.editProfile && token && (
              <button
                id={`edit-btn-${a.id}`}
                type="button"
                onClick={() => enterEdit(a)}
                className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-6 py-2 text-sm font-semibold transition-opacity hover:opacity-90 ${FOCUS}`}
                style={{ backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }}
              >
                <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
                แก้ไขข้อมูล
              </button>
            )}
            <button
              type="button"
              onClick={() => closeApplicantView()}
              className={`inline-flex min-h-11 items-center justify-center rounded-full border px-6 py-2 text-sm font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
              style={{ borderColor: RULE, color: INK }}
            >
              ปิด
            </button>
          </div>
        )}
        {can.deleteApplication && (
          <div className="mt-6 border-t pt-4" style={{ borderColor: RULE }}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm leading-7" style={{ color: INK_2 }}>
                ลบใบสมัครถาวร คืนที่นั่งและเบอร์/อีเมลให้สมัครใหม่ได้
              </p>
              <button
                id={`delete-btn-${a.id}`}
                type="button"
                disabled={deletingId === a.id}
                aria-busy={deletingId === a.id || undefined}
                aria-expanded={deleteStep > 0}
                aria-controls={deleteStep > 0 ? `delete-strip-${a.id}` : undefined}
                aria-label={
                  deleteStep === 0 && deletingId !== a.id
                    ? `ลบใบสมัคร ${a.id} (${a.fullName})`
                    : undefined
                }
                onClick={() => onDeleteButtonClick(a)}
                className={`max-w-full text-left ${PILL_DANGER}`}
                style={{
                  borderColor: DANGER,
                  color: DANGER,
                  backgroundColor:
                    deleteStep > 0
                      ? 'color-mix(in srgb, var(--color-danger) 10%, transparent)'
                      : undefined,
                }}
              >
                <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0 break-words">
                  {deletingId === a.id
                    ? 'กำลังลบ…'
                    : deleteStep === 1
                      ? 'ยืนยันลบ? (1/3)'
                      : deleteStep === 2
                        ? 'แน่ใจหรือไม่? (2/3)'
                        : deleteStep === 3
                          ? `ลบ ${a.fullName} ถาวร (3/3)`
                          : 'ลบ'}
                </span>
              </button>
            </div>
            {deleteStep > 0 && (
              <div
                id={`delete-strip-${a.id}`}
                role="region"
                aria-label={`ยืนยันการลบ ${a.id}`}
                className="mt-4 border-t pt-4"
                style={{ borderColor: DANGER }}
              >
                <p aria-live="polite" className="text-sm font-semibold leading-7" style={{ color: DANGER }}>
                  ขั้นตอน <span className="font-mono tabular-nums">{deleteStep}/3</span> · ลบใบสมัคร{' '}
                  <span className="font-mono tabular-nums">{a.id}</span> ({a.fullName})
                </p>
                <p className="mt-0.5 text-sm leading-7" style={{ color: INK_2 }}>
                  การลบจะคืนที่นั่งและปล่อยเบอร์โทรและอีเมลให้สมัครใหม่ได้
                  {(slip || a.status === 'CONFIRMED') &&
                    ' — หมายเหตุ: ใบสมัครนี้มีข้อมูลสลิป/การยืนยันสิทธิ์ หากจ่ายเงินแล้วให้ใช้สถานะ “รอคืนเงิน” แทนเพื่อไม่ให้หายจากบัญชี'}
                </p>
                <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <label htmlFor={`delete-reason-${a.id}`} className="sr-only">
                    เหตุผลการลบ (ไม่บังคับ)
                  </label>
                  <input
                    id={`delete-reason-${a.id}`}
                    type="text"
                    maxLength={500}
                    disabled={deletingId === a.id}
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    placeholder="เหตุผลการลบ (ไม่บังคับ เช่น ข้อมูลซ้ำ/ผู้สมัครขอยกเลิก)"
                    className={`${inputCls} sm:max-w-sm`}
                    style={{ borderColor: INPUT_BORDER, color: INK }}
                  />
                  <button
                    type="button"
                    disabled={deletingId === a.id}
                    onClick={() => resetDeleteConfirm(true)}
                    className={`inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2 text-sm underline underline-offset-4 disabled:opacity-50 ${FOCUS}`}
                    style={{ color: INK_2 }}
                  >
                    ยกเลิก
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
    <div
      className={`mx-auto w-full max-w-[96rem] select-text px-4 pb-28 selection:bg-[color-mix(in_srgb,var(--color-tech)_25%,transparent)] sm:px-8 ${token ? 'pt-3 sm:pt-5' : 'pt-12 sm:pt-20'}`}
    >
      {/* ── Masthead ─────────────────────────────────────────── */}
      {token ? (
        // A work screen: the title is for assistive tech only; refresh/log-out live with the view menu.
        <h1 className="sr-only">ระบบพี่ค่าย</h1>
      ) : (
        <header>
          <h1 className="text-balance text-[2rem] font-bold leading-[1.22] sm:text-[3.25rem]" style={{ color: INK }}>
            สำหรับพี่ค่าย
          </h1>
          <p className="mt-4 max-w-[46ch] text-base leading-[1.75]" style={{ color: INK_2 }}>
            เข้าสู่ระบบเพื่อตรวจรายชื่อใบสมัคร เปลี่ยนสถานะ และอนุมัติหลักฐานการชำระเงิน
          </p>
        </header>
      )}

      {/* ── Login-screen inline notice (visible immediately above login form on expiry or wrong credentials) ── */}
      {!token && error && (
        <div
          role="alert"
          className="mt-8 flex items-start justify-between gap-4 rounded-xl border px-4 py-3.5"
          style={{
            backgroundColor: sessionExpired ? SURFACE_SUBTLE : DANGER,
            borderColor: sessionExpired ? WARNING : DANGER,
            color: sessionExpired ? INK : 'var(--bg-canvas)',
          }}
        >
          <p className="flex items-start gap-2.5 text-sm font-semibold leading-7">
            <TriangleAlert
              aria-hidden="true"
              size={18}
              strokeWidth={1.75}
              className="mt-1 shrink-0"
              style={sessionExpired ? { color: WARNING } : undefined}
            />
            <span>{error}</span>
          </p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setSessionExpired(false);
            }}
            className="-my-2 -mr-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-3 text-sm font-semibold underline underline-offset-4 outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-current"
          >
            ปิด
          </button>
        </div>
      )}

      {/* ── Floating toast feedback bar when logged in (visible anywhere on page without scrolling up) ── */}
      {token && (
        <div
          // While a slip is open its action bar owns the bottom edge, so messages move under the nav.
          className={`pointer-events-none fixed inset-x-4 z-50 flex flex-col items-end gap-2 sm:left-auto sm:right-6 sm:w-full sm:max-w-lg ${
            inspectingId ? 'top-[calc(var(--admin-nav-h,0px)+12px)]' : 'bottom-4'
          }`}
          aria-live="polite"
        >
          <AnimatePresence initial={false}>
            {error && (
              <motion.div
                key="toast-error"
                role="alert"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0, transition: EXPAND }}
                exit={{ opacity: 0, y: 6, transition: FADE_EXIT }}
                className="pointer-events-auto flex w-full items-start justify-between gap-4 rounded-xl border px-4 py-3.5 [box-shadow:var(--shadow-float)]"
                style={{ backgroundColor: DANGER, borderColor: DANGER, color: 'var(--bg-canvas)' }}
              >
                <p className="flex items-start gap-2.5 text-sm font-semibold leading-6">
                  <TriangleAlert aria-hidden="true" size={18} strokeWidth={1.75} className="mt-0.5 shrink-0" />
                  <span>{error}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="-my-2 -mr-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-3 text-sm font-semibold underline underline-offset-4 outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-current motion-reduce:transition-none"
                >
                  ปิด
                </button>
              </motion.div>
            )}

            {actionSuccess && (
              <motion.div
                key="toast-success"
                role="status"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0, transition: EXPAND }}
                exit={{ opacity: 0, y: 6, transition: FADE_EXIT }}
                className="pointer-events-auto flex w-full items-start justify-between gap-4 rounded-xl border px-4 py-3.5 [box-shadow:var(--shadow-float)]"
                style={{ backgroundColor: SUCCESS, borderColor: SUCCESS, color: 'var(--color-on-success)' }}
              >
                <p className="flex items-start gap-2.5 text-sm font-semibold leading-6">
                  <CircleCheck aria-hidden="true" size={18} strokeWidth={1.75} className="mt-0.5 shrink-0" />
                  <span>{actionSuccess}</span>
                </p>
                <button
                  type="button"
                  onClick={() => setActionSuccess(null)}
                  className="-my-2 -mr-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-3 text-sm font-semibold underline underline-offset-4 outline-none transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-current motion-reduce:transition-none"
                >
                  ปิด
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {/* ── Unsaved profile edit guard dialog when switching rows / logging out / refreshing ── */}
      {token && pendingDiscardSwitch && (
        <div
          role="alertdialog"
          aria-label="ยืนยันการทิ้งการแก้ไขข้อมูลผู้สมัคร"
          className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-lg rounded-xl border p-4 [box-shadow:var(--shadow-float)]"
          style={{ backgroundColor: BG_CARD, borderColor: WARNING }}
        >
          <p className="flex items-start gap-2 text-sm font-semibold leading-6" style={{ color: INK }}>
            <TriangleAlert aria-hidden="true" size={18} strokeWidth={1.75} className="mt-0.5 shrink-0" style={{ color: WARNING }} />
            <span>
              คุณมีการแก้ไขข้อมูลของ {editingId} ที่ยังไม่บันทึก หาก{pendingDiscardSwitch.label} การแก้ไขจะถูกยกเลิก
            </span>
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const act = pendingDiscardSwitch.run;
                setPendingDiscardSwitch(null);
                setEditingDirty(false);
                act();
              }}
              className={`inline-flex min-h-11 items-center justify-center rounded-full border px-4 py-2 text-sm font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
              style={{ borderColor: DANGER, color: DANGER }}
            >
              ทิ้งการแก้ไขและดำเนินการต่อ
            </button>
            <button
              type="button"
              onClick={() => {
                const targetId = editingId;
                setPendingDiscardSwitch(null);
                if (targetId) {
                  document.getElementById(`profile-editor-${targetId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
              }}
              className={pillGhost}
              style={{ borderColor: RULE, color: INK }}
            >
              กลับไปแก้ไขต่อ
            </button>
          </div>
        </div>
      )}

      {!token ? (
        /* ── Login: a single quiet column ─────────────────────── */
        <section className="mt-12 max-w-sm">
          <form onSubmit={onLogin} aria-busy={busy}>
            <div>
              <label className="mb-2 block text-sm font-semibold" style={{ color: INK }} htmlFor="admin-user">
                ชื่อผู้ใช้
              </label>
              <input
                id="admin-user"
                className={inputCls}
                style={{ borderColor: INPUT_BORDER, color: INK }}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </div>
            <div className="mt-6">
              <label className="mb-2 block text-sm font-semibold" style={{ color: INK }} htmlFor="admin-pass">
                รหัสผ่าน
              </label>
              <div className="relative">
                <input
                  ref={passwordRef}
                  id="admin-pass"
                  className={`${inputCls} pr-12`}
                  style={{ borderColor: INPUT_BORDER, color: INK }}
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  aria-pressed={showPassword}
                  className={`absolute right-1 top-1/2 inline-flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
                  style={{ color: INK_2 }}
                >
                  {showPassword ? (
                    <EyeOff aria-hidden="true" size={18} strokeWidth={1.5} />
                  ) : (
                    <Eye aria-hidden="true" size={18} strokeWidth={1.5} />
                  )}
                </button>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className={`mt-10 min-h-11 w-full rounded-full px-5 py-3.5 text-base font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 ${FOCUS}`}
              style={{ backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }}
            >
              {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
            </button>
          </form>

          <p className="mt-10 border-t pt-4 text-sm leading-[1.75]" style={{ borderColor: RULE, color: INK_3 }}>
            เซสชันอยู่ได้ไม่เกิน 8 ชั่วโมงและสิ้นสุดเมื่อปิดแท็บ ทุกการเปลี่ยนสถานะและการเปิดดูสลิปถูกบันทึกพร้อมบัญชีผู้ใช้และ IP
          </p>
        </section>
      ) : (
        <>
          <div className="mt-3 xl:mt-4 xl:grid xl:grid-cols-[auto_minmax(0,1fr)] xl:items-start xl:gap-8">
            {/* ── View menu: Aceternity floating dock (< xl) and collapsible sidebar (xl and up) ── */}
            <AdminSideMenu
              items={navItems}
              active={view}
              onSelect={(k) => openView(k)}
              onRefresh={() => guardProfileEditSwitch('รีเฟรชรายการ', () => void refresh(token, true))}
              onLogout={logout}
              busy={busy}
            />

            <div className="mt-3 min-w-0 xl:mt-0">
              {view === 'overview' && (
                <div data-view="overview">
                  <AdminOverview
                    apps={apps}
                    withdrawnCount={withdrawnApps.length}
                    maxCapacity={maxCapacity}
                    campFee={feeBaht}
                    pendingSlipCount={pendingSlipCount}
                    awaitingPayCount={awaitingPayCount}
                    overduePayCount={overduePayCount}
                    loading={busy && apps.length === 0}
                    onOpenQueue={(f) => openView('applications', f)}
                  />
                </div>
              )}

              {view === 'logistics' && (
                <div data-view="logistics">
                  <AdminLogistics apps={apps} />
                </div>
              )}

              {/* Settings and sponsors stay mounted while hidden: the fee/quota callback keeps feeding the
                  other views, and unsaved edits survive a menu switch. */}
              <div data-view="settings" hidden={view !== 'settings'}>
                <ViewHeading title="ตั้งค่าค่าย" sub="กำหนดการรับสมัคร โควตาที่นั่ง ค่าสมัคร และการปิดรับฉุกเฉิน ทุกการบันทึกถูกเก็บใน audit" />
                <div className={PANEL}>
                  <AdminSettingsPanel
                    token={token}
                    canEdit={can.editSettings}
                    currentCount={currentCount}
                    refreshSignal={settingsRefreshKey}
                    onAuthError={handleAuthError}
                    onSettings={(s: AdminSettings) => {
                      setFeeBaht(Number(s.campFee));
                      setMaxCapacity(Number.isFinite(Number(s.maxCapacity)) ? Number(s.maxCapacity) : null);
                    }}
                  />
                </div>
              </div>

              <div data-view="sponsors" hidden={view !== 'sponsors'}>
                <ViewHeading
                  title="ผู้สนับสนุน"
                  sub="ผู้แจ้งความประสงค์จาก /sponsor รายการบริจาคและฟอร์มของคณะ ผู้สนับสนุนบนหน้าแรก และอีเมลแจ้งเตือน"
                />
                <div className={PANEL}>
                  <AdminSponsorHub
                    token={token}
                    canEdit={can.editSettings}
                    onAuthError={handleAuthError}
                    onUnhandledCount={setSponsorInquiryCount}
                    visible={view === 'sponsors'}
                  />
                </div>
              </div>

          {/* ── Ledger (applications + withdrawn views) ─────────── */}
          <div
            className="@container/ledger"
            data-view={isWithdrawnTab ? 'withdrawn' : 'applications'}
            hidden={view !== 'applications' && view !== 'withdrawn'}
          >
          <ViewHeading
            title={isWithdrawnTab ? 'ผู้สมัครที่ยกเลิกเอง' : 'ใบสมัครและสลิป'}
            sub={
              isWithdrawnTab
                ? 'รายชื่อที่ยกเลิกใบสมัครด้วยตนเอง (อ่านอย่างเดียว ลบถาวรได้ทีละรายการ)'
                : 'ตรวจสลิป เปลี่ยนสถานะ แก้ไขข้อมูล และส่งออก CSV'
            }
          />
          <section aria-busy={isWithdrawnTab ? withdrawnLoading : busy}>
            {/* Queue chips, search and the column header stay in reach while scrolling the list (md and up). */}
            <div
              ref={toolbarRef}
              className="z-20 md:sticky"
              style={{ top: 'var(--admin-nav-h, 0px)', backgroundColor: BG_CANVAS }}
            >
              <AdminFilterTabs
                tabs={visibleTabs}
                active={filter}
                onSelect={(k) => {
                  resetDeleteConfirm(false);
                  setFilter(k);
                }}
                slipKey="SLIP_PENDING"
                awaitKey="AWAITING_PAY"
                overduePayCount={overduePayCount}
                hidden={isWithdrawnTab || view !== 'applications'}
                groupRef={filterGroupRef}
              />

              {/* Search, sort, count and export */}
              <div className="flex flex-col gap-2 py-3 md:gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex w-full flex-wrap items-center gap-2 md:flex-nowrap md:gap-3 lg:flex-1">
                  <VanishSearchInput
                    id="applicant-search"
                    label={isWithdrawnTab ? 'ค้นหาผู้สมัครที่ยกเลิกเอง' : 'ค้นหาผู้สมัคร'}
                    value={query}
                    onChange={setQuery}
                    placeholders={isWithdrawnTab ? WITHDRAWN_SEARCH_HINTS : SEARCH_HINTS}
                    className="min-w-0 flex-1 basis-40 md:max-w-md"
                    inputClassName={`${INPUT_BASE} min-h-11 rounded-full py-2 pl-10`}
                    style={{ borderColor: INPUT_BORDER, color: INK }}
                  />

                  {!isWithdrawnTab && (
                    <button
                      type="button"
                      aria-expanded={filtersOpen}
                      onClick={() => setFiltersOpen((v) => !v)}
                      className={`inline-flex min-h-11 max-w-[45%] shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold md:hidden ${FOCUS}`}
                      style={
                        filter === 'ALL'
                          ? { borderColor: INPUT_BORDER, color: INK }
                          : { borderColor: BTN_DARK, backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }
                      }
                    >
                      <SlidersHorizontal aria-hidden="true" size={16} strokeWidth={1.5} className="shrink-0" />
                      <span className="sr-only">ตัวกรองและการเรียง: </span>
                      <span className="truncate">{filter === 'ALL' ? 'กรอง' : visibleTabs.find((t) => t.key === filter)?.label}</span>
                    </button>
                  )}

                  {!isWithdrawnTab && (
                    <div className={`relative w-full md:hidden ${filtersOpen ? filterEnter : 'hidden'}`}>
                <label htmlFor="status-filter-select" className="sr-only">
                  กรองตามสถานะ
                </label>
                <select
                  id="status-filter-select"
                  value={filter}
                  onChange={(e) => {
                    resetDeleteConfirm(false);
                    setFilter(e.target.value as FilterKey);
                  }}
                  className={`min-h-11 w-full cursor-pointer appearance-none rounded-full border bg-[var(--bg-card)] py-2 pl-4 pr-10 text-sm font-semibold ${FOCUS}`}
                  style={{ borderColor: INPUT_BORDER, color: INK, colorScheme: 'inherit' }}
                >
                  {visibleTabs.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.label} ({t.n}){t.key === 'AWAITING_PAY' && overduePayCount > 0 ? ` · เกินกำหนด ${overduePayCount}` : ''}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  strokeWidth={1.5}
                  size={16}
                  className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
                  style={{ color: INK_3 }}
                />
                    </div>
                  )}

                  {!isWithdrawnTab && (
                    <div className={`relative w-full md:block md:w-auto md:min-w-[14.5rem] ${filtersOpen ? filterEnter : 'hidden'}`}>
                      <label htmlFor="applicant-sort" className="sr-only">
                        เรียงลำดับรายการ
                      </label>
                      <select
                        id="applicant-sort"
                        value={sortBy}
                        onChange={(e) => {
                          setColumnSort(null);
                          setSortBy(e.target.value as SortKey);
                        }}
                        className={`min-h-11 w-full cursor-pointer appearance-none rounded-full border bg-[var(--bg-card)] py-2 pl-4 pr-10 text-sm font-medium ${FOCUS}`}
                        style={{ borderColor: INPUT_BORDER, color: INK, colorScheme: 'inherit' }}
                      >
                        <option value="newest">เรียง: สมัครล่าสุดก่อน</option>
                        <option value="slip_queue">เรียง: ส่งสลิปก่อน–หลัง / คิวตรวจ</option>
                        <option value="updated_desc">เรียง: อัปเดตล่าสุดก่อน</option>
                      </select>
                      <ChevronDown
                        aria-hidden="true"
                        strokeWidth={1.5}
                        size={16}
                        className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2"
                        style={{ color: INK_3 }}
                      />
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start">
                  <p role="status" aria-live="polite" className="text-sm tabular-nums" style={{ color: INK_2 }}>
                    {countLabel}
                  </p>
                  {!isWithdrawnTab && can.exportCsv && (
                    <StatefulButton
                      onClick={() => void exportCsv()}
                      disabled={visible.length === 0}
                      busy={exporting}
                      busyLabel="กำลังส่งออก…"
                      doneSignal={exportDone}
                      doneLabel="ส่งออกแล้ว"
                      icon={<Download aria-hidden="true" strokeWidth={1.5} size={16} />}
                      className={`${pillGhost} ${filtersOpen ? '' : 'max-md:hidden'}`}
                      style={{ borderColor: RULE, color: INK }}
                    >
                      ส่งออก CSV
                    </StatefulButton>
                  )}
                </div>
              </div>

              {!isWithdrawnTab && visible.length > 0 && (
                <div role="table" aria-label="หัวตารางใบสมัคร" className="hidden border-b lg:block" style={{ borderColor: RULE }}>
                  <div
                    role="row"
                    className={`px-5 py-2 text-xs lg:grid lg:items-center lg:gap-3 xl:gap-4 ${ROW_GRID}`}
                    style={{ color: INK_3 }}
                  >
                    {LEDGER_HEADERS.map((col) => {
                      const key = col.key;
                      const active = key !== null && columnSort?.key === key;
                      const dir: SortDir = columnSort?.dir ?? 'asc';
                      if (key === null) {
                        return (
                          <div key={col.label} role="columnheader" className={col.className}>
                            {col.label}
                          </div>
                        );
                      }
                      return (
                        <div
                          key={col.label}
                          role="columnheader"
                          aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                          className={col.className}
                        >
                          <button
                            type="button"
                            onClick={() => setColumnSort((current) => cycleColumnSort(current, key))}
                            aria-label={`เรียงตาม${col.label}${active ? (dir === 'asc' ? ' จากน้อยไปมาก' : ' จากมากไปน้อย') : ''}`}
                            className={`group -ml-1 inline-flex min-h-8 items-center gap-1 rounded-xl px-1 py-1 text-xs transition-colors motion-reduce:transition-none hover:text-[var(--color-ink)] ${FOCUS}`}
                            style={{ color: active ? INK : INK_3 }}
                          >
                            <span>{col.label}</span>
                            <SortIcon active={active} dir={dir} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {isWithdrawnTab && !withdrawnError && visibleWithdrawn.length > 0 && (
                <div
                  aria-hidden="true"
                  className={`hidden border-b px-5 py-2 text-xs whitespace-nowrap lg:grid lg:items-center lg:gap-3 xl:gap-4 ${WITHDRAWN_GRID}`}
                  style={{ borderColor: RULE, color: INK_3 }}
                >
                  <span>รหัส</span>
                  <span>ผู้สมัคร</span>
                  <span>โรงเรียน</span>
                  <span>สถานะก่อนยกเลิก</span>
                  <span className="whitespace-nowrap">สมัคร → ยกเลิก</span>
                  <span>เหตุผล</span>
                  <span className="sr-only">จัดการ</span>
                </div>
              )}
            </div>

            {/* Applications */}
            {!isWithdrawnTab && visible.length > 0 && (
              <ul ref={listRef} tabIndex={-1} className={FOCUS}>
                  {visible.map((a, rowIndex) => {
                    const slip = hasSlip(a);
                    const open = inspectingId === a.id;
                    const detailOpen = detailId === a.id;
                    const editing = editingId === a.id;
                    const pendingChange = pendingStatus?.appId === a.id ? pendingStatus : null;
                    const risky = pendingChange ? isRiskyTransition(pendingChange.from, pendingChange.to) : false;
                    // Only FORFEITED → PASSED reopens a payment window; → CONFIRMED gets the skip-slip-review warning instead.
                    const restoringForfeited = pendingChange
                      ? pendingChange.from === 'FORFEITED' && pendingChange.to === 'PASSED'
                      : false;
                    // The seat-retaking change on this row just failed with QUOTA_FULL: offer the audited over-capacity restore.
                    const overCapOffered = Boolean(
                      can.changeStatus &&
                        pendingChange &&
                        quotaFull &&
                        quotaFull.appId === a.id &&
                        quotaFull.from === pendingChange.from &&
                        quotaFull.to === pendingChange.to &&
                        a.status === quotaFull.from,
                    );
                    const overCapShown = overCapOffered && overCapOpen;
                    const deleteStep = deleteConfirm?.appId === a.id ? deleteConfirm.step : 0;
                    // REJECTED / REFUND_PENDING / REFUNDED: the slip stays viewable but cannot be settled.
                    const slipLocked = !holdsSeat(a.status);
                    const slipPending = (a.slipStatus ?? 'PENDING') === 'PENDING';
                    const slipIdx = visibleWithSlip.findIndex((x) => x.id === a.id);
                    const prevSlipApp = slipIdx > 0 ? visibleWithSlip[slipIdx - 1] : null;
                    const nextSlipApp =
                      slipIdx >= 0 && slipIdx < visibleWithSlip.length - 1 ? visibleWithSlip[slipIdx + 1] : null;
                    const nextPendingInView = findNextPendingSlip(a.id, visible);
                    const nextPendingGlobal = nextPendingInView ? null : findNextPendingSlip(a.id, sorted);
                    const rawLocalVerdict = localSlipVerdicts[a.id];
                    const localVerdict =
                      rawLocalVerdict &&
                      (!rawLocalVerdict.paymentId || !a.slipPaymentId || rawLocalVerdict.paymentId === a.slipPaymentId)
                        ? rawLocalVerdict
                        : undefined;
                    const persistedNote =
                      a.slipStatus === 'REJECTED'
                        ? (a.rejectionReason?.trim() || a.adminNote?.trim() || null)
                        : (a.adminNote?.trim() || null);
                    const savedNote = localVerdict?.note?.trim() || persistedNote;
                    const savedVerifiedAt = localVerdict?.verifiedAt || a.verifiedAt || null;
                    const allergyText = a.allergies?.trim();
                    const medicalText = a.medicalConditions?.trim();
                    const showAllergy = Boolean(allergyText) && isMeaningfulNote(allergyText);
                    const showMedical = Boolean(medicalText) && isMeaningfulNote(medicalText);
                    const showExtended = canExtendPaymentDeadline(a) && hasActivePaymentExtension(a.paymentExtendedUntil, nowMs);
                    const followUp = a.followUp ?? null;
                    // The follow-up chip is shown for every row (admins only), so "รอติดต่อ" marks
                    // the applicants nobody has worked yet.
                    const showFollowUp = can.changeStatus;
                    const followUpTitle = followUp?.note.trim() ? followUp.note.trim().split('\n')[0] : undefined;
                    // Any panel open under the row lifts it out of the ledger as a raised card.
                    // On desktop the editor opens in the side sheet, so editing alone doesn't lift the row.
                    const rowExpanded = Boolean(pendingChange) || (detailOpen && !sheetEdit) || (open && can.viewSlip);
                    const statusColor = statusTone(a.status);
                    const due = paymentDue(a, nowMs);

                    return (
                      <motion.li
                        key={a.id}
                        // Re-sorting or filtering slides rows to their new place; a row that joins the
                        // list rises in, staggered a little on first load. Opacity/transform only.
                        layout="position"
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          layout: SIZE_SPRING,
                          default: { duration: 0.28, ease: EASE_OUT, delay: Math.min(rowIndex, 10) * 0.03 },
                        }}
                        className={`border-b transition-[margin,border-radius,box-shadow,background-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] last:border-b-0 motion-reduce:transition-none ${
                          rowExpanded
                            ? 'relative z-[1] mx-1.5 my-2 rounded-[24px] border-b-0 bg-[var(--bg-card)] [box-shadow:var(--shadow-float)] sm:mx-2'
                            : 'hover:bg-[var(--bg-surface)]'
                        }`}
                        style={{ borderColor: RULE }}
                      >
                        {!sheetEdit && (
                          <div className="relative flex items-center gap-3 rounded-[24px] px-4 py-3 transition-colors duration-150 has-[[id^=detail-btn]:active]:bg-[var(--color-btn-ghost-hover)] motion-reduce:transition-none">
                            <NameAvatar prefix={a.prefix} fullName={a.fullName} />
                            <div className="min-w-0 flex-1">
                              {/* The name is the button; its ::after stretches the tap area over the whole row. It must not take the
                                  global press scale: a scaled button contains its ::after, and the tap area shrinks mid-press. */}
                              <button
                                id={`detail-btn-${a.id}`}
                                type="button"
                                aria-expanded={detailOpen}
                                onClick={() => toggleDetail(a)}
                                className="block max-w-full cursor-pointer truncate [scale:none]! text-left text-sm font-semibold leading-6 outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-[var(--color-tech)]"
                                style={{ color: INK }}
                              >
                                <span className="sr-only">{detailOpen ? 'ซ่อนรายละเอียด ' : 'รายละเอียด '}</span>
                                {a.prefix}
                                {a.fullName}
                                {a.nickname ? (
                                  <span className="font-normal" style={{ color: INK_3 }}>
                                    {' '}
                                    ({a.nickname})
                                  </span>
                                ) : null}
                              </button>
                              <p className="flex flex-wrap items-center gap-x-2 text-xs leading-5">
                                <span className="inline-flex items-center gap-1.5" style={{ color: statusColor.color }}>
                                  <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: statusColor.dot }} />
                                  {STATUS_LABELS[a.status]}
                                </span>
                                {due && (
                                  <span className="font-semibold" style={{ color: due.color }} title={due.title}>
                                    {slip ? 'สลิปไม่ผ่าน · ' : ''}
                                    {due.text}
                                  </span>
                                )}
                              </p>
                              {(showFollowUp || showAllergy || showMedical || showExtended) && (
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5">
                                  {showFollowUp && (
                                    <ContactStatusPill contacted={followUp?.contactStatus === 'CONTACTED'} title={followUpTitle} />
                                  )}
                                  {showFollowUp && followUp?.forfeitDecision === 'AGREED' && <MetaNote dot={AMBER_TEXT}>สละสิทธิ์</MetaNote>}
                                  {showAllergy && <MetaNote dot={WARNING}>แพ้อาหาร</MetaNote>}
                                  {showMedical && <MetaNote dot={TECH}>โรคประจำตัว</MetaNote>}
                                  {showExtended && <MetaNote dot={INK_3}>ขยายเวลา</MetaNote>}
                                </div>
                              )}
                            </div>
                            {(needsSlipReview(a) || open) && can.viewSlip ? (
                              renderSlipButton(a, open)
                            ) : (
                              <ChevronDown
                                aria-hidden="true"
                                size={16}
                                strokeWidth={1.5}
                                className={`shrink-0 transition-transform duration-200 motion-reduce:transition-none ${detailOpen ? 'rotate-180' : ''}`}
                                style={{ color: INK_3 }}
                              />
                            )}
                          </div>
                        )}
                        {sheetEdit && (
                        <div className={`flex flex-col gap-3 px-5 py-3.5 lg:grid lg:items-start lg:gap-3 lg:py-[14px] xl:gap-4 ${ROW_GRID}`}>
                          {/* Col 1: ID + createdAt */}
                          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 lg:block">
                            <p className="max-w-full truncate font-mono text-[13px] leading-5 tabular-nums" style={{ color: INK_2 }}>
                              {a.id}
                            </p>
                            <p className="text-xs leading-5 lg:mt-1" style={{ color: INK_3 }}>
                              {formatBangkokDateTime(a.createdAt)}
                            </p>
                          </div>

                          {/* Col 2: Name, phone, health flags (email and parent contact live in the details) */}
                          <div className="flex min-w-0 items-start gap-2.5">
                            <span className="mt-px">
                              <NameAvatar prefix={a.prefix} fullName={a.fullName} />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p
                                className="min-w-0 truncate text-sm font-semibold leading-6"
                                style={{ color: INK }}
                                title={`${a.prefix ?? ''}${a.fullName}${a.nickname ? ` (${a.nickname})` : ''}`}
                              >
                                {a.prefix}
                                {a.fullName}
                                {a.nickname ? (
                                  <span className="font-normal" style={{ color: INK_3 }}>
                                    {' '}
                                    ({a.nickname})
                                  </span>
                                ) : null}
                              </p>
                              <p className="mt-0.5 font-mono text-xs leading-5 tabular-nums" style={{ color: INK_2 }}>
                                {a.phone}
                              </p>
                            {(showFollowUp || showAllergy || showMedical || showExtended) && (
                              <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                                {showFollowUp && (
                                  <ContactStatusPill
                                    contacted={followUp?.contactStatus === 'CONTACTED'}
                                    title={followUpTitle}
                                  />
                                )}
                                {showFollowUp && followUp?.forfeitDecision === 'AGREED' && (
                                  <MetaNote dot={AMBER_TEXT} title={followUpTitle}>
                                    สละสิทธิ์
                                  </MetaNote>
                                )}
                                {showAllergy && (
                                  <MetaNote dot={WARNING} title={`แพ้อาหาร: ${allergyText}`}>
                                    แพ้อาหาร: {allergyText}
                                  </MetaNote>
                                )}
                                {showMedical && (
                                  <MetaNote dot={TECH} title={`โรคประจำตัว: ${medicalText}`}>
                                    โรคประจำตัว: {medicalText}
                                  </MetaNote>
                                )}
                                {showExtended && (
                                  <MetaNote dot={INK_3} title={`ขยายเวลาชำระถึง ${formatBangkokDateTime(a.paymentExtendedUntil)}`}>
                                    ขยายเวลา
                                  </MetaNote>
                                )}
                              </div>
                            )}
                            </div>
                          </div>

                          {/* Col 3: School, grade, province, shirt size */}
                          <div className="min-w-0 text-sm leading-6" style={{ color: INK_2 }}>
                            <p className="break-words font-medium" style={{ color: INK }}>
                              {a.school}
                            </p>
                            <p className="mt-1 break-words text-xs leading-5" style={{ color: INK_3 }}>
                              {a.grade}
                              {a.province ? ` · ${a.province}` : ''}
                              {a.shirtSize ? ` · เสื้อ ${a.shirtSize}` : ''}
                            </p>
                          </div>

                          {/* Col 4: Slip badge + verify/inspect action */}
                          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:flex-col lg:items-start lg:gap-1.5">
                            <SlipBadge app={a} nowMs={nowMs} />
                            {(needsSlipReview(a) || open) && can.viewSlip && (
                              renderSlipButton(a, open)
                            )}
                          </div>

                          {/* Col 5 + 6: status and row actions wrap cleanly on small screens */}
                          <div className="flex min-w-0 flex-wrap items-center gap-2 lg:contents">
                          <div className="min-w-0 flex-1 basis-40">
                            {can.changeStatus ? (
                              renderStatusControl(a)
                            ) : (
                              <p className="inline-flex min-h-9 items-center gap-1.5 text-sm leading-6" style={{ color: statusColor.color }}>
                                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: statusColor.dot }} />
                                {STATUS_LABELS[a.status]}
                              </p>
                            )}
                          </div>

                          <div className="flex min-w-0 flex-wrap items-center gap-1 lg:flex-nowrap lg:justify-end">
                            {/* Hover/focus: the button tints blue and the eye grows and blinks once; a press dips it. */}
                            <motion.button
                              id={`detail-btn-${a.id}`}
                              type="button"
                              aria-expanded={detailOpen}
                              aria-label={detailOpen ? 'ซ่อนรายละเอียด' : 'รายละเอียด'}
                              title={detailOpen ? 'ซ่อนรายละเอียด' : 'รายละเอียด'}
                              onClick={() => toggleDetail(a)}
                              initial="rest"
                              animate="rest"
                              whileHover="hover"
                              whileFocus="hover"
                              whileTap={{ scale: 0.9 }}
                              transition={EYE_SPRING}
                              className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--color-tech)]! focus-visible:bg-[var(--bg-surface)] focus-visible:text-[var(--color-tech)]! lg:size-9 lg:min-h-0 lg:min-w-0 ${FOCUS}`}
                              style={{ color: detailOpen ? INK : INK_2 }}
                            >
                              <motion.span aria-hidden="true" className="flex" variants={EYE_VARIANTS}>
                                <Eye size={16} strokeWidth={1.5} />
                              </motion.span>
                              <span className="sr-only">{detailOpen ? 'ซ่อนรายละเอียด' : 'รายละเอียด'}</span>
                            </motion.button>
                          </div>
                          </div>
                        </div>
                        )}

                    {/* Every status change waits for a confirm: picking a value only proposes it. */}
                    <AnimatePresence initial={false}>
                      {pendingChange && (
                        <RevealPanel key="pending">
                          <div
                            id={`status-confirm-${a.id}`}
                            role="region"
                            aria-label={`ยืนยันการเปลี่ยนสถานะ ${a.id}`}
                            className={`border-t px-5 py-4 ${!detailOpen && !editing && !(open && can.viewSlip) ? 'rounded-b-[24px]' : ''}`}
                            style={{ borderColor: RULE, backgroundColor: SURFACE_SUBTLE }}
                          >
                        <p className="text-sm font-semibold leading-7" style={{ color: INK }}>
                          เปลี่ยนสถานะ {a.fullName} จาก “{STATUS_LABELS[pendingChange.from]}” เป็น “{STATUS_LABELS[pendingChange.to]}”
                        </p>
                        {restoringForfeited && (
                          <p className="mt-0.5 text-sm font-medium leading-7" style={{ color: AMBER_TEXT }}>
                            กู้สิทธิ์จะคืนที่นั่งให้ผู้สมัครคนนี้ (ถ้ายังมีที่นั่งว่าง) และให้เวลาชำระเงินอีกอย่างน้อย{' '}
                            <span className="font-mono tabular-nums">24</span> ชั่วโมงนับจากตอนนี้ หากยังไม่ส่งสลิปภายในกำหนด ระบบจะตัดสิทธิ์อัตโนมัติอีกครั้ง
                          </p>
                        )}
                        {(!restoringForfeited || risky) && (
                          <p className="mt-0.5 text-sm leading-7" style={{ color: risky ? DANGER : INK_2 }}>
                            {!risky
                              ? 'ระบบจะบันทึกการเปลี่ยนแปลงนี้ในประวัติพร้อมเหตุผล (ถ้ามี)'
                              : !holdsSeat(pendingChange.to)
                                ? 'การเปลี่ยนเป็นสถานะนี้จะคืนที่นั่งทันที และอาจคืนกลับมาไม่ได้หากโควตาเต็มแล้ว'
                                : pendingChange.to === 'CONFIRMED'
                                  ? 'การเปลี่ยนเป็น “ยืนยันสิทธิ์สมบูรณ์” ด้วยตนเองจะข้ามขั้นตอนตรวจสลิป (ควรใช้เมื่อตรวจสอบการชำระเงินเรียบร้อยแล้ว)'
                                  : 'การเปลี่ยนสถานะออกจาก “ยืนยันสิทธิ์สมบูรณ์” อาจต้องตรวจสอบหลักฐานการชำระเงินใหม่'}
                            {a.slipStatus === 'APPROVED' && pendingChange.to === 'REJECTED'
                              ? ' (ผู้สมัครมีสลิปที่อนุมัติแล้ว หากต้องคืนเงินแนะนำให้เลือก “รอคืนเงิน”)'
                              : ''}
                          </p>
                        )}
                        {!overCapShown && (
                        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                          <label htmlFor={`status-reason-${a.id}`} className="sr-only">
                            เหตุผลการเปลี่ยนสถานะ (ไม่บังคับ)
                          </label>
                          <input
                            id={`status-reason-${a.id}`}
                            type="text"
                            maxLength={500}
                            value={statusReason}
                            onChange={(e) => setStatusReason(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && patching !== a.id) {
                                e.preventDefault();
                                void onStatus(a.id, pendingChange.to, statusReason.trim() || undefined);
                              }
                            }}
                            placeholder="เหตุผลในการเปลี่ยนสถานะ (ไม่บังคับ)"
                            className={`${inputCls} sm:max-w-sm`}
                            style={{ borderColor: INPUT_BORDER, color: INK }}
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <StatefulButton
                              busy={patching === a.id}
                              busyLabel="กำลังบันทึก…"
                              onClick={() => void onStatus(a.id, pendingChange.to, statusReason.trim() || undefined)}
                              className={`min-h-11 rounded-full border px-5 py-2 text-sm font-semibold transition-[opacity,background-color] disabled:opacity-50 ${risky ? 'hover:bg-[var(--color-btn-ghost-hover)]' : 'hover:opacity-90'} ${FOCUS}`}
                              style={risky ? { borderColor: DANGER, color: DANGER } : { borderColor: BTN_DARK, backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }}
                            >
                              ยืนยันเปลี่ยนสถานะ
                            </StatefulButton>
                            {overCapOffered && (
                              <button
                                type="button"
                                disabled={patching === a.id}
                                onClick={openOverCapacity}
                                className={PILL_DANGER}
                                style={{ borderColor: DANGER, color: DANGER }}
                              >
                                <TriangleAlert aria-hidden="true" size={16} strokeWidth={1.5} className="shrink-0" />
                                รับกลับ (เกินโควตา)
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={patching === a.id}
                              onClick={cancelPendingStatus}
                              className={`inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2 text-sm underline underline-offset-4 disabled:opacity-50 ${FOCUS}`}
                              style={{ color: INK_2 }}
                            >
                              ยกเลิก
                            </button>
                          </div>
                        </div>
                        )}

                        {/* Over-capacity restore: explicit, reason required, audited by the server. */}
                        {overCapShown && (
                          <div
                            id={`overcap-${a.id}`}
                            className="mt-3 border-t pt-3"
                            style={{ borderColor: DANGER }}
                          >
                            <p
                              role="alert"
                              className="flex items-start gap-1.5 text-sm font-semibold leading-7"
                              style={{ color: DANGER }}
                            >
                              <TriangleAlert aria-hidden="true" size={16} strokeWidth={1.5} className="mt-1.5 shrink-0" />
                              <span>
                                ที่นั่งเต็มแล้ว การรับกลับจะทำให้จำนวนผู้ถือที่นั่งเกินโควตา
                                {maxCapacity !== null && (
                                  <>
                                    {' '}(เป็น <span className="font-mono tabular-nums">{currentCount + 1}</span> จาก{' '}
                                    <span className="font-mono tabular-nums">{maxCapacity}</span>)
                                  </>
                                )}{' '}
                                และจะถูกบันทึกใน audit
                              </span>
                            </p>
                            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                              <label htmlFor={`overcap-reason-${a.id}`} className="sr-only">
                                เหตุผลการรับกลับเกินโควตา (จำเป็น)
                              </label>
                              <input
                                id={`overcap-reason-${a.id}`}
                                type="text"
                                aria-required="true"
                                maxLength={500}
                                value={overCapReason}
                                onChange={(e) => setOverCapReason(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && patching !== a.id && overCapReason.trim()) {
                                    e.preventDefault();
                                    void onStatus(a.id, pendingChange.to, overCapReason.trim(), true);
                                  }
                                }}
                                placeholder="เหตุผลการรับกลับเกินโควตา (จำเป็น)"
                                className={`${inputCls} sm:max-w-sm`}
                                style={{ borderColor: DANGER, color: INK }}
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <StatefulButton
                                  disabled={!overCapReason.trim()}
                                  busy={patching === a.id}
                                  busyLabel="กำลังบันทึก…"
                                  onClick={() => void onStatus(a.id, pendingChange.to, overCapReason.trim(), true)}
                                  className={`min-h-11 rounded-full border px-5 py-2 text-sm font-semibold transition-[opacity,background-color] hover:bg-[color-mix(in_srgb,var(--color-danger)_10%,transparent)] disabled:opacity-50 ${FOCUS}`}
                                  style={{ borderColor: DANGER, color: DANGER }}
                                >
                                  ยืนยันรับกลับเกินโควตา
                                </StatefulButton>
                                <button
                                  type="button"
                                  disabled={patching === a.id}
                                  onClick={cancelPendingStatus}
                                  className={`inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2 text-sm underline underline-offset-4 disabled:opacity-50 ${FOCUS}`}
                                  style={{ color: INK_2 }}
                                >
                                  ยกเลิก
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                          </div>
                        </RevealPanel>
                      )}
                    </AnimatePresence>

                    {/* Applicant details: expands under its own row (mobile; desktop opens the side sheet) */}
                    <AnimatePresence initial={false}>
                      {detailOpen && !editing && !sheetEdit && (
                        <RevealPanel key="detail">
                          <div
                            className="border-t px-5 py-6"
                            style={{ borderColor: RULE }}
                            role="region"
                            aria-label={`รายละเอียดใบสมัคร ${a.id}`}
                          >
                            {renderDetailBody(a, 'inline')}
                          </div>
                        </RevealPanel>
                      )}
                    </AnimatePresence>

                    {/* Profile editor: expands under its own row */}
                    <AnimatePresence initial={false}>
                      {editing && token && can.editProfile && !sheetEdit && (
                        <RevealPanel key="edit">
                          <div className="px-5">
                            <AdminProfileEditor
                              key={a.id}
                              app={a}
                              token={token}
                              requestCloseRef={editCloseRef}
                              onSaved={onProfileSaved}
                              onClose={exitEdit}
                              onAuthError={handleAuthError}
                              onDirtyChange={setEditingDirty}
                            />
                          </div>
                        </RevealPanel>
                      )}
                    </AnimatePresence>

                    {/* Slip review: expands under its own row */}
                    <AnimatePresence initial={false}>
                      {open && can.viewSlip && (
                        <RevealPanel key="slip">
                          <div
                            ref={(el) => {
                              if (el) {
                                slipPanelRef.current = el;
                              } else if (slipPanelRef.current?.dataset.slipApp === a.id) {
                                slipPanelRef.current = null;
                              }
                            }}
                            data-slip-app={a.id}
                            tabIndex={-1}
                            className={`rounded-b-[24px] border-t ${FOCUS}`}
                            style={{ borderColor: RULE }}
                            role="region"
                            aria-label={`ตรวจสอบหลักฐานการชำระเงิน ${a.id}`}
                          >
                          <div className="grid gap-6 px-5 py-6 md:grid-cols-[minmax(0,22rem)_1fr] md:gap-8">
                        <div>
                          <div
                            // One fixed height, so nothing below moves while the next slip loads.
                            className="flex h-[46svh] items-center justify-center overflow-hidden rounded-xl border lg:h-[28rem]"
                            style={{ backgroundColor: SURFACE_SUBTLE, borderColor: RULE }}
                          >
                            {slipImage.url && slipImage.appId === a.id ? (
                              <button
                                type="button"
                                onClick={() => setLightboxOpen(true)}
                                aria-label={`ขยายดูรูปสลิปของ ${a.id}`}
                                className={`group relative size-full cursor-zoom-in ${FOCUS}`}
                              >
                                <img
                                  key={slipImage.url}
                                  src={slipImage.url}
                                  alt={`สลิปโอนเงินของ ${a.id}`}
                                  onError={() =>
                                    setSlipImage((prev) => ({
                                      ...prev,
                                      url: null,
                                      error: 'ไม่สามารถแสดงรูปสลิปได้ กรุณาลองโหลดใหม่',
                                      loading: false,
                                    }))
                                  }
                                  onLoad={(e) => {
                                    e.currentTarget.dataset.ready = 'true';
                                    const url = slipImage.url;
                                    window.setTimeout(() => setSettledSlip({ appId: a.id, url }), 400);
                                  }}
                                  className="size-full object-contain opacity-0 transition-opacity duration-200 data-[ready=true]:opacity-100 motion-reduce:transition-none"
                                />
                              </button>
                            ) : slipImage.error ? (
                              <div className="flex flex-col items-center gap-3 px-4 py-8 text-center">
                                <p className="text-sm leading-6" role="alert" style={{ color: DANGER }}>
                                  {slipImage.error}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => setSlipRetryNonce((n) => n + 1)}
                                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-2 text-sm font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
                                  style={{ borderColor: RULE, color: INK }}
                                >
                                  <RotateCcw aria-hidden="true" size={15} strokeWidth={1.75} />
                                  ลองโหลดใหม่
                                </button>
                              </div>
                            ) : (
                              <p className="animate-pulse px-4 text-center text-sm leading-7 motion-reduce:animate-none" style={{ color: INK_3 }}>
                                {slipImage.loading ? 'กำลังโหลดรูปสลิป…' : 'กำลังเตรียมรูปสลิป…'}
                              </p>
                            )}
                          </div>
                          {!slipImage.error && (
                            <button
                              type="button"
                              disabled={!slipImage.url}
                              onClick={() => setLightboxOpen(true)}
                              className={`mt-2 inline-flex disabled:opacity-40 min-h-11 items-center gap-1.5 rounded-xl py-2 text-sm font-semibold underline underline-offset-4 ${FOCUS}`}
                              style={{ color: TECH }}
                            >
                              <Maximize2 aria-hidden="true" size={15} strokeWidth={1.75} />
                              เปิดรูปเต็มจอ
                            </button>
                          )}
                        </div>

                        <div className="flex min-w-0 flex-col">
                          {/* Header + Prev/Next triage navigation */}
                          <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-center sm:justify-between" style={{ borderColor: RULE }}>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                              <h2 className="text-lg font-bold leading-[1.35]" style={{ color: INK }}>
                                หลักฐานการชำระเงิน
                              </h2>
                              <SlipBadge app={a} nowMs={nowMs} />
                              {slipIdx >= 0 && (
                                <span className="font-mono text-xs tabular-nums" style={{ color: INK_3 }}>
                                  สลิป {slipIdx + 1}/{visibleWithSlip.length}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={!prevSlipApp || verifying}
                                onClick={() => prevSlipApp && switchToSlipApplicant(prevSlipApp)}
                                className={`inline-flex min-h-11 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] disabled:opacity-40 ${FOCUS}`}
                                style={{ borderColor: RULE, color: INK }}
                              >
                                <ChevronLeft aria-hidden="true" size={15} strokeWidth={1.75} />
                                คนก่อนหน้า
                              </button>
                              <button
                                type="button"
                                disabled={!nextSlipApp || verifying}
                                onClick={() => nextSlipApp && switchToSlipApplicant(nextSlipApp)}
                                className={`inline-flex min-h-11 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] disabled:opacity-40 ${FOCUS}`}
                                style={{ borderColor: RULE, color: INK }}
                              >
                                คนถัดไป
                                <ChevronRight aria-hidden="true" size={15} strokeWidth={1.75} />
                              </button>
                              {(nextPendingInView || nextPendingGlobal) && (
                                <button
                                  type="button"
                                  disabled={verifying}
                                  onClick={() => {
                                    if (nextPendingInView) {
                                      switchToSlipApplicant(nextPendingInView);
                                    } else if (nextPendingGlobal) {
                                      switchToSlipApplicant(nextPendingGlobal, true);
                                    }
                                  }}
                                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] disabled:opacity-40 ${FOCUS}`}
                                  style={{ borderColor: WARNING, color: WARNING }}
                                >
                                  สลิปรอตรวจถัดไป
                                  <ChevronRight aria-hidden="true" size={14} strokeWidth={1.75} />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Identity cross-check summary alongside the slip */}
                          <dl
                            className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2.5 rounded-xl border p-3.5 text-sm sm:grid-cols-2"
                            style={{ borderColor: RULE, backgroundColor: SURFACE_SUBTLE }}
                          >
                            <div className="min-w-0">
                              <dt className="text-xs font-semibold" style={{ color: INK_3 }}>ผู้สมัคร</dt>
                              <dd className="mt-0.5 break-words font-semibold" style={{ color: INK }}>
                                {a.prefix}{a.fullName}
                                {a.nickname ? <span className="font-normal" style={{ color: INK_2 }}> ({a.nickname})</span> : null}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-semibold" style={{ color: INK_3 }}>เบอร์โทรศัพท์</dt>
                              <dd className="mt-0.5 font-mono tabular-nums" style={{ color: INK }}>
                                {a.phone}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-xs font-semibold" style={{ color: INK_3 }}>สถานะใบสมัคร / ยืนยันสิทธิ์</dt>
                              <dd className="mt-0.5 flex flex-wrap items-center gap-1.5" style={{ color: INK }}>
                                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: STATUS_DOT[a.status] }} />
                                <span>{STATUS_LABELS[a.status]}</span>
                                <span style={{ color: INK_3 }}>·</span>
                                <span style={{ color: a.attendanceConfirmed ? SUCCESS : INK_2 }}>
                                  {a.attendanceConfirmed ? 'ยืนยันเข้าร่วมแล้ว' : 'ยังไม่ยืนยันเข้าร่วม'}
                                </span>
                              </dd>
                            </div>
                            <div className="min-w-0 sm:col-span-2">
                              <dt className="text-xs font-semibold" style={{ color: INK_3 }}>ผู้ปกครอง / เบอร์ติดต่อ</dt>
                              <dd className="mt-0.5 break-words" style={{ color: INK }}>
                                {a.parentName || '—'}
                                {a.parentRelation ? ` (${a.parentRelation})` : ''}
                                {' · '}
                                <span className="font-mono tabular-nums" style={{ color: INK_2 }}>
                                  {a.parentPhone || '—'}
                                </span>
                              </dd>
                            </div>
                            <div className="sm:col-span-2">
                              <dt className="text-xs font-semibold" style={{ color: INK_3 }}>วันที่สมัคร</dt>
                              <dd className="mt-0.5" style={{ color: INK_2 }}>
                                {formatBangkokDateTime(a.createdAt)}
                                {a.updatedAt ? ` · อัปเดตล่าสุด ${formatBangkokDateTime(a.updatedAt)}` : ''}
                              </dd>
                            </div>
                          </dl>

                          <p className="mt-3 text-sm leading-7" style={{ color: INK_3 }}>
                            {slipLocked
                              ? `ใบสมัครนี้อยู่ในสถานะ “${STATUS_LABELS[a.status]}” จึงอนุมัติหรือปฏิเสธสลิปไม่ได้ ยังดูรูปสลิปเพื่อทำบัญชีได้ตามปกติ`
                              : a.slipStatus === 'APPROVED'
                                ? 'สลิปนี้ได้รับการอนุมัติเรียบร้อยแล้ว (สามารถแก้ไขผลการตรวจหรือเปลี่ยนสถานะได้)'
                                : a.slipStatus === 'REJECTED'
                                  ? 'สลิปนี้ถูกปฏิเสธแล้ว รอผู้สมัครอัปโหลดสลิปใหม่ (หรือแก้ไขผลการตรวจได้)'
                                  : 'อนุมัติแล้วสถานะจะเป็นยืนยันสิทธิ์สมบูรณ์ ปฏิเสธแล้วจะกลับเป็นได้รับสิทธิ์เพื่อให้ส่งสลิปใหม่'}
                          </p>

                          {/* Already-reviewed slip note & verification timestamp */}
                          {(a.slipStatus === 'APPROVED' || a.slipStatus === 'REJECTED') && (
                            <div
                              className="mt-4 rounded-xl border p-3.5 text-sm"
                              style={{ borderColor: RULE, backgroundColor: SURFACE_SUBTLE }}
                            >
                              <p className="font-semibold" style={{ color: INK }}>
                                ผลการตรวจสลิป: {SLIP_LABELS[a.slipStatus]}
                              </p>
                              <p className="mt-1 break-words leading-6" style={{ color: INK_2 }}>
                                หมายเหตุ / เหตุผล:{' '}
                                {savedNote
                                  ? savedNote
                                  : 'บันทึกผลตรวจในระบบแล้ว (ดูหมายเหตุย้อนหลังได้ในประวัติการตรวจสอบของระบบ)'}
                              </p>
                              <p className="mt-1 text-xs leading-5" style={{ color: INK_3 }}>
                                เวลาที่บันทึกผล: {formatBangkokDateTime(savedVerifiedAt ?? a.updatedAt)}
                              </p>
                              {!slipLocked && can.verifySlip && !editingSlipVerdict && (
                                <div className="mt-3">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVerificationNote(savedNote ?? '');
                                      setConfirmRejectSlip(false);
                                      setVerifyNoteError(null);
                                      setEditingSlipVerdict(true);
                                    }}
                                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
                                    style={{ borderColor: RULE, color: INK, backgroundColor: BG_CARD }}
                                  >
                                    <Pencil aria-hidden="true" size={14} strokeWidth={1.75} />
                                    แก้ไขผลการตรวจ / เปลี่ยนสถานะสลิป
                                  </button>
                                </div>
                              )}
                            </div>
                          )}

                          {!slipLocked && (slipPending || editingSlipVerdict) && can.verifySlip && (
                            <>
                              {editingSlipVerdict && (
                                <div
                                  className="mt-5 rounded-xl border px-3.5 py-2.5 text-sm"
                                  style={{ borderColor: TECH, backgroundColor: SURFACE_SUBTLE }}
                                >
                                  <p className="font-semibold" style={{ color: INK }}>
                                    แก้ไขผลการตรวจสลิป
                                  </p>
                                  <p className="mt-0.5 text-xs leading-5" style={{ color: INK_2 }}>
                                    สามารถปรับแก้หมายเหตุหรือเปลี่ยนเป็นอนุมัติ / ปฏิเสธใหม่ได้ทันที ระบบจะอัปเดตสถานะใบสมัครให้อัตโนมัติ
                                  </p>
                                </div>
                              )}
                              <div id="verify-note-head" className="mb-1.5 mt-5 flex items-baseline justify-between gap-2">
                                <label className="text-sm font-semibold" style={{ color: INK }} htmlFor="verify-note">
                                  หมายเหตุเจ้าหน้าที่ (บังคับระบุหากปฏิเสธสลิป)
                                </label>
                                <span className="font-mono text-xs tabular-nums" style={{ color: INK_3 }}>
                                  {verificationNote.length}/{VERIFY_NOTE_MAX}
                                </span>
                              </div>
                              <div className="relative">
                                <input
                                  id="verify-note"
                                  maxLength={VERIFY_NOTE_MAX}
                                  className={`${inputCls} scroll-mb-56 ${verificationNote ? 'pr-12' : ''}`}
                                  style={{
                                    borderColor: verifyNoteError ? DANGER : INPUT_BORDER,
                                    color: INK,
                                  }}
                                  aria-invalid={verifyNoteError ? true : undefined}
                                  aria-describedby={verifyNoteError ? 'verify-note-err' : undefined}
                                  placeholder="ระบุหมายเหตุการตรวจ หรือเลือกข้อความสำเร็จรูปด้านล่าง"
                                  value={verificationNote}
                                  onChange={(e) => {
                                    const next = e.target.value;
                                    setVerificationNote(next);
                                    if (verifyNoteError) setVerifyNoteError(null);
                                    if (confirmRejectSlip && !stripZeroWidth(next).trim()) {
                                      setConfirmRejectSlip(false);
                                    }
                                  }}
                                />
                                {verificationNote && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setVerificationNote('');
                                      setVerifyNoteError(null);
                                      if (confirmRejectSlip) setConfirmRejectSlip(false);
                                    }}
                                    aria-label="ล้างหมายเหตุ"
                                    className={`absolute right-1 top-1/2 inline-flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-full ${FOCUS}`}
                                    style={{ color: INK_2 }}
                                  >
                                    <X aria-hidden="true" size={16} strokeWidth={1.5} />
                                  </button>
                                )}
                              </div>
                              {verifyNoteError && (
                                <p
                                  id="verify-note-err"
                                  role="alert"
                                  className="mt-1.5 flex items-start gap-1.5 text-sm leading-6"
                                  style={{ color: DANGER }}
                                >
                                  <TriangleAlert aria-hidden="true" size={16} strokeWidth={1.5} className="mt-1 shrink-0" />
                                  <span>{verifyNoteError}</span>
                                </p>
                              )}

                              {/* Separated Approve vs Reject preset buttons */}
                              <div className="mt-3 space-y-2.5">
                                <div>
                                  <p className="mb-1.5 text-xs font-semibold" style={{ color: SUCCESS }}>
                                    ข้อความสำเร็จรูป — อนุมัติสลิป
                                  </p>
                                  <div role="group" aria-label="ข้อความสำเร็จรูปสำหรับอนุมัติสลิป" className="flex flex-wrap gap-2">
                                    {approvePresets.map((t) => (
                                      <button
                                        key={t}
                                        type="button"
                                        aria-pressed={verificationNote.includes(t)}
                                        onClick={() => applyNotePreset(t)}
                                        className={`inline-flex min-h-11 items-center rounded-full border px-3.5 py-2 text-left text-xs leading-5 transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
                                        style={
                                          verificationNote.includes(t)
                                            ? { borderColor: INK, color: INK, backgroundColor: SURFACE_SUBTLE }
                                            : { borderColor: RULE, color: INK_2 }
                                        }
                                      >
                                        {t}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <p className="mb-1.5 text-xs font-semibold" style={{ color: DANGER }}>
                                    ข้อความสำเร็จรูป — ปฏิเสธสลิป
                                  </p>
                                  <div role="group" aria-label="ข้อความสำเร็จรูปสำหรับปฏิเสธสลิป" className="flex flex-wrap gap-2">
                                    {REJECT_NOTE_TEMPLATES.map((t) => (
                                      <button
                                        key={t}
                                        type="button"
                                        aria-pressed={verificationNote.includes(t)}
                                        onClick={() => applyNotePreset(t)}
                                        className={`inline-flex min-h-11 items-center rounded-full border px-3.5 py-2 text-left text-xs leading-5 transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
                                        style={
                                          verificationNote.includes(t)
                                            ? { borderColor: INK, color: INK, backgroundColor: SURFACE_SUBTLE }
                                            : { borderColor: RULE, color: INK_2 }
                                        }
                                      >
                                        {t}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>

                              <label className="mt-4 inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm" style={{ color: INK_2 }}>
                                <input
                                  type="checkbox"
                                  checked={autoAdvanceSlip}
                                  onChange={(e) => setAutoAdvanceSlip(e.target.checked)}
                                  className="size-4 accent-[var(--color-tech)]"
                                />
                                <span>เปิดดูสลิปรอตรวจคนถัดไปอัตโนมัติหลังบันทึกผล</span>
                              </label>

                            </>
                          )}
                          {(slipLocked || (!slipPending && !editingSlipVerdict) || !can.verifySlip) && (
                            <div className="mt-6">
                              <button
                                type="button"
                                onClick={() => {
                                  setLightboxOpen(false);
                                  setInspectingId(null);
                                }}
                                className={`inline-flex min-h-11 items-center justify-center rounded-full border px-6 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] ${FOCUS}`}
                                style={{ borderColor: RULE, color: INK }}
                              >
                                ปิด
                              </button>
                            </div>
                          )}
                          <p className="mt-4 text-xs leading-6" style={{ color: INK_3 }}>
                            กด Esc เพื่อปิดหน้าตรวจสลิป
                          </p>
                        </div>
                          </div>
                          {/* The verdict stays in reach: it sticks to the bottom edge (above the dock below xl) while
                              the slip and the note scroll. Rejecting still takes a second confirmation. */}
                          {!slipLocked && (slipPending || editingSlipVerdict) && can.verifySlip && (
                            <motion.div
                              initial={
                                viaKeyboard.current
                                  ? false
                                  : slipDirection.current === 0
                                    ? { opacity: 0, y: 12 }
                                    : { opacity: 0, x: 16 * slipDirection.current }
                              }
                              animate={{ opacity: 1, x: 0, y: 0 }}
                              transition={{ duration: 0.2, ease: EASE_OUT }}
                              className="sticky bottom-[calc(76px+env(safe-area-inset-bottom,0px))] z-10 mx-3 mb-3 rounded-[24px] bg-[var(--bg-card)] px-4 py-3 [box-shadow:var(--shadow-float)] xl:bottom-3"
                            >
                              {/* The two states swap in place; the confirmation never plays over the buttons it replaces. */}
                              {confirmRejectSlip ? (
                                <motion.div
                                  key="confirm"
                                  id="slip-reject-confirm"
                                  tabIndex={-1}
                                  initial={viaKeyboard.current ? false : { opacity: 0, y: 6 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  transition={{ duration: 0.16, ease: EASE_OUT }}
                                  className="outline-none"
                                  role="region"
                                  aria-label="ยืนยันการปฏิเสธสลิป"
                                >
                                  <p className="text-sm font-semibold leading-6" style={{ color: INK }}>
                                    {`ยืนยันปฏิเสธสลิปของ ${a.fullName}?`}
                                  </p>
                                  <p className="mt-1 text-sm leading-6" style={{ color: INK_2 }}>
                                    สถานะใบสมัครจะกลับเป็น “ได้สิทธิ์แล้ว” เพื่อให้ผู้สมัครอัปโหลดสลิปใหม่
                                    {stripZeroWidth(verificationNote).trim()
                                      ? ` · หมายเหตุ: “${stripZeroWidth(verificationNote).trim()}”`
                                      : ''}
                                  </p>
                                  {/* Cancel sits where the reject button was, so a double tap cannot confirm the rejection. */}
                                  <div className="mt-3 flex flex-wrap items-center gap-2 sm:justify-end">
                                    <button
                                      type="button"
                                      disabled={verifying}
                                      onClick={() => setConfirmRejectSlip(false)}
                                      className={`inline-flex min-h-11 items-center flex-1 justify-center rounded-full px-4 py-2 text-sm underline underline-offset-4 disabled:opacity-50 sm:flex-none ${FOCUS}`}
                                      style={{ color: INK_2 }}
                                    >
                                      ยกเลิก
                                    </button>
                                    <StatefulButton
                                      disabled={verifying || !slipReadyToVerify}
                                      busy={verifyingAction === 'reject'}
                                      busyLabel="กำลังปฏิเสธ…"
                                      onClick={() => void handleVerifySlip(false)}
                                      className={`min-h-11 flex-1 rounded-full px-6 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 sm:flex-none ${FOCUS}`}
                                      style={{ border: `1px solid ${DANGER}`, color: DANGER, backgroundColor: 'transparent' }}
                                    >
                                      ยืนยันปฏิเสธสลิป
                                    </StatefulButton>
                                  </div>
                                </motion.div>
                              ) : (
                                <motion.div
                                  key="verdict"
                                  initial={viaKeyboard.current || !prevConfirmReject.current ? false : { opacity: 0, y: -6 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  transition={{ duration: 0.16, ease: EASE_OUT }}
                                  className="flex flex-wrap items-center gap-x-4 gap-y-2.5"
                                >
                                  <div className="min-w-0 flex-1 basis-40">
                                    <p className="truncate text-sm font-semibold leading-6" style={{ color: INK }}>
                                      {a.prefix}
                                      {a.fullName}
                                    </p>
                                    <p className="text-xs leading-5" style={{ color: INK_3 }}>
                                      {slipImage.error
                                        ? 'โหลดรูปสลิปไม่สำเร็จ กดลองโหลดใหม่ที่ช่องรูป'
                                        : !slipReadyToVerify
                                          ? 'กำลังโหลดรูปสลิป…'
                                          : editingSlipVerdict
                                            ? 'กำลังแก้ผลการตรวจ'
                                            : `รอตรวจทั้งหมด ${slipsLeft} สลิป`}
                                    </p>
                                  </div>
                                  {editingSlipVerdict ? (
                                    <button
                                      type="button"
                                      disabled={verifying}
                                      onClick={() => {
                                        setEditingSlipVerdict(false);
                                        setConfirmRejectSlip(false);
                                        setVerifyNoteError(null);
                                        setVerificationNote('');
                                      }}
                                      className={`inline-flex min-h-11 items-center justify-center rounded-full border px-5 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] disabled:opacity-50 ${FOCUS}`}
                                      style={{ borderColor: RULE, color: INK }}
                                    >
                                      ยกเลิกการแก้ไขผล
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={verifying}
                                      onClick={() => {
                                        setLightboxOpen(false);
                                        setInspectingId(null);
                                      }}
                                      className={`inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2.5 text-sm underline underline-offset-4 disabled:opacity-50 ${FOCUS}`}
                                      style={{ color: INK_2 }}
                                    >
                                      ปิด
                                    </button>
                                  )}
                                  {/* Phones: name and close on one line, the two verdicts below it. */}
                                  <span aria-hidden="true" className="h-0 basis-full sm:hidden" />
                                  <button
                                    type="button"
                                    disabled={verifying || !slipReadyToVerify}
                                    id="slip-reject-btn"
                                    onClick={initiateSlipReject}
                                    className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-full border px-6 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--color-btn-ghost-hover)] disabled:opacity-50 sm:flex-none ${FOCUS}`}
                                    style={{ borderColor: DANGER, color: DANGER }}
                                  >
                                    {verifyingAction === 'reject' ? 'กำลังปฏิเสธ…' : 'ปฏิเสธสลิป'}
                                  </button>
                                  <StatefulButton
                                    disabled={verifying || !slipReadyToVerify}
                                    busy={verifyingAction === 'approve'}
                                    busyLabel="กำลังอนุมัติ…"
                                    onClick={() => void handleVerifySlip(true)}
                                    className={`min-h-11 flex-1 rounded-full px-6 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 sm:flex-none ${FOCUS}`}
                                    style={{ backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }}
                                  >
                                    อนุมัติสลิป
                                  </StatefulButton>
                                </motion.div>
                              )}
                            </motion.div>
                          )}
                          </div>
                        </RevealPanel>
                      )}
                    </AnimatePresence>
                      </motion.li>
                    );
                  })}
                </ul>
            )}

            {/* Read-only withdrawn applicants tab */}
            {isWithdrawnTab && withdrawnError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 border-y py-4 text-sm leading-7"
                style={{ borderColor: DANGER, color: INK }}
              >
                <TriangleAlert
                  aria-hidden="true"
                  size={18}
                  strokeWidth={1.5}
                  className="mt-1 shrink-0"
                  style={{ color: DANGER }}
                />
                <span>{withdrawnError}</span>
              </div>
            )}

            {isWithdrawnTab && !withdrawnError && visibleWithdrawn.length > 0 && (
              <ul>
                  {visibleWithdrawn.map((w, i) => {
                    const confirming = purgeConfirmId === w.id;
                    const purging = purgingId === w.id;
                    const nextId = visibleWithdrawn[i + 1]?.id ?? visibleWithdrawn[i - 1]?.id ?? null;
                    return (
                    <li key={`${w.id}-${w.withdrawnAt}`} className="border-b transition-colors last:border-b-0 hover:bg-[var(--bg-surface)]" style={{ borderColor: RULE }}>
                      <div className={`flex flex-col gap-2 px-5 py-3.5 lg:grid lg:items-start lg:gap-3 lg:py-[14px] xl:gap-4 ${WITHDRAWN_GRID}`}>
                        {/* Col 1: Code */}
                        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 lg:block">
                          <p className="max-w-full truncate font-mono text-[13px] leading-5 tabular-nums" style={{ color: INK_2 }}>
                            {w.id}
                          </p>
                          <span
                            className="inline-flex items-center gap-1.5 text-xs lg:hidden"
                            style={{ color: INK_2 }}
                          >
                            <span
                              aria-hidden="true"
                              className="size-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: STATUS_DOT[w.status] }}
                            />
                            {STATUS_LABELS[w.status]}
                          </span>
                        </div>

                        {/* Col 2: Name (nickname) and phone */}
                        <div className="min-w-0">
                          <p className="break-words text-sm font-semibold leading-6" style={{ color: INK }}>
                            {w.fullName}
                            {w.nickname ? (
                              <span className="font-normal" style={{ color: INK_3 }}>
                                {' '}
                                ({w.nickname})
                              </span>
                            ) : null}
                          </p>
                          <p className="font-mono text-xs leading-5 tabular-nums" style={{ color: INK_2 }}>
                            {w.phone}
                          </p>
                        </div>

                        {/* Col 4: School · Province */}
                        <p className="min-w-0 break-words text-sm leading-6" style={{ color: INK_2 }}>
                          <span className="font-medium" style={{ color: INK }}>
                            {w.school}
                          </span>
                          {w.province ? ` · ${w.province}` : ''}
                        </p>

                        {/* Col 5: Status before withdrawal (lg; mobile shows next to code) */}
                        <p className="hidden items-center gap-1.5 text-xs leading-5 lg:inline-flex" style={{ color: INK }}>
                          <span
                            aria-hidden="true"
                            className="size-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: STATUS_DOT[w.status] }}
                          />
                          <span className="min-w-0 break-words">{STATUS_LABELS[w.status]}</span>
                        </p>

                        {/* Col 6: Applied → withdrawn (stacked) */}
                        <div className="text-xs leading-5" style={{ color: INK_3 }}>
                          <p>
                            <span className="font-semibold lg:hidden">สมัครเมื่อ: </span>
                            {formatBangkokDateTime(w.createdAt)}
                          </p>
                          <p style={{ color: INK_2 }}>
                            <span className="font-semibold lg:hidden">ยกเลิกเมื่อ: </span>
                            <span className="hidden lg:inline" aria-hidden="true">→ </span>
                            {formatBangkokDateTime(w.withdrawnAt)}
                          </p>
                        </div>

                        {/* Col 8: Reason */}
                        <p className="min-w-0 break-words text-xs leading-6" style={{ color: w.reason?.trim() ? INK_2 : INK_3 }}>
                          <span className="font-semibold lg:hidden">เหตุผล: </span>
                          {w.reason?.trim() ? w.reason.trim() : '— ไม่ได้ระบุ —'}
                        </p>

                        {/* Col 9: Permanent delete (opens the confirmation strip below the row) */}
                        {can.deleteApplication && (
                          <div className="lg:justify-self-end">
                            <button
                              id={`purge-btn-${w.id}`}
                              type="button"
                              disabled={purging}
                              aria-expanded={confirming}
                              aria-controls={confirming ? `purge-strip-${w.id}` : undefined}
                              aria-label={`ลบใบสมัคร ${w.id} (${w.fullName}) ถาวร`}
                              onClick={() => (confirming ? cancelPurge(w.id) : setPurgeConfirmId(w.id))}
                              className={`shrink-0 ${PILL_DANGER}`}
                              style={{
                                borderColor: DANGER,
                                color: DANGER,
                                backgroundColor: confirming
                                  ? 'color-mix(in srgb, var(--color-danger) 10%, transparent)'
                                  : undefined,
                              }}
                            >
                              <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
                              <span className="whitespace-nowrap">ลบถาวร</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Permanent delete confirmation: one explicit confirm, separated by a danger hairline. */}
                      {can.deleteApplication && confirming && (
                        <div
                          id={`purge-strip-${w.id}`}
                          role="region"
                          aria-label={`ยืนยันการลบถาวร ${w.id}`}
                          className="border-t px-5 py-4"
                          style={{ borderColor: DANGER }}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelPurge(w.id);
                            }
                          }}
                        >
                          <p className="text-sm font-semibold leading-7" style={{ color: DANGER }}>
                            ลบใบสมัคร <span className="font-mono tabular-nums">{w.id}</span> ({w.fullName}) ออกจากระบบถาวร?
                          </p>
                          <p className="mt-0.5 text-sm leading-7" style={{ color: INK_2 }}>
                            ข้อมูลผู้สมัคร ประวัติสถานะ และสลิป (ถ้ามี) จะถูกลบทั้งหมดและกู้คืนไม่ได้ ใช้กับใบสมัครทดลองหรือใบสมัครซ้ำเท่านั้น
                            หากผู้สมัครตัวจริงอาจเปลี่ยนใจกลับมา ให้เก็บรายการนี้ไว้
                          </p>
                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={purging}
                              aria-busy={purging || undefined}
                              onClick={() => void handlePurgeWithdrawn(w, nextId)}
                              className={`${PILL_DANGER} disabled:opacity-60`}
                              style={{
                                borderColor: DANGER,
                                color: DANGER,
                                backgroundColor: 'color-mix(in srgb, var(--color-danger) 10%, transparent)',
                              }}
                            >
                              <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
                              {purging ? 'กำลังลบ…' : 'ยืนยันลบถาวร'}
                            </button>
                            <button
                              type="button"
                              disabled={purging}
                              onClick={() => cancelPurge(w.id)}
                              className={`inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2 text-sm underline underline-offset-4 disabled:opacity-50 ${FOCUS}`}
                              style={{ color: INK_2 }}
                            >
                              ยกเลิก
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                    );
                  })}
                </ul>
            )}

            {isWithdrawnTab && withdrawnLoading && withdrawnApps.length === 0 && !withdrawnError && (
              <div
                aria-hidden="true"
                className="mt-4 overflow-hidden rounded-[24px] border"
                style={{ borderColor: RULE, backgroundColor: BG_CARD }}
              >
                {[0, 1, 2].map((i) => (
                  <div key={i} className="border-b px-5 py-5 last:border-b-0" style={{ borderColor: RULE }}>
                    <div
                      className="h-3 w-24 animate-pulse rounded-full motion-reduce:animate-none"
                      style={{ backgroundColor: SURFACE_SUBTLE }}
                    />
                    <div
                      className="mt-3 h-4 w-56 animate-pulse rounded-full motion-reduce:animate-none"
                      style={{ backgroundColor: SURFACE_SUBTLE }}
                    />
                  </div>
                ))}
              </div>
            )}

            {isWithdrawnTab && !withdrawnLoading && !withdrawnError && visibleWithdrawn.length === 0 && (
              <div
                className="mt-4 rounded-[24px] border px-6 py-16 text-center"
                style={{ borderColor: RULE, backgroundColor: BG_CARD }}
              >
                <p className="text-base leading-[1.75]" style={{ color: searching ? INK_2 : INK_3 }}>
                  {searching
                    ? `ไม่พบผู้สมัครที่ตรงกับคำค้นหา '${stripZeroWidth(query).trim()}'`
                    : 'ยังไม่มีผู้สมัครที่ยกเลิกเอง'}
                </p>
              </div>
            )}

            {/* Loading skeleton (first load only) */}
            {!isWithdrawnTab && busy && apps.length === 0 && (
              <div
                aria-hidden="true"
                className="mt-4 overflow-hidden rounded-[24px] border"
                style={{ borderColor: RULE, backgroundColor: BG_CARD }}
              >
                {[0, 1, 2].map((i) => (
                  <div key={i} className="border-b px-5 py-5 last:border-b-0" style={{ borderColor: RULE }}>
                    <div
                      className="h-3 w-24 animate-pulse rounded-full motion-reduce:animate-none"
                      style={{ backgroundColor: SURFACE_SUBTLE }}
                    />
                    <div
                      className="mt-3 h-4 w-56 animate-pulse rounded-full motion-reduce:animate-none"
                      style={{ backgroundColor: SURFACE_SUBTLE }}
                    />
                  </div>
                ))}
              </div>
            )}

            {!isWithdrawnTab && !busy && visible.length === 0 && (
              <div
                ref={emptyStateRef}
                tabIndex={-1}
                className={`mt-4 rounded-[24px] border px-6 py-16 text-center ${FOCUS}`}
                style={{ borderColor: RULE, backgroundColor: BG_CARD }}
              >
                {searching ? (
                  <>
                    <p className="text-base leading-[1.75]" style={{ color: INK_2 }}>
                      ไม่พบผู้สมัครที่ตรงกับคำค้นหา '{stripZeroWidth(query).trim()}'
                    </p>
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className={`mt-4 ${pillGhost}`}
                      style={{ borderColor: RULE, color: INK }}
                    >
                      ล้างคำค้นหา
                    </button>
                  </>
                ) : (
                  <motion.div
                    key={filter}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22, ease: EASE_OUT }}
                  >
                  {filter === 'SLIP_PENDING' && apps.length > 0 && (
                    <CircleCheck aria-hidden="true" size={28} strokeWidth={1.5} className="mx-auto mb-3" style={{ color: SUCCESS }} />
                  )}
                  <p className="text-base leading-[1.75]" style={{ color: INK_3 }}>
                    {apps.length === 0
                      ? 'ยังไม่มีใบสมัครเข้ามา เมื่อมีผู้สมัครรายชื่อจะแสดงที่นี่'
                      : filter === 'SLIP_PENDING'
                        ? 'ไม่มีสลิปรอตรวจในขณะนี้'
                        : filter === 'AWAITING_PAY'
                          ? 'ทุกคนที่ได้สิทธิ์ส่งสลิปแล้ว'
                          : 'ไม่มีใบสมัครในสถานะนี้'}
                  </p>
                  </motion.div>
                )}
              </div>
            )}

            {source && (import.meta.env.DEV || source !== 'LIVE GO API') && (
              <p className="mt-8 text-xs" style={{ color: INK_3 }}>
                แหล่งข้อมูล <span className="font-mono tabular-nums">{source}</span>
              </p>
            )}
          </section>
          </div>
            </div>
          </div>

          {/* Desktop: one sheet per applicant; it opens on the details and switches to edit mode in place. */}
          <AnimatePresence>
            {sheetEdit && detailApp && (
              <ProfileEditSheet
                key={detailApp.id}
                labelledBy={`sheet-title-${detailApp.id}`}
                onClosed={() => {
                  if (slipPanelRef.current) focusSlipPanel();
                  else document.getElementById(`detail-btn-${detailApp.id}`)?.focus();
                }}
                bodyKey={sheetEditing ? 'edit' : 'view'}
                onRequestClose={() => {
                  if (sheetEditing) editCloseRef.current?.(closeApplicantView);
                  else closeApplicantView();
                }}
                header={<EditSheetHeader app={detailApp} editing={sheetEditing} />}
                actions={
                  !sheetEditing && can.editProfile && token ? (
                    <button
                      id={`edit-btn-${detailApp.id}`}
                      type="button"
                      onClick={() => enterEdit(detailApp)}
                      aria-label="แก้ไขข้อมูล"
                      title="แก้ไขข้อมูล"
                      className={`flex size-11 items-center justify-center rounded-full transition-colors hover:bg-[var(--bg-surface)] ${FOCUS}`}
                      style={{ color: TECH }}
                    >
                      <Pencil aria-hidden="true" size={18} strokeWidth={1.5} />
                    </button>
                  ) : null
                }
              >
                {sheetEditing && token ? (
                  <AdminProfileEditor
                    key={detailApp.id}
                    layout="sheet"
                    requestCloseRef={editCloseRef}
                    app={detailApp}
                    token={token}
                    onSaved={onProfileSaved}
                    onClose={exitEdit}
                    onAuthError={handleAuthError}
                    onDirtyChange={setEditingDirty}
                  />
                ) : (
                  <div className="px-6 pb-8 pt-5" role="region" aria-label={`รายละเอียดใบสมัคร ${detailApp.id}`}>
                    {renderDetailBody(detailApp, 'sheet')}
                  </div>
                )}
              </ProfileEditSheet>
            )}
          </AnimatePresence>

          <SlipLightbox
            src={slipImage.url}
            open={lightboxOpen && Boolean(slipImage.url)}
            onClose={() => setLightboxOpen(false)}
          />
        </>
      )}
    </div>
    </MotionConfig>
  );
}
