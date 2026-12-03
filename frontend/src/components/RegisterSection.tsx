/**
 * /register — editorial split-screen wizard.
 *
 * Desktop: dark sticky sidebar (vertical stepper) + paper form canvas.
 * Mobile:  sidebar collapses into a sticky top bar with a progress meter.
 *
 * Steps 01–05 are form steps; 06 is the receipt/payment state after submit.
 * All form state lives here, so going back and forth never loses input.
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, FormEvent, KeyboardEvent, ReactNode } from 'react';
import { gsap } from 'gsap';
import { ArrowLeft, ArrowRight, Check, Clock, Moon, RotateCw, Sun, TriangleAlert } from 'lucide-react';
import {
  ApiHttpError,
  REFERRAL_GROUPS,
  REFERRAL_OTHER_MAX,
  fetchPublicSettings,
  sanitizeDigits,
  stripZeroWidth,
  submitApplication,
  type ApiSource,
  type Application,
  type ApplicationPayload,
  type ReferralCode,
  type ReferralGroup,
  type ShirtSize,
} from '../lib/api';
import {
  DOCS_READY,
  REGISTRATION_CLOSE_AT,
  REGISTRATION_OPEN_AT,
  formatBangkokTime,
  formatThaiDateFull,
  formatThaiDateNoYear,
} from '../lib/camp-facts';
import { canonicalProvince } from '../lib/provinces';
import { ProvinceCombobox } from './ProvinceCombobox';
import {
  ALLERGIES_MAX,
  DIETARY_QUICK_OPTIONS,
  EMPTY_FORM,
  FB_URL,
  CAMP_FEE_TEXT,
  GRADES,
  NAME_PREFIXES,
  GRADE_OTHER,
  GRADE_OTHER_MAX,
  gradeValue,
  LAST_FORM_STEP,
  MEDICAL_CONDITIONS_MAX,
  MOCK_FORM,
  MOTIVATION_MAX,
  NICKNAME_MAX,
  RECEIPT_META,
  RECEIPT_STEP,
  MAX_CAPACITY,
  SHIRT_SIZES,
  SIZE_CHEST,
  SIZE_LENGTH,
  STAFF_CONTACTS,
  STEPS,
  TOTAL_STEPS,
  cleanSingleLine,
  facebookPayload,
  firstErrorKey,
  firstMissingReferralSubgroup,
  formatCampFee,
  formatPhone,
  formatReferralLabels,
  orderedReferralSources,
  validateField,
  validateStep,
  type FieldErrors,
  type FieldKey,
  type FormState,
  PAYMENT_WINDOW_DAYS,
  PAYMENT_WINDOW_HOURS,
} from './register/model';
import { FieldError, FieldShell, StepHeader, TextField } from './register/parts';
import { SizeChips } from './register/SizeChips';
import { Receipt } from './register/Receipt';
import { TurnstileField, type TurnstileFieldHandle } from './register/TurnstileField';
import {
  clearDraft,
  clearIdempotencyKey,
  clearReceipt,
  loadDraft,
  loadIdempotencyKey,
  loadReceipt,
  newIdempotencyKey,
  saveDraft,
  saveIdempotencyKey,
  saveReceipt,
} from './register/storage';
import '../styles/register.css';

type GateState = 'checking' | 'open' | 'pre_open' | 'full' | 'closed' | 'error';

const GATE_COPY: Record<Exclude<GateState, 'checking' | 'open'>, { title: string; body: string }> = {
  pre_open: {
    title: 'ยังไม่เปิดรับสมัคร',
    body: 'แบบฟอร์มจะเปิดให้กรอกทันทีเมื่อถึงกำหนด ระหว่างนี้สามารถอ่านรายละเอียดค่ายและเตรียมข้อมูลส่วนตัวไว้ล่วงหน้าได้',
  },
  full: {
    title: 'ที่นั่งเต็มจำนวนแล้ว',
    body: 'ขณะนี้มีผู้สมัครครบตามจำนวนที่รับแล้ว หากมีผู้สละสิทธิ์ระบบจะคืนที่นั่งว่างให้สมัครได้ทันที (กด “ลองใหม่อีกครั้ง” หรือรีเฟรชหน้านี้เพื่อตรวจสอบที่นั่ง) สำหรับน้องที่สมัครทันแล้ว สามารถส่งสลิปและดูสถานะได้ที่หน้าตรวจสอบสถานะ หรือติดตามข่าวสารทางเพจ Facebook ของโครงการ',
  },
  closed: {
    title: 'ปิดรับสมัครแล้ว',
    body: 'ปิดรับใบสมัครตามกำหนดการแล้ว หากมีข้อสงสัยติดต่อทีมงานผ่านเพจ Facebook ของโครงการ',
  },
  // AGENTS §8: when the server can't be reached, say so and offer a retry — never guess a state.
  error: {
    title: 'ตรวจสอบสถานะการรับสมัครไม่ได้ในขณะนี้',
    body: 'เชื่อมต่อระบบรับสมัครไม่สำเร็จ อาจเป็นเพราะสัญญาณอินเทอร์เน็ต ลองใหม่อีกครั้งในอีกสักครู่',
  },
};

/** Longest delay setTimeout accepts (about 24.8 days); a later opening re-schedules on wake-up. */
const MAX_TIMER_MS = 2_147_483_647;

const isTextEntry = (el: EventTarget | null) =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !['radio', 'checkbox', 'button', 'submit'].includes(el.type));

const timeText = (ms: number) =>
  new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Wraps digit runs in IBM Plex Mono; Thai text stays in the sans face (AGENTS §5.1). */
function monoDigits(text: string): ReactNode[] {
  return text
    .split(/(\d[\d:]*)/)
    .map((part, i) => (i % 2 === 1 ? <span key={i} className="font-mono tabular-nums">{part}</span> : part));
}

function formatThaiOpenDateTime(ms: number): string {
  const d = new Date(ms);
  const datePart = d.toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Bangkok',
  });
  const timePart = d.toLocaleTimeString('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Bangkok',
  });
  return `${datePart} เวลา ${timePart} น.`;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return days > 0 ? `${days} วัน ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}

/* Cloudflare Turnstile (bot check on submit). The public site key is inlined by Astro at build time.
   widget: render it and require a token. dev-skip: `astro dev` without a key, the API bypasses the
   check too. missing-key: a production build without a key can never pass the server's check. */
const TURNSTILE_SITE_KEY = String(import.meta.env.PUBLIC_TURNSTILE_SITE_KEY ?? '').trim();
const CAPTCHA_MODE: 'widget' | 'dev-skip' | 'missing-key' = TURNSTILE_SITE_KEY
  ? 'widget'
  : import.meta.env.DEV
    ? 'dev-skip'
    : 'missing-key';
const CAPTCHA_FAILED_MESSAGE = 'การยืนยันตัวตนไม่ผ่านหรือหมดอายุ กรุณายืนยันใหม่อีกครั้งแล้วกดส่งอีกครั้ง';
const CAPTCHA_MISSING_MESSAGE = 'ยังไม่ได้ยืนยันตัวตน กรุณารอให้ช่องยืนยันด้านบนขึ้นเครื่องหมายถูก แล้วกดส่งใบสมัครอีกครั้ง';
const CAPTCHA_UNAVAILABLE_MESSAGE = 'ระบบยืนยันตัวตนยังไม่พร้อมใช้งาน ใบสมัครจึงยังส่งไม่ได้ กรุณาแจ้งทีมงานค่าย';

type ErrorBannerState = { text: string; withContacts?: boolean };

function ContactLinks({ inline = true }: { inline?: boolean }) {
  const linkClass = inline ? 'rw-inline-link' : undefined;
  return (
    <>
      <a href={FB_URL} className={linkClass} target="_blank" rel="noopener noreferrer">
        เพจ Facebook โครงการ
      </a>
      {' · '}
      {STAFF_CONTACTS.map((c, idx) => (
        <Fragment key={c.tel}>
          {idx > 0 && ' / '}
          <a href={`tel:${c.tel}`} className={linkClass ? `${linkClass} font-mono tabular-nums` : 'font-mono tabular-nums'}>
            {c.phone}
          </a>{' '}
          · {c.name}
        </Fragment>
      ))}
    </>
  );
}

/**
 * Thai copy for a failed submit. A connection failure is always safe to retry: the resend carries
 * the same X-Idempotency-Key, so the server returns the saved application instead of a duplicate.
 */
function describeSubmitError(err: unknown): ErrorBannerState {
  if (err instanceof ApiHttpError) {
    switch (err.code) {
      case 'DUPLICATE_APPLICATION':
        return {
          text: 'เบอร์โทรศัพท์หรืออีเมลนี้เคยใช้สมัครแล้ว จึงไม่บันทึกใบสมัครซ้ำ ตรวจสอบใบสมัครเดิมได้ที่หน้าตรวจสอบสถานะด้วยรหัสใบสมัครจากอีเมล หากจำรหัสไม่ได้ติดต่อทีมงาน',
          withContacts: true,
        };
      case 'FORFEITED_APPLICATION':
        return {
          text: 'เบอร์โทรศัพท์หรืออีเมลนี้เคยสมัครแล้วแต่หมดสิทธิ์ เนื่องจากไม่ได้ชำระเงินภายในกำหนด จึงสมัครใหม่ด้วยข้อมูลนี้ไม่ได้ หากต้องการสมัครอีกครั้งกรุณาติดต่อพี่ค่าย',
          withContacts: true,
        };
      case 'IDEMPOTENCY_KEY_REUSED':
        return {
          text: 'แบบฟอร์มนี้เคยส่งใบสมัครด้วยเบอร์โทรศัพท์อื่นไปแล้ว ตรวจสอบใบสมัครเดิมได้ที่หน้าตรวจสอบสถานะ หากต้องการสมัครด้วยข้อมูลชุดนี้ ตรวจเบอร์โทรศัพท์ให้ถูกต้องแล้วกดส่งอีกครั้ง (ข้อมูลที่กรอกยังอยู่ครบ)',
        };
      case 'RATE_LIMITED': {
        const wait = err.retryAfterSeconds ? ` ${err.retryAfterSeconds} วินาที` : 'สักครู่';
        return { text: `มีการส่งข้อมูลถี่เกินไป ข้อมูลที่กรอกยังอยู่ครบ กรุณารอ${wait}แล้วกดส่งอีกครั้ง` };
      }
      case 'REGISTRATION_CLOSED':
        return {
          text: 'ขณะนี้ปิดรับใบสมัครแล้ว ใบสมัครยังไม่ถูกบันทึก หากมีข้อสงสัยติดต่อทีมงาน',
          withContacts: true,
        };
      case 'QUOTA_FULL':
        return {
          text: 'ที่นั่งเต็มจำนวนพอดีในจังหวะที่ส่ง ใบสมัครจึงยังไม่ถูกบันทึก ข้อมูลที่กรอกยังอยู่ครบ หากมีผู้สละสิทธิ์ระบบจะเปิดรับเพิ่มอัตโนมัติ สามารถกดส่งอีกครั้งได้ทันที',
        };
      case 'CAPTCHA_FAILED':
        return { text: CAPTCHA_FAILED_MESSAGE };
      case 'PAYLOAD_TOO_LARGE':
        return { text: 'ขนาดข้อมูลที่ส่งเกินกว่าที่ระบบกำหนด กรุณาลดความยาวข้อความในช่องความสนใจแล้วลองใหม่อีกครั้ง' };
      case 'SERVICE_UNAVAILABLE':
        // 503: the midnight queue timed out, settings were unreachable, or Cloudflare could not be
        // asked to verify the captcha. Nothing was saved.
        return {
          text: 'ระบบยุ่งหรือตรวจสอบการยืนยันตัวตนไม่ได้ชั่วคราว (อาจมีผู้สมัครพร้อมกันจำนวนมาก) ใบสมัครยังไม่ถูกบันทึก ข้อมูลที่กรอกยังอยู่ครบ รอสักครู่แล้วกดส่งอีกครั้งได้เลย ระบบจะไม่บันทึกใบสมัครซ้ำ',
          withContacts: true,
        };
      case 'VALIDATION_ERROR': {
        const msg = err.message.toLowerCase();
        if (msg.includes('outdated')) {
          return { text: 'แบบฟอร์มในหน้านี้เป็นรุ่นเก่า (ตารางไซส์เสื้อเปลี่ยนแล้ว) ใบสมัครยังไม่ถูกบันทึก กรุณารีเฟรชหน้านี้แล้วเลือกไซส์เสื้อใหม่อีกครั้ง' };
        }
        if (msg.includes('facebookname')) {
          return { text: 'ชื่อใน Facebook ไม่ถูกต้องหรือยาวเกิน 100 ตัวอักษร กรุณากลับไปแก้ไขในขั้นตอนที่ 1 หรือเว้นว่างไว้' };
        }
        if (msg.includes('facebook')) {
          return { text: 'ลิงก์โปรไฟล์ Facebook ไม่ถูกต้อง กรุณากลับไปแก้ไขในขั้นตอนที่ 1 (เช่น facebook.com/ชื่อผู้ใช้) หรือเว้นว่างไว้' };
        }
        if (msg.includes('parent phone')) {
          return { text: 'เบอร์โทรศัพท์ผู้ปกครองต้องเป็นตัวเลข 10 หลักและขึ้นต้นด้วย 0' };
        }
        if (msg.includes('phone')) {
          return { text: 'เบอร์โทรศัพท์ต้องเป็นตัวเลข 10 หลักและขึ้นต้นด้วย 0' };
        }
        if (msg.includes('email')) {
          return { text: 'รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีเมลอีกครั้ง' };
        }
        if (msg.includes('shirt')) {
          return { text: 'ขนาดเสื้อไม่ถูกต้อง กรุณาเลือกไซส์ใหม่อีกครั้ง' };
        }
        if (msg.includes('grade')) {
          return { text: 'ระดับชั้นไม่ถูกต้อง กรุณาตรวจสอบข้อมูลระดับชั้นอีกครั้ง' };
        }
        if (msg.includes('province')) {
          return { text: 'จังหวัดไม่ถูกต้อง กรุณากลับไปเลือกจังหวัดจากรายการอีกครั้ง' };
        }
        if (msg.includes('referral')) {
          return { text: 'ข้อมูลช่องทางที่รู้จักค่ายไม่ถูกต้อง กรุณากลับไปตรวจสอบขั้นตอนที่ 4 อีกครั้ง' };
        }
        if (msg.includes('idempotency')) {
          return { text: 'รหัสอ้างอิงคำขอไม่ถูกต้อง กรุณารีเฟรชหน้านี้แล้วลองส่งใหม่อีกครั้ง' };
        }
        if (msg.includes('too long') || msg.includes('character')) {
          return { text: 'ข้อความบางช่องยาวเกินกำหนด กรุณาตรวจสอบความยาวข้อมูลแล้วลองส่งอีกครั้ง' };
        }
        return { text: 'ข้อมูลที่กรอกไม่ผ่านการตรวจสอบ กรุณาตรวจทานข้อมูลในแต่ละขั้นตอนแล้วลองส่งอีกครั้ง' };
      }
    }
    if (err.status === 403) {
      return { text: 'ระบบปิดรับใบสมัครในขณะนี้ ใบสมัครยังไม่ถูกบันทึก', withContacts: true };
    }
    if (err.status >= 400 && err.status < 500) {
      return { text: 'ระบบไม่รับข้อมูลบางส่วน ใบสมัครยังไม่ถูกบันทึก กรุณาตรวจทานข้อมูลแล้วลองส่งใหม่อีกครั้ง' };
    }
  }
  return {
    text: 'ส่งใบสมัครไม่สำเร็จเนื่องจากการเชื่อมต่อขัดข้อง ข้อมูลที่กรอกยังอยู่ครบ กรุณากดส่งอีกครั้ง ระบบจะไม่บันทึกใบสมัครซ้ำ',
    withContacts: true,
  };
}

const ICON = { size: 18, strokeWidth: 1.5, 'aria-hidden': true } as const;

/* ───────────────────────── Theme toggle ─────────────────────────
   Same storage key / classes as SiteNav, so the choice carries across pages
   and the inline anti-FOUC script in BaseLayout keeps working. Icon swap is
   pure CSS (html.dark) so there is no flash before hydration. */
function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const read = () => setDark(document.documentElement.classList.contains('dark'));
    read();
    window.addEventListener('theme-changed', read);
    document.addEventListener('astro:after-swap', read);
    return () => {
      window.removeEventListener('theme-changed', read);
      document.removeEventListener('astro:after-swap', read);
    };
  }, []);

  function toggle() {
    const next = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', next);
    document.documentElement.setAttribute('data-theme', next ? 'dark' : 'light');
    try {
      localStorage.setItem('comcamp-theme', next ? 'dark' : 'light');
    } catch {
      /* storage blocked (private mode / in-app browser): the choice just won't persist */
    }
    window.dispatchEvent(new CustomEvent('theme-changed', { detail: { dark: next } }));
    setDark(next);
  }

  return (
    <button
      type="button"
      className="rw-theme"
      onClick={toggle}
      aria-pressed={dark}
      aria-label="สลับโหมดสว่าง/มืด (Light / Dark Mode)"
      title="สลับโหมดสว่าง/มืด"
    >
      <Sun className="rw-ic-sun" {...ICON} />
      <Moon className="rw-ic-moon" {...ICON} />
    </button>
  );
}

/* ───────────────────────── Sidebar stepper ───────────────────────── */

type StepState = 'active' | 'done' | 'visited' | 'upcoming';

function Stepper({
  current,
  furthest,
  locked,
  dir,
  onJump,
}: {
  current: number;
  furthest: number;
  locked: boolean;
  dir: 'init' | 'next' | 'back';
  onJump: (i: number) => void;
}) {
  const labels = [...STEPS.map((s) => s.label), RECEIPT_META.label];

  const stateOf = (i: number): StepState => {
    if (current < 0) return 'upcoming';
    if (i === current) return 'active';
    if (i < furthest) return 'done';
    if (i === furthest) return 'visited';
    return 'upcoming';
  };

  return (
    <ol className="rw-stepper" data-dir={dir}>
      {labels.map((label, i) => {
        const state = stateOf(i);
        const clickable = !locked && (state === 'done' || state === 'visited');
        const dot = (
          <span className="rw-step__dot" aria-hidden="true">
            {state === 'done' ? <Check size={15} strokeWidth={2} /> : <span className="font-mono">{i + 1}</span>}
          </span>
        );
        return (
          <li key={label} className="rw-step" data-state={state} data-line={current >= 0 && i < current ? 'on' : undefined}>
            {clickable ? (
              <button type="button" className="rw-step__row" onClick={() => onJump(i)}>
                {dot}
                <span className="rw-step__label">{label}</span>
                <span className="sr-only">{state === 'done' ? ' (เสร็จแล้ว กดเพื่อกลับไปแก้ไข)' : ' (กดเพื่อไปยังขั้นตอนนี้)'}</span>
              </button>
            ) : (
              <div className="rw-step__row" aria-current={state === 'active' ? 'step' : undefined}>
                {dot}
                <span className="rw-step__label">{label}</span>
                {state === 'done' && <span className="sr-only"> (เสร็จแล้ว)</span>}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* ───────────────────────── Review card ───────────────────────── */

function ReviewGroup({
  title,
  onEdit,
  rows,
}: {
  title: string;
  onEdit: () => void;
  rows: [string, ReactNode][];
}) {
  return (
    <section className="rw-group">
      <div className="rw-group__head">
        <h3 className="rw-group__title">{title}</h3>
        <button type="button" className="rw-textlink rw-textlink--btn" onClick={onEdit}>
          แก้ไข<span className="sr-only">{title}</span>
        </button>
      </div>
      <dl className="rw-dl">
        {rows.map(([k, v]) => (
          <div className="rw-dl__row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const Empty = () => <span className="rw-muted">ไม่ได้กรอก</span>;

/* ───────────────────────── Wizard ───────────────────────── */

export function RegisterSection() {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [consent, setConsent] = useState(false);
  const [step, setStep] = useState(0);
  /** Which way the last move went, so the next step body and stepper move in that direction ('init' skips sideways slide & arrival delay on mount). */
  const [dir, setDir] = useState<'init' | 'next' | 'back'>('init');
  const [furthest, setFurthest] = useState(0);
  const [returnTo, setReturnTo] = useState<number | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorBannerState | null>(null);
  const [appId, setAppId] = useState<string | null>(null);
  const [source, setSource] = useState<ApiSource | null>(null);
  const [gate, setGate] = useState<GateState>('checking');
  const [draftReady, setDraftReady] = useState(false);
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [typing, setTyping] = useState(false);
  const [live, setLive] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const captchaRef = useRef<TurnstileFieldHandle>(null);
  /** Success notice after a self-service withdrawal. */
  const [notice, setNotice] = useState<string | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const rulesRef = useRef<HTMLElement>(null);
  const rulesAnimatedRef = useRef(false);
  const noticeFocus = useRef(false);
  const [seats, setSeats] = useState(MAX_CAPACITY);
  const [feeText, setFeeText] = useState(CAMP_FEE_TEXT);
  const [opensAtMs, setOpensAtMs] = useState<number | null>(null);
  /** Closing time shown in the Step 01 rules; live from /api/settings/public, camp-facts until it arrives. */
  const [closesAtMs, setClosesAtMs] = useState(() => Date.parse(REGISTRATION_CLOSE_AT));
  const [offsetMs, setOffsetMs] = useState(0);
  const [countdownMs, setCountdownMs] = useState<number | null>(null);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const errorBannerRef = useRef<HTMLDivElement>(null);
  const focusErrorBanner = useRef(false);
  const submittingRef = useRef(false);
  /** X-Idempotency-Key of the current attempt. Mirrors sessionStorage (register/storage.ts) and
      keeps working in memory where storage is blocked. Empty until the first submit. */
  const idemKeyRef = useRef('');
  const gateRun = useRef(0);
  /** Timer that re-checks the gate when registration opens (pre_open only). */
  const openTimer = useRef<number | undefined>(undefined);
  const pending = useRef<{ field?: FieldKey; heading?: boolean } | null>(null);
  const isDev = Boolean(import.meta.env.DEV);

  /** Polite screen-reader announcement; a trailing NBSP forces a repeat of the same text to be re-read. */
  const announce = (msg: string) => setLive((prev) => (prev === msg ? `${msg} ` : msg));

  /* Registration gate — server-authoritative. Query overrides are dev-only. */
  const checkGate = useCallback(function checkGateNow(fresh = false) {
    const run = ++gateRun.current;
    window.clearTimeout(openTimer.current);
    setGate('checking');
    fetchPublicSettings({ fresh })
      .then(({ settings, offsetMs: serverOffset, live: reachable }) => {
        if (run !== gateRun.current) return;
        if (!reachable) return setGate('error');
        const serverNow = Date.now() + serverOffset;
        const parsedOpens = new Date(settings.registrationOpenAt).getTime();
        const opensAt = Number.isFinite(parsedOpens) ? parsedOpens : null;
        const parsedCloses = settings.registrationCloseAt ? new Date(settings.registrationCloseAt).getTime() : Number.NaN;
        const capacity = settings.maxCapacity && settings.maxCapacity > 0 ? settings.maxCapacity : MAX_CAPACITY;
        const remaining = Math.max(0, capacity - (settings.currentCount ?? 0));

        setSeats(capacity);
        if (settings.campFee !== null && settings.campFee !== undefined) {
          setFeeText(formatCampFee(settings.campFee));
        }
        setOffsetMs(serverOffset);
        setOpensAtMs(opensAt);
        if (Number.isFinite(parsedCloses)) setClosesAtMs(parsedCloses);

        if (opensAt !== null && serverNow < opensAt && !settings.isOpen) {
          setGate('pre_open');
          setCountdownMs(Math.max(0, opensAt - serverNow));
          // Students wait on this page for 09:00, and the copy promises the form opens by itself:
          // re-check when the server's opening time arrives. The 200–2000 ms jitter keeps every
          // waiting tab from asking at the same instant (AGENTS.md §8, Midnight Zero Jitter Buffer).
          const jitter = 200 + Math.random() * 1800;
          openTimer.current = window.setTimeout(() => checkGateNow(true), Math.min(opensAt - serverNow + jitter, MAX_TIMER_MS));
        } else if (!settings.isOpen) {
          setGate('closed');
        } else if (remaining <= 0) {
          setGate('full');
        } else {
          setGate('open');
        }
      })
      .catch(() => {
        if (run === gateRun.current) setGate('error');
      });
  }, []);

  useEffect(() => {
    if (gate !== 'pre_open' || opensAtMs === null) {
      setCountdownMs(null);
      return;
    }
    const tick = () => setCountdownMs(Math.max(0, opensAtMs - (Date.now() + offsetMs)));
    tick();
    const timer = window.setInterval(tick, 1000);
    const onWake = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now() + offsetMs;
      if (now >= opensAtMs) {
        checkGate(true);
      } else {
        tick();
        window.clearTimeout(openTimer.current);
        const jitter = 200 + Math.random() * 1800;
        openTimer.current = window.setTimeout(() => checkGate(true), Math.min(opensAtMs - now + jitter, MAX_TIMER_MS));
      }
    };
    document.addEventListener('visibilitychange', onWake);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [gate, opensAtMs, offsetMs, checkGate]);

  useEffect(() => {
    if (import.meta.env.DEV) {
      const p = new URLSearchParams(window.location.search);
      const devState = p.get('dev') || p.get('state') || p.get('test');
      const forced: Record<string, GateState> = { open: 'open', true: 'open', full: 'full', closed: 'closed', pre_open: 'pre_open', error: 'error' };
      if (devState && forced[devState]) return setGate(forced[devState]);
    }
    checkGate();
    return () => {
      gateRun.current++; // ignore a response that lands after unmount
      window.clearTimeout(openTimer.current);
    };
  }, [checkGate]);

  /* Restore: a receipt from this tab wins; otherwise a ≤24h draft. Runs once, after hydration. */
  useEffect(() => {
    const receipt = loadReceipt();
    if (receipt) {
      setAppId(receipt.id);
      setSource(receipt.source);
      setStep(RECEIPT_STEP);
      setFurthest(RECEIPT_STEP);
    } else {
      const draft = loadDraft();
      // A submission still unanswered in this tab (refresh after a timeout) keeps its key, so
      // the retry is replayed instead of duplicated.
      const pendingKey = loadIdempotencyKey();
      if (pendingKey) {
        idemKeyRef.current = pendingKey;
        saveIdempotencyKey(pendingKey);
      }
      if (draft) {
        setForm(draft.form);
        setRestoredAt(draft.savedAt);
        // Let the sidebar jump straight to the first step that still needs input.
        let reach = LAST_FORM_STEP;
        for (let i = 0; i < LAST_FORM_STEP; i++) {
          if (firstErrorKey(i, validateStep(i, draft.form, false))) {
            reach = i;
            break;
          }
        }
        setFurthest(reach);
      }
    }
    setDraftReady(true);
  }, []);

  /* Autosave (allowlisted fields only — see register/storage.ts). Stops once submitted. */
  useEffect(() => {
    if (!draftReady || appId) return;
    saveDraft(form);
  }, [form, draftReady, appId]);

  /* Focus management: move focus to the step heading after navigation, or to the
     first invalid field after a failed validation. Never steals focus on first mount. */
  useEffect(() => {
    const target = pending.current;
    if (!target) return;
    pending.current = null;
    if (target.field) {
      if (target.field === 'referralSources') {
        const missing = firstMissingReferralSubgroup(form);
        const targetId = missing ? `referral-opt-${missing.options[0].code}` : 'referralSources';
        document.getElementById(targetId)?.focus();
      } else {
        document.getElementById(target.field)?.focus();
      }
    } else {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [step, errors, appId]);

  useEffect(() => {
    if (error && focusErrorBanner.current) {
      focusErrorBanner.current = false;
      errorBannerRef.current?.focus({ preventScroll: true });
    }
  }, [error]);

  /* ── helpers ── */

  function show(next: number, focus: { field?: FieldKey; heading?: boolean }) {
    pending.current = focus;
    setTyping(false);
    setDir(next >= step ? 'next' : 'back');
    setStep(next);
    window.scrollTo({ top: 0 });
  }

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    // The idempotency key belongs to one applicant: the server refuses it for another phone number
    // (IDEMPOTENCY_KEY_REUSED). After the phone is edited the next send starts a fresh attempt.
    if (key === 'phone' && value !== form.phone) {
      clearIdempotencyKey();
      idemKeyRef.current = '';
    }
    setForm((f) => ({ ...f, [key]: value }));
    // Only re-check a field that is already showing an error — never nag while typing.
    if (errors[key]) {
      const message = validateField(key, { ...form, [key]: value }, consent);
      setErrors((e) => ({ ...e, [key]: message }));
    }
  }

  function blur(key: FieldKey) {
    const message = validateField(key, form, consent);
    if (message && message !== errors[key]) announce(message);
    setErrors((e) => (e[key] === message ? e : { ...e, [key]: message }));
  }

  function failAt(i: number, errs: FieldErrors) {
    const bad = firstErrorKey(i, errs);
    const count = Object.values(errs).filter(Boolean).length;
    announce(count > 1 ? `ข้อมูลยังไม่ครบหรือไม่ถูกต้อง ${count} ช่อง` : 'ข้อมูลยังไม่ครบหรือไม่ถูกต้อง 1 ช่อง');
    setErrors(errs);
    setError(null);
    if (i === step) pending.current = { field: bad };
    else show(i, { field: bad });
  }

  /* ── navigation ── */

  function handleNext() {
    if (busy || submittingRef.current) return;
    if (gate !== 'open') {
      const msg = 'ยังไม่เปิดรับสมัครในขณะนี้ กรุณาตรวจสอบอีกครั้งเมื่อถึงกำหนดเปิดรับ';
      focusErrorBanner.current = true;
      setError({ text: msg, withContacts: true });
      announce(msg);
      return;
    }
    setError(null);
    const errs = validateStep(step, form, consent);
    // The captcha is checked like the consent box: a clear inline message, never a silent no-op.
    const captchaMissing = step === LAST_FORM_STEP && CAPTCHA_MODE !== 'dev-skip' && !turnstileToken;
    if (captchaMissing) {
      setCaptchaError(CAPTCHA_MODE === 'missing-key' ? CAPTCHA_UNAVAILABLE_MESSAGE : CAPTCHA_MISSING_MESSAGE);
    }
    if (firstErrorKey(step, errs)) return failAt(step, errs);
    if (captchaMissing) {
      announce(CAPTCHA_MODE === 'missing-key' ? CAPTCHA_UNAVAILABLE_MESSAGE : CAPTCHA_MISSING_MESSAGE);
      if (captchaRef.current) captchaRef.current.focus();
      else document.getElementById('captcha-err')?.focus();
      return;
    }

    setErrors({});
    if (step === LAST_FORM_STEP) {
      void submit();
      return;
    }
    if (returnTo !== null) {
      for (let i = step + 1; i < returnTo; i++) {
        const betweenErrs = validateStep(i, form, consent);
        if (firstErrorKey(i, betweenErrs)) return failAt(i, betweenErrs);
      }
    }
    const next = returnTo ?? step + 1;
    setReturnTo(null);
    setFurthest((f) => Math.max(f, next));
    show(next, { heading: true });
  }

  function goBack() {
    if (step === 0) return;
    setReturnTo(null);
    setError(null);
    setErrors({});
    show(step - 1, { heading: true });
  }

  /** Sidebar jump. Backwards is free; forwards re-validates every step in between. */
  function goTo(target: number) {
    if (appId || gate !== 'open' || target === step || target > furthest) return;
    setError(null);
    for (let i = step; i < target; i++) {
      const errs = validateStep(i, form, consent);
      if (firstErrorKey(i, errs)) return failAt(i, errs); // blocked: keep returnTo so the user still lands on review
    }
    setReturnTo(null);
    setErrors({});
    show(target, { heading: true });
  }

  function editFromReview(i: number) {
    setReturnTo(LAST_FORM_STEP);
    setError(null);
    setErrors({});
    show(i, { heading: true });
  }

  /* ── submit ── */

  async function submit() {
    if (submittingRef.current) return;

    // Re-check every step: a step revisited from the sidebar may have been edited into an invalid state.
    for (let i = 0; i <= LAST_FORM_STEP; i++) {
      const errs = validateStep(i, form, consent);
      if (firstErrorKey(i, errs)) return failAt(i, errs);
    }

    submittingRef.current = true; // ref, not state: blocks a double tap before React re-renders
    setBusy(true);
    setError(null);
    setCaptchaError(null);

    const finish = (app: Application, src: ApiSource) => {
      // Answered (201, or 200 replay): the attempt is settled; a next application gets a new key.
      clearIdempotencyKey();
      idemKeyRef.current = '';
      clearDraft();
      setTyping(false);
      setNotice(null);
      saveReceipt(app.id, src);
      pending.current = { heading: true };
      setAppId(app.id);
      setSource(src);
      setDir('next');
      setStep(RECEIPT_STEP);
      setFurthest(RECEIPT_STEP);
      window.scrollTo({ top: 0 });
    };

    try {
      const referralSources = orderedReferralSources(form);
      const referralOtherText = referralSources.includes('other')
        ? stripZeroWidth(form.referralOther).trim()
        : '';
      const payload: ApplicationPayload = {
        prefix: form.prefix,
        fullName: cleanSingleLine(form.fullName),
        nickname: cleanSingleLine(form.nickname),
        // Digits only: drops zero-width characters and hyphens pasted from LINE (§9.2.2).
        phone: sanitizeDigits(form.phone),
        email: stripZeroWidth(form.email).replace(/\s+/g, ''),
        parentName: cleanSingleLine(form.parentName),
        parentRelation: cleanSingleLine(form.parentRelation),
        parentPhone: sanitizeDigits(form.parentPhone),
        school: cleanSingleLine(form.school),
        province: canonicalProvince(form.province) ?? cleanSingleLine(form.province),
        grade: gradeValue(form),
        shirtSize: form.shirtSize as ShirtSize,
        motivation: stripZeroWidth(form.motivation).trim(),
        allergies: stripZeroWidth(form.allergies).trim(),
        medicalConditions: stripZeroWidth(form.medicalConditions).trim(),
        referralSources,
        ...(referralOtherText ? { referralOther: referralOtherText } : {}),
        ...facebookPayload(form),
        turnstileToken: turnstileToken || undefined,
      };
      // Same key on every retry: if an earlier attempt was saved but its answer was lost (timeout,
      // dropped connection, 5xx), the server returns that application (200, Idempotent-Replayed)
      // instead of a duplicate. Written to sessionStorage before sending, so a refresh while the
      // request is in flight still retries with it.
      if (!idemKeyRef.current) idemKeyRef.current = loadIdempotencyKey() ?? newIdempotencyKey();
      saveIdempotencyKey(idemKeyRef.current);
      const res = await submitApplication(payload, idemKeyRef.current);
      finish(res.data, res.source);
    } catch (err) {
      // Turnstile tokens are single-use and the server may already have spent this one, so every
      // failure asks for a fresh token. The idempotency key is unchanged: if the failed attempt
      // was in fact saved, the next send is answered as a replay without a captcha.
      setTurnstileToken('');
      captchaRef.current?.reset();
      if (err instanceof ApiHttpError && err.code === 'IDEMPOTENCY_KEY_REUSED') {
        // The key already holds someone else's application: drop it so the next send (after the
        // student checks the ID) gets a new one, without clearing the form.
        clearIdempotencyKey();
        idemKeyRef.current = '';
      }
      if (err instanceof ApiHttpError && err.code === 'CAPTCHA_FAILED') {
        setCaptchaError(CAPTCHA_FAILED_MESSAGE);
        announce(CAPTCHA_FAILED_MESSAGE);
        captchaRef.current?.focus();
      } else {
        const nextErr = describeSubmitError(err);
        focusErrorBanner.current = true;
        setError(nextErr);
        announce(nextErr.text);
        window.scrollTo({ top: 0 });
      }
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function onFormSubmit(ev: FormEvent) {
    ev.preventDefault(); // Enter in any single-line field lands here
    handleNext();
  }

  function onTextareaKey(ev: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter must stay a newline in a textarea; Ctrl/Cmd+Enter advances.
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      handleNext();
    }
  }

  function fillMockData() {
    setForm(MOCK_FORM);
    setConsent(true);
    setErrors({});
    setError(null);
  }

  function clearAll() {
    clearDraft();
    // Starting over is a new application: the next submit generates a new key.
    clearIdempotencyKey();
    idemKeyRef.current = '';
    setForm(EMPTY_FORM);
    setConsent(false);
    setErrors({});
    setError(null);
    setFurthest(0);
    setReturnTo(null);
    setRestoredAt(null);
    setConfirmClear(false);
    announce('ล้างข้อมูลร่างแล้ว');
    pending.current = { field: 'fullName' };
    setDir(step > 0 ? 'back' : 'init');
    setStep(0);
  }

  /** The applicant withdrew from the receipt (or the record disappeared on the server): start over cleanly. */
  function onWithdrawn(id: string, missing = false) {
    clearReceipt();
    clearIdempotencyKey();
    idemKeyRef.current = '';
    clearDraft();
    setForm(EMPTY_FORM);
    setConsent(false);
    setErrors({});
    setError(null);
    setFurthest(0);
    setReturnTo(null);
    setRestoredAt(null);
    setConfirmClear(false);
    setAppId(null);
    setSource(null);
    setDir('init');
    setStep(0);
    noticeFocus.current = true;
    setNotice(
      missing
        ? `ล้างข้อมูลใบสมัคร ${id} ที่ไม่อยู่ในระบบแล้ว คุณสามารถเริ่มต้นสมัครใหม่ได้ทันที`
        : `ยกเลิกใบสมัคร ${id} เรียบร้อยแล้ว คืนโควตาที่นั่งแล้ว คุณสามารถเริ่มต้นสมัครใหม่ได้ทันที`,
    );
    window.scrollTo({ top: 0 });
    checkGate(true); // the freed seat may reopen a full camp
  }

  /* The receipt (and the focused button) is gone: move focus to the notice that replaced it, once
     the gate re-check has settled (the notice re-mounts when the view switches to the form). */
  useEffect(() => {
    if (!notice || !noticeFocus.current || gate === 'checking') return;
    noticeFocus.current = false;
    noticeRef.current?.focus({ preventScroll: true });
  }, [notice, gate]);

  /* Phones: while the keyboard is up, let the top bar scroll away so the field keeps the room. */
  function onFormFocus(ev: FocusEvent<HTMLElement>) {
    if (isTextEntry(ev.target)) setTyping(true);
  }
  function onFormBlur(ev: FocusEvent<HTMLElement>) {
    if (!isTextEntry(ev.relatedTarget)) setTyping(false);
  }

  /* ── derived view state ── */

  const wizard = gate === 'open' && appId === null;

  /* Step 1 intro: stagger the callout in once per session, then clear every inline style so
     hover/sticky states stay untouched. Skipping on return visits avoids fighting the Back slide. */
  useLayoutEffect(() => {
    if (step > 0) {
      rulesAnimatedRef.current = true;
      return;
    }
    const root = rulesRef.current;
    if (!root || !wizard || rulesAnimatedRef.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const ctx = gsap.context(() => {
      const rows = gsap.utils.toArray<HTMLElement>('.rw-rules__list > li', root);
      const tl = gsap.timeline({
        defaults: { ease: 'power3.out' },
        onComplete: () => {
          rulesAnimatedRef.current = true;
        },
      });
      tl.from(root, { autoAlpha: 0, y: 12, duration: 0.36 })
        .from(rows, { x: -10, autoAlpha: 0, duration: 0.32, stagger: 0.055 }, 0.14)
        .set([root, ...rows], { clearProps: 'transform,opacity,visibility' });
    }, root);

    return () => ctx.revert();
  }, [step, wizard]);

  const stepNo = Math.min(step, LAST_FORM_STEP);
  const current = gate === 'open' || appId ? step : -1;
  // One scale everywhere: the sidebar shows 6 steps (5 form steps + payment), so does the phone bar.
  const percent = current < 0 ? 0 : Math.round(((current + 1) / TOTAL_STEPS) * 100);
  const stepOfText = `ขั้นตอน ${current + 1} จาก ${TOTAL_STEPS}`;
  const nextLabel = busy
    ? 'กำลังส่งใบสมัคร…'
    : step === LAST_FORM_STEP
      ? 'ส่งใบสมัคร'
      : returnTo !== null
        ? 'กลับไปตรวจทาน'
        : 'ถัดไป';

  const progressText: ReactNode =
    current < 0 ? (
      'สมัครเข้าร่วมค่าย'
    ) : (
      <>
        ขั้นตอน <span className="font-mono">{current + 1}/{TOTAL_STEPS}</span>
        {' · '}
        {appId ? RECEIPT_META.label : STEPS[step].label}
      </>
    );

  /* ───────────────────────── Step bodies ───────────────────────── */

  const formIsEmpty = JSON.stringify(form) === JSON.stringify(EMPTY_FORM);

  function toggleDietaryOption(option: string) {
    const parts = form.allergies
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const idx = parts.indexOf(option);
    const nextParts = idx >= 0 ? parts.filter((_, i) => i !== idx) : [...parts, option];
    const next = nextParts.join(', ');
    if (next.length <= ALLERGIES_MAX) {
      set('allergies', next);
    }
  }

  function toggleReferralGroup(group: ReferralGroup) {
    const isChecked = form.referralGroups.includes(group.id);
    const groupCodes = new Set(group.options.map((o) => o.code));
    const nextGroups = isChecked
      ? form.referralGroups.filter((id) => id !== group.id)
      : [...form.referralGroups, group.id];
    const nextSources = isChecked
      ? form.referralSources.filter((c) => !groupCodes.has(c))
      : group.options.length === 1
        ? Array.from(new Set([...form.referralSources, group.options[0].code]))
        : form.referralSources;
    const nextOther = isChecked && group.id === 'other' ? '' : form.referralOther;
    const nextForm: FormState = {
      ...form,
      referralGroups: nextGroups,
      referralSources: nextSources,
      referralOther: nextOther,
    };
    setForm(nextForm);
    setErrors((e) => {
      let next = e;
      if (e.referralSources) {
        next = { ...next, referralSources: validateField('referralSources', nextForm, consent) };
      }
      if (e.referralOther) {
        next = { ...next, referralOther: validateField('referralOther', nextForm, consent) };
      }
      return next;
    });
  }

  function toggleReferralOption(code: ReferralCode) {
    const has = form.referralSources.includes(code);
    const nextSources = has
      ? form.referralSources.filter((c) => c !== code)
      : [...form.referralSources, code];
    const nextForm: FormState = { ...form, referralSources: nextSources };
    setForm(nextForm);
    if (errors.referralSources) {
      setErrors((e) => ({ ...e, referralSources: validateField('referralSources', nextForm, consent) }));
    }
  }

  function renderStep(): ReactNode {
    switch (step) {
      case 0:
        return (
          <>
          <aside ref={rulesRef} className="rw-rules" aria-labelledby="rw-rules-title">
            <h3 id="rw-rules-title" className="rw-rules__title">
              <TriangleAlert size={18} strokeWidth={1.75} aria-hidden="true" />
              <span>อ่าน <span className="font-mono tabular-nums">3</span> ข้อนี้ก่อนเริ่มกรอก</span>
            </h3>
            <ol className="rw-rules__list">
              <li>
                <span className="rw-rules__no font-mono" aria-hidden="true">1</span>
                <div>
                <strong className="rw-rules__label">วันจัดค่าย</strong>
                <p>
                  <span className="font-mono tabular-nums">5–7</span> ก.พ. <span className="font-mono tabular-nums">2570</span> ·{' '}
                  <span className="font-mono tabular-nums">3</span> วัน <span className="font-mono tabular-nums">2</span> คืน ณ อาคาร 60 ปี แม่โจ้ ชั้น 6 (สาขาวิชาวิทยาการคอมพิวเตอร์ คณะวิทยาศาสตร์ มหาวิทยาลัยแม่โจ้)
                </p>
                </div>
              </li>
              <li>
                <span className="rw-rules__no font-mono" aria-hidden="true">2</span>
                <div>
                <strong className="rw-rules__label">รับ <span className="font-mono tabular-nums">{seats}</span> ที่นั่ง</strong>
                <p>
                  เปิดรับ {monoDigits(formatThaiDateNoYear(opensAtMs ?? REGISTRATION_OPEN_AT))}{' '}
                  {monoDigits(formatBangkokTime(opensAtMs ?? REGISTRATION_OPEN_AT))} น. – {monoDigits(formatThaiDateFull(closesAtMs))}{' '}
                  · <strong className="rw-rules__flag">เต็มก่อนปิดก่อนทันที</strong>
                </p>
                </div>
              </li>
              <li>
                <span className="rw-rules__no font-mono" aria-hidden="true">3</span>
                <div>
                <strong className="rw-rules__label">ชำระเงิน</strong>
                <p>
                  โอนและแนบสลิปภายใน <span className="font-mono tabular-nums">{PAYMENT_WINDOW_DAYS}</span> วัน (<span className="font-mono tabular-nums">{PAYMENT_WINDOW_HOURS}</span> ชม.) หลังส่งใบสมัคร ·{' '}
                  <strong className="rw-rules__flag">เกินกำหนดตัดสิทธิ์และคืนที่นั่งอัตโนมัติ</strong>
                  {DOCS_READY && (
                    <> · ก่อนโอน ให้ผู้ปกครองลงนามใบขออนุญาต (ดาวน์โหลดได้ในใบตอบรับหลังสมัคร และที่หน้าตรวจสอบสถานะ)</>
                  )}
                </p>
                </div>
              </li>
            </ol>
          </aside>
          {restoredAt && !confirmClear && (
            <p className="rw-draft__text rw-draft__text--restored" role="status">
              <Clock size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>
                กู้คืนข้อมูลที่กรอกค้างไว้ (บันทึกเมื่อ <span className="font-mono">{timeText(restoredAt)}</span> น.) กรุณาตรวจทานอีกครั้ง
              </span>
            </p>
          )}
          <div className="rw-fields">
            <FieldShell id="prefix" label="คำนำหน้า" span={2} error={errors.prefix}>
              <select
                id="prefix"
                name="prefix"
                aria-required="true"
                autoComplete="honorific-prefix"
                className={`rw-input rw-select${form.prefix ? '' : ' is-empty'}`}
                value={form.prefix}
                onChange={(e) => set('prefix', e.target.value)}
                onBlur={() => blur('prefix')}
                aria-invalid={errors.prefix ? true : undefined}
                aria-describedby={errors.prefix ? 'prefix-err' : undefined}
              >
                <option value="" disabled>
                  เลือก
                </option>
                {NAME_PREFIXES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </FieldShell>
            <TextField
              id="fullName"
              required
              label="ชื่อ-นามสกุล"
              hint="ไม่ต้องพิมพ์คำนำหน้า"
              span={4}
              value={form.fullName}
              error={errors.fullName}
              onChange={(v) => set('fullName', v)}
              onBlur={() => blur('fullName')}
              autoComplete="name"
              placeholder="เช่น สมชาย ใจดี"
            />
            <TextField
              id="nickname"
              required
              label="ชื่อเล่น"
              hint={<span className="font-mono">{cleanSingleLine(form.nickname).length}/{NICKNAME_MAX}</span>}
              span={3}
              value={form.nickname}
              error={errors.nickname}
              onChange={(v) => set('nickname', v)}
              onBlur={() => blur('nickname')}
              autoComplete="nickname"
              placeholder="เช่น ชาย"
            />
            <TextField
              id="phone"
              required
              label={'เบอร์โทรศัพท์มือ\u2060ถือ' /* U+2060 keeps a compound word on one line (.rw-label) */}
              hint={<span className={form.phone.length === 10 ? 'rw-hint--ok' : undefined}><span className="font-mono">{form.phone.length}/10</span> หลัก</span>}
              groups={[3, 3, 4]}
              span={3}
              mono
              digits={10}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={form.phone}
              error={errors.phone}
              onChange={(v) => set('phone', v)}
              onBlur={() => blur('phone')}
              placeholder="08X-XXX-XXXX"
            />
            <TextField
              id="email"
              required
              label="อีเมล"
              span={6}
              hint="รับรหัสใบสมัครและผลยืนยันสิทธิ์"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={form.email}
              error={errors.email}
              onChange={(v) => set('email', v)}
              onBlur={() => blur('email')}
              placeholder="name@example.com"
            />
          </div>
          <div className="rw-subsection" role="group" aria-labelledby="rw-fb-title">
            <div className="rw-subsection__head">
              <h4 id="rw-fb-title" className="rw-subsection__title">Facebook ของผู้สมัคร</h4>
              <p className="rw-subsection__note">ไม่บังคับ · ให้พี่ค่ายทักได้เมื่อโทรไม่ติด · เห็นเฉพาะพี่ค่าย ไม่แสดงบนเว็บไซต์</p>
            </div>
            <div className="rw-fields">
            <TextField
              id="facebookUrl"
              label="ลิงก์โปรไฟล์ Facebook (ไม่บังคับ)"
              span={3}
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              value={form.facebookUrl}
              error={errors.facebookUrl}
              onChange={(v) => set('facebookUrl', v)}
              onBlur={() => blur('facebookUrl')}
              placeholder="facebook.com/ชื่อผู้ใช้"
            />
            <TextField
              id="facebookName"
              label="ชื่อใน Facebook (ไม่บังคับ)"
              span={3}
              autoComplete="off"
              value={form.facebookName}
              error={errors.facebookName}
              onChange={(v) => set('facebookName', v)}
              onBlur={() => blur('facebookName')}
              placeholder="ชื่อที่แสดงบนโปรไฟล์"
            />
            </div>
          </div>
          <div className="rw-subsection" role="group" aria-labelledby="rw-parent-title">
            <div className="rw-subsection__head">
              <h4 id="rw-parent-title" className="rw-subsection__title">ข้อมูลติดต่อผู้ปกครอง</h4>
              <p className="rw-subsection__note">ผู้ปกครอง <span className="font-mono tabular-nums">1</span> คน · กรอกให้ตรงกับข้อมูลจริง</p>
            </div>
            <div className="rw-fields">
            <TextField
              id="parentName"
              required
              label={'ชื่อ-นามสกุลผู้\u2060ปกครอง'}
              span={4}
              value={form.parentName}
              error={errors.parentName}
              onChange={(v) => set('parentName', v)}
              onBlur={() => blur('parentName')}
              placeholder="เช่น สมศรี ใจดี"
            />
            <TextField
              id="parentRelation"
              required
              label={'ความ\u2060สัมพันธ์ผู้\u2060ปกครอง'}
              span={2}
              value={form.parentRelation}
              error={errors.parentRelation}
              onChange={(v) => set('parentRelation', v)}
              onBlur={() => blur('parentRelation')}
              placeholder="เช่น บิดา, มารดา"
            />
            <TextField
              id="parentPhone"
              required
              label={'เบอร์โทรศัพท์ผู้\u2060ปกครอง'}
              hint={<span className={form.parentPhone.length === 10 ? 'rw-hint--ok' : undefined}><span className="font-mono">{form.parentPhone.length}/10</span> หลัก</span>}
              groups={[3, 3, 4]}
              span={3}
              mono
              digits={10}
              type="tel"
              inputMode="tel"
              autoComplete="off"
              value={form.parentPhone}
              error={errors.parentPhone}
              onChange={(v) => set('parentPhone', v)}
              onBlur={() => blur('parentPhone')}
              placeholder="08X-XXX-XXXX"
            />
            </div>
          </div>
          <p className="rw-ask">
            สอบถามเพิ่มเติม: <ContactLinks />
          </p>
          <div className="rw-draft">
            {confirmClear ? (
              <>
                <p className="rw-draft__text">ล้างข้อมูลที่กรอกไว้ทั้งหมดใช่ไหม</p>
                <div className="rw-draft__actions">
                  <button type="button" className="rw-textlink rw-textlink--btn rw-textlink--danger" onClick={clearAll}>
                    ยืนยันล้างข้อมูล
                  </button>
                  <button type="button" className="rw-textlink rw-textlink--btn" onClick={() => setConfirmClear(false)}>
                    ยกเลิก
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="rw-draft__text">
                  <Clock size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>
                  บันทึกร่างไว้เฉพาะแท็บนี้ และหายเมื่อปิดแท็บ · ไม่บันทึกข้อมูลสุขภาพตาม PDPA
                  </span>
                </p>
                {!formIsEmpty && (
                  <button type="button" className="rw-textlink rw-textlink--btn rw-textlink--quiet" onClick={() => setConfirmClear(true)}>
                    ล้างข้อมูลร่าง
                  </button>
                )}
              </>
            )}
          </div>
          </>
        );

      case 1:
        return (
          <div className="rw-fields">
            <TextField
              id="school"
              required
              label="โรงเรียน / สถานศึกษา"
              autoComplete="organization"
              value={form.school}
              error={errors.school}
              onChange={(v) => set('school', v)}
              onBlur={() => blur('school')}
              placeholder="ชื่อโรงเรียน"
            />
            <FieldShell id="province" label="จังหวัด" span={3} error={errors.province}>
              <ProvinceCombobox
                id="province"
                required
                className="rw-input"
                value={form.province}
                invalid={Boolean(errors.province)}
                describedBy={errors.province ? 'province-err' : undefined}
                onChange={(v) => set('province', v)}
                onBlur={() => blur('province')}
              />
            </FieldShell>
            <FieldShell id="grade" label="ระดับชั้น" span={3} error={errors.grade}>
              <select
                id="grade"
                name="grade"
                aria-required="true"
                className={`rw-input rw-select${form.grade ? '' : ' is-empty'}`}
                value={form.grade}
                onChange={(e) => set('grade', e.target.value)}
                onBlur={() => blur('grade')}
                aria-invalid={errors.grade ? true : undefined}
                aria-describedby={errors.grade ? 'grade-err' : undefined}
              >
                <option value="" disabled>
                  เลือกระดับชั้น
                </option>
                {GRADES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
                <option value={GRADE_OTHER}>{GRADE_OTHER} (ระบุเอง)</option>
              </select>
            </FieldShell>
            {form.grade === GRADE_OTHER && (
              <TextField
                id="gradeOther"
                required
                label="ระบุระดับชั้น"
                hint={<>เทียบเท่า ม.4–ม.6 หรือ ปวช. · <span className="font-mono">{cleanSingleLine(form.gradeOther).length}/{GRADE_OTHER_MAX}</span></>}
                span={6}
                value={form.gradeOther}
                error={errors.gradeOther}
                onChange={(v) => set('gradeOther', v)}
                onBlur={() => blur('gradeOther')}
                placeholder="เช่น กศน. ม.ปลาย"
              />
            )}
          </div>
        );

      case 2:
        return (
          <div className="rw-fields">
            <div className="rw-field rw-span-6">
              <fieldset className="rw-fieldset">
                <legend className="rw-label">
                  <span>ไซส์เสื้อค่าย</span>
                </legend>
                <SizeChips value={form.shirtSize} invalid={Boolean(errors.shirtSize)} onChange={(v) => set('shirtSize', v)} />
                {errors.shirtSize && (
                  <p id="shirtSize-err" className="rw-err">
                    <TriangleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>{errors.shirtSize}</span>
                  </p>
                )}
              </fieldset>
            </div>

            <div className="rw-field rw-span-6">
              <table className="rw-table">
                <caption>ตารางขนาดเสื้อค่าย (หน่วย: นิ้ว)</caption>
                <thead>
                  <tr>
                    <th scope="col">ไซส์</th>
                    <th scope="col">รอบอก (นิ้ว)</th>
                    <th scope="col">ความยาว (นิ้ว)</th>
                  </tr>
                </thead>
                <tbody>
                  {SHIRT_SIZES.map((s) => (
                    <tr key={s} data-selected={form.shirtSize === s ? 'true' : undefined}>
                      <th scope="row">
                        <span className="font-mono">{s}</span>
                      </th>
                      <td>
                        <span className="font-mono tabular-nums">{SIZE_CHEST[s]}</span>
                      </td>
                      <td>
                        <span className="font-mono tabular-nums">{SIZE_LENGTH[s]}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="rw-slip__note">
                หากต้องการแก้ไขไซส์เสื้อภายหลัง กรุณาติดต่อทีมงานผ่านเพจ Facebook หรือโทรหาพี่ค่าย (ดูช่องทางติดต่อที่หน้า <span className="font-mono">/status</span>)
              </p>
            </div>
          </div>
        );

      case 3: {
        const noGroupSelected = Boolean(errors.referralSources) && form.referralGroups.length === 0;
        const referralOtherLen = stripZeroWidth(form.referralOther).trim().length;
        return (
          <div className="rw-fields">
            <div className="rw-field rw-span-6 rw-ref-field">
              <fieldset className="rw-fieldset">
                <legend className="rw-label rw-ref-legend">
                  <span>รู้จักค่ายนี้จากช่องทางไหน</span>
                  <span id="referralSources-hint" className="rw-hint">
                    เลือกได้มากกว่า <span className="font-mono tabular-nums">1</span> ข้อ
                  </span>
                </legend>
                <div className="rw-ref-list">
                  {REFERRAL_GROUPS.map((group, groupIdx) => {
                    const checked = form.referralGroups.includes(group.id);
                    const hasSubs = group.options.length > 1;
                    const isOther = group.id === 'other';
                    const expanded = checked && (hasSubs || isOther);
                    const inputId = groupIdx === 0 ? 'referralSources' : `referral-group-${group.id}`;
                    const subMissing =
                      Boolean(errors.referralSources) &&
                      hasSubs &&
                      checked &&
                      !group.options.some((o) => form.referralSources.includes(o.code));
                    const groupDescribedBy = [
                      'referralSources-hint',
                      noGroupSelected ? 'referralSources-err' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
                    return (
                      <div key={group.id} className={`rw-ref-group${expanded ? ' rw-ref-group--open' : ''}`}>
                        <label className="rw-ref-chip" htmlFor={inputId}>
                          <input
                            type="checkbox"
                            id={inputId}
                            name="referralGroups"
                            value={group.id}
                            checked={checked}
                            onChange={() => toggleReferralGroup(group)}
                            aria-controls={expanded ? (hasSubs ? `referral-sub-${group.id}` : 'referral-other-wrap') : undefined}
                            aria-invalid={noGroupSelected ? true : undefined}
                            aria-describedby={groupDescribedBy}
                          />
                          <span className="rw-ref-chip__face">
                            {checked && <Check size={14} strokeWidth={1.5} aria-hidden="true" />}
                            <span>{group.label}</span>
                          </span>
                        </label>

                        {hasSubs && checked && (
                          <div
                            id={`referral-sub-${group.id}`}
                            className="rw-ref-sub"
                            role="group"
                            aria-label={`ตัวเลือกย่อยของ${group.label}`}
                          >
                            {group.options.map((opt) => {
                              const optChecked = form.referralSources.includes(opt.code);
                              const optId = `referral-opt-${opt.code}`;
                              return (
                                <label key={opt.code} className="rw-ref-chip" htmlFor={optId}>
                                  <input
                                    type="checkbox"
                                    id={optId}
                                    name="referralSources"
                                    value={opt.code}
                                    checked={optChecked}
                                    onChange={() => toggleReferralOption(opt.code)}
                                    aria-invalid={subMissing ? true : undefined}
                                    aria-describedby={subMissing ? 'referralSources-err' : undefined}
                                  />
                                  <span className="rw-ref-chip__face">
                                    {optChecked && <Check size={14} strokeWidth={1.5} aria-hidden="true" />}
                                    <span>{opt.label}</span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}

                        {isOther && checked && (
                          <div id="referral-other-wrap" className="rw-ref-other">
                            <label className="rw-label rw-ref-other__label" htmlFor="referralOther">
                              <span>โปรดระบุ</span>
                              <span className="rw-hint font-mono tabular-nums">
                                {referralOtherLen}/{REFERRAL_OTHER_MAX}
                              </span>
                            </label>
                            <input
                              id="referralOther"
                              name="referralOther"
                              type="text"
                              className="rw-input rw-ref-other__input"
                              maxLength={REFERRAL_OTHER_MAX}
                              value={form.referralOther}
                              onChange={(e) => set('referralOther', e.target.value)}
                              onBlur={() => blur('referralOther')}
                              placeholder="เช่น โปสเตอร์โรงเรียน, เว็บไซต์ข่าว"
                              aria-required="true"
                              aria-invalid={errors.referralOther ? true : undefined}
                              aria-describedby={errors.referralOther ? 'referralOther-err' : undefined}
                              spellCheck={false}
                            />
                            <FieldError id="referralOther" message={errors.referralOther} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                <FieldError id="referralSources" message={errors.referralSources} />
              </fieldset>
            </div>

            <FieldShell
              id="motivation"
              label="ความสนใจด้าน IoT / ไมโครคอนโทรลเลอร์"
              hint={
                <>
                  ไม่บังคับ · <span className="font-mono tabular-nums">{form.motivation.trim().length}/{MOTIVATION_MAX}</span>
                </>
              }
              error={errors.motivation}
            >
              <textarea
                id="motivation"
                name="motivation"
                className="rw-input rw-textarea"
                rows={5}
                maxLength={MOTIVATION_MAX}
                value={form.motivation}
                onChange={(e) => set('motivation', e.target.value)}
                onBlur={() => blur('motivation')}
                onKeyDown={onTextareaKey}
                aria-invalid={errors.motivation ? true : undefined}
                aria-describedby={errors.motivation ? 'motivation-err' : undefined}
                placeholder="เช่น อยากลองต่อวงจรเซนเซอร์ หรืออยากทำหน้าเว็บสั่งงานบอร์ดผ่านมือถือ"
              />
            </FieldShell>

            <FieldShell
              id="allergies"
              label="ข้อจำกัดด้านอาหาร / การแพ้อาหาร (เช่น ไม่ทานหมู, ฮาลาล, แพ้อาหารทะเล)"
              hint={
                <>
                  ไม่บังคับ · <span className="font-mono tabular-nums">{form.allergies.trim().length}/{ALLERGIES_MAX}</span>
                </>
              }
              error={errors.allergies}
            >
              <p id="allergies-hint" className="rw-withdraw__hint" style={{ marginTop: 0, marginBottom: '8px' }}>
                กดเลือกตัวเลือกด่วนด้านล่างหรือพิมพ์รายละเอียดเพิ่มเติม (เช่น ไม่ทานหมู อิสลาม/ฮาลาล แพ้กุ้ง-ถั่ว) หากไม่มีให้เว้นว่างไว้ (ไม่บันทึกลงเครื่องตาม PDPA)
              </p>
              <div className="rw-diet-chips" role="group" aria-label="ตัวเลือกด่วนสำหรับข้อจำกัดด้านอาหาร">
                {DIETARY_QUICK_OPTIONS.map((opt) => {
                  const selected = form.allergies
                    .split(',')
                    .map((s) => s.trim())
                    .includes(opt);
                  return (
                    <button
                      key={opt}
                      type="button"
                      className="rw-diet-chip"
                      aria-pressed={selected}
                      onClick={() => toggleDietaryOption(opt)}
                    >
                      {selected && <Check size={14} strokeWidth={2} aria-hidden="true" />}
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>
              <textarea
                id="allergies"
                name="allergies"
                className="rw-input rw-textarea"
                rows={3}
                maxLength={ALLERGIES_MAX}
                value={form.allergies}
                onChange={(e) => set('allergies', e.target.value)}
                onBlur={() => blur('allergies')}
                onKeyDown={onTextareaKey}
                aria-invalid={errors.allergies ? true : undefined}
                aria-describedby={['allergies-hint', errors.allergies ? 'allergies-err' : ''].filter(Boolean).join(' ')}
                placeholder="เช่น ไม่ทานหมู (อิสลาม) / แพ้กุ้งและอาหารทะเล / ทานมังสวิรัติ"
              />
            </FieldShell>

            <FieldShell
              id="medicalConditions"
              label="หมายเหตุโรคประจำตัว"
              hint={
                <>
                  ไม่บังคับ · <span className="font-mono tabular-nums">{form.medicalConditions.trim().length}/{MEDICAL_CONDITIONS_MAX}</span>
                </>
              }
              error={errors.medicalConditions}
            >
              <p id="medicalConditions-hint" className="rw-withdraw__hint" style={{ marginTop: 0, marginBottom: '6px' }}>
                ระบุโรคประจำตัว ยาที่ต้องพกประจำ หรือข้อควรระวังในการดูแลระหว่างเข้าค่าย หากไม่มีให้เว้นว่างไว้ (ไม่บันทึกลงเครื่องตาม PDPA)
              </p>
              <textarea
                id="medicalConditions"
                name="medicalConditions"
                className="rw-input rw-textarea"
                rows={3}
                maxLength={MEDICAL_CONDITIONS_MAX}
                value={form.medicalConditions}
                onChange={(e) => set('medicalConditions', e.target.value)}
                onBlur={() => blur('medicalConditions')}
                onKeyDown={onTextareaKey}
                aria-invalid={errors.medicalConditions ? true : undefined}
                aria-describedby={['medicalConditions-hint', errors.medicalConditions ? 'medicalConditions-err' : ''].filter(Boolean).join(' ')}
                placeholder="เช่น หอบหืด (มียาพ่นประจำตัว) / แพ้ยา..."
              />
            </FieldShell>
          </div>
        );
      }

      default: {
        const referralSummary = formatReferralLabels(form);
        return (
          <>
            <div className="rw-card">
              <ReviewGroup
                title="ข้อมูลผู้สมัคร"
                onEdit={() => editFromReview(0)}
                rows={[
                  ['ชื่อ-นามสกุล', `${form.prefix}${cleanSingleLine(form.fullName)}`],
                  ['ชื่อเล่น', cleanSingleLine(form.nickname)],
                  ['เบอร์โทรศัพท์', <span className="font-mono" key="ph">{formatPhone(form.phone)}</span>],
                  ['อีเมล', stripZeroWidth(form.email).replace(/\s+/g, '') || <Empty key="em" />],
                  ['ลิงก์ Facebook', facebookPayload(form).facebookUrl || <Empty key="fb" />],
                  ['ชื่อใน Facebook', facebookPayload(form).facebookName || <Empty key="fbn" />],
                  ['ชื่อผู้ปกครอง', `${cleanSingleLine(form.parentName)} (${cleanSingleLine(form.parentRelation)})`],
                  ['เบอร์โทรผู้ปกครอง', <span className="font-mono" key="pph">{formatPhone(form.parentPhone)}</span>],
                ]}
              />
              <ReviewGroup
                title="ข้อมูลการศึกษา"
                onEdit={() => editFromReview(1)}
                rows={[
                  ['สถานศึกษา', cleanSingleLine(form.school)],
                  ['จังหวัด', canonicalProvince(form.province) ?? cleanSingleLine(form.province)],
                  ['ระดับชั้น', gradeValue(form)],
                ]}
              />
              <ReviewGroup
                title="เสื้อค่าย"
                onEdit={() => editFromReview(2)}
                rows={[
                  [
                    'ไซส์',
                    form.shirtSize ? (
                      <span key="sz">
                        <span className="font-mono">{form.shirtSize}</span> (รอบอก{' '}
                        <span className="font-mono tabular-nums">{SIZE_CHEST[form.shirtSize]}</span>&quot; · ยาว{' '}
                        <span className="font-mono tabular-nums">{SIZE_LENGTH[form.shirtSize]}</span>&quot;)
                      </span>
                    ) : (
                      <Empty key="sz" />
                    ),
                  ],
                ]}
              />
              <ReviewGroup
                title="ช่องทางรู้จักค่ายและหมายเหตุสุขภาพ"
                onEdit={() => editFromReview(3)}
                rows={[
                  ['รู้จักค่ายจาก', referralSummary.length > 0 ? referralSummary.join(', ') : <Empty key="ref" />],
                  ['ความสนใจ', stripZeroWidth(form.motivation).trim() ? <span className="rw-pre" key="mo">{stripZeroWidth(form.motivation).trim()}</span> : <Empty key="mo" />],
                  ['การแพ้อาหาร', stripZeroWidth(form.allergies).trim() ? <span className="rw-pre" key="al">{stripZeroWidth(form.allergies).trim()}</span> : <Empty key="al" />],
                  ['โรคประจำตัว', stripZeroWidth(form.medicalConditions).trim() ? <span className="rw-pre" key="mc">{stripZeroWidth(form.medicalConditions).trim()}</span> : <Empty key="mc" />],
                ]}
              />
            </div>

            <section className="rw-fee" aria-labelledby="rw-fee-title">
              <div className="rw-fee__head">
                <h3 id="rw-fee-title" className="rw-fee__title">
                  ขั้นตอนรับสิทธิ์และค่าสมัครเข้าร่วมค่าย
                </h3>
                <p className="rw-fee__amount">
                  <span className="font-mono tabular-nums">{feeText}</span> บาท
                </p>
              </div>
              <p className="rw-slip__lead">
                <strong>รวม <span className="font-mono tabular-nums">7</span> รายการตลอดค่าย:</strong>{' '}
                ที่พัก <span className="font-mono tabular-nums">2</span> คืน (เรือนพักสมาคมศิษย์เก่าแม่โจ้) · อาหารหลัก{' '}
                <span className="font-mono tabular-nums">6</span> มื้อ · อาหารว่าง <span className="font-mono tabular-nums">5</span> มื้อ ·
                เสื้อค่าย ComCamp #25 · กระเป๋าพร้อมปั๊มลาย · เอกสารอบรม · เกียรติบัตร (ส่วนชุดบอร์ด Arduino/ESP8266 ใช้ฝึกปฏิบัติในห้องแล็บ)
              </p>
              <ol className="rw-fee__steps">
                <li>
                  <strong>ส่งใบสมัครเพื่อรับสิทธิ์ทันที และรับอีเมลแจ้งรหัส</strong>
                  มาก่อนได้ก่อน จำกัด <span className="font-mono tabular-nums">{seats}</span> ที่นั่ง เมื่อส่งสำเร็จจะได้รหัส{' '}
                  <span className="font-mono">CC25-XXXXXX</span> พร้อมอีเมลสรุปขั้นตอนโอนเงิน
                </li>
                <li>
                  <strong>
                    โอนค่าสมัคร (<span className="font-mono tabular-nums">{feeText}</span> บาท) ภายใน{' '}
                    <span className="font-mono tabular-nums">{PAYMENT_WINDOW_DAYS}</span> วันหลังสมัคร
                  </strong>
                  หน้าถัดไปจะแสดงเลขบัญชีธนาคารสำหรับโอน (ไม่มี QR Code) กรุณาโอนและแนบสลิปภายใน <span className="font-mono tabular-nums">{PAYMENT_WINDOW_DAYS}</span> วัน (<span className="font-mono tabular-nums">{PAYMENT_WINDOW_HOURS}</span> ชั่วโมง) หลังส่งใบสมัคร เกินกำหนดระบบจะคืนที่นั่งว่างอัตโนมัติ
                  {DOCS_READY && (
                    <>
                      {' '}<strong>ก่อนโอน ให้ผู้ปกครองอ่านและลงนามใบขออนุญาตผู้ปกครอง</strong> ดาวน์โหลดได้ในหน้าถัดไป และที่หน้าตรวจสอบสถานะ (<span className="font-mono">/status</span>) แล้วนำใบตัวจริงมาส่งในวันลงทะเบียนเข้าค่าย
                    </>
                  )}
                </li>
                <li>
                  <strong>แนบสลิป เข้ากลุ่ม LINE OpenChat และรอรับอีเมลยืนยันสิทธิ์สมบูรณ์</strong>
                  อัปโหลดต่อได้ทันทีในหน้าใบตอบรับ หรือส่งทีหลังที่หน้าตรวจสอบสถานะ (<span className="font-mono">/status</span>) หลังอัปโหลดสลิปแล้ว <strong>QR Code และลิงก์เข้ากลุ่ม LINE OpenChat จะแสดงบนหน้าใบตอบรับและหน้า <span className="font-mono">/status</span> ทันที</strong> และเมื่อทีมงานอนุมัติสลิป ระบบจะส่งอีเมลยืนยันสิทธิ์สมบูรณ์พร้อมพิกัดที่พักและลิงก์เข้ากลุ่มให้อีกครั้ง
                </li>
              </ol>
            </section>

            <label className="rw-consent" htmlFor="consent">
              <input
                id="consent"
                name="consent"
                type="checkbox"
                checked={consent}
                onChange={(e) => {
                  setConsent(e.target.checked);
                  if (errors.consent) setErrors((x) => ({ ...x, consent: undefined }));
                }}
                aria-invalid={errors.consent ? true : undefined}
                aria-describedby={errors.consent ? 'consent-err' : undefined}
              />
              <span>
                ข้าพเจ้ายินยอมให้โครงการเก็บและใช้ข้อมูลส่วนบุคคลและข้อมูลสุขภาพข้างต้น เพื่อการคัดเลือก ติดต่อประสานงาน ดูแลความปลอดภัยด้านอาหารและสุขภาพ และดำเนินกิจกรรมค่ายเท่านั้น
                รวมถึงรับทราบรายละเอียดค่าสมัคร <span className="font-mono tabular-nums">{feeText}</span> บาท, กำหนดโอนและแนบสลิปภายใน <span className="font-mono tabular-nums">{PAYMENT_WINDOW_DAYS}</span> วันหลังสมัคร (เกินกำหนดคืนที่นั่งว่างอัตโนมัติ)
                และยินยอมให้แสดง คำนำหน้า ชื่อ–นามสกุล, โรงเรียน และจังหวัด ของข้าพเจ้าบนหน้ารายชื่อผู้สมัครสาธารณะของเว็บไซต์ (/applicants)
              </span>
            </label>
            {/* Outside the label so the error isn't folded into the checkbox's accessible name. */}
            {errors.consent && (
              <p id="consent-err" className="rw-err rw-consent__err">
                <TriangleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{errors.consent}</span>
              </p>
            )}

            {CAPTCHA_MODE === 'widget' && (
              <TurnstileField
                ref={captchaRef}
                siteKey={TURNSTILE_SITE_KEY}
                errorId="captcha-err"
                error={captchaError}
                onToken={(token) => {
                  setTurnstileToken(token ?? '');
                  if (token) setCaptchaError(null);
                }}
              />
            )}
            {CAPTCHA_MODE === 'dev-skip' && (
              <p className="rw-captcha__hint rw-captcha__hint--dev">
                [DEV] ยังไม่ได้ตั้ง <span className="font-mono">PUBLIC_TURNSTILE_SITE_KEY</span> จึงข้ามการยืนยันตัวตน (เซิร์ฟเวอร์ dev ที่ไม่มี secret ก็ข้ามเช่นกัน)
              </p>
            )}
            {CAPTCHA_MODE === 'missing-key' && (
              <p id="captcha-err" className="rw-err" role="alert" tabIndex={-1}>
                <TriangleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>
                  {CAPTCHA_UNAVAILABLE_MESSAGE} (<ContactLinks />)
                </span>
              </p>
            )}
          </>
        );
      }
    }
  }

  /* ───────────────────────── Shared bits ───────────────────────── */

  const devBar = isDev && (
    <aside className="rw-dev" aria-label="Developer testing toolbar">
      <div className="rw-dev__state">
        <strong>[DEV MODE]</strong>
        <span>
          สถานะ Gate: <b>{gate}</b>
        </span>
      </div>
      <div className="rw-dev__actions">
        <button type="button" data-on={gate === 'open'} onClick={() => setGate('open')}>
          เปิดฟอร์ม (Open)
        </button>
        <button type="button" data-on={gate === 'pre_open'} onClick={() => setGate('pre_open')}>
          ยังไม่เปิด (Pre-open)
        </button>
        <button type="button" data-on={gate === 'full'} onClick={() => setGate('full')}>
          เต็มแล้ว (Full)
        </button>
        {gate === 'open' && !appId && (
          <button type="button" className="rw-dev__fill" onClick={fillMockData}>
            เติมข้อมูลตัวอย่าง (Auto-fill)
          </button>
        )}
      </div>
    </aside>
  );

  const errorBanner = error && (
    <div ref={errorBannerRef} tabIndex={-1} className="rw-banner" role="alert">
      <p>
        <TriangleAlert {...ICON} />
        <span>
          {error.text}
          {error.withContacts && (
            <span className="rw-banner__contacts">
              ติดต่อทีมงาน: <ContactLinks inline={false} />
            </span>
          )}
        </span>
      </p>
      <button type="button" className="rw-textlink rw-textlink--btn" onClick={() => setError(null)}>
        ปิด
      </button>
    </div>
  );

  const noticeBanner = notice && (
    <div ref={noticeRef} className="rw-banner rw-banner--ok" role="status" tabIndex={-1}>
      <p>
        <Check {...ICON} />
        <span>{notice}</span>
      </p>
      <button type="button" className="rw-textlink rw-textlink--btn" onClick={() => setNotice(null)}>
        ปิด
      </button>
    </div>
  );

  return (
    <div className={`rw${typing ? ' is-typing' : ''}`}>
      <p className="sr-only" role="status" aria-live="polite">
        {live}
      </p>
      <a className="rw-skip" href="#rw-content">
        ข้ามไปยังเนื้อหาหลัก
      </a>

      <aside className="rw-side" aria-label="ความคืบหน้าการสมัคร">
        <div className="rw-side__top">
          <a className="rw-back" href="/">
            <ArrowLeft {...ICON} />
            <span>กลับหน้าหลัก</span>
          </a>
          <ThemeToggle />
        </div>

        <div className="rw-side__brand">
          <picture>
            <source srcSet="/assets/logo/comcamp25-logo-sm.webp" type="image/webp" />
            <img className="rw-side__logo" src="/assets/logo/comcamp25-logo-sm.png" alt="" width="42" height="30" decoding="async" />
          </picture>
          <h1 className="rw-side__title">สมัครเข้าร่วมค่าย</h1>
          <p className="rw-side__sub">
            ComCamp <span className="font-mono">#25</span> · <span className="nowrap">มหาวิทยาลัยแม่โจ้</span>
          </p>
        </div>

        {/* Mobile: compact progress meter (the vertical stepper below is desktop-only) */}
        <div className="rw-prog">
          <div className="rw-prog__row">
            <span className="rw-prog__label">{progressText}</span>
            <span className="rw-prog__pct font-mono">{percent}%</span>
          </div>
          <div
            className="rw-prog__bar"
            role="progressbar"
            aria-label="ความคืบหน้าการสมัคร"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={current < 0 ? 'ยังไม่เริ่ม' : stepOfText}
          >
            <i style={{ ['--p' as string]: percent / 100 }} />
          </div>
        </div>

        <Stepper current={current} furthest={furthest} locked={Boolean(appId) || gate !== 'open'} dir={dir} onJump={goTo} />

        <p className="rw-colophon">
          <span className="nowrap">
            ComCamp <span className="font-mono">#25</span> · <span className="font-mono">{seats}</span> ที่นั่ง
          </span>{' '}
          ·{' '}
          <span className="nowrap">
            ค่าสมัคร <span className="font-mono">{feeText}</span> บาท
          </span>
        </p>
      </aside>

      {wizard ? (
        <form
          className="rw-main"
          onSubmit={onFormSubmit}
          onFocus={onFormFocus}
          onBlur={onFormBlur}
          noValidate
          aria-label={`แบบฟอร์มสมัครค่าย ${stepOfText}`}
        >
          <div className="rw-content" id="rw-content" tabIndex={-1}>
            {devBar}
            {noticeBanner}
            {errorBanner}
            <div className="rw-step-view" key={step} data-dir={dir}>
              <StepHeader no={stepNo + 1} title={STEPS[stepNo].title} lead={STEPS[stepNo].lead} headingRef={headingRef} />
              <div className="rw-body">{renderStep()}</div>
            </div>
          </div>

          <div className="rw-foot">
            <div className="rw-foot__inner">
              {step > 0 && (
                <button type="button" className="rw-btn rw-btn--ghost rw-btn--back" onClick={goBack} disabled={busy}>
                  <ArrowLeft {...ICON} />
                  ย้อนกลับ
                </button>
              )}
              <button
                type="submit"
                className={`rw-btn ${step === LAST_FORM_STEP ? 'rw-btn--submit' : 'rw-btn--primary'} rw-btn--next`}
                // Not `disabled`: a tap before ticking the consent still runs handleNext(), which
                // moves focus to #consent and shows its message instead of failing silently.
                aria-disabled={
                  step === LAST_FORM_STEP && (!consent || (CAPTCHA_MODE !== 'dev-skip' && !turnstileToken)) ? true : undefined
                }
                disabled={busy}
                aria-busy={busy || undefined}
              >
                {nextLabel}
                {!busy && <ArrowRight {...ICON} />}
              </button>
            </div>
          </div>
        </form>
      ) : (
        <div className="rw-main" onFocus={onFormFocus} onBlur={onFormBlur}>
          <div className="rw-content" id="rw-content" tabIndex={-1}>
            {devBar}
            {noticeBanner}
            {errorBanner}
            {appId ? (
              <Receipt
                appId={appId}
                feeText={feeText}
                source={source}
                showSource={isDev}
                headingRef={headingRef}
                onWithdrawn={onWithdrawn}
              />
            ) : gate === 'checking' ? (
              <p className="rw-checking" role="status">
                กำลังตรวจสอบสถานะการรับสมัคร…
              </p>
            ) : (
              <section className="rw-gate" role="status">
                <h2 className="rw-gate__title">
                  {gate === 'pre_open' && opensAtMs !== null
                    ? `ยังไม่เปิดรับสมัคร — เปิดรับ ${formatThaiOpenDateTime(opensAtMs)}`
                    : GATE_COPY[gate as Exclude<GateState, 'checking' | 'open'>].title}
                </h2>
                <p className="rw-gate__body">{GATE_COPY[gate as Exclude<GateState, 'checking' | 'open'>].body}</p>
                {gate === 'pre_open' && countdownMs !== null && (
                  <p className="rw-gate__body">
                    เปิดรับสมัครอัตโนมัติในอีก{' '}
                    <span className="font-mono tabular-nums">{formatCountdown(countdownMs)}</span>
                  </p>
                )}
                {(gate === 'closed' || gate === 'full' || gate === 'error') && (
                  <p className="rw-gate__contact">
                    ติดต่อทีมงาน: <ContactLinks />
                  </p>
                )}
                <div className="rw-actions rw-actions--tight">
                  {/* Every state shown here (pre_open, full, closed, error) can change on the server. */}
                  <button type="button" className="rw-btn rw-btn--primary rw-btn--sm" onClick={() => checkGate(true)}>
                    <RotateCw {...ICON} />
                    ลองใหม่อีกครั้ง
                  </button>
                  <a href="/status" className="rw-textlink">
                    ตรวจสอบสถานะใบสมัคร
                  </a>
                </div>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
