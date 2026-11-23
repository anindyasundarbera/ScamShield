/**
 * Firebase AI Logic wiring: THIS FILE is where `firebase/ai` is imported and called at runtime.
 *
 * Init order: initializeApp -> initializeAppCheck -> getAI -> getGenerativeModel.
 * Local-first: the first attempt always uses InferenceMode.ONLY_ON_DEVICE, which can never fall back to
 * the cloud. PREFER_* modes (which can reach the cloud) are only built from a CloudConsent token.
 */
import { getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import { CustomProvider, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { fetchAndActivate, getRemoteConfig, getValue } from "firebase/remote-config";
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
  InferenceSource,
  Schema,
  type AI,
  type GenerativeModel,
} from "firebase/ai";
import { RED_FLAG_TAGS, type ImageInput, type RoutingConfig, type VerdictSource } from "./types.ts";
import { DEFAULT_ROUTING_CONFIG, REMOTE_CONFIG_KEYS, assertCloudAllowed, parseModelVerdict, sanitizeRoutingConfig, type CloudConsent, type LocalOutcome } from "./routing.ts";
import { systemPromptFor } from "./prompts.ts";
import { ON_DEVICE_GENERATION_TIMEOUT_MS, clampWaitMs } from "./wait.ts";
import type { CloudResult } from "./pipeline.ts";

export const SCAMSHIELD_SDK = "firebase@13.4.0 (firebase/ai hybrid inference)";
export const DEFAULT_CLOUD_MODEL_ID = "gemini-3.5-flash-lite";

export type AppCheckState = "not-configured" | "recaptcha-enterprise" | "debug-localhost";
/**
 * "no-response": the browser has a Prompt API but `LanguageModel.availability()` did not answer within
 * ON_DEVICE_AVAILABILITY_TIMEOUT_MS (seen in Chrome when the built-in AI flags are off). Treated like
 * "unavailable": the rules-only path is used and the cloud is only offered.
 */
export type OnDeviceAvailability = "ready" | "needs-download" | "downloading" | "unavailable" | "no-response";

/** The one place the Prompt API availability timeout is set. */
export const ON_DEVICE_AVAILABILITY_TIMEOUT_MS = 5_000;

/**
 * Upper bound for one on-device verdict: default ON_DEVICE_GENERATION_TIMEOUT_MS (15 s, reasoning in wait.ts), changeable
 * by the user within 5-120 s. One offline benchmark check once hung for 183 s before this existed. After the wait the
 * check falls back to the rules-only result. The SDK's on-device path takes no AbortSignal, so a late answer is
 * ignored rather than cancelled.
 */
export { ON_DEVICE_GENERATION_TIMEOUT_MS } from "./wait.ts";

export interface FirebaseHandle {
  /** false when no VITE_FIREBASE_* config was supplied: on-device + rules still work, cloud is disabled. */
  configured: boolean;
  appCheck: AppCheckState;
  app: FirebaseApp;
  ai: AI;
  /** Order in which the SDK pieces were initialised (App Check must precede getAI). */
  initSequence: string[];
}

const APP_NAME = "scamshield";
const BLOCKED_BASE_URL = "http://127.0.0.1:0/scamshield-on-device-only-cloud-egress-blocked";

const VERDICT_SCHEMA = Schema.object({
  properties: {
    verdict: Schema.enumString({ enum: ["scam", "suspicious", "looks-safe"] }),
    confidence: Schema.number(),
    reasons: Schema.array({ items: Schema.string() }),
    tags: Schema.array({ items: Schema.enumString({ enum: [...RED_FLAG_TAGS] }) }),
  },
});

function isLocalhost(): boolean {
  return typeof location !== "undefined" && (location.hostname === "localhost" || location.hostname === "127.0.0.1");
}

export function readFirebaseEnv(): { options: FirebaseOptions | null; siteKey?: string; debugToken?: string | boolean } {
  const env = import.meta.env as Record<string, string | undefined>;
  const v = (k: string) => env[k]?.trim() || undefined;
  const apiKey = v("VITE_FIREBASE_API_KEY");
  const projectId = v("VITE_FIREBASE_PROJECT_ID");
  const appId = v("VITE_FIREBASE_APP_ID");
  const rawDebug = v("VITE_FIREBASE_APPCHECK_DEBUG_TOKEN");
  const options = apiKey && projectId && appId
    ? {
        apiKey,
        projectId,
        appId,
        authDomain: v("VITE_FIREBASE_AUTH_DOMAIN"),
        storageBucket: v("VITE_FIREBASE_STORAGE_BUCKET"),
        messagingSenderId: v("VITE_FIREBASE_MESSAGING_SENDER_ID"),
      }
    : null;
  return { options, siteKey: v("VITE_RECAPTCHA_ENTERPRISE_SITE_KEY"), debugToken: rawDebug === "true" ? true : rawDebug };
}

let cached: FirebaseHandle | null = null;

export function initFirebase(): FirebaseHandle {
  if (cached) return cached;
  const { options, siteKey, debugToken } = readFirebaseEnv();
  const initSequence: string[] = [];
  const configured = options !== null;
  // Unconfigured: a placeholder app so getAI() can drive the on-device model. No App Check, no cloud.
  const app = getApps().find((a) => a.name === APP_NAME) ?? initializeApp(
    options ?? { apiKey: "local-only-no-cloud", projectId: "scamshield-local-only", appId: "1:0:web:localonly" },
    APP_NAME,
  );
  initSequence.push("initializeApp");

  let appCheck: AppCheckState = "not-configured";
  if (configured) {
    if (debugToken !== undefined && debugToken !== false && isLocalhost()) {
      // Must be set before initializeAppCheck. Debug tokens are honoured on localhost only.
      (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string }).FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
      initializeAppCheck(app, {
        provider: siteKey ? new ReCaptchaEnterpriseProvider(siteKey) : new CustomProvider({ getToken: async () => ({ token: "", expireTimeMillis: 0 }) }),
        isTokenAutoRefreshEnabled: false,
      });
      appCheck = "debug-localhost";
    } else if (siteKey) {
      initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true });
      appCheck = "recaptcha-enterprise";
    }
    if (appCheck !== "not-configured") initSequence.push("initializeAppCheck");
  }

  const ai = getAI(app, { backend: new GoogleAIBackend() });
  initSequence.push("getAI");
  cached = { configured, appCheck, app, ai, initSequence };
  return cached;
}

/** Cloud needs a configured project AND App Check; otherwise we say so instead of sending unattested calls. */
export function isCloudReady(h: FirebaseHandle): boolean {
  return h.configured && h.appCheck !== "not-configured";
}

// ---------- Remote Config ----------

export async function fetchRoutingConfig(h: FirebaseHandle): Promise<RoutingConfig> {
  if (!h.configured) return { ...DEFAULT_ROUTING_CONFIG };
  try {
    const rc = getRemoteConfig(h.app);
    rc.settings.minimumFetchIntervalMillis = 3_600_000;
    rc.defaultConfig = {
      [REMOTE_CONFIG_KEYS.confidenceThreshold]: String(DEFAULT_ROUTING_CONFIG.confidenceThreshold),
      [REMOTE_CONFIG_KEYS.promptVersion]: DEFAULT_ROUTING_CONFIG.promptVersion,
    };
    await fetchAndActivate(rc);
    return sanitizeRoutingConfig({
      confidenceThreshold: getValue(rc, REMOTE_CONFIG_KEYS.confidenceThreshold).asString(),
      promptVersion: getValue(rc, REMOTE_CONFIG_KEYS.promptVersion).asString(),
    });
  } catch {
    return { ...DEFAULT_ROUTING_CONFIG }; // safe defaults on any failure
  }
}

// ---------- On-device ----------

const EXPECTED_IO = { expectedInputs: [{ type: "text" as const, languages: ["en"] }], expectedOutputs: [{ type: "text" as const, languages: ["en"] }] };
const EXPECTED_IO_IMAGE = {
  expectedInputs: [{ type: "text" as const, languages: ["en"] }, { type: "image" as const }],
  expectedOutputs: EXPECTED_IO.expectedOutputs,
};

/** Text, or text plus one inline image part (the only way images reach any model here). */
export function buildContent(text: string, image?: ImageInput): string | Array<string | { inlineData: { mimeType: string; data: string } }> {
  if (!image) return text;
  const lead = text.trim()
    ? `Check this screenshot of a message, together with this extra text from the user:\n${text}`
    : "Check the message shown in this screenshot.";
  return [lead, { inlineData: { mimeType: image.mimeType, data: image.data } }];
}

const TIMED_OUT = Symbol("timed-out");

/** Resolves to TIMED_OUT if `p` has not settled after `ms`. Rejections pass through. Never leaves a timer behind. */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

/**
 * An availability() call that timed out and is still pending. While it is, later checks answer "no-response"
 * at once instead of each waiting out the timeout again. Cleared if the browser ever answers it.
 */
let hungProbe: Promise<unknown> | null = null;

/** Test hook: forget a hung availability() call. */
export function resetOnDeviceProbe(): void {
  hungProbe = null;
}

export async function detectOnDevice(withImage = false, timeoutMs = ON_DEVICE_AVAILABILITY_TIMEOUT_MS): Promise<OnDeviceAvailability> {
  const lm = (globalThis as { LanguageModel?: { availability(o?: unknown): Promise<string> } }).LanguageModel;
  if (!lm) return "unavailable";
  if (hungProbe) return "no-response";
  try {
    const probe = Promise.resolve(lm.availability(withImage ? EXPECTED_IO_IMAGE : EXPECTED_IO));
    const a = await withTimeout(probe, timeoutMs);
    if (a === TIMED_OUT) {
      hungProbe = probe;
      const clear = () => { if (hungProbe === probe) hungProbe = null; };
      probe.then(clear, clear);
      return "no-response";
    }
    if (a === "available") return "ready";
    if (a === "downloadable") return "needs-download";
    if (a === "downloading") return "downloading";
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

/** ONLY_ON_DEVICE: cannot fall back to the cloud. The blocked baseUrl is defence in depth. */
export function createLocalModel(h: FirebaseHandle, config: RoutingConfig, withImage = false): GenerativeModel {
  return getGenerativeModel(
    h.ai,
    {
      mode: InferenceMode.ONLY_ON_DEVICE,
      onDeviceParams: {
        createOptions: {
          ...(withImage ? EXPECTED_IO_IMAGE : EXPECTED_IO),
          initialPrompts: [{ role: "system", content: [{ type: "text", value: systemPromptFor(config.promptVersion) }] }],
        },
        promptOptions: { responseConstraint: VERDICT_SCHEMA as unknown as object },
      },
    },
    { baseUrl: BLOCKED_BASE_URL },
  );
}

/** Call from a user gesture (click). May trigger the on-device model download. */
export async function initializeDeviceModel(h: FirebaseHandle, config: RoutingConfig, onProgress?: (fraction: number) => void): Promise<GenerativeModel> {
  const model = createLocalModel(h, config);
  await model.initializeDeviceModel(onProgress);
  return model;
}

export function mapInferenceSource(s: InferenceSource | undefined): Exclude<VerdictSource, "rules-only"> {
  return s === InferenceSource.ON_DEVICE ? "on-device" : "cloud";
}

/** `getWaitMs` returns the user's wait setting; it is clamped again here so no value can disable the timeout. */
export function makeLocalRunner(
  h: FirebaseHandle,
  getModel: () => GenerativeModel | null,
  getWaitMs: () => number = () => ON_DEVICE_GENERATION_TIMEOUT_MS,
) {
  return async (text: string, config: RoutingConfig, image?: ImageInput): Promise<LocalOutcome> => {
    const availability = await detectOnDevice(!!image);
    if (availability !== "ready") {
      const what = image ? "Reading screenshots on this device" : "On-device AI";
      const detail = availability === "unavailable"
        ? `${what} is not available in this browser.`
        : availability === "no-response"
          ? "On-device AI did not respond in this browser."
          : "On-device AI needs to be enabled first.";
      return { status: "unavailable", detail };
    }
    // The shared (text-only) model is reused for text; screenshots need a model created with image input.
    const model = image ? createLocalModel(h, config, true) : (getModel() ?? createLocalModel(h, config));
    const waitMs = clampWaitMs(getWaitMs());
    const res = await withTimeout(
      model.generateContent(buildContent(text, image) as Parameters<GenerativeModel["generateContent"]>[0]),
      waitMs,
    );
    if (res === TIMED_OUT) return { status: "timeout", detail: `No answer from the check on this device within ${Math.round(waitMs / 1000)} seconds.` };
    const verdict = parseModelVerdict(res.response.text());
    return verdict ? { status: "ok", verdict } : { status: "error", detail: "On-device model returned an unusable answer." };
  };
}

// ---------- Consented cloud ----------

/**
 * Only reachable with a CloudConsent. PREFER_IN_CLOUD: use the cloud model, and fall back to the on-device
 * model if the network call fails. If the on-device model is not ready, only the cloud path applies.
 */
export function createConsentedModel(h: FirebaseHandle, config: RoutingConfig, consent: CloudConsent, checkId: string): GenerativeModel {
  assertCloudAllowed(consent, checkId);
  if (!isCloudReady(h)) throw new Error("Cloud check is not configured (Firebase project and App Check are required).");
  return getGenerativeModel(h.ai, {
    mode: InferenceMode.PREFER_IN_CLOUD,
    inCloudParams: {
      model: DEFAULT_CLOUD_MODEL_ID,
      systemInstruction: systemPromptFor(config.promptVersion),
      generationConfig: { responseMimeType: "application/json", responseSchema: VERDICT_SCHEMA, maxOutputTokens: 512 },
    },
    onDeviceParams: {
      createOptions: { ...EXPECTED_IO, initialPrompts: [{ role: "system", content: [{ type: "text", value: systemPromptFor(config.promptVersion) }] }] },
      promptOptions: { responseConstraint: VERDICT_SCHEMA as unknown as object },
    },
  });
}

export function makeCloudRunner(h: FirebaseHandle, checkId: string) {
  return async (text: string, config: RoutingConfig, consent: CloudConsent, image?: ImageInput): Promise<CloudResult> => {
    const model = createConsentedModel(h, config, consent, checkId);
    const res = await model.generateContent(buildContent(text, image) as Parameters<GenerativeModel["generateContent"]>[0]);
    const verdict = parseModelVerdict(res.response.text());
    if (!verdict) throw new Error("The cloud model returned an unusable answer.");
    return { verdict, source: mapInferenceSource(res.response.inferenceSource) };
  };
}
