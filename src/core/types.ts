/** Shared domain types for ScamShield. Pure data; no Firebase imports. */

export type VerdictLabel = "scam" | "suspicious" | "looks-safe";

export const RED_FLAG_TAGS = [
  "urgent-payment",
  "urgency-pressure",
  "gift-card",
  "crypto",
  "impersonation",
  "suspicious-link",
  "otp-request",
] as const;
export type RedFlagTag = (typeof RED_FLAG_TAGS)[number];

export interface Verdict {
  verdict: VerdictLabel;
  /** 0..1. For models this is self-reported and NOT calibrated; for rules it is a heuristic match strength. */
  confidence: number;
  reasons: string[];
  tags: RedFlagTag[];
}

/** Where the verdict shown to the user actually came from. */
export type VerdictSource = "on-device" | "cloud" | "rules-only";

export interface RoutingConfig {
  /** Verdicts with confidence >= threshold are final and stay on device. */
  confidenceThreshold: number;
  promptVersion: string;
}

/** A screenshot the user chose. Sent only inline (base64), never uploaded anywhere by the app. */
export interface ImageInput {
  mimeType: "image/jpeg" | "image/png";
  /** base64 without the data: prefix */
  data: string;
  name?: string;
}
