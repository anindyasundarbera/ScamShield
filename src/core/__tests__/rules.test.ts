import { describe, expect, it } from "vitest";
import { BRANDS, SHORTENERS, analyzeUrl, extractUrls, runRules } from "../rules.ts";

// Test messages use no real company names. Link checks take a name from the detector lists instead of hard-coding one.
const shortener = [...SHORTENERS][0]!;
const brand = BRANDS[0]!;

describe("rule pre-check", () => {
  it("flags urgent payment demands", () => {
    const r = runRules("FINAL NOTICE: you have an unpaid toll. Pay immediately to avoid a penalty.");
    expect(r.tags).toContain("urgent-payment");
    expect(r.verdict).not.toBe("looks-safe");
  });
  it("flags gift cards as scam on their own", () => {
    const r = runRules("Please buy store gift cards and read me the numbers.");
    expect(r.tags).toContain("gift-card");
    expect(r.verdict).toBe("scam");
  });
  it("flags crypto payment requests", () => {
    const r = runRules("Deposit at the bitcoin ATM and send to this wallet address.");
    expect(r.tags).toContain("crypto");
  });
  it("flags impersonation, but weakly on its own", () => {
    const r = runRules("This is the fraud department calling about your file.");
    expect(r.tags).toContain("impersonation");
    expect(r.verdict).toBe("looks-safe");
  });
  it("flags OTP requests but not 'never share' warnings", () => {
    expect(runRules("Please read me the 6-digit code we just texted you.").tags).toContain("otp-request");
    expect(runRules("Your code is 481516. Never share this code with anyone.").tags).not.toContain("otp-request");
  });
  it("combines signals into a scam verdict", () => {
    const r = runRules("Police department final notice: pay within 24 hours with gift cards at http://fine-pay.top/now or be arrested");
    expect(r.verdict).toBe("scam");
    expect(r.tags).toEqual(expect.arrayContaining(["gift-card", "urgent-payment", "suspicious-link", "impersonation"]));
    expect(r.confidence).toBeLessThanOrEqual(0.9);
  });
  it("reports no match honestly with low confidence", () => {
    const r = runRules("Hi Mum, dinner at 6 on Sunday? Bring the photos.");
    expect(r.tags).toEqual([]);
    expect(r.verdict).toBe("looks-safe");
    expect(r.confidence).toBeLessThan(0.5);
    expect(r.reasons[0]).toMatch(/does not prove/i);
  });
  it("is deterministic and works with empty input", () => {
    expect(runRules("pay now via bitcoin")).toEqual(runRules("pay now via bitcoin"));
    expect(runRules("").tags).toEqual([]);
  });
  it("survives very long input", () => {
    const r = runRules("a".repeat(500_000) + " gift card");
    expect(r.tags).not.toContain("gift-card"); // beyond the scan cap
  });
});

describe("link analysis", () => {
  it("extracts urls and trims punctuation", () => {
    expect(extractUrls(`see https://example.com/a, and ${shortener}/xyz.`)).toEqual(["https://example.com/a", `${shortener}/xyz`]);
  });
  it("flags shorteners, IPs, punycode, risky TLDs, brand look-alikes", () => {
    expect(analyzeUrl(`https://${shortener}/abc`).join()).toMatch(/shortener/);
    expect(analyzeUrl("http://192.168.4.4/login").join()).toMatch(/IP address/);
    expect(analyzeUrl("https://xn--nrthbank-4ve.com").join()).toMatch(/punycode/);
    expect(analyzeUrl("https://secure-login.top").join()).toMatch(/\.top/);
    expect(analyzeUrl(`https://${brand}.com.verify-account.top`).join()).toMatch(/not that company/);
  });
  it("does not flag the real brand domain", () => {
    expect(analyzeUrl(`https://www.${brand}.com/signin`)).toEqual([]);
  });
});
