/**
 * Pure routing policy. No Firebase, no I/O, no globals.
 *
 *  1. Rules always run first (offline).
 *  2. The on-device model returns a structured verdict. High confidence is FINAL and stays local.
 *  3. Low confidence (or an unavailable/invalid on-device model) may only OFFER a cloud check.
 *     The text is sent to the cloud solely after explicit, per-check consent.
 *  4. Rules can raise but never lower the severity chosen by the model.
 */
import { RED_FLAG_TAGS, type RedFlagTag, type RoutingConfig, type Verdict, type VerdictLabel, type VerdictSource } from "./types.ts";
import type { RuleResult } from "./rules.ts";
import { KNOWN_PROMPT_VERSIONS } from "./prompts.ts";

// ---------- Remote Config (safe defaults + sanitising) ----------

export const DEFAULT_ROUTING_CONFIG: Readonly<RoutingConfig> = Object.freeze({
  confidenceThreshold: 0.8,
  promptVersion: "v1",
});

/** Remote Config can tune the threshold only inside this band; it can never switch consent off. */
export const MIN_CONFIDENCE_THRESHOLD = 0.5;
export const MAX_CONFIDENCE_THRESHOLD = 0.99;

export const REMOTE_CONFIG_KEYS = {
  confidenceThreshold: "scamshield_confidence_threshold",
  promptVersion: "scamshield_prompt_version",
} as const;

export function sanitizeRoutingConfig(raw: { confidenceThreshold?: unknown; promptVersion?: unknown } | null | undefined): RoutingConfig {
  const out: RoutingConfig = { ...DEFAULT_ROUTING_CONFIG };
  const t = typeof raw?.confidenceThreshold === "string" && raw.confidenceThreshold.trim() === ""
    ? Number.NaN
    : Number(raw?.confidenceThreshold);
  if (Number.isFinite(t)) {
    out.confidenceThreshold = Math.min(MAX_CONFIDENCE_THRESHOLD, Math.max(MIN_CONFIDENCE_THRESHOLD, t));
  }
  if (typeof raw?.promptVersion === "string" && KNOWN_PROMPT_VERSIONS.includes(raw.promptVersion.trim())) {
    out.promptVersion = raw.promptVersion.trim();
  }
  return out;
}

// ---------- Verdict parsing / merging ----------

const SEVERITY: Record<VerdictLabel, number> = { "looks-safe": 0, suspicious: 1, scam: 2 };
export const CONFLICT_CONFIDENCE_CAP = 0.5;
const MAX_REASONS = 5;

function normaliseLabel(v: unknown): VerdictLabel | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/[_\s]+/g, "-");
  if (s === "scam" || s === "suspicious" || s === "looks-safe") return s;
  if (s === "safe") return "looks-safe";
  return null;
}

/** Strictly parse model output. Returns null if anything is off: callers treat that as "no usable verdict". */
export function parseModelVerdict(raw: string): Verdict | null {
  let text = raw.trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) text = fence[1]!;
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return null;
  const o = obj as Record<string, unknown>;
  const verdict = normaliseLabel(o.verdict);
  const confidence = typeof o.confidence === "number" ? o.confidence : Number.NaN;
  if (!verdict || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
  const reasons = Array.isArray(o.reasons)
    ? o.reasons.filter((r): r is string => typeof r === "string" && r.trim().length > 0).map((r) => r.trim().slice(0, 240)).slice(0, MAX_REASONS)
    : [];
  const known = new Set<string>(RED_FLAG_TAGS);
  const tags = Array.isArray(o.tags)
    ? ([...new Set(o.tags.filter((t): t is string => typeof t === "string" && known.has(t)))] as RedFlagTag[])
    : [];
  return { verdict, confidence, reasons, tags };
}

/** Rules feed the verdict: severity = max(model, rules). Disagreement caps confidence so it is not "final". */
export function mergeVerdicts(rules: Verdict, model: Verdict): Verdict {
  const rulesHigher = SEVERITY[rules.verdict] > SEVERITY[model.verdict];
  const verdict = rulesHigher ? rules.verdict : model.verdict;
  const rulesLowerBut = SEVERITY[rules.verdict] < SEVERITY[model.verdict] && rules.tags.length > 0;
  const conflict = rulesHigher || rulesLowerBut;
  const confidence = conflict ? Math.min(model.confidence, CONFLICT_CONFIDENCE_CAP) : model.confidence;
  const ruleReasons = rules.tags.length > 0 ? rules.reasons : [];
  const reasons = [...new Set([...model.reasons, ...ruleReasons])].slice(0, MAX_REASONS + 3);
  const tags = [...new Set([...model.tags, ...rules.tags])];
  return { verdict, confidence, reasons, tags };
}

// ---------- Planning after the local phase ----------

export type LocalOutcome =
  | { status: "ok"; verdict: Verdict }
  | { status: "unavailable"; detail: string }
  | { status: "error"; detail: string }
  /** The on-device model did not answer within the user's wait setting. */
  | { status: "timeout"; detail: string };

export type CloudOfferReason = "low-confidence" | "on-device-unavailable" | "on-device-error" | "on-device-timeout";

export type LocalPlan =
  | { action: "final"; source: VerdictSource; verdict: Verdict }
  | { action: "offer-cloud"; source: VerdictSource; verdict: Verdict; reason: CloudOfferReason; detail?: string };

export function planAfterLocal(args: { rules: RuleResult; local: LocalOutcome; config: RoutingConfig }): LocalPlan {
  const { rules, local, config } = args;
  if (local.status === "ok") {
    const merged = mergeVerdicts(rules, local.verdict);
    if (merged.confidence >= config.confidenceThreshold) {
      return { action: "final", source: "on-device", verdict: merged };
    }
    return { action: "offer-cloud", source: "on-device", verdict: merged, reason: "low-confidence" };
  }
  // No usable on-device verdict: show the offline rule result honestly and only OFFER the cloud.
  return {
    action: "offer-cloud",
    source: "rules-only",
    verdict: { verdict: rules.verdict, confidence: rules.confidence, reasons: rules.reasons, tags: rules.tags },
    reason: local.status === "unavailable" ? "on-device-unavailable" : local.status === "timeout" ? "on-device-timeout" : "on-device-error",
    detail: local.detail,
  };
}

/** Combine the cloud model's verdict with the rules and the earlier provisional result. */
export function finaliseCloud(args: { rules: RuleResult; provisional: Verdict; cloud: Verdict; actualSource: Exclude<VerdictSource, "rules-only"> }): { source: VerdictSource; verdict: Verdict } {
  const merged = mergeVerdicts(args.rules, args.cloud);
  return { source: args.actualSource, verdict: merged };
}

// ---------- Consent gating ----------

declare const consentBrand: unique symbol;
/** Minted only by grantCloudConsent(); bound to ONE check, so it cannot be reused for a later message. */
export interface CloudConsent {
  readonly [consentBrand]: true;
  readonly checkId: string;
}

export class ConsentRequiredError extends Error {
  constructor(message = "Cloud check requires explicit consent for this message.") {
    super(message);
    this.name = "ConsentRequiredError";
  }
}

/** Call ONLY from a user action (e.g. the "Send to cloud" button handler). */
export function grantCloudConsent(checkId: string): CloudConsent {
  return Object.freeze({ checkId }) as unknown as CloudConsent;
}

export function isCloudAllowed(consent: CloudConsent | null | undefined, checkId: string): consent is CloudConsent {
  return !!consent && typeof consent.checkId === "string" && consent.checkId.length > 0 && consent.checkId === checkId;
}

export function assertCloudAllowed(consent: CloudConsent | null | undefined, checkId: string): asserts consent is CloudConsent {
  if (!isCloudAllowed(consent, checkId)) throw new ConsentRequiredError();
}
