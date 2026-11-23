/**
 * How long a check waits for the on-device model before using the rules-only answer. Pure: no DOM, no storage.
 *
 * Why 15 s by default: in the live benchmark (evidence/wo062-live-on-device.json, dataset v2) click-to-verdict was
 * 4.1 s median, 5.6 s p90 and 11.1 s at most (the first check, which also creates the model session). 15 s clears the
 * slowest measured check with room to spare, while a hung model no longer leaves someone staring at a spinner.
 */

/** The one default for the on-device generation timeout. */
export const ON_DEVICE_GENERATION_TIMEOUT_MS = 15_000;

/** Any stored or chosen value is clamped into this range. */
export const MIN_WAIT_MS = 5_000;
export const MAX_WAIT_MS = 120_000;

/** Choices offered in the settings. */
export const WAIT_CHOICES_MS: readonly number[] = [10_000, 15_000, 30_000, 60_000];

/** After this long without a verdict the UI says, calmly, that it is still checking. */
export const STILL_CHECKING_AFTER_MS = 6_000;

/**
 * Turn any stored or chosen value into a safe wait in milliseconds. Non-numbers (and empty strings) fall back to the
 * default; numbers are rounded to whole seconds and clamped to MIN_WAIT_MS..MAX_WAIT_MS.
 */
export function clampWaitMs(raw: unknown): number {
  if (typeof raw === "string" && raw.trim() === "") return ON_DEVICE_GENERATION_TIMEOUT_MS;
  const n = typeof raw === "number" || typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isFinite(n)) return ON_DEVICE_GENERATION_TIMEOUT_MS;
  const whole = Math.round(n / 1000) * 1000;
  return Math.min(MAX_WAIT_MS, Math.max(MIN_WAIT_MS, whole));
}

/**
 * Calls `onSlow` once if `work` has not settled after `afterMs`. Returns `work` unchanged; the timer is always cleared.
 */
export function withProgressNotice<T>(work: Promise<T>, onSlow: () => void, afterMs = STILL_CHECKING_AFTER_MS): Promise<T> {
  const timer = setTimeout(onSlow, afterMs);
  return work.finally(() => clearTimeout(timer));
}
