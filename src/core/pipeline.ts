/**
 * Orchestration with dependency injection so privacy properties are testable.
 * Phase 1 (checkLocally) structurally cannot reach the cloud: it receives no cloud function.
 * Phase 2 (escalateToCloud) refuses to run without a consent token bound to this check.
 */
import { runRules, type RuleResult } from "./rules.ts";
import {
  assertCloudAllowed,
  finaliseCloud,
  planAfterLocal,
  type CloudConsent,
  type LocalOutcome,
  type LocalPlan,
} from "./routing.ts";
import type { ImageInput, RoutingConfig, Verdict, VerdictSource } from "./types.ts";

/** Max characters handed to a model. Rules scan more. */
export const MAX_MODEL_INPUT_CHARS = 4000;

export interface LocalDeps {
  runLocal(text: string, config: RoutingConfig, image?: ImageInput): Promise<LocalOutcome>;
}
export interface CloudResult {
  verdict: Verdict;
  /** Actual source reported by the SDK (a PREFER_IN_CLOUD call may fall back to on-device). */
  source: "cloud" | "on-device";
}
export interface CloudDeps {
  runCloud(text: string, config: RoutingConfig, consent: CloudConsent, image?: ImageInput): Promise<CloudResult>;
}

export interface LocalPhase {
  rules: RuleResult;
  plan: LocalPlan;
  /**
   * True when the user gave only a screenshot and no on-device model read it. The offline rules cannot see
   * pixels, so their empty "looks safe" result must NOT be shown as a verdict.
   */
  imageUnchecked: boolean;
}

export async function checkLocally(text: string, deps: LocalDeps, config: RoutingConfig, image?: ImageInput): Promise<LocalPhase> {
  const rules = runRules(text);
  let local: LocalOutcome;
  try {
    local = await deps.runLocal(text.slice(0, MAX_MODEL_INPUT_CHARS), config, image);
  } catch (err) {
    local = { status: "error", detail: err instanceof Error ? err.message : "on-device check failed" };
  }
  const plan = planAfterLocal({ rules, local, config });
  const imageUnchecked = !!image && text.trim() === "" && plan.source === "rules-only";
  return { rules, plan, imageUnchecked };
}

export interface EscalationResult {
  source: VerdictSource;
  verdict: Verdict;
  /** Set when the cloud call failed and the provisional result is returned unchanged. */
  cloudError?: string;
}

export async function escalateToCloud(args: {
  text: string;
  checkId: string;
  consent: CloudConsent | null | undefined;
  phase: LocalPhase;
  deps: CloudDeps;
  config: RoutingConfig;
  image?: ImageInput;
}): Promise<EscalationResult> {
  assertCloudAllowed(args.consent, args.checkId); // throws before any I/O
  const { phase } = args;
  try {
    const res = await args.deps.runCloud(args.text.slice(0, MAX_MODEL_INPUT_CHARS), args.config, args.consent, args.image);
    return finaliseCloud({ rules: phase.rules, provisional: phase.plan.verdict, cloud: res.verdict, actualSource: res.source });
  } catch (err) {
    return {
      source: phase.plan.source,
      verdict: phase.plan.verdict,
      cloudError: err instanceof Error ? err.message : "cloud check failed",
    };
  }
}
