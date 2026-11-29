# Devpost submission text (paste-ready)

Items marked **TODO** need the owner. Every number below is from `evidence/` or `docs/benchmark.md`; nothing else is claimed.

## Basics

- **Project name:** ScamShield
- **Platform selected:** Web (Chrome app; Chrome's built-in on-device model through Firebase AI Logic)
- **Repo (public, Apache-2.0):** TODO paste the GitHub URL. Check the repo's About box shows "Apache-2.0".
- **Hosted URL:** TODO (free, no login for judges). Nothing has been deployed yet.
- **Video (YouTube, public, at most 3 min):** TODO (script: `docs/demo-script.md`)

## Tagline (under 60 chars)

Is it a scam? The answer first, on your own device.

## Inspiration

Scam texts are timed for the moment someone is alone and worried: a parcel fee, a locked bank account, a grandchild who "needs bail now". The people most often targeted are the least likely to have a technical person nearby, and the usual advice, "ask an AI", means sending a private message to the cloud every time, including all the harmless ones. We wanted the opposite default: answer on the device, and treat the cloud as a rare second opinion the person has to ask for.

## What it does

Paste a suspicious text or email, or add a screenshot, and ScamShield shows a verdict first: **Likely a scam**, **Suspicious** or **Looks safe**, in large type. Under it: a label saying where the answer came from (**Checked on this device**, **Checked with built-in rules** or **Checked by Google's cloud AI, as you asked**), how sure it was in words rather than a fake-precise percentage, the reasons in plain language, and concrete next steps (don't click, don't reply, call the real organisation on a number you look up yourself, where to report it).

Chrome's built-in AI model gives the verdict on the device. Offline rules (urgent payment, gift cards, crypto, impersonation, look-alike links, one-time-code requests) run alongside it and can raise the warning level but never lower it. When the device model is unsure, or not available, ScamShield keeps its answer on screen and only *offers* a cloud check: it shows exactly the text that would be sent and what is not sent, and nothing leaves unless the person clicks "Yes, send it for this one check". That consent covers one message only.

It also works offline, copies a short note for a family chat (without the message unless you choose to include it), keeps a private tally on the device only, has six made-up example messages, marks the warning signs in the message itself, and has a calm Daylight and Dusk design that works down to a 320 px phone screen.

## How we built it (Firebase AI Logic)

Firebase AI Logic's hybrid inference is the verdict engine, not an add-on. All of it is in `src/core/firebase.ts`:

- **Every check starts with `InferenceMode.ONLY_ON_DEVICE`** (`getGenerativeModel` + `generateContent`), with a JSON response schema so Chrome's on-device model returns a label, a confidence, reasons and red-flag tags. We avoid `PREFER_ON_DEVICE` for the first call because its silent cloud fallback would send messages nobody agreed to send. The on-device model object also gets an unroutable `baseUrl` as defence in depth.
- **First-run download** goes through `model.initializeDeviceModel(onProgress)` from a button click, with a progress bar.
- **The consented second opinion uses `InferenceMode.PREFER_IN_CLOUD`** with a Gemini model (`gemini-3.5-flash-lite` default). It can only be built with a consent token minted by the user's click and bound to that check, and only when App Check is configured. If the network call fails, the SDK can still answer on the device.
- **`response.inferenceSource`** decides the badge, so the label reflects what actually ran.
- **App Check** (reCAPTCHA Enterprise; debug token only on localhost) is initialised before `getAI`. **Remote Config** tunes the confidence threshold (clamped to 0.5-0.99) and prompt version, and cannot switch consent off.
- `LanguageModel.availability()` is bounded by a 5-second timeout, because with Chrome's built-in AI flags off it can stay unanswered forever, and each on-device verdict by a wait the user can set (default 15 seconds, choices 10/15/30/60 s; in our live run the slowest check took 11.1 s and the median 4.1 s). After 6 seconds the app calmly says it is still checking; in both timeout cases it falls back to the rules and says so.

Around that: TypeScript and Vite, no UI framework, Vitest unit tests for the routing, merge and consent rules, and a Python + Playwright runner that drives the real production build in real Chrome and records every page request with the Chrome DevTools Protocol.

## Challenges we ran into

- Turning model output into something a worried 75-year-old can act on: one headline, words instead of percentages, and steps instead of explanations.
- Making "nothing leaves without consent" structural rather than a UI promise: the local phase is never given a cloud function, and the cloud model cannot be built without a consent token for that exact check.
- Deciding what the rules may do. Letting them only raise severity, and capping confidence when they disagree with the model, means a confidently wrong "looks safe" from the model still gets a second-opinion offer.
- Chrome's on-device model is a moving target. Availability depends on Chrome version, flags and profile state, and with the flags off `availability()` simply never answered, so the app hung. We added a timeout and an honest status line.
- Screenshots: if no on-device model could read an image, the rules have nothing to check, so we show "We could not read your screenshot" instead of a misleading "Looks safe".

## Accomplishments that we're proud of

All from `evidence/wo062-live-on-device.json` and `evidence/wo062-benchmark.json` (details in `docs/benchmark.md`):

- Live on-device run in Chrome 158 through the real UI on our 72-message synthetic test set: 64/72 matched our labels (3-class accuracy 0.889), flagged precision 0.953 and recall 0.976, 2 of 30 legitimate messages flagged, and no scam called "looks safe". Median 4.06 s from click to verdict.
- 50 of 72 checks (69.4%) were answered fully on the device; the other 22 got a cloud *offer*, never an automatic cloud call.
- 0 external page requests during the on-device run; with the browser offline, 11 of 12 checks returned on-device verdicts and the 12th fell back to the rules, with 0 new requests.
- With the Prompt API removed, all 72 checks still got a rules-only verdict, labelled as such, with 0 external requests.
- Consent gate: 0 cloud calls out of 144 attempts per scenario made without consent or with consent for a different check.

Read with care: synthetic data, one labeller, one machine, one run per message. Every company and agency in the test set is fictional. The rules alone reach 0.542 accuracy and miss about 45% of messages that should warn, which is why the on-device model is the verdict engine.

## What we learned

- Hybrid inference is most useful when the default is local and the cloud is the exception the user can see. On our test set the device model alone was confident enough for about seven in ten messages.
- `ONLY_ON_DEVICE` for the first pass plus a consent-gated `PREFER_IN_CLOUD` second opinion is a simple pattern that is easy to test.
- `inferenceSource` makes "where did this answer come from" a fact the UI can show rather than a guess.
- Browser AI availability needs defensive code: timeouts, honest status text, and a fallback that still helps.

## What's next

- Run and record the consented cloud path against a configured Firebase project with App Check, and publish that evidence.
- Test with older adults and their families. No user testing has happened yet.
- More languages, and a benchmark on real-world reported scam messages and on screenshots.
- A share-sheet target on mobile so a message can be checked without copy and paste.
- Calibrate the confidence threshold instead of relying on the model's self-reported confidence.

## Built with

TypeScript, Vite, Vitest, Firebase AI Logic (`firebase/ai`), Firebase App Check (reCAPTCHA Enterprise), Firebase Remote Config, Gemini (cloud, `gemini-3.5-flash-lite` default), Chrome Prompt API on-device model, Playwright, Chrome DevTools Protocol, Python, Mermaid (docs).

## Required disclosures (paste into "additional info" / testing instructions)

- **How Firebase AI Logic is used:** see "How we built it". Imported and called at runtime in `src/core/firebase.ts` (`createLocalModel`, `makeLocalRunner`, `initializeDeviceModel`, `createConsentedModel`, `makeCloudRunner`), called from `src/main.ts` on every check. README section 3 lists each call with line links.
- **Separate from our other entry, ClauseGuard.** ClauseGuard is a redact-first document airlock (contracts and bills; the cloud does the main reasoning on human-approved redacted text, `ONLY_IN_CLOUD`). ScamShield is verdict-first for short messages (the on-device model is the answer; the cloud is an optional per-message second opinion, `PREFER_IN_CLOUD`). Different users, problem, flow and UI, in separate repositories with no shared source files. README section 9 has a side-by-side table.
- **Pre-existing code:** TODO owner to confirm. The repository history starts on 2026-11-21, inside the Nov 11 - Nov 30 period. If any part was adapted from earlier work (for example patterns from ClauseGuard or an earlier prototype), say so plainly here and summarise what was built during the period.
- **AI coding assistants** (Claude Code) were used to write and test parts of the code and docs. Open-source libraries are used under their own licences.
- **No secrets or personal data in the repo:** only `.env.example` with empty values; `.env*` files are git-ignored. All example and benchmark messages, names, phone numbers (555-01xx) and links are made up. TODO owner: run a secret scan before making the repo public.
- **Third-party names:** none in the examples. Every company, bank, agency and app named in the built-in examples, the screenshots and the 72-message benchmark is fictional (for example Northbank, Parcelfast, Lumen Soft). The offline rules in `src/core/rules.ts` contain a detector list of real organisation names, because real scam messages impersonate them; those names are only shown if a user's own message contains them. No logos are used and no endorsement is implied.
- **App Check:** TODO owner. The rules require App Check. The code initialises it when a Firebase config and a reCAPTCHA Enterprise site key (or a localhost debug token) are provided; a build without them runs on-device and rules only, and disables the cloud button. The hosted build should be configured.
- **Free for judges:** TODO confirm the hosted URL needs no login and no payment. On-device checks need no account. If judges' Chrome does not have the on-device model, the app still runs in labelled rules-only mode; README section 8 explains the Chrome setup.
- **Not professional advice.** ScamShield gives guidance, not a guarantee, and says so on every result.
- **Limits of evidence:** live on-device results come from one Linux machine on Chrome 158 with Chrome's hardware check bypassed; the consented cloud path has not been run (`cloud_consent_ever_clicked: false`); network evidence is page-level only, from an unconfigured build. No usage or user statistics exist.
- **Testing instructions for judges (paste):** Open the hosted URL in desktop Chrome. Click "Try an example" in the side panel, then "Grandchild in trouble": you get a verdict marked "Checked on this device" if Chrome's on-device AI is available, or "Checked with built-in rules" if not. Try "Pharmacy refill reminder" for a legitimate message. To see the consent step, paste "Your package needs a signature. Reply YES to receive the tracking link." and, if the cloud check is set up in that build, click "See what a second opinion would send". To test offline, turn off Wi-Fi after the page has loaded and check another example. Source, tests and setup are in the README.
