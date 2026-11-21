import { describe, expect, it, vi } from "vitest";
import { checkLocally, escalateToCloud, MAX_MODEL_INPUT_CHARS, type CloudDeps } from "../pipeline.ts";
import { ConsentRequiredError, assertCloudAllowed, grantCloudConsent, isCloudAllowed } from "../routing.ts";
import type { Verdict } from "../types.ts";

const cfg = { confidenceThreshold: 0.8, promptVersion: "v1" };
const verdict = (v: Verdict["verdict"], c: number): Verdict => ({ verdict: v, confidence: c, reasons: ["cloud says"], tags: [] });

function cloud(res = verdict("scam", 0.9), source: "cloud" | "on-device" = "cloud") {
  const runCloud = vi.fn(async () => ({ verdict: res, source }));
  return { deps: { runCloud } as CloudDeps, runCloud };
}

describe("consent gating", () => {
  it("consent is bound to one check", () => {
    const c = grantCloudConsent("check-1");
    expect(isCloudAllowed(c, "check-1")).toBe(true);
    expect(isCloudAllowed(c, "check-2")).toBe(false);
    expect(isCloudAllowed(null, "check-1")).toBe(false);
    expect(isCloudAllowed(undefined, "check-1")).toBe(false);
    expect(() => assertCloudAllowed(c, "check-2")).toThrow(ConsentRequiredError);
  });

  it("local phase never receives or calls a cloud function, even when it wants one", async () => {
    const runLocal = vi.fn(async () => ({ status: "unavailable" as const, detail: "n/a" }));
    const phase = await checkLocally("pay now with bitcoin", { runLocal }, cfg);
    expect(phase.plan.action).toBe("offer-cloud");
    expect(runLocal).toHaveBeenCalledTimes(1);
  });

  it("escalation without consent throws BEFORE any cloud call", async () => {
    const phase = await checkLocally("hello", { runLocal: async () => ({ status: "unavailable", detail: "" }) }, cfg);
    const { deps, runCloud } = cloud();
    await expect(escalateToCloud({ text: "hello", checkId: "a", consent: null, phase, deps, config: cfg })).rejects.toBeInstanceOf(ConsentRequiredError);
    await expect(escalateToCloud({ text: "hello", checkId: "a", consent: grantCloudConsent("other"), phase, deps, config: cfg })).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(runCloud).not.toHaveBeenCalled();
  });

  it("with consent the cloud runs, rules still merge, and source is reported from the SDK", async () => {
    const phase = await checkLocally("send bitcoin today", { runLocal: async () => ({ status: "unavailable", detail: "" }) }, cfg);
    const { deps, runCloud } = cloud(verdict("suspicious", 0.9), "cloud");
    const res = await escalateToCloud({ text: "send bitcoin today", checkId: "a", consent: grantCloudConsent("a"), phase, deps, config: cfg });
    expect(runCloud).toHaveBeenCalledTimes(1);
    expect(res.source).toBe("cloud");
    expect(res.verdict.tags).toContain("crypto");
  });

  it("a PREFER_IN_CLOUD fallback to the device is reported as on-device", async () => {
    const phase = await checkLocally("hi", { runLocal: async () => ({ status: "error", detail: "" }) }, cfg);
    const { deps } = cloud(verdict("looks-safe", 0.9), "on-device");
    const res = await escalateToCloud({ text: "hi", checkId: "a", consent: grantCloudConsent("a"), phase, deps, config: cfg });
    expect(res.source).toBe("on-device");
  });

  it("cloud failure returns the provisional result honestly", async () => {
    const phase = await checkLocally("hi", { runLocal: async () => ({ status: "unavailable", detail: "" }) }, cfg);
    const deps: CloudDeps = { runCloud: async () => { throw new Error("offline"); } };
    const res = await escalateToCloud({ text: "hi", checkId: "a", consent: grantCloudConsent("a"), phase, deps, config: cfg });
    expect(res).toMatchObject({ source: "rules-only", cloudError: "offline" });
  });

  it("high-confidence local results are final and need no cloud", async () => {
    const phase = await checkLocally("hi", { runLocal: async () => ({ status: "ok", verdict: verdict("looks-safe", 0.95) }) }, cfg);
    expect(phase.plan).toMatchObject({ action: "final", source: "on-device" });
  });

  it("a throwing local runner becomes an error outcome, not a crash", async () => {
    const phase = await checkLocally("hi", { runLocal: async () => { throw new Error("boom"); } }, cfg);
    expect(phase.plan).toMatchObject({ action: "offer-cloud", reason: "on-device-error" });
  });

  it("truncates what models receive", async () => {
    const seen: number[] = [];
    await checkLocally("x".repeat(MAX_MODEL_INPUT_CHARS * 3), { runLocal: async (t) => { seen.push(t.length); return { status: "unavailable", detail: "" }; } }, cfg);
    expect(seen).toEqual([MAX_MODEL_INPUT_CHARS]);
  });
});
