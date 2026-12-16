import { formatBangkokTime, formatThaiDateFull, type HomeMode } from './camp-facts.ts';

const DAY_MS = 86_400_000;
const BANGKOK_OFFSET_MS = 7 * 3_600_000;
export const THAI_WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];

export type CountdownPhase = 'countdown' | 'tomorrow' | 'today' | 'arrived' | 'started';

export function splitRemainingMs(ms: number) {
  // Show the final second until the target is reached.
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  return {
    days: Math.floor(totalSeconds / 86_400),
    hours: Math.floor(totalSeconds / 3600) % 24,
    minutes: Math.floor(totalSeconds / 60) % 60,
    seconds: totalSeconds % 60,
  };
}

// Bangkok stays at UTC+7; use calendar boundaries, not 24-hour intervals from the target.
const bangkokDay = (ms: number) => Math.floor((ms + BANGKOK_OFFSET_MS) / DAY_MS);

export function phaseFor(nowMs: number, targetIso: string | number): CountdownPhase {
  const targetMs = typeof targetIso === 'string' ? Date.parse(targetIso) : targetIso;
  const days = bangkokDay(targetMs) - bangkokDay(nowMs);
  if (days > 1) return 'countdown';
  if (days === 1) return 'tomorrow';
  if (days < 0) return 'started';
  return nowMs < targetMs ? 'today' : 'arrived';
}

export function countdownLabels(targetIso: string) {
  const targetMs = Date.parse(targetIso);
  return {
    weekday: THAI_WEEKDAYS[new Date(targetMs + BANGKOK_OFFSET_MS).getUTCDay()],
    date: formatThaiDateFull(targetMs),
    time: formatBangkokTime(targetMs),
  };
}

// Shared with HomePage's synchronous pre-paint script, which cannot import a module.
const campStartPattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])[Tt](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
export const CAMP_START_PATTERN = campStartPattern.source;
export const HOME_MODE_STORAGE_KEY = 'cc25-home-mode';

export function isCampStartAt(value: unknown): value is string {
  // Date.parse alone accepts local times and normalizes dates such as February 30.
  return typeof value === 'string' && campStartPattern.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(`${value.slice(0, 10)}T00:00:00Z`).getUTCDate() === Number(value.slice(8, 10));
}

export function parseRememberedMode(raw: string | null): { v: 1; mode: HomeMode; campStartAt: string } | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw);
    if (value?.v === 1 && (value.mode === 'hero' || value.mode === 'countdown') && isCampStartAt(value.campStartAt)) {
      return { v: 1, mode: value.mode, campStartAt: value.campStartAt };
    }
  } catch {
    // Ignore stale or corrupted browser storage.
  }
  return null;
}
