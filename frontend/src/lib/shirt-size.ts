/**
 * Camp shirt size chart — the one source for /register, /status and /admin.
 * Factory chart v2 (owner, 2026-12-03; migration 000022). Inches: A = chest, B = length.
 */
import type { ShirtSize } from './api.ts';

/**
 * The chart version sent as `shirtChart` with every application. POST /api/applications refuses any
 * other value, so a tab still showing the old chart (S = 36") cannot save S with the new meaning.
 */
export const SHIRT_CHART = 2;

export const SHIRT_SIZES: ShirtSize[] = ['S', 'M', 'L', 'XL', '2XL', '3XL', '4XL'];

/** Chest circumference (A, inches). */
export const SIZE_CHEST: Record<ShirtSize, number> = {
  S: 34,
  M: 36,
  L: 40,
  XL: 44,
  '2XL': 48,
  '3XL': 52,
  '4XL': 56,
};

/** Shirt length (B, inches). 4XL is 35, confirmed by the owner. */
export const SIZE_LENGTH: Record<ShirtSize, number> = {
  S: 24,
  M: 26,
  L: 28,
  XL: 30,
  '2XL': 32,
  '3XL': 34,
  '4XL': 35,
};

/**
 * Chest of the old chart the form offered before migration 000022 (sizes SSS through 4XL). Only used to explain
 * a moved size; XS was never offered, so it has no chest to compare.
 */
export const LEGACY_SIZE_CHEST: Readonly<Record<string, number>> = {
  SSS: 30,
  SS: 32,
  S: 36,
  M: 40,
  L: 44,
  XL: 48,
  '2XL': 52,
  '3XL': 56,
  '4XL': 60,
};

export type ShirtResize = {
  from: string;
  to: ShirtSize;
  fromChest: number;
  toChest: number;
  /** The chest changed (SSS, SS, 4XL): staff contact the applicant to confirm. */
  needsFollowUp: boolean;
};

/** How migration 000022 moved this applicant's size, or null when there is nothing to explain. */
export function describeShirtResize(legacy: string | null | undefined, current: ShirtSize): ShirtResize | null {
  if (!legacy || !Object.hasOwn(LEGACY_SIZE_CHEST, legacy)) return null;
  const toChest = SIZE_CHEST[current];
  if (toChest === undefined) return null;
  const fromChest = LEGACY_SIZE_CHEST[legacy];
  return { from: legacy, to: current, fromChest, toChest, needsFollowUp: fromChest !== toChest };
}

/**
 * The size a restored /register draft keeps. Drafts saved before the chart changed (version 1) lose
 * the size, so the student picks again from the new chart instead of keeping an old label whose
 * chest is now smaller.
 */
export function restoreDraftShirtSize(draftVersion: number, size: string): ShirtSize | '' {
  if (draftVersion < SHIRT_CHART) return '';
  return (SHIRT_SIZES as string[]).includes(size) ? (size as ShirtSize) : '';
}
