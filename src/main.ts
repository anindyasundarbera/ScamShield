import { checkLocally, escalateToCloud, type LocalPhase } from "./core/pipeline.ts";
import { DEFAULT_ROUTING_CONFIG, grantCloudConsent, type CloudOfferReason } from "./core/routing.ts";
import {
  detectOnDevice,
  fetchRoutingConfig,
  initFirebase,
  initializeDeviceModel,
  isCloudReady,
  makeCloudRunner,
  makeLocalRunner,
  type OnDeviceAvailability,
} from "./core/firebase.ts";
import type { RoutingConfig, Verdict, VerdictSource } from "./core/types.ts";
import type { GenerativeModel } from "firebase/ai";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const msg = $<HTMLTextAreaElement>("msg");
const checkBtn = $<HTMLButtonElement>("check");
const enableBtn = $<HTMLButtonElement>("enable-device");
const deviceStatus = $("device-status");
const result = $("result");
const consentBox = $("consent");

const firebase = initFirebase();
let config: RoutingConfig = { ...DEFAULT_ROUTING_CONFIG };
let deviceModel: GenerativeModel | null = null;
let checkSeq = 0;
let current: { id: string; text: string; phase: LocalPhase } | null = null;

const SOURCE_LABEL: Record<VerdictSource, string> = { "on-device": "ON DEVICE", cloud: "CLOUD", "rules-only": "RULES ONLY" };
const VERDICT_LABEL: Record<Verdict["verdict"], string> = { scam: "Likely a scam", suspicious: "Suspicious", "looks-safe": "Looks safe" };
const WHY: Record<CloudOfferReason, string> = {
  "low-confidence": "The on-device check was not sure.",
  "on-device-unavailable": "On-device AI is not available, so only offline rules were used.",
  "on-device-error": "The on-device check failed, so only offline rules were used.",
};

async function refreshDeviceStatus(): Promise<OnDeviceAvailability> {
  const a = await detectOnDevice();
  const text: Record<OnDeviceAvailability, string> = {
    ready: "On-device AI is ready. Your message stays on this device.",
    "needs-download": "On-device AI needs a one-time download. Choose Enable to start.",
    downloading: "On-device AI is downloading…",
    unavailable: "On-device AI is not available in this browser. Offline rules still work.",
  };
  deviceStatus.textContent = text[a] + (isCloudReady(firebase) ? "" : " Cloud check is not configured.");
  enableBtn.hidden = a !== "needs-download";
  return a;
}

function render(verdict: Verdict, source: VerdictSource, note = "") {
  result.hidden = false;
  const v = $("verdict");
  v.textContent = VERDICT_LABEL[verdict.verdict];
  v.dataset.v = verdict.verdict;
  $("source").textContent = SOURCE_LABEL[source];
  $("confidence").textContent = `${source === "rules-only" ? "Rule match strength" : "Model-reported confidence"}: ${Math.round(verdict.confidence * 100)}%`;
  const list = $("reasons");
  list.replaceChildren(...verdict.reasons.map((r) => Object.assign(document.createElement("li"), { textContent: r })));
  $("tags").replaceChildren(...verdict.tags.map((t) => Object.assign(document.createElement("span"), { textContent: t })));
  $("note").textContent = note;
}

enableBtn.addEventListener("click", async () => {
  enableBtn.disabled = true;
  try {
    deviceModel = await initializeDeviceModel(firebase, config, (f) => (deviceStatus.textContent = `Downloading on-device AI… ${Math.round(f * 100)}%`));
  } catch (e) {
    deviceStatus.textContent = `Could not enable on-device AI: ${e instanceof Error ? e.message : "unknown error"}`;
  } finally {
    enableBtn.disabled = false;
    await refreshDeviceStatus();
  }
});

checkBtn.addEventListener("click", async () => {
  const text = msg.value.trim();
  if (!text) return;
  checkBtn.disabled = true;
  consentBox.hidden = true;
  const id = `check-${++checkSeq}`;
  try {
    const phase = await checkLocally(text, { runLocal: makeLocalRunner(firebase, () => deviceModel) }, config);
    current = { id, text, phase };
    const p = phase.plan;
    if (p.action === "final") {
      render(p.verdict, p.source);
    } else {
      render(p.verdict, p.source, p.detail ?? "");
      if (isCloudReady(firebase)) {
        $("consent-why").textContent = WHY[p.reason];
        consentBox.hidden = false;
      } else {
        $("note").textContent = `${WHY[p.reason]} Cloud check is not configured in this build.`;
      }
    }
  } finally {
    checkBtn.disabled = false;
  }
});

$("consent-no").addEventListener("click", () => { consentBox.hidden = true; });
$("consent-yes").addEventListener("click", async () => {
  if (!current) return;
  const { id, text, phase } = current;
  consentBox.hidden = true;
  const consent = grantCloudConsent(id); // minted only here, from the user's click
  const res = await escalateToCloud({ text, checkId: id, consent, phase, deps: { runCloud: makeCloudRunner(firebase, id) }, config });
  render(res.verdict, res.source, res.cloudError ? `Cloud check failed (${res.cloudError}). Showing the earlier result.` : "");
});

void (async () => {
  await refreshDeviceStatus();
  config = await fetchRoutingConfig(firebase);
})();
