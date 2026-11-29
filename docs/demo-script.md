# ScamShield demo video script (target 2:45, hard cap 3:00)

Only the first 3 minutes are judged. The video must be public on YouTube, in English (or subtitled), and show the app running in Chrome. Record at 1080p with browser zoom at 110-125% so the text is readable.

## Before recording (checklist)

1. **Desktop Chrome with the on-device model ready.** Open the app and check the "Private checking on this device" card says *"Private checking is on. Your message stays on this device."* If it says "did not respond" or "not available", fix Chrome first (README section 8). Do not record the main take in rules-only mode without saying so.
2. **Which build.** Either `npm run dev` (http://127.0.0.1:4174) or the hosted URL. If the Firebase project is not configured in that build, the second-opinion offer is not shown at all and Advanced settings says *"Not set up in this copy."* That is fine for this script, which never sends anything to the cloud; skip the 1:20-1:55 segment in that case.
3. **DevTools.** Press F12, dock it at the bottom, open the **Network** tab, tick "Preserve log", clear the filter, then press the clear button (⃠). Keep it visible for the whole recording.
4. **Fresh state.** Clear site data once (DevTools → Application → Storage → "Clear site data") so the counter starts at 0, then reload with the model still ready. Close other tabs and notifications.
5. **Dry run every click below once.** The on-device model has sampling variance; a message can come out slightly differently between runs. Note which message shows the "Want a second opinion?" offer on your machine (step 1:20). Candidates from the benchmark run that got an offer: *"Your package needs a signature. Reply YES to receive the tracking link."* and *"I am a widowed engineer working abroad. I am looking for a serious relationship. Tell me about yourself and send me your number."*
6. Use only the built-in made-up examples and the text above. No real messages, phone numbers, Firebase console, `.env.local`, keys or tokens on screen.

## Timed script

| Time | On screen / exact action | Say (voice-over) |
|---|---|---|
| **0:00-0:15** Hook | The app home page: "Not sure about a message? Check it here first." | "Scam texts are written for the moment when you are alone and worried. Asking a cloud chatbot means sending a private message off your phone every time. ScamShield gives you the answer first, on your own device, with Firebase AI Logic." |
| **0:15-0:30** On-device ready, zero network | Point at the card *"Private checking is on. Your message stays on this device."* Point at the empty DevTools Network list. | "Chrome's built-in AI is ready. Firebase AI Logic runs it in ONLY_ON_DEVICE mode, which can never fall back to the cloud. The network panel is empty, and I'll keep it on screen." |
| **0:30-1:00** Verdict first | Click **Try an example** in the side panel and pick **Grandchild in trouble**. Wait about 3 seconds. The answer appears beside the message with the warning signs marked. Show the headline *"Likely a scam"*, the **Checked on this device** label, "Why we think so", "What to do next" and the line *"Checked privately. Nothing left this device."* Point at the empty Network list. | "One big answer: likely a scam. The badge says where the answer came from: on your device. Plain reasons, then what to do next, in plain words: don't click, don't reply, don't pay, call the person on a number you already have. Zero requests. That check never needed the cloud." |
| **1:00-1:20** Tell family | Scroll to **"Tell someone you trust"**. Show the note says *"The message itself is not included."* Tick **"Also include the message itself"**, untick it again, click **Copy this note**. | "One tap copies a note for the family chat. The message itself is left out unless you choose to include it." |
| **1:20-1:55** Unsure → only an offer, with consent | Click **Check another message**. Paste the message you picked in the dry run (for example *"Your package needs a signature. Reply YES to receive the tracking link."*) and click **Check this message**. Show the verdict and the second-opinion line with *"The AI on this device was not very sure."* Click **See what a second opinion would send**. On the review step show "Exactly what would be sent", the Original / What would be sent toggle and the "Not sent" list. Click **Back, keep it on my device**. Network list still empty. | "When the device model is not sure, you still get its answer, and ScamShield only offers a cloud check. Before anything leaves, it shows exactly what would be sent and what wouldn't. Consent is for this one message only. I say no, and nothing is sent." |
| **1:55-2:25** Offline | In DevTools Network, set the throttling dropdown to **Offline** (or turn Wi-Fi off; the page must already be loaded). Show the notice *"You're offline. Checks still work on this device."* Click **Check another message**, open the examples, click **Package delivery problem**. Show the verdict and the **Checked on this device** label. | "Now I go offline. Same check, same model, no connection. The answer still arrives, because it never needed the internet in the first place." |
| **2:25-2:40** A real message that's fine | Still offline, click **Start over**, then the example **Pharmacy refill reminder**. Show the result and the line "That is not a guarantee, so stay careful." (If your dry run gave a different result, show it as it is and skip the line about it being safe.) | "It doesn't cry wolf on every message. And it never promises: it's guidance, not a guarantee." |
| **2:40-3:00** Close | Set throttling back to **No throttling**. Show the README or a title card with the repo URL. | "On our 72-message test set, the on-device model matched our labels on 64, and about seven in ten checks finished without even offering the cloud. ScamShield: the answer first, on your device. Open source under Apache-2.0." |

If time runs over, cut the 2:25-2:40 beat first, then shorten the family-note beat.

## Optional beats (only if you have the time and the setup)

- **Rules-only fallback (about 10 s).** In a Chrome profile without the built-in AI, the card says the model is not available (or *"did not respond"* after 5 seconds) and the status chip says *"Rules only"* and every result says **Checked with built-in rules**. Say: "No on-device model? Built-in rules still answer, and they say so."
- **Phone layout (about 5 s).** DevTools device toolbar at 375 px wide shows the same flow.
- **Real cloud call.** Only if the Firebase project, App Check and the Gemini API are configured in the build you record. Click **Send for this one check** and show the single request in Network and the label **Checked by Google's cloud AI, as you asked**. This path has never been run in the committed evidence, so do a dry run and keep it out of the main take if anything fails.

## Rules for what you say on camera

- Only numbers from `evidence/`: 64 of 72 (accuracy 0.889), 69.4% answered fully on device, median about 4 seconds per check, 0 external requests in the on-device runs. Say "on our 72-message test set", not "93% of scams".
- Do not claim the cloud check works unless you showed it working.
- No usage numbers or user counts. There are none.
- Do not show the Firebase console, `.env.local`, API keys or tokens.

## After recording

1. Upload to YouTube as **Public**, English captions on, title containing "ScamShield".
2. Watch the first 3:00: the offline beat and the empty Network panel must both be visible.
3. Paste the URL into Devpost and into the README `TODO` line at the top.
