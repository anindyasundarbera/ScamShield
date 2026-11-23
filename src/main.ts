import "./style.css";
import { checkLocally, escalateToCloud, MAX_MODEL_INPUT_CHARS, type LocalPhase } from "./core/pipeline.ts";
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
import { SAMPLES } from "./core/samples.ts";
import { WAIT_CHOICES_MS, withProgressNotice } from "./core/wait.ts";
import type { ImageInput, RoutingConfig, Verdict, VerdictLabel, VerdictSource } from "./core/types.ts";
import type { GenerativeModel } from "firebase/ai";
import {
  DEVICE_STATUS,
  DEVICE_STATUS_CHECKING,
  NOT_SENT,
  STILL_CHECKING,
  SOURCE_BADGE,
  VERDICT_HEADLINE,
  VERDICT_SUBLINE,
  WHY_OFFER,
  buildFamilySummary,
  describeCloudPayload,
  nextSteps,
  sureness,
} from "./ui/copy.ts";
import { incrementCount, readCount, safeLocalStorage } from "./ui/counter.ts";
import { readImageInput } from "./ui/image.ts";
import { readWaitMs, saveWaitMs, waitLabel } from "./ui/wait-setting.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const msg = $<HTMLTextAreaElement>("msg");
const checkBtn = $<HTMLButtonElement>("check");
const enableBtn = $<HTMLButtonElement>("enable-device");
const store = safeLocalStorage();

const firebase = initFirebase();
let config: RoutingConfig = { ...DEFAULT_ROUTING_CONFIG };
let deviceModel: GenerativeModel | null = null;
let image: ImageInput | null = null;
let checkSeq = 0;
let waitMs = readWaitMs(store);

interface Current {
  id: string;
  text: string;
  image: ImageInput | null;
  phase: LocalPhase;
  shown: { verdict: Verdict; source: VerdictSource };
  settled: boolean;
}
let current: Current | null = null;

const ICONS: Record<VerdictLabel | "unchecked", string> = {
  scam: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" stroke="var(--card)" stroke-width="3.5" stroke-linecap="round" fill="none"/></svg>',
  suspicious: '<svg viewBox="0 0 24 24"><path d="M12 5v9" stroke="var(--card)" stroke-width="3.5" stroke-linecap="round"/><circle cx="12" cy="19" r="2.2" fill="var(--card)"/></svg>',
  "looks-safe": '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7" stroke="var(--card)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  unchecked: '<svg viewBox="0 0 24 24"><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 1-1 1.7" stroke="var(--card)" stroke-width="3" stroke-linecap="round" fill="none"/><circle cx="12" cy="19" r="2.2" fill="var(--card)"/></svg>',
};

// ---------- Counter ----------

function showCount() {
  const n = readCount(store);
  $("avoided").textContent = String(n);
  $("avoided-label").textContent = n === 1 ? "cloud check avoided" : "cloud checks avoided";
}
/** A check is "settled" once it finished without anything being sent to the cloud. Counted once per check. */
function settleCurrent() {
  if (!current || current.settled) return;
  current.settled = true;
  incrementCount(store);
  showCount();
}

// ---------- Online / offline ----------

function showNetwork() {
  const online = navigator.onLine;
  $("net-pill").dataset.online = String(online);
  $("net-text").textContent = online ? "Online" : "Offline. Checks still work on this device.";
  updateCloudButtons();
}
window.addEventListener("online", showNetwork);
window.addEventListener("offline", showNetwork);

// ---------- Theme ----------

const THEME_KEY = "scamshield.theme";
function applyTheme(t: "light" | "dark") {
  document.documentElement.dataset.theme = t;
  const btn = $("theme");
  btn.setAttribute("aria-pressed", String(t === "dark"));
  btn.textContent = t === "dark" ? "Light mode" : "Dark mode";
}
function initTheme() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  const dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(dark ? "dark" : "light");
}
$("theme").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch { /* ignore */ }
});

// ---------- On-device status and first-run download ----------

async function refreshDeviceStatus(): Promise<OnDeviceAvailability> {
  const a = await detectOnDevice(); // bounded by ON_DEVICE_AVAILABILITY_TIMEOUT_MS; a hung Prompt API gives "no-response"
  $("device-status").textContent = DEVICE_STATUS[a] + (isCloudReady(firebase) ? "" : " The optional cloud check is not set up in this copy.");
  $("download").hidden = a !== "needs-download";
  return a;
}

enableBtn.addEventListener("click", async () => {
  enableBtn.disabled = true;
  const wrap = $("progress-wrap");
  const bar = $<HTMLProgressElement>("progress");
  const label = $("progress-text");
  wrap.hidden = false;
  bar.removeAttribute("value"); // indeterminate until the first progress event
  label.textContent = "Starting the download…";
  try {
    deviceModel = await initializeDeviceModel(firebase, config, (f) => {
      const pct = Math.round(Math.min(1, Math.max(0, f)) * 100);
      bar.value = pct;
      label.textContent = `Downloading… ${pct}%. Please keep this page open.`;
    });
    label.textContent = "Done.";
  } catch (e) {
    label.textContent = `Could not turn it on: ${e instanceof Error ? e.message : "unknown error"}`;
  } finally {
    enableBtn.disabled = false;
    const a = await refreshDeviceStatus();
    if (a === "ready") wrap.hidden = true;
  }
});

// ---------- Input: text, screenshot, samples ----------

function showImageError(m: string) {
  const el = $("image-error");
  el.textContent = m;
  el.hidden = !m;
}
function setImage(img: ImageInput | null) {
  image = img;
  $("preview").hidden = !img;
  if (img) {
    $<HTMLImageElement>("preview-img").src = `data:${img.mimeType};base64,${img.data}`;
    $("preview-name").textContent = img.name ?? "screenshot";
  } else {
    $<HTMLImageElement>("preview-img").removeAttribute("src");
    $<HTMLInputElement>("file").value = "";
  }
}
async function takeFile(f: File | undefined | null) {
  if (!f) return;
  const r = await readImageInput(f);
  if (!r.ok) return showImageError(r.message);
  showImageError("");
  setImage(r.image);
}
$("file").addEventListener("change", (e) => void takeFile((e.target as HTMLInputElement).files?.[0]));
$("remove-img").addEventListener("click", () => { setImage(null); msg.focus(); });

const drop = $("drop");
for (const t of ["dragenter", "dragover"]) {
  window.addEventListener(t, (e) => { e.preventDefault(); if (e.target instanceof Node && drop.contains(e.target)) drop.classList.add("over"); });
}
window.addEventListener("dragleave", () => drop.classList.remove("over"));
window.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  void takeFile((e as DragEvent).dataTransfer?.files?.[0]);
});
document.addEventListener("paste", (e) => {
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
  if (f) { e.preventDefault(); void takeFile(f); }
});

const sampleList = $("samples");
for (const s of SAMPLES) {
  const li = document.createElement("li");
  const b = document.createElement("button");
  b.type = "button";
  b.innerHTML = '<span class="t"></span><span class="kind"></span>';
  (b.querySelector(".t") as HTMLElement).textContent = s.title;
  (b.querySelector(".kind") as HTMLElement).textContent = `${s.kind}. Tap to check it.`;
  b.addEventListener("click", () => {
    msg.value = s.text;
    setImage(null);
    showImageError("");
    void runCheck();
  });
  li.append(b);
  sampleList.append(li);
}

$("clear").addEventListener("click", () => {
  settleCurrent();
  current = null;
  msg.value = "";
  setImage(null);
  showImageError("");
  $("result").hidden = true;
  msg.focus();
});

// ---------- Rendering ----------

function setList(id: string, items: string[]) {
  $(id).replaceChildren(...items.map((t) => Object.assign(document.createElement("li"), { textContent: t.charAt(0).toUpperCase() + t.slice(1) })));
}

function renderVerdict(verdict: Verdict, source: VerdictSource, opts: { unchecked?: boolean } = {}) {
  $("checking").hidden = true;
  $("verdict-box").hidden = false;
  const head = $("verdict-head");
  const unchecked = !!opts.unchecked;
  head.dataset.v = unchecked ? "unchecked" : verdict.verdict;
  $("verdict-icon").innerHTML = ICONS[unchecked ? "unchecked" : verdict.verdict];
  $("verdict").textContent = unchecked ? "We could not read your screenshot" : VERDICT_HEADLINE[verdict.verdict];
  $("subline").textContent = unchecked
    ? "Nothing has been checked yet, so this is not a verdict. Paste the message as text, or ask for a cloud check with your permission."
    : VERDICT_SUBLINE[verdict.verdict];
  const badge = $("source");
  badge.parentElement!.hidden = unchecked;
  badge.textContent = SOURCE_BADGE[source].label;
  badge.dataset.s = source;
  $("source-detail").textContent = SOURCE_BADGE[source].detail;
  $("sureness").textContent = unchecked ? "" : sureness(verdict.confidence, source) + ". Guidance only, never a guarantee.";
  $("why-h").hidden = $("reasons").hidden = unchecked;
  setList("reasons", verdict.reasons);
  $("next-h").textContent = unchecked ? "Meanwhile" : "What to do next";
  setList("next", unchecked
    ? ["Do not click links or call numbers in the message until you have checked it.", "Type or paste the message text above, then check again."]
    : nextSteps(verdict.verdict, verdict.tags));
  $("share").hidden = unchecked;
  if (!unchecked) refreshShare();
  $("announce").textContent = unchecked
    ? "Result: could not read the screenshot."
    : `Result: ${VERDICT_HEADLINE[verdict.verdict]}. ${SOURCE_BADGE[source].label.toLowerCase()}.`;
}

function refreshShare() {
  if (!current) return;
  $<HTMLTextAreaElement>("share-text").value = buildFamilySummary({
    verdict: current.shown.verdict,
    source: current.shown.source,
    includeMessage: $<HTMLInputElement>("share-msg").checked,
    messageText: current.text,
    hasImage: !!current.image,
  });
  $("copy-status").textContent = "";
}
$("share-msg").addEventListener("change", refreshShare);
$("copy").addEventListener("click", async () => {
  const ta = $<HTMLTextAreaElement>("share-text");
  try {
    await navigator.clipboard.writeText(ta.value);
    $("copy-status").textContent = "Copied. You can paste it into a message.";
  } catch {
    ta.focus();
    ta.select();
    $("copy-status").textContent = "Selected. Press Ctrl+C (or Cmd+C) to copy.";
  }
});

// ---------- Cloud offer and consent ----------

function updateCloudButtons() {
  const yes = $<HTMLButtonElement>("consent-yes");
  const note = $("consent-note");
  const cloudOk = isCloudReady(firebase);
  const online = navigator.onLine;
  yes.disabled = !cloudOk || !online;
  note.hidden = cloudOk && online;
  note.textContent = !cloudOk
    ? "The cloud check is not set up in this copy of ScamShield, so nothing can be sent."
    : !online ? "You are offline, so nothing can be sent right now." : "";
}

function showOffer(reason: CloudOfferReason, detail?: string) {
  $("offer").hidden = false;
  $("offer-why").textContent = WHY_OFFER[reason] + (detail && (reason === "on-device-error" || reason === "on-device-timeout") ? ` (${detail})` : "");
  $("offer-note").textContent = isCloudReady(firebase) ? "" : "Note: the cloud check is not set up in this copy, so it cannot be used here.";
}

const dialog = $<HTMLDialogElement>("consent");
$("offer-open").addEventListener("click", () => {
  if (!current) return;
  const p = describeCloudPayload(current.text, current.image ?? undefined);
  $("payload-list").replaceChildren(...p.items.map((i) => {
    const li = document.createElement("li");
    li.innerHTML = "<strong></strong> <span></span>";
    (li.querySelector("strong") as HTMLElement).textContent = i.label + ":";
    (li.querySelector("span") as HTMLElement).textContent = i.detail;
    return li;
  }));
  $("payload-text").textContent = p.textSent || "(no text: only the screenshot)";
  const img = $<HTMLImageElement>("payload-img");
  img.hidden = !current.image;
  if (current.image) img.src = `data:${current.image.mimeType};base64,${current.image.data}`;
  const tr = $("payload-trunc");
  tr.hidden = !p.truncated;
  tr.textContent = `Only the first ${MAX_MODEL_INPUT_CHARS} characters are sent.`;
  setList("not-sent", NOT_SENT);
  updateCloudButtons();
  dialog.showModal();
});
$("consent-no").addEventListener("click", () => dialog.close());
$("offer-no").addEventListener("click", () => {
  $("offer").hidden = true;
  if (current && !current.phase.imageUnchecked) settleCurrent();
});

$("consent-yes").addEventListener("click", async () => {
  if (!current) return;
  const cur = current;
  dialog.close();
  $("offer").hidden = true;
  const consent = grantCloudConsent(cur.id); // minted only here, from the user's click
  $("checking").hidden = false;
  try {
    const res = await escalateToCloud({
      text: cur.text,
      image: cur.image ?? undefined,
      checkId: cur.id,
      consent,
      phase: cur.phase,
      deps: { runCloud: makeCloudRunner(firebase, cur.id) },
      config,
    });
    if (cur !== current) return;
    cur.settled = true; // a cloud call was attempted: this check is not "avoided"
    if (res.cloudError) {
      renderVerdict(cur.shown.verdict, cur.shown.source, { unchecked: cur.phase.imageUnchecked });
      $("offer-note").textContent = "";
      $("announce").textContent = `Cloud check did not work: ${res.cloudError}`;
      const err = document.createElement("li");
      err.textContent = `The cloud check did not work (${res.cloudError}). Showing the earlier result.`;
      $("next").prepend(err);
    } else {
      cur.shown = { verdict: res.verdict, source: res.source };
      renderVerdict(res.verdict, res.source);
    }
  } catch (e) {
    $("checking").hidden = true;
    $("announce").textContent = "Could not run the cloud check.";
    console.error(e);
  }
});

// ---------- Run a check ----------

async function runCheck() {
  const text = msg.value.trim();
  if (!text && !image) {
    msg.focus();
    $("announce").textContent = "Please paste a message or add a screenshot first.";
    return;
  }
  settleCurrent(); // the previous check finished locally if it was never escalated
  checkBtn.disabled = true;
  $("offer").hidden = true;
  $("verdict-box").hidden = true;
  $("result").hidden = false;
  $("checking").hidden = false;
  $("result").focus();
  const id = `check-${++checkSeq}`;
  const img = image;
  try {
    const phase = await withProgressNotice(
      checkLocally(text, { runLocal: makeLocalRunner(firebase, () => deviceModel, () => waitMs) }, config, img ?? undefined),
      () => { $("still-checking").textContent = STILL_CHECKING; },
    );
    const p = phase.plan;
    current = { id, text, image: img, phase, shown: { verdict: p.verdict, source: p.source }, settled: false };
    $<HTMLInputElement>("share-msg").checked = false;
    renderVerdict(p.verdict, p.source, { unchecked: phase.imageUnchecked });
    if (p.action === "final") {
      settleCurrent(); // answered on device: nothing needed the cloud
    } else {
      showOffer(p.reason, p.detail);
    }
    $("result").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  } finally {
    $("still-checking").textContent = "";
    checkBtn.disabled = false;
  }
}
checkBtn.addEventListener("click", () => void runCheck());

// ---------- Settings: how long to wait for the on-device check ----------

const waitSelect = $<HTMLSelectElement>("wait-select");
function showWait() {
  // A stored value that is valid but not one of the usual choices (e.g. 20 s) is listed too, not silently replaced.
  const values = [...new Set([...WAIT_CHOICES_MS, waitMs])].sort((a, b) => a - b);
  waitSelect.replaceChildren(...values.map((v) => new Option(waitLabel(v), String(v))));
  waitSelect.value = String(waitMs);
}
waitSelect.addEventListener("change", () => {
  waitMs = saveWaitMs(store, waitSelect.value);
  showWait();
});
showWait();

// ---------- Start ----------

initTheme();
showNetwork();
showCount();
$("device-status").textContent = DEVICE_STATUS_CHECKING;
void (async () => {
  await refreshDeviceStatus();
  config = await fetchRoutingConfig(firebase);
})();
