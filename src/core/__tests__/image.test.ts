import { describe, expect, it, vi } from "vitest";
import { checkLocally, escalateToCloud, type CloudDeps } from "../pipeline.ts";
import { grantCloudConsent, ConsentRequiredError } from "../routing.ts";
import { buildContent } from "../firebase.ts";
import type { ImageInput } from "../types.ts";

const cfg = { confidenceThreshold: 0.8, promptVersion: "v1" };
const img: ImageInput = { mimeType: "image/png", data: "AAAA", name: "shot.png" };
const unavailable = async () => ({ status: "unavailable" as const, detail: "n/a" });

describe("screenshots in the pipeline", () => {
  it("passes the image to the on-device runner only", async () => {
    const runLocal = vi.fn(unavailable);
    await checkLocally("", { runLocal }, cfg, img);
    expect(runLocal).toHaveBeenCalledWith("", cfg, img);
  });

  it("image-only with no on-device model is flagged unchecked, never shown as 'looks safe'", async () => {
    const phase = await checkLocally("", { runLocal: unavailable }, cfg, img);
    expect(phase.imageUnchecked).toBe(true);
    expect(phase.plan.action).toBe("offer-cloud");
  });

  it("text-only and image+text are not flagged unchecked", async () => {
    expect((await checkLocally("hello", { runLocal: unavailable }, cfg)).imageUnchecked).toBe(false);
    expect((await checkLocally("hello", { runLocal: unavailable }, cfg, img)).imageUnchecked).toBe(false);
  });

  it("an on-device answer on an image-only check is a real verdict", async () => {
    const runLocal = async () => ({ status: "ok" as const, verdict: { verdict: "scam" as const, confidence: 0.95, reasons: ["x"], tags: [] } });
    const phase = await checkLocally("", { runLocal }, cfg, img);
    expect(phase.imageUnchecked).toBe(false);
    expect(phase.plan.action).toBe("final");
  });

  it("the image reaches the cloud only with consent, and not at all without it", async () => {
    const phase = await checkLocally("", { runLocal: unavailable }, cfg, img);
    const runCloud = vi.fn(async () => ({ verdict: { verdict: "scam" as const, confidence: 0.9, reasons: [], tags: [] }, source: "cloud" as const }));
    const deps = { runCloud } as CloudDeps;
    await expect(escalateToCloud({ text: "", image: img, checkId: "a", consent: null, phase, deps, config: cfg })).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(runCloud).not.toHaveBeenCalled();
    await escalateToCloud({ text: "", image: img, checkId: "a", consent: grantCloudConsent("a"), phase, deps, config: cfg });
    expect(runCloud).toHaveBeenCalledWith("", cfg, expect.anything(), img);
  });
});

describe("buildContent", () => {
  it("returns plain text when there is no image", () => {
    expect(buildContent("hi")).toBe("hi");
  });
  it("sends the image as inline data", () => {
    const c = buildContent("", img);
    expect(Array.isArray(c) && c[1]).toEqual({ inlineData: { mimeType: "image/png", data: "AAAA" } });
  });
  it("includes the user's extra text alongside the image", () => {
    const c = buildContent("also this", img) as unknown[];
    expect(String(c[0])).toContain("also this");
  });
});
