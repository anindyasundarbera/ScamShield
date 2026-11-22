import { describe, expect, it } from "vitest";
import { SAMPLES } from "../samples.ts";
import { runRules } from "../rules.ts";

describe("built-in samples", () => {
  it("has six samples with unique ids", () => {
    expect(SAMPLES).toHaveLength(6);
    expect(new Set(SAMPLES.map((s) => s.id)).size).toBe(6);
  });

  it("covers the required scenarios, including one legitimate message", () => {
    expect(SAMPLES.filter((s) => s.expected === "looks-safe")).toHaveLength(1);
    const ids = SAMPLES.map((s) => s.id).join(" ");
    for (const k of ["bank", "package", "grandchild", "gift-card", "tech-support"]) expect(ids).toContain(k);
  });

  for (const s of SAMPLES) {
    it(`offline rules never rate "${s.title}" milder than a careful reader would`, () => {
      const rank = { "looks-safe": 0, suspicious: 1, scam: 2 } as const;
      const got = runRules(s.text).verdict;
      if (s.expected === "looks-safe") expect(got).toBe("looks-safe");
      else expect(rank[got]).toBeGreaterThanOrEqual(rank["suspicious"]);
    });
  }
});
