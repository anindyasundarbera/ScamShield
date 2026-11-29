/**
 * Deterministic, offline rule pre-check. Pure string analysis: no network, no model.
 * It (a) works when no AI is available and (b) feeds the final verdict via mergeVerdicts().
 * These are heuristics. They have NOT been measured for accuracy.
 */
import type { RedFlagTag, Verdict, VerdictLabel } from "./types.ts";

export interface RuleHit {
  tag: RedFlagTag;
  weight: number;
  reason: string;
}

export interface RuleResult extends Verdict {
  hits: RuleHit[];
  urls: string[];
}

/** Cap on text scanned, so pathological input cannot stall the regexes. */
export const MAX_RULE_SCAN_CHARS = 20_000;

const SCAM_SCORE = 0.75;
const SUSPICIOUS_SCORE = 0.35;
/** Rules never claim more than this: they are keyword heuristics. */
const MAX_RULE_CONFIDENCE = 0.9;
/** Confidence reported when no rule fired: "nothing matched" is not evidence of safety. */
export const NO_MATCH_CONFIDENCE = 0.3;

const URGENCY =
  /\b(?:immediately|right away|right now|asap|urgent(?:ly)?|within (?:24|48|12|2|1) ?(?:hours?|hrs?)|final notice|last (?:notice|warning|chance)|act now|today only|before midnight|avoid (?:arrest|legal action|suspension|penalt(?:y|ies))|will be (?:arrested|suspended|closed|terminated|deactivated|locked)|(?:account|card|access) (?:has been |is |was )?(?:suspended|locked|frozen|compromised))/i;

const PAYMENT_ASK =
  /\b(?:pay(?:ment)?|wire(?: transfer)?|transfer|send (?:money|funds|\$)|fee|fine|unpaid|overdue|outstanding (?:balance|toll|invoice)|toll|settle|deposit|refund|bail|western union|moneygram|zelle|cash ?app|venmo)\b|\$\s?\d/i;

const GIFT_CARD =
  /\b(?:gift ?cards?|itunes cards?|apple cards?|google play cards?|steam cards?|amazon cards?|vanilla cards?|scratch off the back|read (?:me )?the (?:card )?numbers?)\b/i;

const CRYPTO =
  /\b(?:bitcoin|btc|ethereum|eth|usdt|tether|crypto(?:currency)?|bitcoin atm|crypto atm|wallet address|binance|coinbase)\b/i;

const IMPERSONATION: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:irs|internal revenue service)\b/i, label: "the IRS" },
  { re: /\b(?:social security(?: administration)?|ssa)\b/i, label: "Social Security" },
  { re: /\bmedicare\b/i, label: "Medicare" },
  { re: /\b(?:fbi|police department|sheriff|law enforcement|court (?:clerk|order)|warrant)\b/i, label: "law enforcement or a court" },
  { re: /\b(?:microsoft|apple|windows) (?:support|security|technician|helpdesk)\b/i, label: "tech support" },
  { re: /\b(?:fedex|usps|ups|dhl|postal service)\b/i, label: "a delivery service" },
  { re: /\b(?:your bank|bank of america|chase|wells fargo|citibank|fraud (?:department|team|alert))\b/i, label: "a bank" },
  { re: /\b(?:paypal|amazon|netflix)\b/i, label: "a well-known company" },
  { re: /\b(?:grandma|grandpa|grandmother|grandfather|nana|papa)[,!. ]+(?:it'?s me|this is|i'?m in|i need)/i, label: "a family member" },
  { re: /\b(?:don'?t tell (?:mom|dad|anyone|your (?:parents|family))|keep (?:this|it) (?:a )?secret)\b/i, label: "a relative asking for secrecy" },
];

const OTP_REQUEST =
  /\b(?:share|send|read|tell|give|forward|provide|text|reply with|confirm|enter)\b[^.!?\n]{0,40}\b(?:otp|one[- ]time (?:code|password|passcode)|verification code|security code|6[- ]digit code|passcode|pin)\b/i;
const OTP_WARNING = /\b(?:do not|don'?t|never) (?:share|give|tell|read)\b/i;

/**
 * Detector lists. These name real organisations and services on purpose: real scam messages impersonate them, so the
 * rules must recognise them in a user's message. They are never shown unless the message itself names them.
 */
export const SHORTENERS: ReadonlySet<string> = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "cutt.ly", "rebrand.ly", "shorturl.at", "tiny.cc", "rb.gy",
]);
const RISKY_TLDS = new Set([
  "top", "xyz", "click", "icu", "cfd", "sbs", "rest", "zip", "mov", "monster", "gq", "tk", "ml", "cf", "ga", "support", "help",
]);
export const BRANDS: readonly string[] = ["paypal", "amazon", "apple", "microsoft", "netflix", "usps", "fedex", "irs", "chase", "wellsfargo", "bankofamerica", "medicare", "ssa"];

const SHORTENER_ALT = [...SHORTENERS].map((h) => h.replace(/\./g, "\\.")).join("|");
const URL_RE = new RegExp(
  String.raw`\b(?:https?:\/\/|www\.)[^\s<>"')]+|\b(?:${SHORTENER_ALT})\/[^\s<>"')]*|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|top|xyz|click|icu|cfd|sbs|zip|info|co|io|me|support|help)\b\/[^\s<>"')]*`,
  "gi",
);

export function extractUrls(text: string): string[] {
  const found = text.match(URL_RE) ?? [];
  return [...new Set(found.map((u) => u.replace(/[.,;:!?]+$/, "")))];
}

/** Returns human-readable reasons this URL looks suspicious (empty if none). */
export function analyzeUrl(raw: string): string[] {
  const reasons: string[] = [];
  let host = "";
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    host = u.hostname.toLowerCase();
    if (u.username || u.password) reasons.push(`link contains "@" credentials trick (${host})`);
    if (u.protocol === "http:") reasons.push(`link uses unencrypted http (${host})`);
  } catch {
    return [`link is malformed: ${raw.slice(0, 40)}`];
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) reasons.push(`link points to a bare IP address (${host})`);
  if (SHORTENERS.has(host)) reasons.push(`link is hidden behind a URL shortener (${host})`);
  if (host.split(".").some((l) => l.startsWith("xn--"))) reasons.push(`link uses look-alike (punycode) characters (${host})`);
  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  if (RISKY_TLDS.has(tld)) reasons.push(`link uses a domain ending (.${tld}) often seen in scams (${host})`);
  const registrable = labels.slice(-2).join(".");
  const compact = host.replace(/-/g, "");
  for (const b of BRANDS) {
    if (compact.includes(b) && !registrable.replace(/-/g, "").startsWith(`${b}.`)) {
      reasons.push(`link name mentions "${b}" but is not that company's site (${host})`);
      break;
    }
  }
  if (labels.length >= 5) reasons.push(`link has an unusually long chain of subdomains (${host})`);
  return reasons;
}

export function runRules(input: string): RuleResult {
  const text = input.slice(0, MAX_RULE_SCAN_CHARS);
  const hits: RuleHit[] = [];

  const urgent = URGENCY.test(text);
  const payment = PAYMENT_ASK.test(text);
  if (urgent && payment) {
    hits.push({ tag: "urgent-payment", weight: 0.6, reason: "Pressures you to pay or send money quickly." });
  } else if (urgent) {
    hits.push({ tag: "urgency-pressure", weight: 0.2, reason: "Uses urgent or threatening language to rush you." });
  }
  if (GIFT_CARD.test(text)) {
    hits.push({ tag: "gift-card", weight: 0.8, reason: "Mentions gift cards. Legitimate organisations do not demand payment in gift cards." });
  }
  if (CRYPTO.test(text)) {
    hits.push({ tag: "crypto", weight: 0.55, reason: "Mentions cryptocurrency, a payment method scammers favour because it is hard to reverse." });
  }
  const who = IMPERSONATION.find((p) => p.re.test(text));
  if (who) {
    hits.push({ tag: "impersonation", weight: 0.25, reason: `Appears to claim to be ${who.label}. Verify using a number you look up yourself.` });
  }
  if (OTP_REQUEST.test(text) && !(OTP_WARNING.test(text) && !/\b(?:send|read|give|tell|share) me\b/i.test(text))) {
    hits.push({ tag: "otp-request", weight: 0.6, reason: "Asks you to share a verification code or PIN. Real services never ask for these." });
  }

  const urls = extractUrls(text);
  const linkReasons = urls.flatMap(analyzeUrl);
  if (linkReasons.length > 0) {
    hits.push({ tag: "suspicious-link", weight: Math.min(0.7, 0.35 + 0.1 * (linkReasons.length - 1)), reason: linkReasons[0]! });
  }

  const score = 1 - hits.reduce((p, h) => p * (1 - h.weight), 1);
  let verdict: VerdictLabel = "looks-safe";
  if (score >= SCAM_SCORE) verdict = "scam";
  else if (score >= SUSPICIOUS_SCORE) verdict = "suspicious";

  const confidence = hits.length === 0 ? NO_MATCH_CONFIDENCE : Math.min(MAX_RULE_CONFIDENCE, Math.max(score, 0.4));
  const reasons = hits.length === 0
    ? ["No known scam patterns were found by the offline checks. That does not prove the message is safe."]
    : hits.map((h) => h.reason).concat(linkReasons.slice(1, 3));

  return {
    verdict,
    confidence: Math.round(confidence * 100) / 100,
    reasons,
    tags: [...new Set(hits.map((h) => h.tag))],
    hits,
    urls,
  };
}

/** A stretch of the message that a rule matched, so the UI can mark it. Offsets are into the scanned text. */
export interface RuleSpan {
  start: number;
  end: number;
  tag: RedFlagTag;
}

function allMatches(re: RegExp, text: string, tag: RedFlagTag, out: RuleSpan[]) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  for (const m of text.matchAll(g)) {
    if (m.index !== undefined && m[0].length > 0) out.push({ start: m.index, end: m.index + m[0].length, tag });
  }
}

/**
 * Where in the message each fired rule matched. Uses the same patterns as runRules(), and only for tags that
 * actually fired, so a mark is never shown for a rule that did not count. Spans are sorted and never overlap.
 */
export function ruleSpans(input: string, result: Pick<RuleResult, "tags" | "urls">): RuleSpan[] {
  const text = input.slice(0, MAX_RULE_SCAN_CHARS);
  const fired = new Set(result.tags);
  const raw: RuleSpan[] = [];
  if (fired.has("urgent-payment")) {
    allMatches(URGENCY, text, "urgent-payment", raw);
    const pay: RuleSpan[] = [];
    allMatches(PAYMENT_ASK, text, "urgent-payment", pay);
    for (const sp of pay) {
      // "$4" matched: mark the whole amount ("$489.00"), not just its first digit.
      if (/\d$/.test(text.slice(sp.start, sp.end))) sp.end += /^[\d,]*(?:\.\d+)?/.exec(text.slice(sp.end))![0].length;
      raw.push(sp);
    }
  }
  if (fired.has("urgency-pressure")) allMatches(URGENCY, text, "urgency-pressure", raw);
  if (fired.has("gift-card")) allMatches(GIFT_CARD, text, "gift-card", raw);
  if (fired.has("crypto")) allMatches(CRYPTO, text, "crypto", raw);
  if (fired.has("impersonation")) {
    const who = IMPERSONATION.find((p) => p.re.test(text));
    if (who) allMatches(who.re, text, "impersonation", raw);
  }
  if (fired.has("otp-request")) allMatches(OTP_REQUEST, text, "otp-request", raw);
  if (fired.has("suspicious-link")) {
    for (const u of result.urls) {
      if (analyzeUrl(u).length === 0) continue;
      let from = 0;
      for (let i = text.indexOf(u, from); i !== -1; i = text.indexOf(u, from)) {
        raw.push({ start: i, end: i + u.length, tag: "suspicious-link" });
        from = i + u.length;
      }
    }
  }
  raw.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: RuleSpan[] = [];
  for (const s of raw) {
    const last = out[out.length - 1];
    if (last && s.start < last.end) continue; // keep the earlier, longer mark
    out.push(s);
  }
  return out;
}
