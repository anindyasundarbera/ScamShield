import { describe, expect, it } from "vitest";
import { NOT_SENT, SOURCE_BADGE, VERDICT_HEADLINE, buildFamilySummary, describeCloudPayload, nextSteps, sureness } from "../../ui/copy.ts";
import { COUNTER_KEY, incrementCount, readCount, type StorageLike } from "../../ui/counter.ts";
import { MAX_IMAGE_BYTES, bytesToBase64, validateImageFile } from "../../ui/image.ts";
import { MAX_MODEL_INPUT_CHARS } from "../pipeline.ts";
import type { Verdict } from "../types.ts";

const v = (verdict: Verdict["verdict"], tags: Verdict["tags"] = []): Verdict => ({ verdict, confidence: 0.9, reasons: ["Because reasons."], tags });
const SECRET = "my secret message about 555-0100";

describe("verdict wording and badges", () => {
  it("uses the three required labels", () => {
    expect(VERDICT_HEADLINE["looks-safe"]).toBe("Looks safe");
    expect(VERDICT_HEADLINE.suspicious).toBe("Suspicious");
    expect(VERDICT_HEADLINE.scam).toMatch(/scam/i);
  });
  it("source badges name where the answer came from", () => {
    expect(SOURCE_BADGE["on-device"].label).toBe("Checked on this device");
    expect(SOURCE_BADGE.cloud.label).toMatch(/cloud AI, as you asked/);
    expect(SOURCE_BADGE["rules-only"].label).toBe("Checked with built-in rules");
  });
  it("never states certainty", () => {
    for (const l of ["scam", "suspicious", "looks-safe"] as const) {
      const all = nextSteps(l).join(" ") + sureness(1, "on-device");
      expect(all).not.toMatch(/100%|certain|guarantee(d)? safe|definitely/i);
    }
  });
  it("scam advice: do not click, call the real number, report to the FTC", () => {
    const s = nextSteps("scam", ["gift-card"]).join("\n");
    expect(s).toMatch(/do not click/i);
    expect(s).toMatch(/number you look up yourself/i);
    expect(s).toContain("reportfraud.ftc.gov");
    expect(s).toMatch(/gift cards/i);
  });
  it("sureness is in words", () => {
    expect(sureness(0.9, "on-device")).toMatch(/fairly sure/);
    expect(sureness(0.3, "rules-only")).toMatch(/No warning signs/);
  });
});

describe("family share card", () => {
  const base = { verdict: v("scam", ["gift-card"]), source: "on-device" as const, messageText: SECRET, now: new Date("2026-11-21T12:00:00Z") };
  it("does NOT include message content by default", () => {
    const t = buildFamilySummary({ ...base, includeMessage: false });
    expect(t).not.toContain(SECRET);
    expect(t).toContain("Likely a scam");
    expect(t).toContain("Checked on this device");
  });
  it("includes the message only when the user opts in", () => {
    expect(buildFamilySummary({ ...base, includeMessage: true })).toContain(SECRET);
  });
  it("never includes image bytes", () => {
    const t = buildFamilySummary({ ...base, includeMessage: true, hasImage: true });
    expect(t).not.toMatch(/base64|data:image/);
  });
});

describe("cloud consent payload preview", () => {
  it("shows the exact text and the image that would be sent", () => {
    const p = describeCloudPayload(`  ${SECRET}  `, { mimeType: "image/jpeg", data: "x", name: "a.jpg" });
    expect(p.textSent).toBe(SECRET);
    expect(p.items.map((i) => i.label)).toEqual(expect.arrayContaining(["The message text", "Your screenshot"]));
  });
  it("shows only what the pipeline would actually send, and says when it is cut", () => {
    const p = describeCloudPayload("a".repeat(MAX_MODEL_INPUT_CHARS + 50));
    expect(p.textSent).toHaveLength(MAX_MODEL_INPUT_CHARS);
    expect(p.truncated).toBe(true);
    expect(NOT_SENT.length).toBeGreaterThan(0);
  });
});

describe("cloud-checks-avoided counter (localStorage only)", () => {
  const mem = (): StorageLike & { map: Map<string, string> } => {
    const map = new Map<string, string>();
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, x) => void map.set(k, x) };
  };
  it("starts at zero and counts up", () => {
    const s = mem();
    expect(readCount(s)).toBe(0);
    incrementCount(s);
    expect(incrementCount(s)).toBe(2);
    expect(s.map.get(COUNTER_KEY)).toBe("2");
  });
  it("ignores garbage and survives missing or throwing storage", () => {
    const s = mem();
    s.map.set(COUNTER_KEY, "banana");
    expect(readCount(s)).toBe(0);
    expect(readCount(null)).toBe(0);
    const boom: StorageLike = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(readCount(boom)).toBe(0);
    expect(() => incrementCount(boom)).not.toThrow();
  });
});

describe("image validation", () => {
  it("accepts JPEG and PNG only", () => {
    expect(validateImageFile({ type: "image/png", size: 10 }).ok).toBe(true);
    expect(validateImageFile({ type: "image/jpeg", size: 10 }).ok).toBe(true);
    expect(validateImageFile({ type: "image/gif", size: 10 }).ok).toBe(false);
    expect(validateImageFile({ type: "application/pdf", size: 10 }).ok).toBe(false);
  });
  it("rejects empty and oversize files", () => {
    expect(validateImageFile({ type: "image/png", size: 0 }).ok).toBe(false);
    expect(validateImageFile({ type: "image/png", size: MAX_IMAGE_BYTES + 1 }).ok).toBe(false);
  });
  it("base64-encodes large buffers", () => {
    const bytes = new Uint8Array(100_000).fill(65);
    expect(atob(bytesToBase64(bytes))).toHaveLength(100_000);
  });
});
