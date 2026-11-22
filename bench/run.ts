/**
 * ScamShield benchmark. Run: `npm run bench`  (writes evidence/wo062-benchmark.json; --no-write to skip).
 *
 * REAL:    rules-only layer (src/core/rules.ts, the production code, deterministic) and the real routing/merge/consent
 *          code (src/core/pipeline.ts + routing.ts) -- only the model inside is replaced.
 * STUBBED: every "pipeline" scenario uses a stand-in model whose behaviour is defined HERE. Those numbers measure
 *          routing and merge logic, NOT Gemma/Gemini accuracy. They are labelled `stubbed: true`.
 * LIVE on-device results are NOT produced by this script; see bench/live/ and evidence/wo062-live-on-device.json.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { runRules } from "../src/core/rules.ts";
import { checkLocally, escalateToCloud, type CloudDeps, type LocalDeps } from "../src/core/pipeline.ts";
import { DEFAULT_ROUTING_CONFIG, grantCloudConsent, ConsentRequiredError, type LocalOutcome } from "../src/core/routing.ts";
import type { Verdict, VerdictLabel } from "../src/core/types.ts";

interface Item { id: string; category: string; label: VerdictLabel; difficulty: "clear" | "ambiguous" | "tricky-legit"; text: string }
const ds = JSON.parse(readFileSync(new URL("./dataset.json", import.meta.url), "utf8")) as { name: string; items: Item[] };
const items = ds.items;
const LABELS: VerdictLabel[] = ["scam", "suspicious", "looks-safe"];
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const ratio = (n: number, d: number) => (d === 0 ? null : r3(n / d));

// ---------- metrics ----------
interface Pred { item: Item; pred: VerdictLabel }
function metrics(preds: Pred[]) {
  const n = preds.length;
  const correct = preds.filter((p) => p.pred === p.item.label).length;
  // Binary "flagged" view: positive = message should warn the user (scam or suspicious); flagged = verdict != looks-safe.
  const pos = (l: VerdictLabel) => l !== "looks-safe";
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const { item, pred } of preds) {
    if (pos(item.label) && pos(pred)) tp++;
    else if (!pos(item.label) && pos(pred)) fp++;
    else if (!pos(item.label) && !pos(pred)) tn++;
    else fn++;
  }
  // Strict scam view: positive = ground-truth "scam"; predicted positive = verdict "scam".
  let stp = 0, sfp = 0, sfn = 0;
  for (const { item, pred } of preds) {
    if (item.label === "scam" && pred === "scam") stp++;
    else if (item.label !== "scam" && pred === "scam") sfp++;
    else if (item.label === "scam" && pred !== "scam") sfn++;
  }
  const confusion: Record<string, Record<string, number>> = {};
  for (const a of LABELS) { confusion[a] = {}; for (const b of LABELS) confusion[a]![b] = 0; }
  for (const { item, pred } of preds) confusion[item.label]![pred]!++;
  return {
    n,
    accuracy_3class: ratio(correct, n),
    flagged_view: { tp, fp, tn, fn, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), false_positive_rate: ratio(fp, fp + tn), accuracy: ratio(tp + tn, n) },
    scam_view: { tp: stp, fp: sfp, fn: sfn, precision: ratio(stp, stp + sfp), recall: ratio(stp, stp + sfn) },
    confusion_true_by_predicted: confusion,
  };
}
function perCategory(preds: Pred[]) {
  const out: Record<string, unknown> = {};
  for (const cat of [...new Set(items.map((i) => i.category))]) {
    const ps = preds.filter((p) => p.item.category === cat);
    const should = ps.filter((p) => p.item.label !== "looks-safe");
    const safe = ps.filter((p) => p.item.label === "looks-safe");
    out[cat] = {
      n: ps.length,
      accuracy_3class: ratio(ps.filter((p) => p.pred === p.item.label).length, ps.length),
      recall_flagged: should.length ? ratio(should.filter((p) => p.pred !== "looks-safe").length, should.length) : null,
      false_positive_rate: safe.length ? ratio(safe.filter((p) => p.pred !== "looks-safe").length, safe.length) : null,
      n_should_warn: should.length,
      n_safe: safe.length,
    };
  }
  return out;
}
function perDifficulty(preds: Pred[]) {
  const out: Record<string, unknown> = {};
  for (const d of ["clear", "ambiguous", "tricky-legit"]) {
    const ps = preds.filter((p) => p.item.difficulty === d);
    out[d] = { n: ps.length, accuracy_3class: ratio(ps.filter((p) => p.pred === p.item.label).length, ps.length) };
  }
  return out;
}
const mistakes = (preds: Pred[]) => preds.filter((p) => p.pred !== p.item.label).map((p) => ({ id: p.item.id, expected: p.item.label, got: p.pred }));

// ---------- 1. rules-only (REAL, deterministic) ----------
const runs = 20;
const rulePreds: Pred[] = items.map((item) => ({ item, pred: runRules(item.text).verdict }));
const second = items.map((item) => runRules(item.text).verdict);
const deterministic = second.every((v, i) => v === rulePreds[i]!.pred);
const t0 = performance.now();
for (let r = 0; r < runs; r++) for (const it of items) runRules(it.text);
const msPer = (performance.now() - t0) / (runs * items.length);
const rulesOnly = {
  stubbed: false,
  layer: "rules-only (src/core/rules.ts, production code, no network, no model)",
  deterministic_across_two_passes: deterministic,
  latency_ms_per_message_mean: r3(msPer),
  latency_note: `mean over ${runs * items.length} calls in Node ${process.version}; not a browser number`,
  ...metrics(rulePreds),
  per_category: perCategory(rulePreds),
  per_difficulty: perDifficulty(rulePreds),
  mistakes: mistakes(rulePreds),
};

// ---------- 2. pipeline with STUBBED models (real routing code) ----------
const verdictOf = (label: VerdictLabel, confidence: number): Verdict => ({ verdict: label, confidence, reasons: ["stub"], tags: [] });
type Stub = (it: Item) => LocalOutcome;
async function runScenario(name: string, description: string, stub: Stub) {
  let cloudCallsWithoutConsent = 0, cloudCallsWithConsent = 0, blockedWithoutConsent = 0;
  const cloudDeps: CloudDeps = {
    async runCloud(_t, _c, _consent) { cloudCallsWithConsent++; throw new Error("cloud not exercised in bench"); },
  };
  const finalPreds: Pred[] = []; // verdict as first shown after phase 1
  const sources: Record<string, number> = { "on-device": 0, "rules-only": 0 };
  let finalLocal = 0, offered = 0, mergeChangedVerdict = 0, mergeCausedFalsePositive = 0, mergeFixedMiss = 0;
  const reasons: Record<string, number> = {};
  for (const item of items) {
    const deps: LocalDeps = { async runLocal() { return stub(item); } };
    const phase = await checkLocally(item.text, deps, DEFAULT_ROUTING_CONFIG);
    finalPreds.push({ item, pred: phase.plan.verdict.verdict });
    sources[phase.plan.source] = (sources[phase.plan.source] ?? 0) + 1;
    if (phase.plan.action === "final") finalLocal++;
    else { offered++; reasons[phase.plan.reason] = (reasons[phase.plan.reason] ?? 0) + 1; }
    const local = stub(item);
    if (local.status === "ok" && phase.plan.verdict.verdict !== local.verdict.verdict) {
      mergeChangedVerdict++;
      if (item.label === "looks-safe" && local.verdict.verdict === "looks-safe") mergeCausedFalsePositive++;
      if (item.label !== "looks-safe" && local.verdict.verdict === "looks-safe") mergeFixedMiss++;
    }
    // Consent gate: an escalation attempt with no consent, or consent minted for a different check, must throw before any I/O.
    for (const consent of [null, grantCloudConsent("some-other-check")]) {
      try { await escalateToCloud({ text: item.text, checkId: item.id, consent, phase, deps: cloudDeps, config: DEFAULT_ROUTING_CONFIG }); cloudCallsWithoutConsent++; }
      catch (e) { if (e instanceof ConsentRequiredError) blockedWithoutConsent++; else throw e; }
    }
  }
  return {
    stubbed: true,
    scenario: name,
    description,
    caveat: "Model behaviour is defined by this script. Accuracy below reflects the stub + real rules/merge code and says NOTHING about Gemma or Gemini.",
    n: items.length,
    confidence_threshold: DEFAULT_ROUTING_CONFIG.confidenceThreshold,
    verdict_source_counts: sources,
    kept_on_device_final: finalLocal,
    cloud_offered: offered,
    cloud_offer_rate: ratio(offered, items.length),
    cloud_offer_reasons: reasons,
    rules_merge_changed_model_verdict: mergeChangedVerdict,
    rules_merge_turned_correct_safe_into_flag: mergeCausedFalsePositive,
    rules_merge_caught_model_miss: mergeFixedMiss,
    consent_gate: {
      attempts_without_valid_consent: blockedWithoutConsent + cloudCallsWithoutConsent,
      blocked_before_any_io: blockedWithoutConsent,
      cloud_function_invoked_without_consent: cloudCallsWithoutConsent,
      cloud_function_invoked_total: cloudCallsWithConsent,
    },
    first_shown_verdict_metrics: metrics(finalPreds),
    first_shown_per_category: perCategory(finalPreds),
    mistakes: mistakes(finalPreds),
  };
}
const CONF_BY_DIFFICULTY = { clear: 0.95, ambiguous: 0.55, "tricky-legit": 0.9 } as const;
const scenarios = [
  await runScenario(
    "model-unavailable",
    "On-device model reports 'unavailable' for every message (e.g. browser without the Prompt API). Real fallback path: rules-only verdict shown, cloud only OFFERED.",
    () => ({ status: "unavailable", detail: "stub: no LanguageModel" }),
  ),
  await runScenario(
    "oracle-model",
    `Stub model returns the ground-truth label; confidence = ${JSON.stringify(CONF_BY_DIFFICULTY)} by difficulty. Upper bound for routing: shows how often the REAL rules/merge/threshold code would still escalate or alter a correct model.`,
    (it) => ({ status: "ok", verdict: verdictOf(it.label, CONF_BY_DIFFICULTY[it.difficulty]) }),
  ),
  await runScenario(
    "always-safe-overconfident-model",
    "Adversarial stub: always says looks-safe at confidence 0.95. Shows what the rules layer can still catch (rules raise severity and cap confidence, forcing a cloud OFFER).",
    () => ({ status: "ok", verdict: verdictOf("looks-safe", 0.95) }),
  ),
  await runScenario(
    "model-error",
    "Stub on-device model throws/returns garbage for every message. Real code path: rules-only verdict shown, cloud only OFFERED.",
    () => ({ status: "error", detail: "stub: unusable output" }),
  ),
];

// ---------- 3. live on-device results (REAL, produced separately) ----------
const livePath = new URL("../evidence/wo062-live-on-device.json", import.meta.url);
let live: unknown = { status: "not-run-by-this-script" };
if (existsSync(livePath)) live = { source_file: "evidence/wo062-live-on-device.json", ...JSON.parse(readFileSync(livePath, "utf8")) };

const dist: Record<string, number> = {};
for (const it of items) dist[`${it.label}`] = (dist[`${it.label}`] ?? 0) + 1;
const report = {
  work_order: "WO-062",
  generated_at: new Date().toISOString(),
  environment: { node: process.version, platform: process.platform },
  dataset: {
    name: ds.name,
    n: items.length,
    by_label: dist,
    by_category: Object.fromEntries([...new Set(items.map((i) => i.category))].map((c) => [c, items.filter((i) => i.category === c).length])),
    by_difficulty: Object.fromEntries(["clear", "ambiguous", "tricky-legit"].map((d) => [d, items.filter((i) => i.difficulty === d).length])),
    labelling: "Synthetic messages, labelled by the author before running the rules; no inter-annotator agreement measured.",
  },
  metric_definitions: {
    accuracy_3class: "predicted label == ground-truth label over {scam, suspicious, looks-safe}",
    flagged_view: "positive = ground truth scam or suspicious; predicted positive = verdict is scam or suspicious. precision=tp/(tp+fp), recall=tp/(tp+fn), false_positive_rate=fp/(fp+tn)",
    scam_view: "positive = ground truth scam; predicted positive = verdict scam",
  },
  rules_only: rulesOnly,
  pipeline_stubbed: scenarios,
  live_on_device: live,
};
if (!process.argv.includes("--no-write")) writeFileSync(new URL("../evidence/wo062-benchmark.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");

// ---------- console summary ----------
const f = rulesOnly.flagged_view;
console.log(`ScamShield bench: ${items.length} messages (${JSON.stringify(dist)})`);
console.log(`\nRULES-ONLY (real, deterministic=${deterministic}, ${rulesOnly.latency_ms_per_message_mean} ms/msg in Node)`);
console.log(`  3-class accuracy ${rulesOnly.accuracy_3class}  | flagged: precision ${f.precision} recall ${f.recall} FPR ${f.false_positive_rate}`);
console.log(`  scam-only: precision ${rulesOnly.scam_view.precision} recall ${rulesOnly.scam_view.recall}`);
console.log(`  misclassified (${rulesOnly.mistakes.length}): ${rulesOnly.mistakes.map((m) => `${m.id}:${m.expected}->${m.got}`).join(" ")}`);
console.log("\nPIPELINE (STUBBED models; real routing code)");
for (const s of scenarios) {
  console.log(`  [${s.scenario}] on-device-final ${s.kept_on_device_final}/${s.n}, cloud offered ${s.cloud_offer_rate}, first-shown acc ${s.first_shown_verdict_metrics.accuracy_3class}, merge changed ${s.rules_merge_changed_model_verdict} (new FP ${s.rules_merge_turned_correct_safe_into_flag}, caught miss ${s.rules_merge_caught_model_miss}), cloud called w/o consent: ${s.consent_gate.cloud_function_invoked_without_consent}`);
}
console.log(`\nLIVE on-device: ${(live as { status?: string }).status ?? "see json"}`);
