# ScamShield

**Paste a suspicious text, email or screenshot and get a clear answer first: _Likely a scam_, _Suspicious_ or _Looks safe_, why, and what to do next. Chrome's on-device AI gives that verdict privately, through Firebase AI Logic. The cloud is used only when the device model is unsure, and only after you have seen exactly what would be sent and said yes for that one message.**

Built for **#BuildHybridAI 2026** (Web / Chrome track) with **Firebase AI Logic hybrid inference**. Licence: [Apache-2.0](./LICENSE).

- Hosted demo URL: **not deployed yet** (`TODO` owner)
- Demo video: `TODO` owner (script: [docs/demo-script.md](docs/demo-script.md))
- Devpost text: [docs/devpost-text.md](docs/devpost-text.md)
- Benchmark write-up: [docs/benchmark.md](docs/benchmark.md), raw results in [evidence/](evidence/)

| Home | Verdict | Review before any cloud call | Phone, offline |
|---|---|---|---|
| ![Home screen](demo/01-desktop-home.png) | ![Likely a scam verdict beside the made-up bank message, warning signs marked, "Checked with built-in rules" (captured without the on-device model)](demo/02-desktop-verdict-scam.png) | ![Second-opinion review step showing exactly what would be sent (placeholder config, nothing sent)](demo/03-desktop-second-opinion-review.png) | ![375px phone layout, offline, Looks safe verdict](demo/06-mobile-375-offline-looks-safe.png) |

---

## 1. Problem and audience

Scam texts and emails ("your parcel is held", "your bank account is locked", "Grandma, I'm in trouble, send gift cards") are aimed at people who are least likely to have a technical person nearby when the message arrives. Older adults are the main audience, together with the family members they would otherwise phone and ask "is this real?".

Two things make the usual answer ("ask an AI chatbot") a poor fit:

1. **The message itself is private.** It can contain names, account fragments, phone numbers and one-time codes. Sending every message to a cloud model to ask about it is a privacy cost paid on every check, including the many that are harmless.
2. **The person needs an answer, not a conversation.** A long chat reply is hard to act on under pressure. ScamShield is **verdict-first**: one large headline, a source badge that says where the answer came from, short reasons, and concrete next steps ("Do not click any link", "Call the real organisation on a number you look up yourself").

## 2. How it works

1. **Offline rules run on every message** ([`src/core/rules.ts`](src/core/rules.ts)): urgent payment, pressure, gift cards, crypto, impersonation, suspicious links (look-alike characters, bare IP addresses, shorteners, a brand name on the wrong domain) and requests for one-time codes. No network.
2. **The on-device model gives the verdict.** Chrome's built-in Prompt API model, driven through Firebase AI Logic in `ONLY_ON_DEVICE` mode, returns a JSON verdict (label, self-reported confidence, reasons, red-flag tags) constrained by a response schema.
3. **Rules can raise the severity but never lower it.** If rules and model disagree, confidence is capped at 0.5 so the result is not treated as final ([`mergeVerdicts`](src/core/routing.ts#L85)).
4. **Confident answers are final and stay on the device.** At or above the confidence threshold (0.8 by default, tunable through Remote Config only within 0.5-0.99) nothing else happens.
5. **Low confidence, or no on-device model: the app only *offers* a cloud check.** The verdict already shown stays on screen, labelled "Checked on this device" or "Checked with built-in rules". "See what a second opinion would send" opens a review step (no pop-up) with the exact text (and screenshot, if any) that would leave the device, an Original / What would be sent toggle, and a list of what is *not* sent. Only "Send for this one check" mints a consent token, bound to that single check. The offer is shown only when the cloud check is set up in that build.
6. **The cloud answer is labelled by what actually ran.** The badge comes from the SDK's `response.inferenceSource`, so a `PREFER_IN_CLOUD` call that fell back to the device is shown as on-device, not cloud.

Around the verdict: paste, drag-and-drop or paste-a-screenshot input (JPEG/PNG up to 6 MB), six built-in made-up examples, an offline notice, a "Tell someone you trust" note that leaves the message out unless you tick a box, a private tally ("checked on this device" / "sent to the cloud") kept only in `localStorage`, and the rule matches marked in the message, numbered to match the reasons.

**Calm design.** People open ScamShield while worried, so the interface is built to lower stress: a warm Daylight theme and a Dusk dark theme (switch in the ⋯ menu, follows the system by default), a fixed top bar and side panel that never move, the answer shown beside the message, exactly one filled button per screen, non-blocking notices with Undo, technical settings on one Advanced page, and self-hosted fonts (Source Serif 4, Atkinson Hyperlegible) so no font request leaves the page. It works from 320 px wide, with the side panel as a sheet on phones.

**How long it waits for the on-device model.** By default a check waits up to **15 seconds** for the on-device verdict; the live benchmark's click-to-verdict times were 4.1 s median, 5.6 s p90 and 11.1 s at most ([`evidence/wo062-live-on-device.json`](evidence/wo062-live-on-device.json)), so 15 s clears the slowest measured check with room to spare. Under **⋯ → Advanced settings**, "Wait for the on-device check" offers 10, 15, 30 or 60 seconds (saved only in this browser's `localStorage`; any stored value is clamped to 5-120 s, and unreadable values fall back to 15 s). After 6 seconds without a verdict the result area calmly says "Still checking on this device…" (an `aria-live="polite"` region). If the wait runs out, the check shows the rules-only verdict, says the on-device check took too long, and offers the optional cloud check, exactly as when the model is unavailable.

If the screenshot is the only input and no on-device model could read it, the app says "We could not read your screenshot" instead of showing the rules' empty result as "Looks safe" (the rules cannot see pixels).

## 3. Where Firebase AI Logic hybrid inference is used (runtime code paths)

All Firebase code is in one file, [`src/core/firebase.ts`](src/core/firebase.ts). It imports `getAI`, `getGenerativeModel`, `GoogleAIBackend`, `InferenceMode`, `InferenceSource` and `Schema` from `firebase/ai` (Firebase JS SDK 13.4.0), plus `firebase/app-check` and `firebase/remote-config`. The UI ([`src/main.ts`](src/main.ts)) calls these functions on every check.

| Runtime step | Firebase AI Logic call | Code | Called from |
|---|---|---|---|
| Init, in order | `initializeApp` → `initializeAppCheck` → `getAI(app, { backend: new GoogleAIBackend() })` | [`initFirebase`](src/core/firebase.ts#L97), `getAI` at [L126](src/core/firebase.ts#L126) | page load, [`main.ts`](src/main.ts) |
| Is the on-device model there? | `LanguageModel.availability()` with a **5 s timeout** (`ON_DEVICE_AVAILABILITY_TIMEOUT_MS`) | [`detectOnDevice`](src/core/firebase.ts#L195) | page load and before every check |
| Verdict on the device (every check) | `getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: { createOptions, promptOptions: { responseConstraint } } }, { baseUrl: <unroutable> })` then `generateContent`, bounded by the user's wait setting (default **15 s**, `ON_DEVICE_GENERATION_TIMEOUT_MS` in [`src/core/wait.ts`](src/core/wait.ts), clamped to 5-120 s) | [`createLocalModel`](src/core/firebase.ts#L218), [`makeLocalRunner`](src/core/firebase.ts#L247) | [`checkLocally`](src/core/pipeline.ts#L42) via [`main.ts` L382](src/main.ts#L382) |
| Screenshot on the device | same, with `expectedInputs: [text, image]` and an `inlineData` part | [`buildContent`](src/core/firebase.ts), `createLocalModel(..., withImage)` | same |
| First-run model download | `model.initializeDeviceModel(onProgress)` | [`initializeDeviceModel`](src/core/firebase.ts#L236) | "Download and turn on private checking" button ([`main.ts` L131](src/main.ts#L131)), a user gesture as Chrome requires |
| Consented cloud second opinion | `getGenerativeModel(ai, { mode: InferenceMode.PREFER_IN_CLOUD, inCloudParams: { model: "gemini-3.5-flash-lite", responseSchema, ... }, onDeviceParams })` | [`createConsentedModel`](src/core/firebase.ts#L282) (throws without a consent token for this check, and without App Check) | [`escalateToCloud`](src/core/pipeline.ts#L62) from the consent button ([`main.ts` L330](src/main.ts#L330)) |
| Which model really answered | `response.inferenceSource` → "Checked on this device" / "Checked by Google's cloud AI, as you asked" label | [`mapInferenceSource`](src/core/firebase.ts#L242), [`makeCloudRunner`](src/core/firebase.ts#L299) | result card |
| Remote tuning | Remote Config `scamshield_confidence_threshold`, `scamshield_prompt_version` | [`fetchRoutingConfig`](src/core/firebase.ts#L139), clamped by [`sanitizeRoutingConfig`](src/core/routing.ts#L30) | page load (configured builds only) |
| App Check | `ReCaptchaEnterpriseProvider` in production; debug token honoured on `localhost` only | [`initFirebase`](src/core/firebase.ts#L97) | before `getAI` |

Design choices:

- **The first call is never `PREFER_ON_DEVICE`.** That mode can fall back to the cloud silently, which would send a message nobody agreed to send. The local phase uses `ONLY_ON_DEVICE`, and its model object is created with an unroutable `baseUrl` as defence in depth.
- **The cloud call uses `PREFER_IN_CLOUD`**, so if the network call fails after consent, the SDK can still answer on the device, and the badge says so.
- **Without any Firebase config the app still runs.** A placeholder app lets `getAI` drive the on-device model; the cloud check is shown as "not set up in this copy" and its button is disabled. All benchmark runs used such an unconfigured build.

## 4. Architecture

```mermaid
flowchart LR
  subgraph Tab["Your Chrome tab: everything in this box stays on the device"]
    IN["Message text or screenshot"] --> R["Offline rules<br/>rules.ts"]
    IN --> AV{"LanguageModel.availability()<br/>5 s timeout"}
    AV -- available --> OD["Firebase AI Logic<br/>ONLY_ON_DEVICE<br/>Chrome built-in model"]
    AV -- "unavailable / no response" --> RO["Rules-only verdict"]
    OD -- "answer within the wait<br/>(default 15 s)" --> M["Merge: rules can raise,<br/>never lower, severity"]
    OD -- "no answer in time" --> RO
    R --> M
    R --> RO
    M -- "confidence >= threshold" --> V["Verdict: checked<br/>on this device"]
    M -- "low confidence" --> OFF["Verdict card + cloud OFFER"]
    RO --> OFF2["Verdict: built-in rules + cloud OFFER"]
    OFF --> C{"Review step:<br/>exact payload shown"}
    OFF2 --> C
    C -- "No (default)" --> STAY["Nothing sent<br/>counter +1, local only"]
  end
  C -. "Yes, for this one check<br/>consent token + App Check" .-> CL["Firebase AI Logic<br/>PREFER_IN_CLOUD<br/>Gemini"]
  CL -. "verdict + inferenceSource" .-> V2["Verdict: cloud AI,<br/>as you asked"]
  RC["Remote Config<br/>threshold, prompt version"] -. "page load, no message content" .-> Tab
```

Source map:

```
src/core/types.ts      shared types
src/core/rules.ts      offline rule pre-check
src/core/routing.ts    pure routing policy, verdict parsing/merging, consent tokens, Remote Config sanitising
src/core/pipeline.ts   two-phase orchestration: checkLocally (no cloud function exists here), escalateToCloud (consent-gated)
src/core/prompts.ts    versioned system prompt
src/core/firebase.ts   Firebase AI Logic / App Check / Remote Config wiring, Prompt API availability with timeout
src/core/samples.ts    six made-up example messages
src/ui/copy.ts         all user-facing wording, next steps, family note, consent payload description
src/ui/counter.ts      localStorage-only private tally (checked here / sent to the cloud)
src/ui/image.ts        screenshot validation and encoding
src/core/wait.ts       on-device wait: 15 s default, 5-120 s clamp, "still checking" notice
src/ui/wait-setting.ts the wait setting in localStorage
src/main.ts            UI wiring
bench/                 72-message dataset, `npm run bench`, live Chrome runner (bench/live/)
```

## 5. Privacy and consent guarantees, and how each is proven

Each row links to the test or evidence file. The "not covered" column is part of the claim.

| Guarantee | How it is proven | Not covered |
|---|---|---|
| The local phase cannot reach the cloud | Structural: `checkLocally` is given only a `runLocal` function; no cloud function exists in its scope. Test: [`consent.test.ts`](src/core/__tests__/consent.test.ts) "local phase never receives or calls a cloud function" | |
| No cloud call without consent for **this** message | `escalateToCloud` and `createConsentedModel` call `assertCloudAllowed` before any I/O; a token for another check is rejected. Tests: [`consent.test.ts`](src/core/__tests__/consent.test.ts), [`image.test.ts`](src/core/__tests__/image.test.ts). Benchmark: 144 attempts per scenario with no or wrong consent, **0** cloud invocations ([`evidence/wo062-benchmark.json`](evidence/wo062-benchmark.json) → `pipeline_stubbed[*].consent_gate`) | Stubbed model in the benchmark scenarios |
| Checking on the device makes **0 external requests** | Live run in Chrome 158, real UI, 72 messages: 3 page requests in total, all to `localhost`, 0 external (Playwright + CDP `Network.requestWillBeSent`). [`evidence/wo062-live-on-device.json`](evidence/wo062-live-on-device.json) → `phase_a_live_on_device.network` | Page-level traffic only, not Chrome's own browser-process traffic. Unconfigured build (no Remote Config / App Check traffic) |
| Works with the network off | Same file, `phase_b_offline_on_device`: 12 checks with the browser offline: 11 on-device verdicts in 3.1-3.6 s, 0 new requests, 0 failed requests, UI showed "Offline. Checks still work on this device." | One offline check took 183 s and then fell back to a `RULES ONLY` verdict. Generation now has a timeout, default 15 s and user-adjustable (added after that run, not re-measured live) |
| Without on-device AI, the rules still answer and the cloud is only offered | Same file, `phase_c_rules_only_in_browser`: Prompt API removed, 72 checks all labelled `RULES ONLY`, a cloud offer on every one, 0 external requests; plus 5 offline checks | |
| A hung Prompt API does not freeze the app | [`on-device-timeout.test.ts`](src/core/__tests__/on-device-timeout.test.ts): `availability()` that never settles gives `no-response` after `ON_DEVICE_AVAILABILITY_TIMEOUT_MS` (5 s), later checks answer at once, and a check completes with a `RULES ONLY` verdict and a cloud offer | Covered by unit tests and a manual headless-Chrome check; no evidence file |
| The badge says what really answered | `mapInferenceSource(response.inferenceSource)`; test "a PREFER_IN_CLOUD fallback to the device is reported as on-device" in [`consent.test.ts`](src/core/__tests__/consent.test.ts) | Live cloud path not exercised |
| The review step shows exactly what would be sent | `describeCloudPayload` uses the same 4,000-character cut as the pipeline; tests in [`ui-copy.test.ts`](src/core/__tests__/ui-copy.test.ts) | |
| The family note leaves the message out unless you opt in, and never includes image bytes | [`ui-copy.test.ts`](src/core/__tests__/ui-copy.test.ts) | |
| A screenshot nobody could read is never shown as "Looks safe" | [`image.test.ts`](src/core/__tests__/image.test.ts) | |
| Remote Config cannot switch consent off | Only two keys are read; the threshold is clamped to 0.5-0.99 and unknown prompt versions are ignored. Tests in [`routing.test.ts`](src/core/__tests__/routing.test.ts) | |
| Nothing is stored or logged | No storage except the counter number, the theme and the wait setting in `localStorage` ([`counter.ts`](src/ui/counter.ts), [`wait-setting.ts`](src/ui/wait-setting.ts)); no analytics | Code review claim, not a test |

The consented cloud path itself (a real Gemini call through App Check) has **not** been run: no Firebase project was configured and the consent button was never clicked in any benchmark (`cloud_consent_ever_clicked: false` in the live evidence).

## 6. Results (from evidence/ only)

Full method and caveats: [docs/benchmark.md](docs/benchmark.md). Dataset: 72 synthetic, hand-labelled English messages (26 scam, 16 suspicious, 30 looks-safe, including 22 deliberately tricky legitimate ones). Every company, bank, agency and app named in it is fictional (dataset v2; v1 used real brand names, and the v1 vs v2 comparison is in [docs/benchmark.md](docs/benchmark.md)).

| Layer | 3-class accuracy | Flagged precision / recall | False-positive rate (safe flagged) | Click-to-verdict |
|---|---|---|---|---|
| Rules only (Node and in-browser, identical) | 0.542 (39/72) | 1.00 / 0.548 | 0.0 (0/30) | 32 ms median in browser |
| Live on-device model, Chrome 158, real UI | 0.889 (64/72) | 0.953 / 0.976 | 0.067 (2/30) | 4.06 s median, 5.56 s p90 |

- **69.4%** of live checks (50/72) were answered fully on the device; **30.6%** (22/72) were below the 0.8 threshold and got a cloud *offer*.
- No scam in the set was called "Looks safe" by the on-device model; its 8 errors were scam/suspicious boundary cases, one "new number" message called safe, and two legitimate messages flagged as suspicious.
- The cloud model's accuracy and latency were **not measured**.
- One machine, one browser version, one labeller, one run per message. Treat these as a regression benchmark, not field accuracy.

## 7. Run, test and benchmark

Requirements: Node.js 22+. For the on-device model, desktop Chrome (see section 8). The live browser runner needs Python 3 and Playwright.

```bash
npm ci
npm run dev          # http://127.0.0.1:4174
npm run typecheck
npm test             # Vitest unit tests
npm run build        # tsc + vite build into dist/
npm run bench        # rules + stubbed routing, deterministic; rewrites evidence/wo062-benchmark.json
```

Live browser run (real Chrome, real build, never clicks the cloud button):

```bash
npm run build && python3 bench/live/run_live.py   # writes evidence/wo062-live-on-device.json
python3 bench/live/probe_availability.py          # just asks Chrome whether the model is available
```

`run_live.py` expects `/usr/bin/google-chrome` and a Chrome profile that already holds the on-device model (path set at the top of the script). Without the model it records the blocker and exits; it does not invent numbers.

Optional cloud check: copy `.env.example` to `.env.local` and fill in your own Firebase web config, reCAPTCHA Enterprise site key and (localhost only) an App Check debug token. `.env*` files are git-ignored. Without them the app runs with the on-device model and the rules, and says the cloud check is not set up.

## 8. On-device model setup (honest notes)

ScamShield uses whatever on-device model Chrome's Prompt API (`LanguageModel`) provides. This repo does not contain or download model weights itself; Chrome fetches its own component.

1. Use a recent **desktop** Chrome. In `chrome://flags`, enable *Prompt API for Gemini Nano* (and its multimodal-input variant for screenshots) and *Enables optimization guide on device*. Restart Chrome and look at `chrome://on-device-internals`.
2. Open ScamShield. If the card says the model needs a one-time download, click **Download and turn on private checking** and keep the page open. On the test machine the model file was about 2.3 GiB; use Wi-Fi and expect minutes.
3. If the card says "did not respond" or "not available", the rules-only mode is in use. That is the designed fallback, not a crash.
4. On a slower machine, if checks often end with "The check on this device took too long", open **⋯ → Advanced settings** and choose a longer wait (30 or 60 seconds).

What was actually tested: one Linux desktop with Chrome 158.0.8127.36, launched with the flags in [`bench/live/run_live.py`](bench/live/run_live.py), including `OptimizationGuideOnDeviceModel:BypassPerfRequirement`, which skips Chrome's own hardware check. Other operating systems, other Chrome versions, and machines without that bypass were **not tested**; Chrome may report the model unavailable on low-RAM or no-GPU machines. With the built-in AI flags switched off, Chrome 158 was seen to leave `availability()` unanswered; the app now gives up after 5 seconds and falls back to the rules. Which exact model Chrome ships behind the Prompt API was not independently verified in this repo. Screenshot reading on the device was not benchmarked.

## 9. How this differs from ClauseGuard (our other entry)

The same author also submitted ClauseGuard. The two are separate products with different problems, users and flows:

| | ScamShield | ClauseGuard |
|---|---|---|
| Problem | Is this message a scam? | What is risky in this contract, without leaking it? |
| Users | Older adults and their families | Tenants, patients, small legal and procurement teams |
| Input | A short text, email or screenshot | Multi-page PDF / Word documents |
| Pattern | **Verdict-first**: the on-device model *is* the answer; the cloud is a rare, optional second opinion | **Redact-first**: on-device finds sensitive data, the human approves a redacted payload, the cloud does the main reasoning |
| Cloud mode | `PREFER_IN_CLOUD`, per-message consent token | `ONLY_IN_CLOUD`, SHA-256-bound approval of redacted text |
| Output | One headline, plain reasons, next steps, a note for family | Clause-level risk findings with names restored locally |

The codebases are separate repositories with no shared source files.

## 10. Limitations

- **Guidance, not a guarantee.** A "Looks safe" verdict can be wrong. The app says so on every result.
- Benchmark limits: 72 synthetic English messages, one labeller, one run per message, one machine. The "suspicious" vs "scam" boundary is subjective.
- The model's `confidence` is self-reported and not calibrated, so the 30.6% offer rate depends on it.
- The rules alone miss about 45% of messages that should warn (romance, job and "new number" scams with no links or payment words). They are a safety net, not the main engine.
- The consented cloud path has not been run against a real Firebase project; no cloud accuracy, latency or egress evidence exists.
- A configured build fetches Remote Config and may contact reCAPTCHA for App Check on page load (no message content). That traffic was not measured; all network evidence is from an unconfigured build.
- Network evidence covers page-level requests only, not Chrome's own background traffic.
- Screenshot input was not benchmarked.
- In the offline benchmark one check waited 183 s for the on-device model before falling back to the rules. A generation timeout (default 15 s, adjustable 10-60 s in the settings, clamped to 5-120 s) was added afterwards; the live benchmark has not been re-run with it, and a timed-out answer is ignored, not cancelled. On a slower machine than ours, 15 s may cut off checks that would have finished; the setting is there for that.
- The benchmark uses fictional brand names, so the rules' recognition of real organisation names (a detector list in `rules.ts`) is not measured by it.
- English only. No user testing has been done and no usage data exists.

## 11. Hackathon disclosures

The repository history starts on 2026-11-21, inside the submission period (Nov 11 - Nov 30, 2026). AI coding assistants (Claude Code) were used to write and test code and docs. Open-source dependencies are used under their own licences (Firebase JS SDK, Vite, Vitest, TypeScript, jsdom; Playwright for the live runner). All example messages, names, phone numbers (555-01xx) and links are invented. See [docs/devpost-text.md](docs/devpost-text.md) for the full disclosure list and owner TODOs.

## 12. Licence

[Apache License 2.0](./LICENSE).
