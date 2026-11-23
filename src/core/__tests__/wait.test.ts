import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_WAIT_MS,
  MIN_WAIT_MS,
  ON_DEVICE_GENERATION_TIMEOUT_MS,
  STILL_CHECKING_AFTER_MS,
  WAIT_CHOICES_MS,
  clampWaitMs,
  withProgressNotice,
} from "../wait.ts";
import { WAIT_KEY, readWaitMs, saveWaitMs, waitLabel } from "../../ui/wait-setting.ts";
import { STILL_CHECKING } from "../../ui/copy.ts";
import type { StorageLike } from "../../ui/counter.ts";

function memory(initial?: string): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(initial === undefined ? [] : [[WAIT_KEY, initial]]);
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}
const throwing: StorageLike = {
  getItem: () => { throw new Error("blocked"); },
  setItem: () => { throw new Error("blocked"); },
};

describe("wait setting values", () => {
  it("defaults to 15 s and offers 10 / 15 / 30 / 60 s", () => {
    expect(ON_DEVICE_GENERATION_TIMEOUT_MS).toBe(15_000);
    expect(WAIT_CHOICES_MS).toEqual([10_000, 15_000, 30_000, 60_000]);
    expect(WAIT_CHOICES_MS).toContain(ON_DEVICE_GENERATION_TIMEOUT_MS);
    expect(WAIT_CHOICES_MS.map(waitLabel)).toEqual(["10 seconds", "15 seconds", "30 seconds", "60 seconds"]);
  });

  it("clamps numbers into 5-120 s and ignores non-numbers", () => {
    expect([MIN_WAIT_MS, MAX_WAIT_MS]).toEqual([5_000, 120_000]);
    expect(clampWaitMs(30_000)).toBe(30_000);
    expect(clampWaitMs("60000")).toBe(60_000);
    expect(clampWaitMs(0)).toBe(5_000);
    expect(clampWaitMs(-1)).toBe(5_000);
    expect(clampWaitMs(10_000_000)).toBe(120_000);
    expect(clampWaitMs(Number.POSITIVE_INFINITY)).toBe(15_000);
    expect(clampWaitMs(20_400)).toBe(20_000); // whole seconds
    for (const bad of ["", "  ", "abc", "NaN", null, undefined, {}, true]) expect(clampWaitMs(bad)).toBe(15_000);
  });
});

describe("wait setting storage", () => {
  it("nothing stored, or storage missing or blocked: the default", () => {
    expect(readWaitMs(memory())).toBe(15_000);
    expect(readWaitMs(null)).toBe(15_000);
    expect(readWaitMs(throwing)).toBe(15_000);
  });

  it("a stored value is used", () => {
    expect(readWaitMs(memory("30000"))).toBe(30_000);
    expect(readWaitMs(memory("20000"))).toBe(20_000); // valid even though not one of the usual choices
  });

  it("a stored value out of range is clamped; garbage is ignored", () => {
    expect(readWaitMs(memory("1"))).toBe(5_000);
    expect(readWaitMs(memory("999999999"))).toBe(120_000);
    expect(readWaitMs(memory("soon"))).toBe(15_000);
    expect(readWaitMs(memory(""))).toBe(15_000);
  });

  it("saving clamps and stores the value in effect, and survives blocked storage", () => {
    const m = memory();
    expect(saveWaitMs(m, "60000")).toBe(60_000);
    expect(m.data.get(WAIT_KEY)).toBe("60000");
    expect(saveWaitMs(m, "1")).toBe(5_000);
    expect(m.data.get(WAIT_KEY)).toBe("5000");
    expect(saveWaitMs(throwing, "30000")).toBe(30_000);
    expect(saveWaitMs(null, "30000")).toBe(30_000);
  });
});

describe("'still checking' notice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("appears after 6 s without a verdict, once", async () => {
    expect(STILL_CHECKING_AFTER_MS).toBe(6_000);
    const onSlow = vi.fn();
    let finish: (v: string) => void = () => {};
    const work = withProgressNotice(new Promise<string>((r) => { finish = r; }), onSlow);
    await vi.advanceTimersByTimeAsync(5_999);
    expect(onSlow).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onSlow).toHaveBeenCalledTimes(1);
    finish("done");
    await expect(work).resolves.toBe("done");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not appear when the verdict arrives sooner, and errors pass through", async () => {
    const onSlow = vi.fn();
    await expect(withProgressNotice(Promise.resolve(1), onSlow)).resolves.toBe(1);
    await expect(withProgressNotice(Promise.reject(new Error("x")), onSlow)).rejects.toThrow("x");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onSlow).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("is calm wording, not an error", () => {
    expect(STILL_CHECKING).toMatch(/^Still checking on this device/);
    expect(STILL_CHECKING).not.toMatch(/error|fail|problem|warning/i);
  });
});
