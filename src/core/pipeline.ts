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
import type { RoutingConfig, Verdict, VerdictSource } from "./types.ts";

/** Max characters handed to a model. Rules scan more. */
export const MAX_MODEL_INPUT_CHARS = 4000;

export interface LocalDeps {
  runLocal(text: string, config: RoutingConfig): Promise<LocalOutcome>;
}
export interface CloudResult {
  verdict: Verdict;
  /** Actual source reported by the SDK (a PREFER_IN_CLOUD call may fall back to on-device). */
  source: "cloud" | "on-device";
}
export interface CloudDeps {
  runCloud(text: string, config: RoutingConfig, consent: CloudConsent): Promise<CloudResult>;
}

export interface LocalPhase {
  rules: RuleResult;
  plan: LocalPlan;
}

export async function checkLocally(text: string, deps: LocalDeps, config: RoutingConfig): Promise<LocalPhase> {
  const rules = runRules(text);
  let local: LocalOutcome;
  try {
    local = await deps.runLocal(text.slice(0, MAX_MODEL_INPUT_CHARS), config);
  } catch (err) {
    local = { status: "error", detail: err instanceof Error ? err.message : "on-device check failed" };
  }
  return { rules, plan: planAfterLocal({ rules, local, config }) };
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
}): Promise<EscalationResult> {
  assertCloudAllowed(args.consent, args.checkId); // throws before any I/O
  const { phase } = args;
  try {
    const res = await args.deps.runCloud(args.text.slice(0, MAX_MODEL_INPUT_CHARS), args.config, args.consent);
    return finaliseCloud({ rules: phase.rules, provisional: phase.plan.verdict, cloud: res.verdict, actualSource: res.source });
  } catch (err) {
    return {
      source: phase.plan.source,
      verdict: phase.plan.verdict,
      cloudError: err instanceof Error ? err.message : "cloud check failed",
    };
  }
}
