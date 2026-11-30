import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { ApiHttpError, stripZeroWidth, updatePaymentDeadline, type Application } from '../../lib/api';
import {
  PAYMENT_EXTENSION_MAX_DAYS,
  bangkokLocalInputToIso,
  describePaymentDue,
  extensionTargetMs,
  paymentDueMs,
  toBangkokLocalInput,
} from '../../lib/payment';
import { StatefulButton } from './ui/StatefulButton';
import { useDoneSignal } from './ui/motion';
import {
  AMBER_TEXT,
  BTN_DARK,
  BTN_DARK_TEXT,
  DANGER,
  FOCUS,
  INK,
  INK_2,
  INK_3,
  INPUT_BASE,
  INPUT_BORDER,
  PILL_GHOST,
  RULE,
  SURFACE_SUBTLE,
  TECH,
} from '../admin-ui';

/** Statuses the server lets staff extend (PATCH .../payment-deadline answers 409 for the rest). */
const EXTENDABLE: ReadonlySet<Application['status']> = new Set(['PENDING', 'PASSED', 'RESERVE']);
const QUICK_DAYS = [1, 3, 7] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export function canExtendPaymentDeadline(app: Application): boolean {
  return EXTENDABLE.has(app.status);
}

/** Wraps digit runs in IBM Plex Mono; Thai text stays in the sans face (AGENTS §5.1). */
function monoDigits(text: string): ReactNode[] {
  return text
    .split(/(\d[\d:]*)/)
    .map((part, i) => (i % 2 === 1 ? <span key={i} className="font-mono tabular-nums">{part}</span> : part));
}

function describeDeadlineError(err: unknown): string {
  if (err instanceof ApiHttpError) {
    if (err.status === 404 || err.code === 'NOT_FOUND') return 'ไม่พบใบสมัครนี้ในระบบ กรุณารีเฟรชข้อมูล';
    if (err.status === 409) {
      return 'ขยายเวลาได้เฉพาะใบสมัครที่ยังรอชำระเงิน สถานะของใบสมัครนี้อาจเปลี่ยนไปแล้ว กรุณารีเฟรชข้อมูล';
    }
    if (err.status === 400 || err.code === 'VALIDATION_ERROR') {
      return `กำหนดชำระใหม่ต้องเป็นเวลาในอนาคต และไม่เกิน ${PAYMENT_EXTENSION_MAX_DAYS} วันนับจากตอนนี้`;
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
  return 'บันทึกกำหนดชำระไม่สำเร็จ กรุณาลองใหม่อีกครั้ง';
}

/**
 * Per-applicant payment deadline extension inside the row's detail panel. The enforced deadline is
 * max(created + 120h, updated + 24h, rejected slip + 24h, paymentExtendedUntil); staff pick a new
 * absolute deadline (Asia/Bangkok wall time, whatever the browser timezone is) up to 30 days ahead.
 */
export function AdminPaymentDeadline({
  app,
  token,
  nowMs,
  onSaved,
  onAuthError,
}: {
  app: Application;
  token: string;
  nowMs: number;
  onSaved: (updated: Application) => void;
  /** Returns true when the error was an expired session, in which case the parent has logged out. */
  onAuthError: (err: unknown) => boolean;
}) {
  const uid = useId();
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'save' | 'clear' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveDone, bumpSaveDone] = useDoneSignal();
  // The clear button unmounts once the extension is gone, so its success is announced here instead.
  const [notice, setNotice] = useState<string | null>(null);
  const lockRef = useRef(false);

  const rejectedAt = app.slipStatus === 'REJECTED' ? app.verifiedAt : null;
  const naturalDue = paymentDueMs(app.createdAt, app.updatedAt, rejectedAt);
  const currentDue = paymentDueMs(app.createdAt, app.updatedAt, rejectedAt, app.paymentExtendedUntil);
  const current = Number.isFinite(currentDue) ? describePaymentDue(currentDue, nowMs) : null;
  const extendedMs = app.paymentExtendedUntil ? Date.parse(app.paymentExtendedUntil) : Number.NaN;
  const hasExtension = Number.isFinite(extendedMs);
  const extendedText = hasExtension ? describePaymentDue(extendedMs, nowMs).deadlineText : '';

  const pickedIso = value ? bangkokLocalInputToIso(value) : null;
  const pickedMs = pickedIso ? Date.parse(pickedIso) : Number.NaN;
  // Not an error (the server accepts it), but such a date changes nothing: say so before saving.
  const noEffect = Number.isFinite(pickedMs) && Number.isFinite(naturalDue) && pickedMs <= naturalDue;

  const minInput = toBangkokLocalInput(nowMs + 60_000);
  const maxInput = toBangkokLocalInput(nowMs + PAYMENT_EXTENSION_MAX_DAYS * DAY_MS);

  const ids = {
    heading: `${uid}-h`,
    input: `${uid}-at`,
    hint: `${uid}-hint`,
    reason: `${uid}-reason`,
    error: `${uid}-err`,
  };

  function quickFill(days: number) {
    const now = Date.now();
    setValue(toBangkokLocalInput(extensionTargetMs(currentDue, now, days)));
    setError(null);
    setNotice(null);
  }

  async function send(extendedUntil: string | null, kind: 'save' | 'clear') {
    if (lockRef.current) return;
    lockRef.current = true;
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      const res = await updatePaymentDeadline(token, app.id, extendedUntil, stripZeroWidth(reason).trim() || undefined);
      if (kind === 'save') bumpSaveDone();
      else setNotice('ยกเลิกการขยายเวลาแล้ว กำหนดชำระกลับไปใช้กฎปกติ');
      setValue('');
      setReason('');
      onSaved(res.data);
    } catch (err) {
      if (onAuthError(err)) return;
      setError(describeDeadlineError(err));
    } finally {
      lockRef.current = false;
      setBusy(null);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (lockRef.current) return;
    if (!value) {
      setError('เลือกวันและเวลากำหนดชำระใหม่ก่อน หรือกดปุ่ม +1 / +3 / +7 วัน');
      return;
    }
    const iso = bangkokLocalInputToIso(value);
    const ms = iso ? Date.parse(iso) : Number.NaN;
    const now = Date.now();
    if (!iso || !Number.isFinite(ms)) {
      setError('รูปแบบวันและเวลาไม่ถูกต้อง');
      return;
    }
    if (ms <= now || ms > now + PAYMENT_EXTENSION_MAX_DAYS * DAY_MS) {
      setError(`กำหนดชำระใหม่ต้องเป็นเวลาในอนาคต และไม่เกิน ${PAYMENT_EXTENSION_MAX_DAYS} วันนับจากตอนนี้`);
      return;
    }
    void send(iso, 'save');
  }

  const locked = busy !== null;

  return (
    <section aria-labelledby={ids.heading} className="mt-6 border-t pt-5" style={{ borderColor: RULE }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 id={ids.heading} className="text-sm font-semibold leading-7" style={{ color: INK }}>
          กำหนดชำระเงิน
        </h3>
        {hasExtension && (
          <span
            className="inline-flex max-w-full items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4"
            style={{ borderColor: TECH, color: INK, backgroundColor: SURFACE_SUBTLE }}
          >
            <span className="break-words">ขยายเวลาแล้ว · ถึง {monoDigits(extendedText)}</span>
          </span>
        )}
      </div>
      <p className="mt-1 text-sm leading-7" style={{ color: current?.isOverdue ? DANGER : INK_2 }}>
        {current ? (
          <>
            ครบกำหนด {monoDigits(current.deadlineText)} · {monoDigits(current.remainingText)}
          </>
        ) : (
          'ไม่ทราบวันที่สมัคร จึงคำนวณกำหนดชำระไม่ได้'
        )}
      </p>

      <form onSubmit={onSubmit} noValidate aria-busy={locked || undefined} className="mt-3">
        <div role="group" aria-label="เลื่อนกำหนดชำระอย่างเร็ว" className="flex flex-wrap items-center gap-2">
          {QUICK_DAYS.map((d) => (
            <button
              key={d}
              type="button"
              disabled={locked}
              onClick={() => quickFill(d)}
              className={PILL_GHOST}
              style={{ borderColor: RULE, color: INK }}
            >
              +<span className="font-mono tabular-nums">{d}</span>&nbsp;วัน
            </button>
          ))}
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor={ids.input} className="mb-1.5 block text-xs font-semibold" style={{ color: INK_3 }}>
              กำหนดชำระใหม่ (เวลาไทย)
            </label>
            <input
              id={ids.input}
              type="datetime-local"
              value={value}
              min={minInput}
              max={maxInput}
              step={60}
              disabled={locked}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              aria-invalid={error && !value ? true : undefined}
              aria-describedby={[ids.hint, error ? ids.error : ''].filter(Boolean).join(' ')}
              className={`${INPUT_BASE} min-h-11 rounded-xl font-mono tabular-nums`}
              style={{ borderColor: INPUT_BORDER, color: INK }}
            />
            <p id={ids.hint} className="mt-1.5 text-xs leading-5" style={{ color: noEffect ? AMBER_TEXT : INK_3 }}>
              {noEffect
                ? 'เวลานี้ไม่ช้ากว่ากำหนดปกติของผู้สมัคร จึงไม่ได้ยืดเวลาให้จริง'
                : <>ไม่เกิน <span className="font-mono tabular-nums">{PAYMENT_EXTENSION_MAX_DAYS}</span> วันนับจากตอนนี้</>}
            </p>
          </div>
          <div className="min-w-0">
            <label htmlFor={ids.reason} className="mb-1.5 block text-xs font-semibold" style={{ color: INK_3 }}>
              เหตุผล (บันทึกใน audit)
            </label>
            <input
              id={ids.reason}
              type="text"
              maxLength={500}
              value={reason}
              disabled={locked}
              onChange={(e) => setReason(e.target.value)}
              placeholder="เช่น ผู้ปกครองขอเลื่อนวันโอน"
              className={`${INPUT_BASE} min-h-11 rounded-xl`}
              style={{ borderColor: INPUT_BORDER, color: INK }}
            />
          </div>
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
            busy={busy === 'save'}
            busyLabel="กำลังบันทึก…"
            doneSignal={saveDone}
            doneLabel="บันทึกแล้ว"
            disabled={locked}
            className={`min-h-11 rounded-full border px-5 py-2 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 ${FOCUS}`}
            style={{ borderColor: BTN_DARK, backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }}
          >
            บันทึกกำหนดชำระใหม่
          </StatefulButton>
          {(hasExtension || busy === 'clear') && (
            <StatefulButton
              busy={busy === 'clear'}
              busyLabel="กำลังบันทึก…"
              disabled={locked}
              onClick={() => void send(null, 'clear')}
              className={PILL_GHOST}
              style={{ borderColor: RULE, color: INK }}
            >
              ยกเลิกการขยายเวลา
            </StatefulButton>
          )}
        </div>
        <p role="status" className="mt-2 text-sm leading-7 empty:hidden" style={{ color: INK_2 }}>
          {notice}
        </p>
      </form>
    </section>
  );
}
