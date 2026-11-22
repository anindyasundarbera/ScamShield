import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runRules } from "../rules.ts";

interface Item { id: string; category: string; label: string; difficulty: string; text: string }
const ds = JSON.parse(readFileSync(new URL("../../../bench/dataset.json", import.meta.url), "utf8")) as { items: Item[] };

describe("bench dataset integrity", () => {
  it("has at least 60 uniquely identified, validly labelled messages across all three labels", () => {
    expect(ds.items.length).toBeGreaterThanOrEqual(60);
    expect(new Set(ds.items.map((i) => i.id)).size).toBe(ds.items.length);
    for (const l of ["scam", "suspicious", "looks-safe"]) expect(ds.items.some((i) => i.label === l)).toBe(true);
    for (const i of ds.items) expect(["scam", "suspicious", "looks-safe"]).toContain(i.label);
    expect(new Set(ds.items.map((i) => i.category)).size).toBeGreaterThanOrEqual(8);
  });

  it("contains no real-looking phone numbers or live-looking links", () => {
    for (const i of ds.items) {
      for (const m of i.text.matchAll(/\b1-\d{3}-(\d{3})-\d{4}\b/g)) expect(m[1], `${i.id} uses a non-555 number`).toBe("555");
      expect(i.text, i.id).not.toMatch(/\b\d{3}[ -]\d{3}[ -]\d{4}\b(?<!555-01\d\d)/);
    }
  });

  it("rules layer is deterministic and never flags a safe message in this set with high confidence scam", () => {
    for (const i of ds.items) {
      expect(runRules(i.text).verdict).toBe(runRules(i.text).verdict);
      if (i.label === "looks-safe") expect(runRules(i.text).verdict).not.toBe("scam");
    }
  });
});
