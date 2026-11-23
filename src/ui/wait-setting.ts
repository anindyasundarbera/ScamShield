/** The "Wait for on-device check" setting, kept only in this browser's localStorage. Never sent anywhere. */
import { ON_DEVICE_GENERATION_TIMEOUT_MS, clampWaitMs } from "../core/wait.ts";
import type { StorageLike } from "./counter.ts";

export const WAIT_KEY = "scamshield.onDeviceWaitMs";

/** The stored wait, clamped; the default if nothing usable is stored or storage is blocked. */
export function readWaitMs(store: StorageLike | null): number {
  try {
    const raw = store?.getItem(WAIT_KEY);
    return raw == null ? ON_DEVICE_GENERATION_TIMEOUT_MS : clampWaitMs(raw);
  } catch {
    return ON_DEVICE_GENERATION_TIMEOUT_MS;
  }
}

/** Clamps, stores (if storage works) and returns the value actually in effect. */
export function saveWaitMs(store: StorageLike | null, value: unknown): number {
  const ms = clampWaitMs(value);
  try {
    store?.setItem(WAIT_KEY, String(ms));
  } catch {
    /* storage blocked: the choice still applies until the page is closed */
  }
  return ms;
}

export function waitLabel(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${s} seconds`;
}
