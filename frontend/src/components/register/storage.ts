/**
 * Client-side persistence for the /register wizard (AGENTS.md §9.2).
 *
 * Draft   → sessionStorage (this tab only, gone when the tab closes), one key, 24h TTL, cleared
 *           on successful submit. Not localStorage: on a shared school-lab computer the next
 *           student would find the name and phone number. A draft left in localStorage by an older build is deleted on load and clear.
 *           Allowlist only: personal (incl. the optional Facebook link/name), parent contact,
 *           education, shirt size, and motivation. Never
 *           stored: health data (allergies, medicalConditions) and the PDPA tick. The national
 *           ID is no longer collected at all (Phase 5.1).
 * Referral → localStorage, no TTL ("how did you hear about the camp": not personal data, owner
 *           decision 2026-11-21). Cleared with the draft (submit, clear, withdraw).
 * Idempotency key → sessionStorage (this tab only), §9.2.4: written before POST /applications,
 *           reused by every retry after a timeout / dropped connection / 5xx, and removed only
 *           after a successful response (201, or 200 replay) or when the user starts over.
 * Receipt → sessionStorage (this tab only): just the application id + source, so a refresh
 *           on the receipt screen does not lose the payment instructions.
 *
 * Every access is wrapped: in-app browsers and private modes can throw on storage.
 */
import { REFERRAL_GROUPS, REFERRAL_OTHER_MAX, type ApiSource, type ReferralCode } from '../../lib/api';
import { restoreDraftShirtSize } from '../../lib/shirt-size';
import { EMPTY_FORM, type FormState } from './model';

const DRAFT_KEY = 'comcamp25-register-draft';
/** 2 = saved on the S–4XL chart (migration 000022). A v1 draft is restored without its shirt size. */
const DRAFT_VERSION = 2;
const RECEIPT_KEY = 'comcamp25-register-receipt';
/**
 * "How did you hear about the camp" → localStorage, no TTL (owner decision 2026-11-21): it is
 * not personal data, and it should survive closing the tab. Removed on successful submit,
 * "ล้างข้อมูลร่าง" and withdraw (clearDraft).
 */
const REFERRAL_KEY = 'comcamp25-register-referral';
const GROUP_IDS = new Set(REFERRAL_GROUPS.map((g) => g.id));
const REFERRAL_CODES = new Set<string>(REFERRAL_GROUPS.flatMap((g) => g.options.map((o) => o.code)));
const IDEMPOTENCY_KEY = 'cc25_register_idempotency_key';
const TTL_MS = 24 * 60 * 60 * 1000;

const DRAFT_FIELDS = [
  'prefix',
  'fullName',
  'nickname',
  'phone',
  'email',
  // Contact details like phone/email above; same tab-only 24h draft, cleared on submit.
  'facebookUrl',
  'facebookName',
  'parentName',
  'parentRelation',
  'parentPhone',
  'school',
  'province',
  'grade',
  'gradeOther',
  'shirtSize',
  'motivation',
] as const satisfies readonly (keyof FormState)[];

type DraftFields = Pick<FormState, (typeof DRAFT_FIELDS)[number]>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A fresh X-Idempotency-Key (UUID v4) for one application attempt. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Older in-app WebViews: build a v4 UUID from getRandomValues.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The key of the submission still in flight in this tab, if any. */
export function loadIdempotencyKey(): string | null {
  try {
    const key = sessionStorage.getItem(IDEMPOTENCY_KEY);
    return key && UUID_RE.test(key) ? key : null;
  } catch {
    return null;
  }
}

export function saveIdempotencyKey(key: string): void {
  try {
    sessionStorage.setItem(IDEMPOTENCY_KEY, key);
  } catch {
    /* storage blocked: the key still lives in memory for retries until the tab is refreshed */
  }
}

export function clearIdempotencyKey(): void {
  try {
    sessionStorage.removeItem(IDEMPOTENCY_KEY);
  } catch {
    /* ignore */
  }
}

/** Deletes a draft that an older build left in localStorage (shared-computer PII, LOW-06). */
function purgeLegacyDraft(): void {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

type ReferralFields = Pick<FormState, 'referralGroups' | 'referralSources' | 'referralOther'>;

function loadReferral(): ReferralFields | null {
  try {
    const raw = localStorage.getItem(REFERRAL_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { v?: number; groups?: unknown; sources?: unknown; other?: unknown };
    if (p.v !== 1 || !Array.isArray(p.groups) || !Array.isArray(p.sources)) throw new Error('bad referral');
    // Allowlist on read: codes from an older form version are dropped.
    const referralGroups = p.groups.filter((g): g is string => typeof g === 'string' && GROUP_IDS.has(g));
    const referralSources = p.sources.filter(
      (c): c is ReferralCode => typeof c === 'string' && REFERRAL_CODES.has(c),
    );
    const referralOther = typeof p.other === 'string' ? p.other.slice(0, REFERRAL_OTHER_MAX) : '';
    if (referralGroups.length === 0 && referralSources.length === 0 && !referralOther.trim()) return null;
    return { referralGroups, referralSources, referralOther };
  } catch {
    clearReferral();
    return null;
  }
}

function saveReferral(form: FormState): void {
  try {
    if (form.referralGroups.length === 0 && form.referralSources.length === 0 && !form.referralOther.trim()) {
      clearReferral();
      return;
    }
    localStorage.setItem(
      REFERRAL_KEY,
      JSON.stringify({ v: 1, groups: form.referralGroups, sources: form.referralSources, other: form.referralOther }),
    );
  } catch {
    /* storage blocked: the answer just won't survive a refresh */
  }
}

function clearReferral(): void {
  try {
    localStorage.removeItem(REFERRAL_KEY);
  } catch {
    /* ignore */
  }
}

function readSessionDraft(): { form: FormState; savedAt: number } | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { v?: number; savedAt?: number; form?: Partial<DraftFields> };
    // v1 = saved before the shirt chart changed (migration 000022); its size is dropped below.
    if ((parsed.v !== 1 && parsed.v !== DRAFT_VERSION) || typeof parsed.savedAt !== 'number' || !parsed.form) {
      throw new Error('bad draft');
    }
    if (Date.now() - parsed.savedAt > TTL_MS) {
      sessionStorage.removeItem(DRAFT_KEY);
      return null;
    }
    // Allowlist on read too: a national ID saved by an older build is dropped here and
    // disappears from storage on the next autosave.
    const form: FormState = { ...EMPTY_FORM };
    for (const key of DRAFT_FIELDS) {
      const v = parsed.form[key];
      if (typeof v === 'string') (form as unknown as Record<string, string>)[key] = v;
    }
    form.shirtSize = restoreDraftShirtSize(parsed.v, form.shirtSize);
    return { form, savedAt: parsed.savedAt };
  } catch {
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
    return null;
  }
}

/**
 * Restores a ≤24h draft saved earlier in this tab, plus the referral answer (no TTL). When only
 * the referral answer survives (new tab / draft expired), it comes back on an otherwise empty form.
 */
export function loadDraft(): { form: FormState; savedAt: number | null } | null {
  purgeLegacyDraft();
  const draft = readSessionDraft();
  const referral = loadReferral();
  if (!draft && !referral) return null;
  const form: FormState = { ...(draft?.form ?? EMPTY_FORM), ...(referral ?? {}) };
  return { form, savedAt: draft?.savedAt ?? null };
}

export function saveDraft(form: FormState): void {
  saveReferral(form);
  try {
    const picked = {} as Record<string, string>;
    let any = false;
    for (const key of DRAFT_FIELDS) {
      picked[key] = form[key];
      if (form[key].trim()) any = true;
    }
    if (!any) {
      sessionStorage.removeItem(DRAFT_KEY);
      return;
    }
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ v: DRAFT_VERSION, savedAt: Date.now(), form: picked }));
  } catch {
    /* storage full or blocked: the form still works, it just won't survive a refresh */
  }
}

/** Removes the tab draft and the referral answer (successful submit, "ล้างข้อมูลร่าง", withdraw). */
export function clearDraft(): void {
  purgeLegacyDraft();
  clearReferral();
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

export function loadReceipt(): { id: string; source: ApiSource } | null {
  try {
    const raw = sessionStorage.getItem(RECEIPT_KEY);
    if (!raw) return null;
    const r = JSON.parse(raw) as { id?: unknown; source?: unknown };
    if (typeof r.id !== 'string' || !/^CC25-[A-Z0-9]+$/i.test(r.id)) return null;
    return { id: r.id, source: r.source === 'MOCK FALLBACK' ? 'MOCK FALLBACK' : 'LIVE GO API' };
  } catch {
    return null;
  }
}

/** After the applicant withdraws: the receipt no longer describes a live application. */
export function clearReceipt(): void {
  try {
    sessionStorage.removeItem(RECEIPT_KEY);
  } catch {
    /* ignore */
  }
}

export function saveReceipt(id: string, source: ApiSource): void {
  try {
    sessionStorage.setItem(RECEIPT_KEY, JSON.stringify({ id, source }));
  } catch {
    /* ignore */
  }
}
