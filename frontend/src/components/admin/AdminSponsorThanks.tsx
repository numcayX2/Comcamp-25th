import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { ArrowDown, ArrowUp, CircleCheck, Pencil, Plus, Save, Trash2, TriangleAlert } from 'lucide-react';
import { FileDropzone } from './ui/FileDropzone';
import { RevealPanel } from './ui/RevealPanel';
import { StatefulButton } from './ui/StatefulButton';
import { EXPAND, SIZE_SPRING, useDoneSignal } from './ui/motion';
import {
  ApiHttpError,
  SPONSOR_THANKS_ALT_MAX,
  SPONSOR_THANKS_MAX_BYTES,
  SPONSOR_THANKS_TYPES,
  createSponsorThank,
  deleteSponsorThank,
  fetchAdminSponsorThanks,
  reorderSponsorThanks,
  sponsorThanksImageSrc,
  updateSponsorThank,
  type AdminSponsorThankPoster,
} from '../../lib/api';
import {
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
} from '../admin-ui';

const IMAGE_ACCEPT = SPONSOR_THANKS_TYPES.join(',');
const MIN_DIM = 400;
const MAX_DIM = 4096;

type Notice = { kind: 'ok' | 'error'; text: string } | null;
type FieldErrors = { alt?: string; image?: string };
/** null = form closed, 'new' = add form, string = editing that poster id. */
type FormTarget = null | 'new' | string;

interface Props {
  token: string;
  /** Super admins only (same gate as the settings panel); others see the list read-only. */
  canEdit: boolean;
  /** Returns true when the error was an expired session, in which case the parent has logged out. */
  onAuthError: (err: unknown) => boolean;
}

function errorText(err: unknown, fallback: string, context: 'list' | 'item' = 'item'): string {
  if (err instanceof ApiHttpError) {
    if (err.status === 401 || err.status === 403) return 'เซสชันหมดอายุหรือไม่เพียงพอ กรุณาเข้าสู่ระบบใหม่';
    if (err.code === 'PAYLOAD_TOO_LARGE' || err.status === 413) return 'ไฟล์ใหญ่เกิน 3 MB';
    if (err.code === 'NOT_FOUND' || err.status === 404) {
      return context === 'list'
        ? 'โหลดรายการภาพขอบคุณไม่สำเร็จ (เซิร์ฟเวอร์ยังไม่รองรับหรือบริการไม่พร้อม) ลองรีเฟรชหน้าหรือแจ้งผู้ดูแลระบบ'
        : 'ไม่พบภาพขอบคุณรายการนี้ อาจถูกลบไปแล้ว';
    }
    if (err.status === 429) {
      return err.retryAfterSeconds
        ? `ส่งคำขอบ่อยเกินไป กรุณารอ ${err.retryAfterSeconds} วินาทีแล้วลองใหม่`
        : 'ส่งคำขอบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่';
    }
    if (err.code === 'VALIDATION_ERROR') {
      const msg = err.message.toLowerCase();
      if (msg.includes('ids') || msg.includes('order')) return 'ลำดับไม่ตรงกับรายการล่าสุด ระบบโหลดรายการใหม่แล้ว กรุณาลองอีกครั้ง';
      if (msg.includes('square')) return 'รูปต้องเป็นสี่เหลี่ยมจัตุรัส (ด้านกว้างและสูงต่างกันไม่เกิน 3%)';
      if (msg.includes('pixels') || msg.includes('dimension')) return `รูปต้องมีด้านละ ${MIN_DIM}–${MAX_DIM} px`;
      if (msg.includes('image') || msg.includes('file') || msg.includes('type')) {
        return 'ไฟล์รูปไม่ถูกต้อง รองรับเฉพาะ PNG, JPG หรือ WebP (ไม่รับ SVG)';
      }
      if (msg.includes('alt')) return `ข้อความ alt ต้องมี 1–${SPONSOR_THANKS_ALT_MAX} ตัวอักษร และอยู่ในบรรทัดเดียว`;
      return 'ข้อมูลไม่ถูกต้องตามเงื่อนไข';
    }
    if (err.status >= 500) return 'เซิร์ฟเวอร์ขัดข้องชั่วคราว กรุณาลองใหม่';
  }
  if (err instanceof Error && err.name === 'AbortError') return 'หมดเวลาเชื่อมต่อ กรุณาลองใหม่';
  if (err instanceof Error && (err.message.includes('fetch') || err.message.includes('network'))) {
    return 'ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาตรวจสัญญาณอินเทอร์เน็ต';
  }
  return fallback;
}

function isNotFound(err: unknown): boolean {
  return err instanceof ApiHttpError && (err.code === 'NOT_FOUND' || err.status === 404);
}

/** Moves focus once React has committed the next render (the target may not exist yet). */
function focusLater(id: string, fallbackId?: string) {
  requestAnimationFrame(() => {
    const el = document.getElementById(id) as HTMLButtonElement | null;
    if (el && !el.disabled) el.focus();
    else if (fallbackId) document.getElementById(fallbackId)?.focus();
  });
}

function readImageDimensions(file: File): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = { w: img.naturalWidth, h: img.naturalHeight };
      URL.revokeObjectURL(url);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/** Client-side check: type, size, dimensions and the square rule the server will enforce again. */
async function imageProblem(file: File): Promise<string | null> {
  const type = file.type.toLowerCase() || (/\.jpe?g$/i.test(file.name) ? 'image/jpeg' : '');
  if (type === 'image/svg+xml' || /\.svgz?$/i.test(file.name)) {
    return 'ไม่รับไฟล์ SVG เพื่อความปลอดภัย กรุณาแปลงเป็น PNG, JPG หรือ WebP';
  }
  if (!(SPONSOR_THANKS_TYPES as readonly string[]).includes(type)) return 'รองรับเฉพาะไฟล์ PNG, JPG หรือ WebP';
  if (file.size > SPONSOR_THANKS_MAX_BYTES) return 'ไฟล์ใหญ่เกิน 3 MB';
  if (file.size === 0) return 'ไฟล์ว่างเปล่า กรุณาเลือกไฟล์ใหม่';
  const dims = await readImageDimensions(file);
  if (!dims || dims.w === 0 || dims.h === 0) return 'อ่านขนาดรูปไม่ได้ กรุณาเลือกไฟล์อื่น';
  if (dims.w < MIN_DIM || dims.h < MIN_DIM || dims.w > MAX_DIM || dims.h > MAX_DIM) {
    return `รูปต้องมีด้านละ ${MIN_DIM}–${MAX_DIM} px (ตอนนี้ ${dims.w}×${dims.h} px)`;
  }
  const max = Math.max(dims.w, dims.h);
  if (Math.abs(dims.w - dims.h) * 100 > 3 * max) {
    return `รูปต้องเป็นสี่เหลี่ยมจัตุรัส (ตอนนี้ ${dims.w}×${dims.h} px)`;
  }
  return null;
}

function NoticeBanner({ notice }: { notice: NonNullable<Notice> }) {
  return (
    <p
      role={notice.kind === 'error' ? 'alert' : 'status'}
      className="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm leading-6"
      style={{
        borderColor: notice.kind === 'error' ? DANGER : SUCCESS,
        backgroundColor: SURFACE_SUBTLE,
        color: notice.kind === 'error' ? DANGER : INK,
      }}
    >
      {notice.kind === 'ok' ? (
        <CircleCheck aria-hidden="true" size={16} strokeWidth={1.5} className="mt-1 shrink-0" style={{ color: SUCCESS }} />
      ) : (
        <TriangleAlert aria-hidden="true" size={16} strokeWidth={1.5} className="mt-1 shrink-0" style={{ color: DANGER }} />
      )}
      <span>{notice.text}</span>
    </p>
  );
}

/** Square poster thumbnail; the alt text is already shown next to it, so the image is decorative here. */
function PosterThumb({ src }: { src: string }) {
  return (
    <span
      className="size-20 shrink-0 overflow-hidden rounded-xl border"
      style={{ borderColor: RULE, backgroundColor: SURFACE_SUBTLE }}
    >
      <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover" />
    </span>
  );
}

/**
 * /admin → ผู้สนับสนุน → ภาพขอบคุณบนหน้าแรก: square thank-you posters shown after the gallery.
 * List in display order, add, edit alt / replace image, delete (2-step confirm) and move up/down.
 * Read-only list when `canEdit` is false.
 */
export function AdminSponsorThanks({ token, canEdit, onAuthError }: Props) {
  const [posters, setPosters] = useState<AdminSponsorThankPoster[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const [formTarget, setFormTarget] = useState<FormTarget>(null);
  const [altInput, setAltInput] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [checkingFile, setCheckingFile] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reorderingId, setReorderingId] = useState<string | null>(null);

  const savingRef = useRef(false);
  const deletingRef = useRef(false);
  const reorderingRef = useRef(false);
  const fileCheckNonce = useRef(0);
  const [saveDone, bumpSave] = useDoneSignal();
  const listGroupId = useId();

  const busy = saving || checkingFile || deletingId !== null || reorderingId !== null;
  const editing = typeof formTarget === 'string' && formTarget !== 'new' ? (posters?.find((p) => p.id === formTarget) ?? null) : null;
  const altLength = [...altInput].length;

  async function load(signal?: { cancelled: boolean }) {
    try {
      const list = await fetchAdminSponsorThanks(token);
      if (signal?.cancelled) return;
      setPosters(list);
      setLoadError(null);
    } catch (err) {
      if (signal?.cancelled || onAuthError(err)) return;
      setLoadError(errorText(err, 'โหลดรายการภาพขอบคุณไม่สำเร็จ', 'list'));
    }
  }

  useEffect(() => {
    const signal = { cancelled: false };
    load(signal);
    return () => {
      signal.cancelled = true;
    };
  }, [token]);

  // One object URL per chosen file; revoked when the file changes and on unmount.
  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(imageFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  useEffect(() => {
    if (confirmDeleteId === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && deletingId === null) {
        const id = confirmDeleteId;
        setConfirmDeleteId(null);
        focusLater(`thanks-delete-${id}`);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmDeleteId, deletingId]);

  function openForm(target: 'new' | AdminSponsorThankPoster) {
    if (busy) return;
    setNotice(null);
    setConfirmDeleteId(null);
    setFieldErrors({});
    setImageFile(null);
    ++fileCheckNonce.current;
    setCheckingFile(false);
    if (target === 'new') {
      setFormTarget('new');
      setAltInput('');
    } else {
      setFormTarget(target.id);
      setAltInput(target.alt);
    }
    focusLater('thanks-alt-input');
  }

  function closeForm(returnFocus = true) {
    const target = formTarget;
    setFormTarget(null);
    setFieldErrors({});
    setImageFile(null);
    if (!returnFocus) return;
    if (typeof target === 'string' && target !== 'new') focusLater(`thanks-edit-${target}`, 'thanks-add-button');
    else focusLater('thanks-add-button');
  }

  async function onFileChange(file: File) {
    const nonce = ++fileCheckNonce.current;
    setImageFile(null);
    setCheckingFile(true);
    setFieldErrors((prev) => ({ ...prev, image: undefined }));
    const problem = await imageProblem(file);
    if (nonce !== fileCheckNonce.current) return;
    setCheckingFile(false);
    if (problem) {
      setFieldErrors((prev) => ({ ...prev, image: problem }));
      return;
    }
    setImageFile(file);
  }

  /** Validates the form; focuses the first bad field and returns null when anything is invalid. */
  function checkInputs(): string | null {
    const next: FieldErrors = {};
    const alt = altInput.trim();
    const len = [...alt].length;
    if (len === 0) next.alt = 'กรุณากรอกข้อความ alt';
    else if (len > SPONSOR_THANKS_ALT_MAX) next.alt = `ข้อความยาวได้ไม่เกิน ${SPONSOR_THANKS_ALT_MAX} ตัวอักษร`;
    else if (/[\r\n]/.test(alt)) next.alt = 'ข้อความต้องอยู่ในบรรทัดเดียว';
    if (formTarget === 'new' && !imageFile) next.image = 'กรุณาเลือกรูปภาพ';
    if (checkingFile) next.image = 'กำลังตรวจสอบไฟล์ กรุณารอสักครู่';

    setFieldErrors(next);
    const first = (
      [
        ['alt', 'thanks-alt-input'],
        ['image', 'thanks-image-input'],
      ] as const
    ).find(([k]) => Boolean(next[k]));
    if (first) {
      document.getElementById(first[1])?.focus();
      return null;
    }
    return alt;
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!canEdit || formTarget === null || savingRef.current || saving || checkingFile) return;
    const alt = checkInputs();
    if (alt === null) return;
    savingRef.current = true;
    setSaving(true);
    setNotice(null);
    try {
      if (formTarget === 'new') {
        if (!imageFile) return;
        const created = await createSponsorThank(token, { alt, image: imageFile });
        setPosters((prev) => [...(prev ?? []), created]);
        setNotice({ kind: 'ok', text: 'เพิ่มภาพขอบคุณแล้ว' });
        closeForm(false);
        bumpSave();
        focusLater(`thanks-edit-${created.id}`, 'thanks-add-button');
      } else {
        const updated = await updateSponsorThank(token, formTarget, {
          alt,
          image: imageFile ?? undefined,
        });
        setPosters((prev) => (prev ?? []).map((p) => (p.id === updated.id ? updated : p)));
        setNotice({ kind: 'ok', text: 'บันทึกภาพขอบคุณแล้ว' });
        closeForm();
        bumpSave();
      }
    } catch (err) {
      if (onAuthError(err)) return;
      setNotice({ kind: 'error', text: `บันทึกไม่สำเร็จ: ${errorText(err, 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ')}` });
      if (isNotFound(err)) {
        closeForm(false);
        load();
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function onConfirmDelete(p: AdminSponsorThankPoster) {
    if (!canEdit || deletingRef.current || deletingId !== null) return;
    deletingRef.current = true;
    setDeletingId(p.id);
    setNotice(null);
    try {
      await deleteSponsorThank(token, p.id);
      setPosters((prev) => (prev ?? []).filter((x) => x.id !== p.id));
      setConfirmDeleteId(null);
      setNotice({ kind: 'ok', text: 'ลบภาพขอบคุณแล้ว' });
      if (formTarget === p.id) closeForm(false);
      focusLater('thanks-add-button');
    } catch (err) {
      if (onAuthError(err)) return;
      if (isNotFound(err)) {
        setConfirmDeleteId(null);
        load();
      }
      setNotice({ kind: 'error', text: `ลบไม่สำเร็จ: ${errorText(err, 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ')}` });
    } finally {
      deletingRef.current = false;
      setDeletingId(null);
    }
  }

  async function onMove(index: number, dir: -1 | 1) {
    if (!canEdit || !posters || reorderingRef.current || reorderingId !== null) return;
    const to = index + dir;
    if (to < 0 || to >= posters.length) return;
    const ids = posters.map((p) => p.id);
    const movedId = ids[index];
    [ids[index], ids[to]] = [ids[to], ids[index]];
    reorderingRef.current = true;
    setReorderingId(movedId);
    setNotice(null);
    try {
      const list = await reorderSponsorThanks(token, ids);
      setPosters(list);
      setNotice({ kind: 'ok', text: `ย้ายลำดับ${dir < 0 ? 'ขึ้น' : 'ลง'}แล้ว` });
      const primary = dir < 0 ? 'up' : 'down';
      const other = dir < 0 ? 'down' : 'up';
      focusLater(`thanks-${primary}-${movedId}`, `thanks-${other}-${movedId}`);
    } catch (err) {
      if (onAuthError(err)) return;
      setNotice({ kind: 'error', text: `เปลี่ยนลำดับไม่สำเร็จ: ${errorText(err, 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ')}` });
      if (err instanceof ApiHttpError && (err.code === 'VALIDATION_ERROR' || isNotFound(err))) load();
    } finally {
      reorderingRef.current = false;
      setReorderingId(null);
    }
  }

  function renderForm() {
    const isNew = formTarget === 'new';
    const currentImage = editing ? sponsorThanksImageSrc(editing.imageUrl) : null;
    const shownPreview = previewUrl ?? currentImage;
    return (
      <motion.form
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={EXPAND}
        onSubmit={onSave}
        noValidate
        aria-busy={saving}
        aria-labelledby="thanks-form-title"
        className="flex flex-col gap-5 rounded-xl border p-4 sm:p-5"
        style={{ borderColor: RULE, backgroundColor: SURFACE_SUBTLE }}
      >
        <h3 id="thanks-form-title" className="text-base font-semibold leading-snug" style={{ color: INK }}>
          {isNew ? 'เพิ่มภาพขอบคุณ' : 'แก้ไขภาพขอบคุณ'}
        </h3>

        <div>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <label htmlFor="thanks-alt-input" className="block text-sm font-semibold" style={{ color: INK }}>
              ข้อความ alt (จำเป็น)
            </label>
            <span
              className="font-mono text-xs tabular-nums"
              style={{ color: altLength > SPONSOR_THANKS_ALT_MAX ? DANGER : INK_3 }}
            >
              {altLength}/{SPONSOR_THANKS_ALT_MAX}
            </span>
          </div>
          <input
            id="thanks-alt-input"
            type="text"
            required
            maxLength={SPONSOR_THANKS_ALT_MAX}
            autoComplete="off"
            value={altInput}
            onChange={(e) => {
              setAltInput(e.target.value);
              setFieldErrors((prev) => ({ ...prev, alt: undefined }));
            }}
            disabled={saving}
            aria-invalid={fieldErrors.alt ? true : undefined}
            aria-describedby={fieldErrors.alt ? 'thanks-alt-help thanks-alt-error' : 'thanks-alt-help'}
            className={`${INPUT_BASE} min-h-11 rounded-xl`}
            style={{ borderColor: fieldErrors.alt ? DANGER : INPUT_BORDER, color: INK }}
          />
          <p id="thanks-alt-help" className="mt-1.5 text-xs leading-5" style={{ color: INK_3 }}>
            ข้อความที่โปรแกรมอ่านหน้าจอจะอ่าน เช่น ชื่อผู้สนับสนุนและสิ่งที่สนับสนุน (คำบนโปสเตอร์อยู่ในรูปเท่านั้น)
          </p>
          {fieldErrors.alt && (
            <p id="thanks-alt-error" className="mt-1 text-sm leading-6" style={{ color: DANGER }}>
              {fieldErrors.alt}
            </p>
          )}
        </div>

        <div>
          <p className="mb-2 block text-sm font-semibold" style={{ color: INK }}>
            {isNew ? 'ไฟล์รูป (จำเป็น)' : 'เปลี่ยนรูป (ไม่บังคับ)'}
          </p>
          <FileDropzone
            id="thanks-image-input"
            accept={IMAGE_ACCEPT}
            onFile={onFileChange}
            label={isNew ? 'เลือกรูปโปสเตอร์' : 'เลือกไฟล์รูปใหม่'}
            hint="คลิกหรือลากไฟล์มาวาง"
            file={imageFile ? { name: imageFile.name, size: imageFile.size, type: imageFile.type } : null}
            disabled={saving}
            busy={checkingFile}
            busyText="กำลังตรวจสอบรูป…"
            describedBy={fieldErrors.image ? 'thanks-image-help thanks-image-error' : 'thanks-image-help'}
          />
          <p id="thanks-image-help" className="mt-1.5 text-xs leading-5" style={{ color: INK_3 }}>
            PNG, JPG หรือ WebP ไม่เกิน 3 MB · ด้านละ 400–4096 px · ต้องเป็นสี่เหลี่ยมจัตุรัส (ด้านต่างกันไม่เกิน 3%)
            {!isNew && ' · ไม่เลือกไฟล์ = ใช้รูปเดิม'}
          </p>
          {fieldErrors.image && (
            <p id="thanks-image-error" className="mt-1 text-sm leading-6" style={{ color: DANGER }}>
              {fieldErrors.image}
            </p>
          )}
          {shownPreview && (
            <div className="mt-3 flex items-center gap-3">
              <span
                className="size-24 shrink-0 overflow-hidden rounded-xl border"
                style={{ borderColor: RULE, backgroundColor: 'var(--bg-card)' }}
              >
                <img src={shownPreview} alt="" className="size-full object-cover" />
              </span>
              <span className="text-xs leading-5" style={{ color: INK_3 }}>
                {previewUrl ? 'ตัวอย่างไฟล์ใหม่' : 'รูปปัจจุบัน'}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <StatefulButton
            type="submit"
            busy={saving}
            busyLabel="กำลังบันทึก…"
            doneSignal={saveDone}
            doneLabel="บันทึกแล้ว"
            disabled={checkingFile}
            icon={isNew ? <Plus aria-hidden="true" size={16} strokeWidth={1.5} /> : <Save aria-hidden="true" size={16} strokeWidth={1.5} />}
            className={`min-h-11 rounded-full px-6 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90 disabled:opacity-50 motion-reduce:transition-none ${FOCUS}`}
            style={{ backgroundColor: BTN_DARK, color: BTN_DARK_TEXT }}
          >
            {isNew ? 'เพิ่มภาพขอบคุณ' : 'บันทึกการแก้ไข'}
          </StatefulButton>
          <button
            type="button"
            disabled={saving}
            onClick={() => closeForm()}
            className={PILL_GHOST}
            style={{ borderColor: RULE, color: INK_2 }}
          >
            ยกเลิก
          </button>
        </div>
      </motion.form>
    );
  }

  const count = posters?.length ?? null;
  const iconBtn = `inline-flex size-11 shrink-0 items-center justify-center rounded-full border transition-[background-color,color,transform] duration-150 hover:bg-[var(--color-btn-ghost-hover)] active:scale-[0.96] disabled:opacity-40 motion-reduce:transition-none motion-reduce:active:scale-100 ${FOCUS}`;

  return (
    <section aria-label="ภาพขอบคุณบนหน้าแรก">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm leading-7" style={{ color: INK_2 }}>
            {count === null ? (
              loadError ? null : 'กำลังโหลด…'
            ) : (
              <>
                <span className="font-mono tabular-nums" style={{ color: INK }}>
                  {count}
                </span>{' '}
                ภาพ
              </>
            )}
            {!canEdit && <span style={{ color: INK_3 }}> · ดูอย่างเดียว</span>}
          </p>
          {canEdit && posters && formTarget !== 'new' && (
            <button
              id="thanks-add-button"
              type="button"
              disabled={busy}
              onClick={() => openForm('new')}
              className={`${PILL_GHOST} gap-1.5`}
              style={{ borderColor: RULE, color: INK }}
            >
              <Plus aria-hidden="true" size={16} strokeWidth={1.5} />
              เพิ่มภาพขอบคุณ
            </button>
          )}
        </div>

        <p className="text-sm leading-7" style={{ color: INK_3 }}>
          ส่วนนี้อยู่ใต้แกลเลอรีบนหน้าแรก และแสดงเฉพาะเมื่อมีภาพอย่างน้อย 1 ภาพ — ชื่อผู้สนับสนุนต้องมีข้อความ alt ทุกครั้ง
        </p>

        {loadError && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-sm leading-7" style={{ color: DANGER }}>
              {loadError}
            </p>
            <button type="button" onClick={() => load()} className={PILL_GHOST} style={{ borderColor: RULE, color: INK }}>
              ลองใหม่
            </button>
          </div>
        )}
        {!posters && !loadError && (
          <p className="text-sm leading-7" style={{ color: INK_3 }}>
            กำลังโหลดภาพขอบคุณ…
          </p>
        )}

        {notice && <NoticeBanner notice={notice} />}

        {posters && posters.length === 0 && (
          <p className="text-sm leading-7" style={{ color: INK_3 }}>
            ยังไม่มีภาพขอบคุณ — ส่วน `ขอบคุณผู้ร่วมสนับสนุนค่าย` จะไม่แสดงบนหน้าแรก
          </p>
        )}

        {posters && posters.length > 0 && (
          <LayoutGroup id={listGroupId}>
            <ol className="flex flex-col border-t" style={{ borderColor: RULE }} aria-label="ลำดับภาพขอบคุณบนหน้าแรก">
              {posters.map((p, i) => {
                const confirming = confirmDeleteId === p.id;
                const deleting = deletingId === p.id;
                const moving = reorderingId === p.id;
                return (
                  <motion.li
                    key={p.id}
                    layout="position"
                    transition={SIZE_SPRING}
                    className="border-b py-4"
                    style={{ borderColor: RULE }}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
                      <div className="flex min-w-0 flex-1 items-start gap-3 sm:items-center sm:gap-4">
                        <span
                          className="mt-1 w-6 shrink-0 text-right font-mono text-sm tabular-nums sm:mt-0"
                          style={{ color: INK_3 }}
                          aria-hidden="true"
                        >
                          {i + 1}
                        </span>
                        <PosterThumb src={sponsorThanksImageSrc(p.imageUrl)} />
                        <div className="min-w-0 flex-1">
                          <p className="break-words text-sm font-semibold leading-7" style={{ color: INK }}>
                            <span className="sr-only">ลำดับที่ {i + 1}: </span>
                            {p.alt}
                          </p>
                          <p className="font-mono text-xs leading-6 tabular-nums" style={{ color: INK_3 }}>
                            {p.width}×{p.height}
                          </p>
                        </div>
                      </div>

                      {canEdit && (
                        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
                          <button
                            id={`thanks-up-${p.id}`}
                            type="button"
                            disabled={busy || i === 0}
                            aria-busy={moving || undefined}
                            aria-label={`ย้ายภาพลำดับ ${i + 1} ขึ้น`}
                            onClick={() => onMove(i, -1)}
                            className={iconBtn}
                            style={{ borderColor: RULE, color: INK }}
                          >
                            <ArrowUp aria-hidden="true" size={18} strokeWidth={1.5} />
                          </button>
                          <button
                            id={`thanks-down-${p.id}`}
                            type="button"
                            disabled={busy || i === posters.length - 1}
                            aria-busy={moving || undefined}
                            aria-label={`ย้ายภาพลำดับ ${i + 1} ลง`}
                            onClick={() => onMove(i, 1)}
                            className={iconBtn}
                            style={{ borderColor: RULE, color: INK }}
                          >
                            <ArrowDown aria-hidden="true" size={18} strokeWidth={1.5} />
                          </button>
                          <button
                            id={`thanks-edit-${p.id}`}
                            type="button"
                            disabled={busy || formTarget === p.id}
                            aria-expanded={formTarget === p.id}
                            aria-label={`แก้ไขภาพลำดับ ${i + 1}`}
                            onClick={() => openForm(p)}
                            className={`${PILL_GHOST} gap-1.5`}
                            style={{ borderColor: RULE, color: INK }}
                          >
                            <Pencil aria-hidden="true" size={16} strokeWidth={1.5} />
                            แก้ไข / เปลี่ยนรูป
                          </button>
                          <button
                            id={`thanks-delete-${p.id}`}
                            type="button"
                            disabled={busy}
                            aria-expanded={confirming}
                            aria-controls={confirming ? `thanks-delete-strip-${p.id}` : undefined}
                            aria-label={`ลบภาพลำดับ ${i + 1}`}
                            onClick={() => {
                              setNotice(null);
                              setConfirmDeleteId(confirming ? null : p.id);
                            }}
                            className={PILL_DANGER}
                            style={{
                              borderColor: DANGER,
                              color: DANGER,
                              backgroundColor: confirming
                                ? 'color-mix(in srgb, var(--color-danger) 10%, transparent)'
                                : undefined,
                            }}
                          >
                            <Trash2 aria-hidden="true" size={16} strokeWidth={1.5} />
                            ลบ
                          </button>
                        </div>
                      )}
                    </div>

                    <AnimatePresence initial={false}>
                      {canEdit && confirming && (
                        <RevealPanel key="confirm-delete">
                          <div
                            id={`thanks-delete-strip-${p.id}`}
                            role="region"
                            aria-label={`ยืนยันการลบภาพลำดับ ${i + 1}`}
                            className="mt-4 rounded-xl border p-4"
                            style={{ borderColor: DANGER, backgroundColor: SURFACE_SUBTLE }}
                          >
                            <p className="flex items-start gap-2 text-sm font-semibold leading-6" style={{ color: INK }}>
                              <TriangleAlert aria-hidden="true" size={16} strokeWidth={1.5} className="mt-1 shrink-0" style={{ color: DANGER }} />
                              <span className="min-w-0 break-words">ยืนยันลบภาพนี้?</span>
                            </p>
                            <p className="mt-1 text-sm leading-6" style={{ color: INK_2 }}>
                              ภาพจะหายจากหน้าแรกทันทีและลบไฟล์ออกจากเซิร์ฟเวอร์ กู้คืนไม่ได้
                            </p>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={deleting}
                                aria-busy={deleting || undefined}
                                onClick={() => onConfirmDelete(p)}
                                className={`inline-flex min-h-11 items-center justify-center rounded-full border px-5 py-2 text-sm font-semibold transition-[background-color,transform] duration-150 hover:bg-[var(--color-btn-ghost-hover)] active:scale-[0.96] disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 ${FOCUS}`}
                                style={{ borderColor: DANGER, color: DANGER }}
                              >
                                {deleting ? 'กำลังลบ…' : 'ยืนยันลบ'}
                              </button>
                              <button
                                type="button"
                                disabled={deleting}
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  focusLater(`thanks-delete-${p.id}`);
                                }}
                                className={`inline-flex min-h-11 items-center justify-center rounded-full px-4 py-2 text-sm underline underline-offset-4 disabled:opacity-50 ${FOCUS}`}
                                style={{ color: INK_2 }}
                              >
                                ยกเลิก
                              </button>
                            </div>
                          </div>
                        </RevealPanel>
                      )}
                    </AnimatePresence>

                    {canEdit && formTarget === p.id && <div className="mt-4">{renderForm()}</div>}
                  </motion.li>
                );
              })}
            </ol>
          </LayoutGroup>
        )}

        {canEdit && posters && formTarget === 'new' && renderForm()}
      </div>
    </section>
  );
}
