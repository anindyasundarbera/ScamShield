import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/source-serif-4/600.css";
import "./style.css";
import { checkLocally, escalateToCloud, MAX_MODEL_INPUT_CHARS, type LocalPhase } from "./core/pipeline.ts";
import { DEFAULT_ROUTING_CONFIG, grantCloudConsent, type CloudOfferReason } from "./core/routing.ts";
import { ruleSpans } from "./core/rules.ts";
import {
  detectOnDevice,
  fetchRoutingConfig,
  initFirebase,
  initializeDeviceModel,
  isCloudReady,
  makeCloudRunner,
  makeLocalRunner,
} from "./core/firebase.ts";
import { SAMPLES } from "./core/samples.ts";
import { WAIT_CHOICES_MS, withProgressNotice } from "./core/wait.ts";
import type { ImageInput, RoutingConfig, Verdict, VerdictLabel, VerdictSource } from "./core/types.ts";
import type { GenerativeModel } from "firebase/ai";
import {
  DEVICE_WORDS,
  FINISH_LINE,
  NOT_SENT,
  STILL_CHECKING,
  SOURCE_BADGE,
  VERDICT_HEADLINE,
  VERDICT_SUBLINE,
  buildFamilySummary,
  describeCloudPayload,
  nextSteps,
  sureness,
  whyLine,
  type DeviceState,
} from "./ui/copy.ts";
import { CLOUD_SENT_KEY, COUNTER_KEY, incrementCount, readCount, safeLocalStorage, writeCount } from "./ui/counter.ts";
import { readImageInput } from "./ui/image.ts";
import { readWaitMs, saveWaitMs, waitLabel } from "./ui/wait-setting.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const msg = $<HTMLTextAreaElement>("msg");
const primary = $<HTMLButtonElement>("primary");
const backBtn = $<HTMLButtonElement>("back");
const moreBtn = $<HTMLButtonElement>("more");
const menu = $("menu");
const panel = $("panel");
const store = safeLocalStorage();
const phone = matchMedia("(max-width: 899px)");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

const firebase = initFirebase();
let config: RoutingConfig = { ...DEFAULT_ROUTING_CONFIG };
let deviceModel: GenerativeModel | null = null;
let deviceState: DeviceState = "checking";
let downloadPct: number | null = null;
let image: ImageInput | null = null;
let checkSeq = 0;
let waitMs = readWaitMs(store);
let checking = false;

type View = "message" | "answer" | "review" | "advanced" | "guide";
let view: View = "message";
let returnTo: View = "message";

interface Current {
  id: string;
  text: string;
  image: ImageInput | null;
  phase: LocalPhase;
  shown: { verdict: Verdict; source: VerdictSource };
  settled: boolean;
  /** A second opinion is offered for this check and the cloud check is set up. */
  offer: { reason: CloudOfferReason; detail?: string } | null;
}
let current: Current | null = null;

const ICONS: Record<VerdictLabel | "unchecked", string> = {
  scam: '<svg viewBox="0 0 24 24"><path d="M12 5v9" stroke="var(--card)" stroke-width="3.5" stroke-linecap="round"/><circle cx="12" cy="19" r="2.2" fill="var(--card)"/></svg>',
  suspicious: '<svg viewBox="0 0 24 24"><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 1-1 1.7" stroke="var(--card)" stroke-width="3" stroke-linecap="round" fill="none"/><circle cx="12" cy="19" r="2.2" fill="var(--card)"/></svg>',
  "looks-safe": '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7" stroke="var(--card)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  unchecked: '<svg viewBox="0 0 24 24"><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 1-1 1.7" stroke="var(--card)" stroke-width="3" stroke-linecap="round" fill="none"/><circle cx="12" cy="19" r="2.2" fill="var(--card)"/></svg>',
};

// ---------- One polite live region for outcomes ----------

function announce(text: string) {
  const el = $("announce");
  el.textContent = "";
  window.setTimeout(() => { el.textContent = text; }, 30);
}

// ---------- Notices: one board, one place, Undo for a few seconds ----------

type Tone = "plain" | "amber" | "error";
interface Notice {
  id: string;
  tone: Tone;
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
  undo?: () => void;
  /** Transient notices leave by themselves. */
  ttlMs?: number;
  progress?: number | null;
}
const notices = new Map<string, Notice>();
const noticeTimers = new Map<string, number>();

function putNotice(n: Notice) {
  notices.delete(n.id); // newest goes first
  notices.set(n.id, n);
  window.clearTimeout(noticeTimers.get(n.id));
  if (n.ttlMs) noticeTimers.set(n.id, window.setTimeout(() => dropNotice(n.id), n.ttlMs));
  renderNotices();
}
function dropNotice(id: string) {
  if (!notices.delete(id)) return;
  window.clearTimeout(noticeTimers.get(id));
  renderNotices();
}
function renderNotices() {
  const list = $("notices");
  const items = [...notices.values()].reverse();
  list.replaceChildren(...items.map((n) => {
    const el = document.createElement("div");
    el.className = "notice";
    el.dataset.tone = n.tone;
    const t = document.createElement("p");
    t.className = "n-title";
    t.textContent = n.title;
    el.append(t);
    if (n.undo) {
      const u = document.createElement("button");
      u.type = "button";
      u.className = "undo";
      u.textContent = "Undo";
      u.addEventListener("click", () => { dropNotice(n.id); n.undo!(); });
      t.append(u);
    }
    if (n.body) {
      const b = document.createElement("p");
      b.textContent = n.body;
      el.append(b);
    }
    if (n.progress !== undefined) {
      const p = document.createElement("progress");
      p.max = 100;
      if (n.progress !== null) p.value = n.progress;
      p.setAttribute("aria-label", "Download progress");
      el.append(p);
    }
    if (n.action) {
      const row = document.createElement("div");
      row.className = "n-actions";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn";
      b.textContent = n.action.label;
      b.addEventListener("click", n.action.run);
      row.append(b);
      el.append(row);
    }
    return el;
  }));
  const count = notices.size;
  $("status-count").textContent = count ? `· ${count}` : "";
  $("status-chip").setAttribute("aria-label", `${$("status-text").textContent}. ${count ? `${count} notice${count > 1 ? "s" : ""}.` : "No notices."} Show notices.`);
}

// ---------- Private tally (this browser only) ----------

function showCount() {
  const local = readCount(store, COUNTER_KEY);
  const cloud = readCount(store, CLOUD_SENT_KEY);
  $("tally-local").textContent = String(local);
  $("tally-cloud").textContent = String(cloud);
  $("adv-tally").textContent = `${local} checked on this device, ${cloud} sent to the cloud. Kept only in this browser.`;
}
/** A check is "settled" once it finished without anything being sent to the cloud. Counted once per check. */
function settleCurrent() {
  if (!current || current.settled) return;
  current.settled = true;
  incrementCount(store, COUNTER_KEY);
  showCount();
}

// ---------- Online / offline ----------

function showNetwork() {
  if (navigator.onLine) dropNotice("offline");
  else putNotice({ id: "offline", tone: "plain", title: "You're offline", body: "Checks still work on this device." });
  renderChrome();
}
window.addEventListener("online", showNetwork);
window.addEventListener("offline", showNetwork);

// ---------- Theme: Daylight, Dusk, or match the device ----------

const THEME_KEY = "scamshield.theme";
type ThemeChoice = "system" | "light" | "dark";
function applyTheme(t: ThemeChoice) {
  if (t === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  $<HTMLInputElement>(`theme-${t}`).checked = true;
}
function initTheme() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* ignore */ }
  applyTheme(saved === "light" || saved === "dark" ? saved : "system");
}
for (const t of ["system", "light", "dark"] as const) {
  $(`theme-${t}`).addEventListener("change", () => {
    applyTheme(t);
    try { localStorage.setItem(THEME_KEY, t); } catch { /* ignore */ }
    announce(t === "system" ? "Theme matches your device." : t === "light" ? "Daylight theme." : "Dusk theme.");
  });
}

// ---------- Private AI on this device: one wording table everywhere ----------

function renderDevice() {
  const w = DEVICE_WORDS[deviceState];
  const chip = $("status-chip");
  chip.dataset.tone = w.tone;
  $("status-text").textContent = deviceState === "downloading" && downloadPct !== null ? `${w.chip} ${downloadPct}%` : w.chip;
  $("adv-device").textContent = w.body;
  if (deviceState === "ready" || deviceState === "checking") {
    dropNotice("device");
  } else {
    putNotice({
      id: "device",
      tone: "amber",
      title: w.title,
      body: w.body,
      action: deviceState === "needs-download" ? { label: "Turn on private checking", run: () => void startDownload() } : undefined,
      progress: deviceState === "downloading" ? downloadPct : undefined,
    });
  }
  renderNotices();
}

async function refreshDeviceStatus() {
  deviceState = await detectOnDevice(); // bounded by ON_DEVICE_AVAILABILITY_TIMEOUT_MS; a hung Prompt API gives "no-response"
  renderDevice();
}

async function startDownload() {
  deviceState = "downloading";
  downloadPct = null;
  renderDevice();
  announce("Starting the download. Please keep this page open.");
  try {
    deviceModel = await initializeDeviceModel(firebase, config, (f) => {
      downloadPct = Math.round(Math.min(1, Math.max(0, f)) * 100);
      renderDevice();
    });
    downloadPct = null;
    await refreshDeviceStatus();
    if ((deviceState as DeviceState) === "ready") {
      putNotice({ id: "device-done", tone: "plain", title: "Private AI is on", body: "Your messages now stay on this device.", ttlMs: 8000 });
      announce("Private AI is on.");
    }
  } catch (e) {
    downloadPct = null;
    await refreshDeviceStatus();
    putNotice({ id: "device-error", tone: "error", title: "Could not turn on private AI", body: e instanceof Error ? e.message : "Something went wrong. You can try again.", ttlMs: 12000 });
  }
}
$("adv-recheck").addEventListener("click", async () => {
  deviceState = "checking";
  renderDevice();
  await refreshDeviceStatus();
  announce(DEVICE_WORDS[deviceState].title);
});

// ---------- Views, stepper and the floating buttons ----------

function flowSteps(): View[] {
  const steps: View[] = ["message", "answer"];
  if (current?.offer) steps.push("review");
  return steps;
}

function go(next: View, opts: { focus?: boolean } = {}) {
  if ((next === "advanced" || next === "guide") && view !== "advanced" && view !== "guide") returnTo = view;
  view = next;
  for (const el of document.querySelectorAll<HTMLElement>(".view")) el.hidden = el.dataset.view !== next;
  closeMenu();
  closeSheet();
  renderChrome();
  if (next === "review") fillReview();
  if (opts.focus !== false) {
    const target = next === "message" ? $("h-message")
      : next === "answer" ? (checking ? null : $("verdict"))
      : next === "review" ? $("review-h")
      : next === "advanced" ? $("adv-h") : $("guide-h");
    target?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: "auto" });
  }
}

function renderChrome() {
  const steps = flowSteps();
  const inFlow = steps.includes(view);
  const idx = steps.indexOf(view);
  // Stepper: current filled, done ticked and clickable, future quiet.
  for (const li of document.querySelectorAll<HTMLLIElement>("#stepper li")) {
    const s = li.dataset.step as View;
    const i = steps.indexOf(s);
    li.hidden = i === -1;
    const state = !inFlow ? "future" : i === idx ? "current" : i < idx ? "done" : "future";
    li.dataset.state = state;
    const b = li.querySelector("button")!;
    const reachable = state === "done" || (!inFlow && s === "message") || (!inFlow && s === "answer" && !!current);
    b.disabled = false;
    b.setAttribute("aria-disabled", String(!reachable && state !== "current"));
    if (state === "current") b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
  }
  $("stepper").hidden = !inFlow;
  const place = $("place-title");
  place.hidden = inFlow;
  place.textContent = view === "advanced" ? "Advanced settings" : view === "guide" ? "Guide" : "";
  $("step-compact").textContent = inFlow ? `Step ${idx + 1} of ${steps.length}` : place.textContent;
  $("progress-line").style.width = inFlow ? `${((idx + 1) / steps.length) * 100}%` : "100%";

  // Side panel actions follow the step.
  $("acts-message").hidden = view !== "message" && view !== "advanced" && view !== "guide";
  $("acts-answer").hidden = !(view === "answer" || view === "review");
  $("act-another").hidden = view === "review";

  // The strip at the bottom of the panel: drop box, or the loaded item as a chip with ✕.
  $("drop").hidden = !!image;
  $("img-chip").hidden = !image;
  const showText = (view === "answer" || view === "review") && !!current?.text;
  $("text-chip").hidden = !showText;
  if (showText) $("text-chip-name").textContent = `Message, ${current!.text.length} characters`;

  // Back, ⋯ and the one primary button, same spot on every step.
  backBtn.hidden = view === "message";
  backBtn.textContent = view === "review" ? "Back, keep it on my device" : "Back";
  primary.hidden = view === "advanced" || view === "guide";
  let label = "Check this message";
  let why = "";
  if (view === "answer") {
    label = "Check another message";
    if (checking) why = "Still checking. One moment.";
  } else if (view === "review") {
    label = "Send for this one check";
    if (!isCloudReady(firebase)) why = "The cloud check is not set up in this copy, so nothing can be sent.";
    else if (!navigator.onLine) why = "You're offline, so nothing can be sent right now.";
  } else if (view === "message" && checking) {
    why = "Still checking the last message. One moment.";
  }
  primary.textContent = label;
  primary.setAttribute("aria-disabled", String(!!why));
  primary.dataset.why = why;
  const whyEl = $("primary-why");
  if (!why) whyEl.hidden = true;
}

function explainDisabled() {
  const whyEl = $("primary-why");
  whyEl.textContent = primary.dataset.why ?? "";
  whyEl.hidden = false;
  announce(whyEl.textContent);
}

primary.addEventListener("click", () => {
  if (primary.getAttribute("aria-disabled") === "true") return explainDisabled();
  if (view === "message") void runCheck();
  else if (view === "answer") { startOver(); }
  else if (view === "review") void sendToCloud();
});
backBtn.addEventListener("click", () => {
  if (view === "answer") go("message");
  else if (view === "review") { go("answer"); announce("Kept on your device. Nothing was sent."); }
  else if (view === "advanced" || view === "guide") go(returnTo === "advanced" || returnTo === "guide" ? "message" : returnTo);
});
for (const b of document.querySelectorAll<HTMLButtonElement>("#stepper button")) {
  b.addEventListener("click", () => {
    if (b.getAttribute("aria-disabled") === "true") return;
    const to = b.dataset.go as View;
    if (to === view) return;
    if (to === "answer" && !current && !checking) return;
    go(to);
  });
}

// ---------- ⋯ menu ----------

function closeMenu() {
  if (menu.hidden) return;
  menu.hidden = true;
  moreBtn.setAttribute("aria-expanded", "false");
}
moreBtn.addEventListener("click", () => {
  const open = menu.hidden;
  menu.hidden = !open;
  moreBtn.setAttribute("aria-expanded", String(open));
  if (open) menu.querySelector<HTMLInputElement>("input:checked")?.focus();
});
document.addEventListener("click", (e) => {
  if (!menu.hidden && e.target instanceof Node && !menu.contains(e.target) && !moreBtn.contains(e.target)) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!menu.hidden) { closeMenu(); moreBtn.focus(); }
  else if (panel.classList.contains("open")) { closeSheet(); $("status-chip").focus(); }
});
$("menu-advanced").addEventListener("click", () => go("advanced"));
$("menu-guide").addEventListener("click", () => go("guide"));
$("guide-btn").addEventListener("click", () => go("guide"));

// ---------- Phone: the side panel becomes a sheet ----------

function openSheet() {
  panel.classList.add("open");
  $("dim").hidden = false;
  $("sheet-close").focus();
}
function closeSheet() {
  if (!panel.classList.contains("open")) return;
  panel.classList.remove("open");
  $("dim").hidden = true;
}
$("status-chip").addEventListener("click", () => {
  if (phone.matches) { if (panel.classList.contains("open")) closeSheet(); else openSheet(); }
  else $("notices-h").scrollIntoView({ block: "nearest" });
});
$("sheet-close").addEventListener("click", () => { closeSheet(); $("status-chip").focus(); });
$("dim").addEventListener("click", closeSheet);

// ---------- Input: text, screenshot, examples ----------

function showMsgHint(text: string) {
  const el = $("msg-hint");
  el.textContent = text;
  el.hidden = !text;
}
msg.addEventListener("input", () => showMsgHint(""));

function setImage(img: ImageInput | null) {
  image = img;
  $("preview").hidden = !img;
  if (img) {
    const src = `data:${img.mimeType};base64,${img.data}`;
    $<HTMLImageElement>("preview-img").src = src;
    $<HTMLImageElement>("chip-img").src = src;
    $("chip-name").textContent = img.name ?? "Screenshot";
  } else {
    $<HTMLImageElement>("preview-img").removeAttribute("src");
    $<HTMLImageElement>("chip-img").removeAttribute("src");
    $<HTMLInputElement>("file").value = "";
  }
  renderChrome();
}
async function takeFile(f: File | undefined | null) {
  if (!f) return;
  const r = await readImageInput(f);
  if (!r.ok) {
    putNotice({ id: "image", tone: "amber", title: "That picture could not be added", body: r.message, ttlMs: 12000 });
    announce(r.message);
    return;
  }
  dropNotice("image");
  setImage(r.image);
  showMsgHint("");
  if (view !== "message") go("message", { focus: false });
  announce("Screenshot added.");
}
$("file").addEventListener("change", (e) => void takeFile((e.target as HTMLInputElement).files?.[0]));
$("remove-img").addEventListener("click", () => {
  const prev = image;
  setImage(null);
  putNotice({ id: "img-removed", tone: "plain", title: "Screenshot removed.", ttlMs: 6000, undo: () => setImage(prev) });
  announce("Screenshot removed.");
});

let dragDepth = 0;
window.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; document.body.classList.add("dragging"); });
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
window.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("dragging");
  void takeFile((e as DragEvent).dataTransfer?.files?.[0]);
});
document.addEventListener("paste", (e) => {
  const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
  if (f) { e.preventDefault(); void takeFile(f); }
});

async function pasteFromClipboard() {
  if (view !== "message") go("message", { focus: false });
  closeSheet();
  try {
    const t = await navigator.clipboard.readText();
    if (t.trim()) {
      msg.value = t;
      showMsgHint("");
      msg.focus();
      announce("Message pasted.");
      return;
    }
  } catch { /* clipboard reading not allowed: fall back to the keyboard */ }
  msg.focus();
  announce("Press Control V, or Command V on a Mac, to paste.");
}
$("act-paste").addEventListener("click", () => void pasteFromClipboard());
$("pa-paste").addEventListener("click", () => void pasteFromClipboard());

const sampleList = $("samples");
for (const s of SAMPLES) {
  const li = document.createElement("li");
  const b = document.createElement("button");
  b.type = "button";
  b.innerHTML = '<span class="t"></span><span class="kind"></span>';
  (b.querySelector(".t") as HTMLElement).textContent = s.title;
  (b.querySelector(".kind") as HTMLElement).textContent = `${s.kind}. Made up, tap to check it.`;
  b.addEventListener("click", () => {
    msg.value = s.text;
    setImage(null);
    toggleExamples(false);
    void runCheck();
  });
  li.append(b);
  sampleList.append(li);
}
function toggleExamples(force?: boolean) {
  const ex = $("examples");
  const open = force ?? ex.hidden;
  if (open && view !== "message") go("message", { focus: false });
  ex.hidden = !open;
  for (const id of ["act-example", "pa-example"]) $(id).setAttribute("aria-expanded", String(open));
  closeSheet();
  if (open) sampleList.querySelector("button")?.focus();
}
$("act-example").addEventListener("click", () => toggleExamples());
$("pa-example").addEventListener("click", () => toggleExamples());

/** Start over without asking. Undo stays on the notice board for a few seconds. */
function startOver() {
  settleCurrent();
  const snap = { text: msg.value, image, current };
  current = null;
  msg.value = "";
  setImage(null);
  showMsgHint("");
  $("share").hidden = true;
  go("message");
  if (snap.text.trim() || snap.image) {
    putNotice({
      id: "cleared",
      tone: "plain",
      title: "Message cleared.",
      ttlMs: 7000,
      undo: () => {
        msg.value = snap.text;
        setImage(snap.image);
        current = snap.current;
        if (current) { renderAnswer(); go("answer"); } else { go("message"); }
        announce("Message brought back.");
      },
    });
    announce("Message cleared. You can undo this on the notice board.");
  }
}
$("act-clear").addEventListener("click", startOver);
$("act-another").addEventListener("click", startOver);
$("remove-text").addEventListener("click", startOver);
$("act-edit").addEventListener("click", () => { go("message", { focus: false }); msg.focus(); });

// ---------- The answer ----------

function setList(el: HTMLElement, items: string[]) {
  el.replaceChildren(...items.map((t) => Object.assign(document.createElement("li"), { textContent: t.charAt(0).toUpperCase() + t.slice(1) })));
}

/** The message with warning signs marked, numbered to match the reasons they come from. */
function renderMarked(text: string, phase: LocalPhase | null, reasons: string[]) {
  const box = $("marked");
  box.replaceChildren();
  let numbered = false;
  if (!text) { $("marks-hint").hidden = true; return; }
  const spans = phase ? ruleSpans(text, phase.rules) : [];
  const norm = (s: string) => s.trim().toLowerCase();
  const reasonIndex = (tag: string) => {
    const hit = phase?.rules.hits.find((h) => h.tag === tag);
    return hit ? reasons.findIndex((r) => norm(r) === norm(hit.reason)) : -1;
  };
  let at = 0;
  for (const s of spans) {
    if (s.start > at) box.append(text.slice(at, s.start));
    const m = document.createElement("mark");
    m.textContent = text.slice(s.start, s.end);
    const i = reasonIndex(s.tag);
    if (i >= 0) {
      numbered = true;
      const sup = document.createElement("sup");
      sup.textContent = String(i + 1);
      m.append(sup);
      m.setAttribute("aria-label", `${text.slice(s.start, s.end)}, warning sign ${i + 1}`);
    }
    box.append(m);
    at = s.end;
  }
  if (at < text.length) box.append(text.slice(at));
  $("marks-hint").hidden = !numbered;
}

const STEPS_SHOWN = 3;
function renderSteps(steps: string[]) {
  const list = $("next");
  setList(list, steps);
  const more = $<HTMLButtonElement>("more-steps");
  const extra = steps.length - STEPS_SHOWN;
  more.hidden = extra <= 0;
  more.setAttribute("aria-expanded", "false");
  more.textContent = `${extra} more step${extra === 1 ? "" : "s"}`;
  [...list.children].forEach((li, i) => { (li as HTMLElement).hidden = i >= STEPS_SHOWN; });
}
$("more-steps").addEventListener("click", () => {
  const more = $("more-steps");
  const open = more.getAttribute("aria-expanded") !== "true";
  const list = $("next");
  [...list.children].forEach((li, i) => { (li as HTMLElement).hidden = !open && i >= STEPS_SHOWN; });
  more.setAttribute("aria-expanded", String(open));
  const extra = list.children.length - STEPS_SHOWN;
  more.textContent = open ? "Show fewer steps" : `${extra} more step${extra === 1 ? "" : "s"}`;
  if (open) (list.children[STEPS_SHOWN] as HTMLElement | undefined)?.setAttribute("tabindex", "-1");
  if (open) (list.children[STEPS_SHOWN] as HTMLElement | undefined)?.focus();
});

function renderAnswer() {
  if (!current) return;
  const { verdict, source } = current.shown;
  const unchecked = current.phase.imageUnchecked && source === "rules-only";
  $("checking").hidden = true;
  $("still-checking").textContent = "";
  $("verdict-box").hidden = false;
  const head = $("verdict-head");
  head.dataset.v = unchecked ? "unchecked" : verdict.verdict;
  $("verdict-icon").innerHTML = ICONS[unchecked ? "unchecked" : verdict.verdict];
  $("verdict").textContent = unchecked ? "We could not read your screenshot" : VERDICT_HEADLINE[verdict.verdict];
  $("subline").textContent = unchecked
    ? `Nothing has been checked yet, so this is not a verdict. Paste the message as text${current.offer ? ", or ask for a second opinion with your permission" : " and check again"}.`
    : VERDICT_SUBLINE[verdict.verdict];

  $("source-row").hidden = unchecked;
  $("source").textContent = SOURCE_BADGE[source].label;
  $("sureness").textContent = unchecked ? "" : sureness(verdict.confidence, source);

  // Why the answer came from where it did, in the same words as the status chip and notice.
  const whyEl = $("why-line");
  const reason = current.phase.plan.action === "offer-cloud" ? current.phase.plan.reason : null;
  if (reason && source !== "cloud") {
    const detail = current.phase.plan.action === "offer-cloud" ? current.phase.plan.detail : undefined;
    whyEl.textContent = whyLine(reason, deviceState) + (detail && (reason === "on-device-error" || reason === "on-device-timeout") ? ` (${detail})` : "");
    if (reason === "on-device-timeout") {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "link-btn";
      b.textContent = "Open Advanced settings";
      b.addEventListener("click", () => go("advanced"));
      whyEl.append(" ", b);
    }
    whyEl.hidden = false;
  } else {
    whyEl.hidden = true;
  }

  $("why-h").hidden = $("reasons").hidden = unchecked;
  setList($("reasons"), verdict.reasons);
  renderMarked(current.text, source === "cloud" ? null : current.phase, verdict.reasons.map((r) => r.charAt(0).toUpperCase() + r.slice(1)));
  const img = $<HTMLImageElement>("answer-img");
  img.hidden = !current.image;
  if (current.image) img.src = `data:${current.image.mimeType};base64,${current.image.data}`;

  // A quiet second-opinion line, only when it is offered AND can actually be used.
  const offer = $("offer");
  offer.hidden = !current.offer || source === "cloud";
  if (current.offer) $("offer-why").textContent = `${whyLine(current.offer.reason, deviceState)} You can ask Google's cloud AI for a second opinion. You will see exactly what is sent first.`;

  $("next-h").textContent = unchecked ? "Meanwhile" : "What to do next";
  renderSteps(unchecked
    ? ["Do not click links or call numbers in the message until you have checked it.", "Type or paste the message text, then check again."]
    : nextSteps(verdict.verdict, verdict.tags));

  const fin = $("finish");
  fin.hidden = unchecked;
  $("finish-text").textContent = FINISH_LINE[source];
  $("share-inline").hidden = unchecked;
  $("act-share").hidden = unchecked;
  if (!unchecked) refreshShare();
  $("toggle-marks").hidden = !current.text;
  setMarksCollapsed(true);
}

function setMarksCollapsed(c: boolean) {
  $("toggle-marks").setAttribute("aria-expanded", String(!c));
  $("toggle-marks").textContent = c ? "Show my message with marks" : "Hide my message";
  (document.querySelector(".col-msg") as HTMLElement).dataset.collapsed = String(c);
}
$("toggle-marks").addEventListener("click", () => setMarksCollapsed($("toggle-marks").getAttribute("aria-expanded") === "true"));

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
function openShare() {
  if (!current) return;
  if (view !== "answer") go("answer", { focus: false });
  closeSheet();
  $("share").hidden = false;
  refreshShare();
  $("share-h").focus();
  $("share").scrollIntoView({ block: "start", behavior: reduceMotion.matches ? "auto" : "smooth" });
}
$("act-share").addEventListener("click", openShare);
$("share-inline").addEventListener("click", openShare);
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

// ---------- Second opinion: review on its own step, then send ----------

function fillReview() {
  if (!current) return;
  $("review-why").textContent = current.offer ? `${whyLine(current.offer.reason, deviceState)} The answer you already have stays as it is.` : "";
  const p = describeCloudPayload(current.text, current.image ?? undefined);
  const showSent = $<HTMLInputElement>("show-sent").checked;
  $("payload-h").textContent = showSent ? "Exactly what would be sent" : "Your original message";
  $("payload-text").textContent = showSent ? (p.textSent || "(no text: only the screenshot)") : (current.text || "(no text: only the screenshot)");
  const img = $<HTMLImageElement>("payload-img");
  img.hidden = !current.image;
  if (current.image) img.src = `data:${current.image.mimeType};base64,${current.image.data}`;
  const tr = $("payload-trunc");
  tr.hidden = !p.truncated || !showSent;
  tr.textContent = `Only the first ${MAX_MODEL_INPUT_CHARS} characters are sent.`;
  $("payload-list").replaceChildren(...p.items.map((i) => Object.assign(document.createElement("li"), { textContent: `${i.label}: ${i.detail}` })));
  setList($("not-sent"), NOT_SENT);
}
$("show-sent").addEventListener("change", fillReview);
$("show-original").addEventListener("change", fillReview);
$("offer-open").addEventListener("click", () => go("review"));

async function sendToCloud() {
  if (!current) return;
  const cur = current;
  const consent = grantCloudConsent(cur.id); // minted only here, from the person's click
  checking = true;
  go("answer", { focus: false });
  $("verdict-box").hidden = true;
  $("checking").hidden = false;
  announce("Asking Google's cloud AI for a second opinion…");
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
    cur.settled = true; // a cloud call was attempted: this check is not counted as kept on the device
    incrementCount(store, CLOUD_SENT_KEY);
    showCount();
    cur.offer = null;
    if (res.cloudError) {
      putNotice({ id: "cloud-error", tone: "error", title: "The second opinion did not work", body: `${res.cloudError}. Your earlier answer is still shown.`, ttlMs: 15000 });
      announce("The second opinion did not work. Your earlier answer is still shown.");
    } else {
      cur.shown = { verdict: res.verdict, source: res.source };
    }
  } catch (e) {
    putNotice({ id: "cloud-error", tone: "error", title: "The second opinion did not work", body: "Your earlier answer is still shown.", ttlMs: 15000 });
    console.error(e);
  } finally {
    checking = false;
  }
  if (cur !== current) return;
  renderAnswer();
  renderChrome();
  $("verdict").focus({ preventScroll: true });
  announce(`${$("verdict").textContent}. ${SOURCE_BADGE[cur.shown.source].label}.`);
}

// ---------- Run a check ----------

async function runCheck() {
  const text = msg.value.trim();
  if (!text && !image) {
    showMsgHint("Paste a message or add a screenshot first.");
    msg.focus();
    announce("Paste a message or add a screenshot first.");
    return;
  }
  settleCurrent(); // the previous check finished locally if it was never escalated
  const id = `check-${++checkSeq}`;
  const img = image;
  checking = true;
  current = null;
  $("share").hidden = true;
  $<HTMLInputElement>("share-msg").checked = false;
  go("answer", { focus: false });
  // The message appears at once; the answer lands beside it, where the eye already is.
  renderMarked(text, null, []);
  $("toggle-marks").hidden = true;
  (document.querySelector(".col-msg") as HTMLElement).dataset.collapsed = "true";
  const ai = $<HTMLImageElement>("answer-img");
  ai.hidden = !img;
  if (img) ai.src = `data:${img.mimeType};base64,${img.data}`;
  $("verdict-box").hidden = true;
  $("checking").hidden = false;
  $("checking").setAttribute("tabindex", "-1");
  $("checking").focus({ preventScroll: true });
  announce("Checking on this device…");
  try {
    const phase = await withProgressNotice(
      checkLocally(text, { runLocal: makeLocalRunner(firebase, () => deviceModel, () => waitMs) }, config, img ?? undefined),
      () => { $("still-checking").textContent = STILL_CHECKING; },
    );
    const p = phase.plan;
    const offer = p.action === "offer-cloud" && isCloudReady(firebase) ? { reason: p.reason, detail: p.detail } : null;
    current = { id, text, image: img, phase, shown: { verdict: p.verdict, source: p.source }, settled: false, offer };
    checking = false;
    renderAnswer();
    renderChrome();
    if (p.action === "final") settleCurrent(); // answered on device: nothing needed the cloud
    $("verdict").focus({ preventScroll: true });
    const v = $("verdict").textContent;
    announce(phase.imageUnchecked && p.source === "rules-only" ? "Result: could not read the screenshot." : `${v}. ${SOURCE_BADGE[p.source].label}.`);
  } finally {
    checking = false;
    $("still-checking").textContent = "";
    renderChrome();
  }
}

// ---------- Advanced: how long to wait for the on-device check ----------

const waitSeg = $("wait-seg");
function showWait() {
  // A stored value that is valid but not one of the usual choices (e.g. 20 s) is listed too, not silently replaced.
  const values = [...new Set([...WAIT_CHOICES_MS, waitMs])].sort((a, b) => a - b);
  waitSeg.replaceChildren(...values.map((v) => {
    const l = document.createElement("label");
    const r = Object.assign(document.createElement("input"), { type: "radio", name: "wait", value: String(v), checked: v === waitMs });
    r.addEventListener("change", () => setWait(v, true));
    l.append(r, ` ${Math.round(v / 1000)} s`);
    l.title = waitLabel(v);
    return l;
  }));
}
function setWait(v: number, withUndo: boolean) {
  const prev = waitMs;
  waitMs = saveWaitMs(store, v);
  showWait();
  if (withUndo && prev !== waitMs) {
    putNotice({ id: "wait-saved", tone: "plain", title: "Saved.", body: `The on-device check now waits up to ${waitLabel(waitMs)}.`, ttlMs: 7000, undo: () => setWait(prev, false) });
    announce(`Saved. Waits up to ${waitLabel(waitMs)}.`);
  }
}
showWait();

$("adv-reset").addEventListener("click", () => {
  const prev = { local: readCount(store, COUNTER_KEY), cloud: readCount(store, CLOUD_SENT_KEY) };
  writeCount(store, COUNTER_KEY, 0);
  writeCount(store, CLOUD_SENT_KEY, 0);
  showCount();
  putNotice({
    id: "tally-reset", tone: "plain", title: "Tally reset.", ttlMs: 7000,
    undo: () => { writeCount(store, COUNTER_KEY, prev.local); writeCount(store, CLOUD_SENT_KEY, prev.cloud); showCount(); },
  });
  announce("Tally reset. You can undo this on the notice board.");
});

function renderAbout() {
  $("adv-cloud").textContent = isCloudReady(firebase)
    ? "Set up. It is only ever offered, and used only if you say yes for that one message."
    : "Not set up in this copy. Answers come from this device and the built-in rules.";
  $("adv-about").textContent = `Sureness needed before skipping the second-opinion offer: ${config.confidenceThreshold}. Prompt version ${config.promptVersion}. Built for #BuildHybridAI 2026 with Firebase AI Logic.`;
}

// ---------- Start ----------

initTheme();
showCount();
showNetwork();
renderAbout();
renderDevice();
go("message", { focus: false });
void (async () => {
  await refreshDeviceStatus();
  config = await fetchRoutingConfig(firebase);
  renderAbout();
})();
