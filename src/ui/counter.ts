/** "Cloud checks avoided": a number kept only in this browser's localStorage. Never sent anywhere. */
export const COUNTER_KEY = "scamshield.cloudChecksAvoided";
/** Checks the person chose to send to the cloud. Also kept only in this browser. */
export const CLOUD_SENT_KEY = "scamshield.cloudChecksSent";

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function readCount(store: StorageLike | null, key: string = COUNTER_KEY): number {
  try {
    const n = Number(store?.getItem(key));
    return Number.isInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function incrementCount(store: StorageLike | null, key: string = COUNTER_KEY): number {
  const next = readCount(store, key) + 1;
  try {
    store?.setItem(key, String(next));
  } catch {
    /* storage blocked: the counter simply stays at its in-memory value for this call */
  }
  return next;
}

/** Sets a tally to an exact value (used by Reset and its Undo). */
export function writeCount(store: StorageLike | null, key: string, n: number): void {
  try {
    store?.setItem(key, String(Math.max(0, Math.floor(n))));
  } catch {
    /* storage blocked */
  }
}

export function safeLocalStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
