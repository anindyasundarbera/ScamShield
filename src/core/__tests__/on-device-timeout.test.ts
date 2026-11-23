import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GenerativeModel } from "firebase/ai";
import {
  ON_DEVICE_AVAILABILITY_TIMEOUT_MS,
  ON_DEVICE_GENERATION_TIMEOUT_MS,
  detectOnDevice,
  makeLocalRunner,
  resetOnDeviceProbe,
  withTimeout,
  type FirebaseHandle,
} from "../firebase.ts";
import { checkLocally } from "../pipeline.ts";
import { DEVICE_STATUS, WHY_OFFER } from "../../ui/copy.ts";

const cfg = { confidenceThreshold: 0.8, promptVersion: "v1" };
type LM = { availability: ReturnType<typeof vi.fn> };
const g = globalThis as { LanguageModel?: LM };

/** A Prompt API whose availability() never settles, as in Chrome with the built-in AI flags off. */
function hungApi(): { lm: LM; answer: (v: string) => void } {
  let answer: (v: string) => void = () => {};
  const pending = new Promise<string>((r) => { answer = r; });
  const lm = { availability: vi.fn(() => pending) };
  g.LanguageModel = lm;
  return { lm, answer };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetOnDeviceProbe();
});
afterEach(() => {
  delete g.LanguageModel;
  resetOnDeviceProbe();
  vi.useRealTimers();
});

describe("Prompt API availability timeout", () => {
  it("is a few seconds, set in one constant", () => {
    expect(ON_DEVICE_AVAILABILITY_TIMEOUT_MS).toBeGreaterThanOrEqual(2_000);
    expect(ON_DEVICE_AVAILABILITY_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
  });

  it("a hung availability() resolves to 'no-response' after the timeout, not before", async () => {
    hungApi();
    let settled: string | undefined;
    const p = detectOnDevice().then((a) => (settled = a));
    await vi.advanceTimersByTimeAsync(ON_DEVICE_AVAILABILITY_TIMEOUT_MS - 1);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(settled).toBe("no-response");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("while that call stays hung, later checks answer at once without probing again", async () => {
    const { lm } = hungApi();
    const first = detectOnDevice();
    await vi.advanceTimersByTimeAsync(ON_DEVICE_AVAILABILITY_TIMEOUT_MS);
    await expect(first).resolves.toBe("no-response");
    await expect(detectOnDevice()).resolves.toBe("no-response"); // no timer advance needed
    expect(lm.availability).toHaveBeenCalledTimes(1);
  });

  it("recovers if the browser answers later", async () => {
    const { lm, answer } = hungApi();
    const first = detectOnDevice();
    await vi.advanceTimersByTimeAsync(ON_DEVICE_AVAILABILITY_TIMEOUT_MS);
    await expect(first).resolves.toBe("no-response");
    answer("available");
    await vi.advanceTimersByTimeAsync(0);
    lm.availability.mockResolvedValue("available");
    await expect(detectOnDevice()).resolves.toBe("ready");
    expect(lm.availability).toHaveBeenCalledTimes(2);
  });

  it("keeps the existing mapping when the browser answers in time", async () => {
    const lm = { availability: vi.fn() };
    g.LanguageModel = lm;
    for (const [raw, mapped] of [["available", "ready"], ["downloadable", "needs-download"], ["downloading", "downloading"], ["unavailable", "unavailable"]]) {
      lm.availability.mockResolvedValueOnce(raw);
      await expect(detectOnDevice()).resolves.toBe(mapped);
    }
    lm.availability.mockRejectedValueOnce(new Error("boom"));
    await expect(detectOnDevice()).resolves.toBe("unavailable");
    expect(vi.getTimerCount()).toBe(0);
    delete g.LanguageModel;
    await expect(detectOnDevice()).resolves.toBe("unavailable");
  });

  it("withTimeout passes values and rejections through and clears its timer", async () => {
    await expect(withTimeout(Promise.resolve(7), 1_000)).resolves.toBe(7);
    await expect(withTimeout(Promise.reject(new Error("x")), 1_000)).rejects.toThrow("x");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("on-device generation timeout", () => {
  /** Model stand-in: availability says ready, generateContent does whatever `gen` does. */
  function readyWith(gen: () => Promise<unknown>, getWaitMs?: () => number) {
    g.LanguageModel = { availability: vi.fn(async () => "available") };
    const model = { generateContent: vi.fn(gen) } as unknown as GenerativeModel;
    return makeLocalRunner({} as FirebaseHandle, () => model, getWaitMs);
  }
  const answer = (json: object) => async () => ({ response: { text: () => JSON.stringify(json) } });
  const never = () => new Promise(() => {});

  /** Advances fake time and reports whether `p` has settled, without awaiting it forever. */
  async function settledAfter(p: Promise<unknown>, ms: number): Promise<boolean> {
    let done = false;
    void p.then(() => (done = true), () => (done = true));
    await vi.advanceTimersByTimeAsync(ms);
    return done;
  }

  it("defaults to 15 s, comfortably above the slowest measured check (11.1 s)", () => {
    expect(ON_DEVICE_GENERATION_TIMEOUT_MS).toBe(15_000);
  });

  it("with no setting, a model that never answers times out at 15 s, not before", async () => {
    const out = readyWith(never)("hello", cfg);
    expect(await settledAfter(out, 14_999)).toBe(false);
    expect(await settledAfter(out, 1)).toBe(true);
    await expect(out).resolves.toEqual({ status: "timeout", detail: "No answer from the check on this device within 15 seconds." });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the user's wait setting", async () => {
    const out = readyWith(never, () => 60_000)("hello", cfg);
    expect(await settledAfter(out, 59_999)).toBe(false);
    expect(await settledAfter(out, 1)).toBe(true);
    await expect(out).resolves.toMatchObject({ status: "timeout", detail: expect.stringContaining("60 seconds") });
  });

  it("clamps a bad setting so the timeout can never be switched off or made absurdly long", async () => {
    const tooShort = readyWith(never, () => 0)("hello", cfg);
    expect(await settledAfter(tooShort, 4_999)).toBe(false);
    expect(await settledAfter(tooShort, 1)).toBe(true); // clamped up to 5 s
    const tooLong = readyWith(never, () => 10_000_000)("hello", cfg);
    expect(await settledAfter(tooLong, 119_999)).toBe(false);
    expect(await settledAfter(tooLong, 1)).toBe(true); // clamped down to 120 s
    const garbage = readyWith(never, () => Number.NaN)("hello", cfg);
    expect(await settledAfter(garbage, 15_000)).toBe(true); // ignored: default 15 s
  });

  it("on timeout a check still completes with a RULES ONLY verdict and only an offer of the cloud", async () => {
    const runLocal = readyWith(never);
    const phaseP = checkLocally("URGENT: pay the overdue fee now with a gift card or your account is closed", { runLocal }, cfg);
    await vi.advanceTimersByTimeAsync(ON_DEVICE_GENERATION_TIMEOUT_MS);
    const { plan } = await phaseP;
    expect(plan).toMatchObject({ action: "offer-cloud", source: "rules-only", reason: "on-device-timeout" });
    expect(plan.verdict.verdict).not.toBe("looks-safe");
    expect(WHY_OFFER["on-device-timeout"]).toMatch(/took too long/);
  });

  it("a normal answer is used as before and leaves no timer behind", async () => {
    const runLocal = readyWith(answer({ verdict: "scam", confidence: 0.9, reasons: ["asks for gift cards"], tags: ["gift-card"] }));
    await expect(runLocal("hello", cfg)).resolves.toMatchObject({ status: "ok", verdict: { verdict: "scam", confidence: 0.9 } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a model error is still reported as an error, not swallowed by the timeout", async () => {
    const runLocal = readyWith(async () => { throw new Error("session crashed"); });
    await expect(runLocal("hello", cfg)).rejects.toThrow("session crashed"); // checkLocally turns this into an error outcome
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("a hung Prompt API falls back to the rules-only path", () => {
  it("the local runner reports unavailable and never touches a model", async () => {
    hungApi();
    const getModel = vi.fn(() => null);
    const runLocal = makeLocalRunner({} as FirebaseHandle, getModel);
    const out = runLocal("hello", cfg);
    await vi.advanceTimersByTimeAsync(ON_DEVICE_AVAILABILITY_TIMEOUT_MS);
    await expect(out).resolves.toEqual({ status: "unavailable", detail: "On-device AI did not respond in this browser." });
    expect(getModel).not.toHaveBeenCalled();
  });

  it("a check completes with a RULES ONLY verdict and only an offer of the cloud", async () => {
    hungApi();
    const runLocal = makeLocalRunner({} as FirebaseHandle, () => null);
    const phaseP = checkLocally("URGENT: pay the overdue fee now with a gift card or your account is closed", { runLocal }, cfg);
    await vi.advanceTimersByTimeAsync(ON_DEVICE_AVAILABILITY_TIMEOUT_MS);
    const { plan } = await phaseP;
    expect(plan.source).toBe("rules-only");
    expect(plan.action).toBe("offer-cloud");
    expect(plan.action === "offer-cloud" && plan.reason).toBe("on-device-unavailable");
    expect(plan.verdict.verdict).not.toBe("looks-safe");
  });

  it("the status line says what happened and that the rules still work", () => {
    expect(DEVICE_STATUS["no-response"]).toMatch(/did not respond/);
    expect(DEVICE_STATUS["no-response"]).toMatch(/rules still work/);
    expect(DEVICE_STATUS["no-response"]).not.toMatch(/stays on this device/); // that wording is reserved for "ready"
    expect(WHY_OFFER["on-device-unavailable"]).toMatch(/rules/);
  });
});
