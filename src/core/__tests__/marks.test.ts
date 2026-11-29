import { describe, expect, it } from "vitest";
import { ruleSpans, runRules } from "../rules.ts";
import { DEVICE_WORDS, SOURCE_BADGE, WHY_OFFER, whyLine } from "../../ui/copy.ts";

const BANK =
  "Northbank Fraud Alert: your card has been locked after a suspicious $489.00 charge. To avoid account suspension, confirm your identity within 24 hours at http://northbank-secure-verify.top/login and reply with the 6-digit code we send you.";

describe("marks in the message", () => {
  it("marks only what fired rules matched, without overlaps", () => {
    const r = runRules(BANK);
    const spans = ruleSpans(BANK, r);
    expect(spans.length).toBeGreaterThan(0);
    for (const s of spans) expect(r.tags).toContain(s.tag);
    for (let i = 1; i < spans.length; i++) expect(spans[i]!.start).toBeGreaterThanOrEqual(spans[i - 1]!.end);
    const marked = spans.map((s) => BANK.slice(s.start, s.end));
    expect(marked).toContain("http://northbank-secure-verify.top/login");
    expect(marked.some((m) => /6-digit code/.test(m))).toBe(true);
    expect(marked).toContain("$489.00");
  });
  it("marks nothing in a harmless message", () => {
    const t = "Hi, your prescription is ready for pickup at the pharmacy on Main Street.";
    expect(ruleSpans(t, runRules(t))).toEqual([]);
  });
});

describe("one wording table for private AI", () => {
  it("every state has chip, title, body and why", () => {
    for (const w of Object.values(DEVICE_WORDS)) {
      expect(w.chip && w.title && w.body && w.why).toBeTruthy();
    }
  });
  it("a browser that only needs the download is never told private AI is not available", () => {
    const line = whyLine("on-device-unavailable", "needs-download");
    expect(line).not.toMatch(/not available/);
    expect(line).toMatch(/not turned on yet/);
    expect(DEVICE_WORDS["needs-download"].body).toMatch(/one-time download/);
  });
  it("other reasons keep their own words", () => {
    expect(whyLine("on-device-timeout", "ready")).toBe(WHY_OFFER["on-device-timeout"]);
    expect(whyLine("on-device-unavailable", "unavailable")).toMatch(/not available in this browser/);
  });
  it("source labels are in sentence case, not shouting", () => {
    for (const b of Object.values(SOURCE_BADGE)) expect(b.label).not.toBe(b.label.toUpperCase());
  });
});
