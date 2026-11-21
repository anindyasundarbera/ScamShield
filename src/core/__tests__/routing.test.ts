import { describe, expect, it } from "vitest";
import {
  CONFLICT_CONFIDENCE_CAP,
  DEFAULT_ROUTING_CONFIG,
  mergeVerdicts,
  parseModelVerdict,
  planAfterLocal,
  sanitizeRoutingConfig,
} from "../routing.ts";
import { runRules } from "../rules.ts";
import type { Verdict } from "../types.ts";

const cfg = { confidenceThreshold: 0.8, promptVersion: "v1" };
const v = (verdict: Verdict["verdict"], confidence: number, extra: Partial<Verdict> = {}): Verdict => ({ verdict, confidence, reasons: ["r"], tags: [], ...extra });
const quiet = runRules("see you at lunch");

describe("planAfterLocal", () => {
  it("high confidence is final and on-device", () => {
    const p = planAfterLocal({ rules: quiet, local: { status: "ok", verdict: v("scam", 0.95) }, config: cfg });
    expect(p).toMatchObject({ action: "final", source: "on-device" });
  });
  it("exactly at threshold is final", () => {
    expect(planAfterLocal({ rules: quiet, local: { status: "ok", verdict: v("suspicious", 0.8) }, config: cfg }).action).toBe("final");
  });
  it("low confidence only OFFERS the cloud", () => {
    const p = planAfterLocal({ rules: quiet, local: { status: "ok", verdict: v("suspicious", 0.6) }, config: cfg });
    expect(p).toMatchObject({ action: "offer-cloud", source: "on-device", reason: "low-confidence" });
  });
  it("on-device unavailable: honest rules-only state + offer", () => {
    const rules = runRules("Buy gift cards now and pay immediately");
    const p = planAfterLocal({ rules, local: { status: "unavailable", detail: "none" }, config: cfg });
    expect(p).toMatchObject({ action: "offer-cloud", source: "rules-only", reason: "on-device-unavailable" });
    expect(p.verdict.verdict).toBe(rules.verdict);
  });
  it("on-device error is also rules-only + offer", () => {
    const p = planAfterLocal({ rules: quiet, local: { status: "error", detail: "bad json" }, config: cfg });
    expect(p).toMatchObject({ action: "offer-cloud", source: "rules-only", reason: "on-device-error" });
  });
  it("rules feed the verdict: model says safe but rules say scam is not final", () => {
    const rules = runRules("Police department: pay with gift cards within 24 hours or be arrested");
    const p = planAfterLocal({ rules, local: { status: "ok", verdict: v("looks-safe", 0.97) }, config: cfg });
    expect(p.verdict.verdict).toBe("scam");
    expect(p.verdict.confidence).toBeLessThanOrEqual(CONFLICT_CONFIDENCE_CAP);
    expect(p.action).toBe("offer-cloud");
  });
});

describe("mergeVerdicts", () => {
  it("never lowers severity", () => {
    const rules = { ...runRules("buy gift cards"), verdict: "scam" as const };
    expect(mergeVerdicts(rules, v("looks-safe", 0.9)).verdict).toBe("scam");
  });
  it("unions tags and dedupes reasons", () => {
    const m = mergeVerdicts(runRules("send bitcoin now"), v("suspicious", 0.9, { tags: ["urgency-pressure"], reasons: ["a", "a"] }));
    expect(m.tags).toEqual(expect.arrayContaining(["crypto", "urgency-pressure"]));
    expect(m.reasons.filter((r) => r === "a")).toHaveLength(1);
  });
  it("does not import rule 'no match' filler as a reason", () => {
    expect(mergeVerdicts(quiet, v("looks-safe", 0.9)).reasons).toEqual(["r"]);
  });
});

describe("parseModelVerdict", () => {
  it("parses valid JSON, including fenced and label variants", () => {
    expect(parseModelVerdict('{"verdict":"scam","confidence":0.9,"reasons":["x"],"tags":["crypto","bogus"]}')).toEqual(v("scam", 0.9, { reasons: ["x"], tags: ["crypto"] }));
    expect(parseModelVerdict('```json\n{"verdict":"looks_safe","confidence":1,"reasons":[],"tags":[]}\n```')?.verdict).toBe("looks-safe");
  });
  it.each([
    "not json",
    "[]",
    '{"verdict":"maybe","confidence":0.5}',
    '{"verdict":"scam","confidence":1.5}',
    '{"verdict":"scam","confidence":"0.9"}',
    '{"verdict":"scam"}',
  ])("rejects %s", (raw) => {
    expect(parseModelVerdict(raw)).toBeNull();
  });
});

describe("Remote Config sanitising", () => {
  it("uses safe defaults when missing or garbage", () => {
    expect(sanitizeRoutingConfig(undefined)).toEqual(DEFAULT_ROUTING_CONFIG);
    expect(sanitizeRoutingConfig({ confidenceThreshold: "abc", promptVersion: "v999" })).toEqual(DEFAULT_ROUTING_CONFIG);
    expect(sanitizeRoutingConfig({ confidenceThreshold: "", promptVersion: "" })).toEqual(DEFAULT_ROUTING_CONFIG);
  });
  it("clamps the threshold so it cannot be set to 0 (always local) or silly values", () => {
    expect(sanitizeRoutingConfig({ confidenceThreshold: "0" }).confidenceThreshold).toBe(0.5);
    expect(sanitizeRoutingConfig({ confidenceThreshold: 5 }).confidenceThreshold).toBe(0.99);
    expect(sanitizeRoutingConfig({ confidenceThreshold: "0.7", promptVersion: "v1" })).toEqual({ confidenceThreshold: 0.7, promptVersion: "v1" });
  });
});
