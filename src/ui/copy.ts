/** Plain-language wording, advice and the family summary. Pure functions, no DOM, so they are unit-tested. */
import { MAX_MODEL_INPUT_CHARS } from "../core/pipeline.ts";
import type { CloudOfferReason } from "../core/routing.ts";
import type { ImageInput, RedFlagTag, Verdict, VerdictLabel, VerdictSource } from "../core/types.ts";
import type { OnDeviceAvailability } from "../core/firebase.ts";

export const VERDICT_HEADLINE: Record<VerdictLabel, string> = {
  scam: "Likely a scam",
  suspicious: "Suspicious",
  "looks-safe": "Looks safe",
};

export const VERDICT_SUBLINE: Record<VerdictLabel, string> = {
  scam: "This matches a well-known scam pattern. Do not reply, click or pay.",
  suspicious: "There are warning signs. Slow down and check before you do anything.",
  "looks-safe": "We did not find warning signs. That is not a guarantee, so stay careful.",
};

export const SOURCE_BADGE: Record<VerdictSource, { label: string; detail: string }> = {
  "on-device": { label: "ON YOUR DEVICE", detail: "Checked privately here. Your message did not leave this device." },
  cloud: { label: "CLOUD (ASKED BY YOU)", detail: "You chose to send this message to Google's cloud AI for a second opinion." },
  "rules-only": { label: "RULES ONLY", detail: "Checked with simple built-in rules. No AI read this message." },
};

/** Shown, politely, when a check has had no verdict for STILL_CHECKING_AFTER_MS. Not an error. */
export const STILL_CHECKING = "Still checking on this device… This can take a little longer the first time.";

/** Shown while the first availability check runs (it can take up to the Prompt API timeout). */
export const DEVICE_STATUS_CHECKING = "Checking whether private AI checking is available in this browser…";

export const DEVICE_STATUS: Record<OnDeviceAvailability, string> = {
  ready: "Private checking is on. Your message stays on this device.",
  "needs-download": "Private AI checking is not turned on yet. It needs a one-time download.",
  downloading: "Private AI checking is downloading. This can take a few minutes.",
  unavailable: "Private AI checking is not available in this browser. The built-in rules still work, even offline. For on-device AI, use a recent desktop Chrome.",
  "no-response": "Private AI checking did not respond in this browser, so it is switched off for now. The built-in rules still work, even offline. If you use Chrome, check that its built-in AI is turned on, then reload.",
};

export const WHY_OFFER: Record<CloudOfferReason, string> = {
  "low-confidence": "The on-device check was not very sure.",
  "on-device-unavailable": "On-device AI is not available in this browser, so only simple built-in rules were used.",
  "on-device-error": "The on-device check hit a problem, so only simple built-in rules were used.",
  "on-device-timeout": "The check on this device took too long, so only simple built-in rules were used. You can let it wait longer in the settings under \"Private checking on this device\".",
};

/** Words, not percentages: a number like "73%" reads as more precise than a model can honestly be. */
export function sureness(confidence: number, source: VerdictSource): string {
  if (source === "rules-only") return confidence >= 0.7 ? "Several warning signs matched" : confidence > 0.3 ? "Some warning signs matched" : "No warning signs matched";
  if (confidence >= 0.85) return "The AI was fairly sure";
  if (confidence >= 0.6) return "The AI was somewhat sure";
  return "The AI was not very sure";
}

const COMMON_STEPS = [
  "Report it at reportfraud.ftc.gov (in the US), or to your country's fraud reporting service.",
];

export function nextSteps(verdict: VerdictLabel, tags: readonly RedFlagTag[] = []): string[] {
  if (verdict === "looks-safe") {
    return [
      "If anything still feels odd, wait and check before you act.",
      "To be sure, contact the sender using a phone number you already have or look up yourself.",
      "Never share passcodes, PINs or card numbers because of a message.",
    ];
  }
  const steps = [
    "Do not click any link, open any attachment or call any number in the message.",
    "Do not reply, even to say stop.",
    "Call the real organisation using a number you look up yourself, such as the one on your card, bill or official website.",
  ];
  if (tags.includes("gift-card") || tags.includes("crypto") || tags.includes("urgent-payment")) {
    steps.push("Do not send money, gift cards or crypto. Real companies and government offices never demand these.");
  }
  if (tags.includes("otp-request")) steps.push("Never read out or type a code you receive by text or email for someone who contacts you.");
  if (tags.includes("impersonation") && verdict === "scam") steps.push("If it says a family member is in trouble, hang up and call that person directly on the number you already have.");
  steps.push(...COMMON_STEPS);
  steps.push("If you already paid or shared details, contact your bank right away and tell a family member.");
  return steps;
}

// ---------- Family share card ----------

export interface FamilySummaryInput {
  verdict: Verdict;
  source: VerdictSource;
  includeMessage: boolean;
  messageText?: string;
  hasImage?: boolean;
  /** Injected so tests are deterministic. */
  now?: Date;
}

/** Plain text a person can paste into a family chat. Message content appears only if the user opted in. */
export function buildFamilySummary(i: FamilySummaryInput): string {
  const when = (i.now ?? new Date()).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const lines = [
    `ScamShield check, ${when}`,
    `Result: ${VERDICT_HEADLINE[i.verdict.verdict]}. ${VERDICT_SUBLINE[i.verdict.verdict]}`,
    `Checked by: ${SOURCE_BADGE[i.source].label.toLowerCase()}. ${SOURCE_BADGE[i.source].detail}`,
  ];
  if (i.verdict.reasons.length) lines.push("", "Why:", ...i.verdict.reasons.map((r) => `- ${r}`));
  lines.push("", "What to do next:", ...nextSteps(i.verdict.verdict, i.verdict.tags).map((s) => `- ${s}`));
  if (i.includeMessage) {
    const t = (i.messageText ?? "").trim();
    if (t) lines.push("", "The message I received:", `"${t.slice(0, 1000)}"`);
    if (i.hasImage) lines.push("", "(I also have a screenshot of the message. Ask me to show it.)");
  } else {
    lines.push("", "The message itself is not included. Ask me if you would like to see it.");
  }
  lines.push("", "ScamShield gives guidance, not a guarantee.");
  return lines.join("\n");
}

// ---------- Exactly what a cloud check would send ----------

export interface PayloadItem {
  label: string;
  detail: string;
}

export function describeCloudPayload(text: string, image?: ImageInput): { items: PayloadItem[]; textSent: string; truncated: boolean } {
  const trimmed = text.trim();
  const textSent = trimmed.slice(0, MAX_MODEL_INPUT_CHARS);
  const items: PayloadItem[] = [];
  if (textSent) items.push({ label: "The message text", detail: `${textSent.length} characters, shown in full below` });
  if (image) items.push({ label: "Your screenshot", detail: `${image.name ?? "image"} (${image.mimeType === "image/png" ? "PNG" : "JPEG"}), sent as-is, shown below` });
  items.push({ label: "Our instructions to the AI", detail: "A fixed note asking it to judge whether the message is a scam" });
  return { items, textSent, truncated: trimmed.length > MAX_MODEL_INPUT_CHARS };
}

export const NOT_SENT = [
  "Your name, phone number, email or location",
  "Anything else on your device",
  "Your earlier checks",
];
