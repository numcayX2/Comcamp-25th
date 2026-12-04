import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import {
  ApiHttpError,
  stripZeroWidth,
  updateFollowUp,
  type Application,
  type ApplicantFollowUp,
  type ContactStatus,
  type ForfeitDecision,
} from '../../lib/api';
import { formatBangkokDateTime } from './sponsor-ui';
import { StatefulButton } from './ui/StatefulButton';
import { useDoneSignal } from './ui/motion';
import { BTN_DARK, BTN_DARK_TEXT, DANGER, FOCUS, INK, INK_2, INK_3, INPUT_BASE, INPUT_BORDER, RULE } from '../admin-ui';

const NOTE_MAX = 500;
// The server accepts line breaks but no other C0/C1 control character (service/followup.go).
const CONTROL_RE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;

const CONTACT_OPTIONS: { value: ContactStatus; label: string }[] = [
  { value: 'PENDING', label: 'รอติดต่อ' },
  { value: 'CONTACTED', label: 'ติดต่อแล้ว' },
];

const FORFEIT_OPTIONS: { value: ForfeitDecision | null; label: string }[] = [
  { value: null, label: 'ยังไม่ระบุ' },
  { value: 'AGREED', label: 'ตกลงสละสิทธิ์' },
  { value: 'NOT_YET', label: 'ยังไม่สละสิทธิ์' },
];

/** Counts characters the way the server does (runes, not UTF-16 code units). */
function runeCount(text: string): number {
  return Array.from(text).length;
}

/** Wraps digit runs in IBM Plex Mono; Thai text stays in the sans face (AGENTS §5.1). */
function monoDigits(text: string): ReactNode[] {
  return text
    .split(/(\d[\d:]*)/)
    .map((part, i) => (i % 2 === 1 ? <span key={i} className="font-mono tabular-nums">{part}</span> : part));
}

function describeFollowUpError(err: unknown): string {
  if (err instanceof ApiHttpError) {
    if (err.status === 404 || err.code === 'NOT_FOUND') return 'ไม่พบใบสมัครนี้ในระบบ กรุณารีเฟรชข้อมูล';
    if (err.status === 400 || err.code === 'VALIDATION_ERROR') {
      return 'บันทึกไม่สำเร็จ: ข้อความหรือตัวเลือกไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่';
    }
    if (err.status === 429 || err.code === 'RATE_LIMITED') {
      return err.retryAfterSeconds
        ? `ทำรายการถี่เกินไป กรุณารอ ${err.retryAfterSeconds} วินาที แล้วลองใหม่`
        : 'ทำรายการถี่เกินไป กรุณารอสักครู่แล้วลองใหม่';
    }
    if (err.status >= 500) return 'ระบบเซิร์ฟเวอร์ขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง';
  }
  if (err instanceof TypeError || (err instanceof Error && /fetch|network|abort/i.test(err.message))) {
    return 'ไม่สามารถเชื่อมต่อกับเซิร์ฟเวอร์ได้ กรุณาตรวจสอบสัญญาณอินเทอร์เน็ต';
  }
  return 'บันทึกการติดตามไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
}

/** One Full Pill radio option: the native radio stays in the accessibility tree, the span is the target. */
function RadioPill<T extends string | null>({
  name,
  value,
  checked,
  disabled,
  onSelect,
  children,
}: {
  name: string;
  value: T;
  checked: boolean;
  disabled: boolean;
  onSelect: (value: T) => void;
  children: ReactNode;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center">
      <input
        type="radio"
        name={name}
        value={value ?? ''}
        checked={checked}
        disabled={disabled}
        onChange={() => onSelect(value)}
        className="peer sr-only"
      />
      <span
        className="inline-flex min-h-11 items-center justify-center rounded-full border px-4 py-2 text-sm font-semibold transition-colors peer-checked:border-[var(--color-btn-dark)] peer-checked:bg-[var(--color-btn-dark)] peer-checked:text-[var(--color-btn-dark-text)] peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--color-tech)] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[var(--bg-canvas)] peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
        style={{ borderColor: RULE, color: INK }}
      >
        {children}
      </span>
    </label>
  );
}

/**
 * Staff follow-up record inside the row's detail panel: have we contacted the applicant, did they
 * agree to give up the seat, and a private note. Seen only in /admin; it never reaches /status, the
 * public list, an email or an audit value, never moves the payment deadline, and "ตกลงสละสิทธิ์"
 * does not change the application status on its own.
 */
export function AdminFollowUp({
  app,
  token,
  onSaved,
  onAuthError,
}: {
  app: Application;
  token: string;
  onSaved: (updated: Application) => void;
  /** Returns true when the error was an expired session, in which case the parent has logged out. */
  onAuthError: (err: unknown) => boolean;
}) {
  const uid = useId();
  const [contact, setContact] = useState<ContactStatus>(app.followUp?.contactStatus ?? 'PENDING');
  const [forfeit, setForfeit] = useState<ForfeitDecision | null>(app.followUp?.forfeitDecision ?? null);
  const [note, setNote] = useState(app.followUp?.note ?? '');
  const [last, setLast] = useState<ApplicantFollowUp | null>(app.followUp ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveDone, bumpSaveDone] = useDoneSignal();
  const lockRef = useRef(false);

  const ids = {
    heading: `${uid}-h`,
    contact: `${uid}-contact`,
    forfeit: `${uid}-forfeit`,
    note: `${uid}-note`,
    hint: `${uid}-hint`,
    counter: `${uid}-count`,
    error: `${uid}-err`,
  };

  const count = runeCount(note);
  const locked = busy;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (lockRef.current) return;
    // Strip the invisible characters LINE/Facebook leave in pasted text, and normalise line
    // endings to the one control character the server accepts.
    const cleanNote = stripZeroWidth(note).replace(/\r\n?/g, '\n').trim();
    if (runeCount(cleanNote) > NOTE_MAX) {
      setError(`บันทึกยาวเกิน ${NOTE_MAX} ตัวอักษร กรุณาย่อข้อความก่อนบันทึก`);
      return;
    }
    if (CONTROL_RE.test(cleanNote)) {
      setError('บันทึกมีอักขระควบคุมที่ระบบไม่รับรอง กรุณาลบออกแล้วลองใหม่');
      return;
    }

    lockRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const res = await updateFollowUp(token, app.id, {
        contactStatus: contact,
        forfeitDecision: forfeit,
        note: cleanNote,
      });
      setNote(cleanNote);
      setLast(res.data.followUp ?? null);
      bumpSaveDone();
      onSaved(res.data);
    } catch (err) {
      if (onAuthError(err)) return;
      setError(describeFollowUpError(err));
    } finally {
      lockRef.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={ids.heading} className="mt-6 border-t pt-5" style={{ borderColor: RULE }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 id={ids.heading} className="text-sm font-semibold leading-7" style={{ color: INK }}>
          การติดตามของพี่ค่าย
        </h3>
        <span
          className="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4"
          style={{ borderColor: RULE, color: INK_3 }}
        >
          เห็นเฉพาะแอดมิน
        </span>
      </div>

      <form onSubmit={onSubmit} noValidate aria-busy={locked || undefined} className="mt-3">
        <fieldset className="min-w-0">
          <legend className="text-xs font-semibold" style={{ color: INK_3 }}>
            การติดต่อ
          </legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {CONTACT_OPTIONS.map((o) => (
              <RadioPill
                key={o.value}
                name={ids.contact}
                value={o.value}
                checked={contact === o.value}
                disabled={locked}
                onSelect={setContact}
              >
                {o.label}
              </RadioPill>
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-4 min-w-0">
          <legend className="text-xs font-semibold" style={{ color: INK_3 }}>
            การสละสิทธิ์
          </legend>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {FORFEIT_OPTIONS.map((o) => (
              <RadioPill
                key={o.value ?? 'unset'}
                name={ids.forfeit}
                value={o.value}
                checked={forfeit === o.value}
                disabled={locked}
                onSelect={setForfeit}
              >
                {o.label}
              </RadioPill>
            ))}
          </div>
          <p className="mt-1.5 text-xs leading-5" style={{ color: INK_3 }}>
            ตัวเลือกนี้เป็นบันทึกของพี่ค่าย ไม่เปลี่ยนสถานะใบสมัคร — ใช้ช่องเปลี่ยนสถานะด้านบน
          </p>
        </fieldset>

        <div className="mt-4 min-w-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <label htmlFor={ids.note} className="text-xs font-semibold" style={{ color: INK_3 }}>
              บันทึกของพี่ค่าย (เห็นเฉพาะแอดมิน)
            </label>
            <p id={ids.counter} aria-live="polite" className="text-xs leading-5" style={{ color: INK_3 }}>
              <span className="font-mono tabular-nums">{count}</span>/<span className="font-mono tabular-nums">{NOTE_MAX}</span>
            </p>
          </div>
          <textarea
            id={ids.note}
            rows={3}
            maxLength={NOTE_MAX}
            value={note}
            disabled={locked}
            onChange={(e) => {
              setNote(e.target.value);
              setError(null);
            }}
            placeholder="เช่น น้องขอเวลา 3 วัน จะรีบโอน หรือผู้ปกครองแจ้งว่าจะสละสิทธิ์"
            aria-describedby={[ids.hint, error ? ids.error : ''].filter(Boolean).join(' ')}
            aria-invalid={error ? true : undefined}
            className={`${INPUT_BASE} mt-1.5 min-h-24 resize-y rounded-xl`}
            style={{ borderColor: INPUT_BORDER, color: INK }}
          />
          <p id={ids.hint} className="mt-1.5 text-xs leading-5" style={{ color: INK_3 }}>
            ใช้เตือนความจำของทีมงานเท่านั้น ผู้สมัครไม่เห็นข้อความนี้
          </p>
        </div>

        {error && (
          <p id={ids.error} role="alert" className="mt-3 flex items-start gap-1.5 text-sm leading-7" style={{ color: INK }}>
            <TriangleAlert aria-hidden="true" size={16} strokeWidth={1.5} className="mt-1.5 shrink-0" style={{ color: DANGER }} />
            <span>{error}</span>
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <StatefulButton
            type="submit"
            busy={busy}
            busyLabel="กำลังบันทึก…"
            doneSignal={saveDone}
            doneLabel="บันทึกแล้ว"
            disabled={locked}
            className={`min-h-11 rounded-full border px-5 py-2 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 ${FOCUS}`}
            style={{ borderColor: BTN_DARK, backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }}
          >
            บันทึกการติดตาม
          </StatefulButton>
        </div>

        {last && (
          <p className="mt-2 text-sm leading-7" style={{ color: INK_2 }}>
            อัปเดตล่าสุดโดย{' '}
            <span className="font-semibold" style={{ color: INK }}>
              {last.updatedBy || 'ไม่ทราบผู้ใช้'}
            </span>{' '}
            · {monoDigits(formatBangkokDateTime(last.updatedAt))}
          </p>
        )}
      </form>
    </section>
  );
}
