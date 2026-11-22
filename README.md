# ScamShield

A **verdict-first** scam checker for older adults and their families. Paste a suspicious text or email and the first thing you see is a verdict (Likely a scam / Suspicious / Looks safe), the reasons in plain language, and a badge saying where the answer came from: `ON DEVICE`, `CLOUD` or `RULES ONLY`.

Built for the #BuildHybridAI 2026 hackathon with Firebase AI Logic hybrid inference. Licensed Apache-2.0.

> Status: WO-061 UX. Large-type, high-contrast UI (light/dark, 375px up) with paste or screenshot input, verdict card, source badge, offline indicator, consent modal showing exactly what would be sent, family share note, a localStorage-only "cloud checks avoided" counter, six built-in samples and a first-run model download UI. No detection accuracy has been measured, so none is claimed. Screenshots are in `demo/`.

## Where Firebase AI Logic is used

All Firebase code is in [`src/core/firebase.ts`](src/core/firebase.ts), the only file that imports `firebase/ai`:

- `getAI(app, { backend: new GoogleAIBackend() })` runs **after** `initializeApp` and `initializeAppCheck`.
- `getGenerativeModel(...)` is called at runtime for every check:
  - First attempt: `InferenceMode.ONLY_ON_DEVICE` (Chrome's built-in Gemini Nano / Gemma model). It can never fall back to the cloud.
  - Only after consent: `InferenceMode.PREFER_IN_CLOUD` with a Gemini cloud model, falling back to the on-device model if the network call fails.
- `model.initializeDeviceModel()` is called from the "Enable on-device AI" button click (a user gesture, as Chrome requires).
- `response.inferenceSource` is mapped to the `ON DEVICE` / `CLOUD` badge, so the label reflects what actually ran.
- App Check: reCAPTCHA Enterprise in production; a debug token on `localhost` only.
- Remote Config: `scamshield_confidence_threshold` (default 0.8, clamped to 0.5–0.99) and `scamshield_prompt_version` (default `v1`; unknown values are ignored). Any fetch failure falls back to the defaults.

Without `VITE_FIREBASE_*` config the app still runs: rules and the on-device model work, and the cloud check is shown as not configured.

## Privacy model

1. **Offline rules run first** ([`rules.ts`](src/core/rules.ts)): urgent-payment language, gift cards, crypto, impersonation, suspicious links, OTP requests. No network. They also feed the final verdict (rules can raise, never lower, the severity).
2. **The on-device model returns a structured verdict**. High confidence (at or above the threshold) is final and local.
3. **Low confidence, or on-device unavailable/failed: the app only offers a cloud check.** The text is sent to the cloud only if the user clicks "Send this message to the cloud check". Consent is a token bound to that single check; it cannot be reused for another message.
4. If on-device AI is unavailable the UI says so and shows the rules-only result, labelled `RULES ONLY`.
5. Nothing is stored. Messages are not logged.

Enforced in code, not just by UI: the local phase (`checkLocally`) is never given a cloud function; `escalateToCloud` and `createConsentedModel` throw `ConsentRequiredError` without a matching consent token. See `src/core/__tests__/consent.test.ts`.

Caveats: App Check (reCAPTCHA) may contact Google to attest the page even when no message is sent. The model's `confidence` is self-reported and not calibrated; the rules' strength is a heuristic. This tool gives guidance, not a guarantee.

## Run

Requires Node 22+ and, for on-device AI, a recent desktop Chrome with the Prompt API / built-in AI enabled.

```bash
npm install
cp .env.example .env.local   # optional; fill in Firebase web config for the cloud check
npm run dev                  # http://127.0.0.1:4174
npm run typecheck && npm test && npm run build
```

Env keys (all in `.env.example`): `VITE_FIREBASE_*`, `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY`, `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN` (localhost only). Keep real values in ignored `.env*` files.

## Layout

```
src/core/types.ts     shared types
src/core/rules.ts     offline rule pre-check
src/core/routing.ts   pure routing policy, verdict parsing/merging, consent tokens, Remote Config sanitising
src/core/pipeline.ts  two-phase orchestration (local, then consented cloud)
src/core/prompts.ts   versioned prompts
src/core/firebase.ts  Firebase AI Logic / App Check / Remote Config wiring
src/main.ts           minimal UI
```
