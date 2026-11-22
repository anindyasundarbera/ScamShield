# ScamShield benchmark (WO-062)

Reproduce: `npm run bench` (rules + stubbed routing, deterministic, writes `evidence/wo062-benchmark.json`).
Live browser run: `npm run build && python3 bench/live/run_live.py` (needs local Chrome with the on-device model; writes `evidence/wo062-live-on-device.json`, which `npm run bench` merges into the main report).

Dataset: `bench/dataset.json`, 72 synthetic messages (26 scam, 16 suspicious, 30 looks-safe) over 11 categories (delivery, bank, job, romance, tech-support, government, family-emergency, prize, investment, utilities, plain-legit), including 22 deliberately tricky legitimate ones (real-looking bank alerts, OTP messages that warn "do not share", genuine delivery notices). All names, phone numbers (555-01xx) and links are invented. Labels were written by one author before the rules were run and were not tuned afterwards.

## What is REAL and what is STUBBED

| Result | Status |
|---|---|
| Rules-only layer (`src/core/rules.ts`) metrics | **Real**, deterministic, production code |
| Same rules inside the built app in Chrome (all 72) | **Real**; identical verdicts to the Node run |
| Live on-device model in Chrome 158, all 72, through the real UI | **Real** (Chrome's built-in Prompt API model via Firebase AI Logic `ONLY_ON_DEVICE`) |
| Offline re-check of 12 messages, network disabled | **Real** |
| Pipeline routing scenarios (escalation rate, merge effects, consent gate) | **Stubbed model**, real routing/merge/consent code. Say nothing about model accuracy |
| Consented cloud (Gemini) | **Not measured.** The cloud button was never clicked; no cloud accuracy is claimed |

## Rules-only (real, offline)
- 3-class accuracy **0.597** (43/72). Flagged view (scam or suspicious counts as a warning): precision **1.00**, recall **0.595**, false-positive rate **0.0** (0/30 safe messages flagged).
- Scam-only: precision 1.00, recall 0.462.
- Misses are mostly "suspicious" and no-keyword scams (no links/payment words), e.g. romance, job-offer-by-chat, "new number" messages, and cheque-overpayment scams. The rules are conservative by design: they do not cry wolf, but miss roughly 40% of warnings and are a safety net, not the verdict engine.
- Mean latency 0.007 ms per message in Node; ~33 ms median click-to-verdict in the browser UI.

## Live on-device model (real)
Chrome 158.0.8127.36, Linux, headful, real UI, one message per check.
- 3-class accuracy **0.931** (67/72). Flagged: precision **0.976**, recall **0.976**, false-positive rate **0.033** (1/30: `bank-08`, a genuine one-time-passcode message with a "do not share" warning, shown as suspicious).
- Other errors are boundary cases: three "suspicious" messages called "scam" (`job-04`, `gov-05`, `prz-03`) and one "suspicious" called safe (`fam-03`, a bare "new number" message).
- Latency click-to-verdict: median **3.06 s**, p90 3.53 s, max 7.5 s (first call includes session creation). Includes the app's pipeline and rendering, so it is a user-experienced number, not raw model speed.
- Escalation: **19/72 (26.4%)** of checks were below the 0.8 confidence threshold, so the app only *offered* a cloud check; **73.6% were answered fully on device**. All 72 verdicts had source "on-device".
- Per category accuracy is in the JSON; categories have 3-12 items, so per-category figures are anecdotal.

## Offline and zero-egress checks (real, browser)
Captured with Playwright request events plus CDP `Network.requestWillBeSent` on the page:
- On-device phase (72 checks): 3 requests total, all to `localhost` (the page and its assets), **0 external**.
- Offline phase (12 checks with the browser set offline): on-device verdicts still returned, 0 new requests, 0 failed requests, UI shows "Offline. Checks still work on this device."
- Rules-only phase (Prompt API removed, 72 checks plus 5 offline): all verdicts labelled "RULES ONLY", 0 external requests, a cloud *offer* is shown for every message (cloud button never clicked).

## Stubbed routing scenarios (not model accuracy)
Real `checkLocally`/`planAfterLocal`/`escalateToCloud` with a stand-in model; threshold 0.8.
- Model unavailable or erroring: 100% of messages get the rules verdict and a cloud offer; 0 cloud calls.
- "Oracle" model (returns the truth; confidence 0.95/0.55/0.90 for clear/ambiguous/tricky): 38.9% offered. The 100% accuracy here is circular by construction and is not a result.
- Adversarial "always safe, 0.95 confident" model: the rules layer overrides 25 of 42 warning messages and caps confidence, so those are offered to the cloud instead of shown as safe. Output accuracy equals rules-only accuracy (0.597); the merge introduced 0 new false positives.
- Consent gate: 144 escalation attempts per scenario (2 per message) with no consent or a consent for another check were blocked before any I/O; cloud function invoked without valid consent: **0**.

## Limitations
- 72 hand-written messages, one labeller, English only, no inter-annotator agreement. Confidence intervals are wide (e.g. 5 errors in 72). Real-world scams are messier; treat numbers as a regression benchmark, not field accuracy. "Suspicious" vs "scam" boundaries are subjective.
- Live numbers come from one machine/browser version; the model is Chrome's installed on-device component (the sibling clauseguard notes identify it as Gemma, which this run did not independently verify). Model output has sampling variance; each message was run once.
- Confidence thresholding is not calibrated; the 26.4% escalation rate depends on the model's self-reported confidence.
- Image/screenshot input was not benchmarked.
- Network check scope is page-level traffic of an unconfigured build (no Firebase project, so no Remote Config fetch). It does not observe Chrome's own browser-process traffic. A configured build fetches Remote Config on load (no message content), which was not tested here.
- Cloud (Gemini) accuracy and latency were not measured (no credentials, no consent clicked).
- Found while testing: `detectOnDevice()` had no timeout. With Chrome's Prompt API feature flags disabled, `LanguageModel.availability()` never resolves, so the app hung. The rules-only phase above therefore removes the API entirely to emulate browsers without it. Fixed after this benchmark: availability is now bounded by `ON_DEVICE_AVAILABILITY_TIMEOUT_MS` (5 s) in `src/core/firebase.ts` and falls back to rules-only with a "did not respond" status (unit tests in `src/core/__tests__/on-device-timeout.test.ts`). The live run was not repeated after the fix.
