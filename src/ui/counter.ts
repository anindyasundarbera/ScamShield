/** "Cloud checks avoided": a number kept only in this browser's localStorage. Never sent anywhere. */
export const COUNTER_KEY = "scamshield.cloudChecksAvoided";

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function readCount(store: StorageLike | null): number {
  try {
    const n = Number(store?.getItem(COUNTER_KEY));
    return Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function incrementCount(store: StorageLike | null): number {
  const next = readCount(store) + 1;
  try {
    store?.setItem(COUNTER_KEY, String(next));
  } catch {
    /* storage blocked: the counter simply stays at its in-memory value for this call */
  }
  return next;
}

export function safeLocalStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
