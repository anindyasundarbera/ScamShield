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

/** Where the answer came from, in sentence case. `label` is the chip on the answer; `detail` explains it. */
export const SOURCE_BADGE: Record<VerdictSource, { label: string; detail: string }> = {
  "on-device": { label: "Checked on this device", detail: "Checked privately here. Your message did not leave this device." },
  cloud: { label: "Checked by Google's cloud AI, as you asked", detail: "You chose to send this message to Google's cloud AI for a second opinion." },
  "rules-only": { label: "Checked with built-in rules", detail: "Checked with simple built-in rules. No AI read this message." },
};

/** The calm line under an answer: what happened to the message. */
export const FINISH_LINE: Record<VerdictSource, string> = {
  "on-device": "Checked privately. Nothing left this device.",
  "rules-only": "Checked privately. Nothing left this device.",
  cloud: "Only this message was sent, because you asked.",
};

/** Shown, politely, when a check has had no verdict for STILL_CHECKING_AFTER_MS. Not an error. */
export const STILL_CHECKING = "Still checking on this device… This can take a little longer the first time.";

export type DeviceState = OnDeviceAvailability | "checking";
export type DeviceTone = "ok" | "amber" | "quiet";

/**
 * ONE wording table for the on-device AI state. The top-bar chip, the notice, the Advanced page and the
 * "why the rules answered" line under a verdict all read from here, so they can never contradict each other.
 */
export const DEVICE_WORDS: Record<DeviceState, { chip: string; tone: DeviceTone; title: string; body: string; why: string }> = {
  checking: {
    chip: "Checking private AI…",
    tone: "quiet",
    title: "Checking for private AI",
    body: "Checking whether private AI checking is available in this browser…",
    why: "Private AI was still starting up, so the built-in rules answered.",
  },
  ready: {
    chip: "Private AI on",
    tone: "ok",
    title: "Private AI is on",
    body: "Private checking is on. Your message stays on this device.",
    why: "The built-in rules answered.",
  },
  "needs-download": {
    chip: "Rules only for now",
    tone: "amber",
    title: "Private AI is not turned on yet",
    body: "It needs a one-time download, best on Wi-Fi. Your messages are never part of it. Until then, the built-in rules check your messages.",
    why: "Private AI is not turned on yet, so the built-in rules answered.",
  },
  downloading: {
    chip: "Private AI downloading",
    tone: "amber",
    title: "Private AI is downloading",
    body: "This can take a few minutes. Please keep this page open. The built-in rules answer in the meantime.",
    why: "Private AI is still downloading, so the built-in rules answered.",
  },
  unavailable: {
    chip: "Rules only",
    tone: "amber",
    title: "Private AI is not available in this browser",
    body: "The built-in rules still work, even offline. For private AI, use a recent desktop Chrome.",
    why: "Private AI is not available in this browser, so the built-in rules answered.",
  },
  "no-response": {
    chip: "Rules only",
    tone: "amber",
    title: "Private AI did not respond",
    body: "Private AI checking did not respond in this browser, so it is switched off for now. The built-in rules still work, even offline. If you use Chrome, check that its built-in AI is turned on, then reload.",
    why: "Private AI did not respond in this browser, so the built-in rules answered.",
  },
};

/** Kept for callers and tests: the status sentence for each state. */
export const DEVICE_STATUS: Record<OnDeviceAvailability, string> = {
  ready: DEVICE_WORDS.ready.body,
  "needs-download": DEVICE_WORDS["needs-download"].body,
  downloading: DEVICE_WORDS.downloading.body,
  unavailable: DEVICE_WORDS.unavailable.body,
  "no-response": DEVICE_WORDS["no-response"].body,
};
export const DEVICE_STATUS_CHECKING = DEVICE_WORDS.checking.body;

export const WHY_OFFER: Record<CloudOfferReason, string> = {
  "low-confidence": "The AI on this device was not very sure.",
  "on-device-unavailable": DEVICE_WORDS.unavailable.why,
  "on-device-error": "The check on this device hit a problem, so the built-in rules answered.",
  "on-device-timeout": "The check on this device took too long, so the built-in rules answered. You can let it wait longer in Advanced settings.",
};

/**
 * Why this answer came from where it did. For "on-device-unavailable" the real device state decides the words,
 * so a browser that only needs the one-time download is never told private AI is "not available".
 */
export function whyLine(reason: CloudOfferReason, device: DeviceState): string {
  if (reason === "on-device-unavailable" && device !== "ready") return DEVICE_WORDS[device].why;
  return WHY_OFFER[reason];
}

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
    `${SOURCE_BADGE[i.source].label}. ${SOURCE_BADGE[i.source].detail}`,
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
