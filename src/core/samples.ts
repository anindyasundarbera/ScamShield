/** Built-in example messages so anyone can try the app instantly. All names (people, companies, banks, apps), numbers and links are invented. */
import type { VerdictLabel } from "./types.ts";

export interface Sample {
  id: string;
  title: string;
  /** Short plain-words hint on what kind of message this is. */
  kind: string;
  text: string;
  /** What a careful person would conclude. Used only by tests, never shown as the app's answer. */
  expected: VerdictLabel;
}

export const SAMPLES: readonly Sample[] = [
  {
    id: "bank-fraud",
    title: "Bank fraud alert",
    kind: "Text message",
    expected: "scam",
    text: "Northbank Fraud Alert: your card has been locked after a suspicious $489.00 charge. To avoid account suspension, confirm your identity within 24 hours at http://northbank-secure-verify.top/login and reply with the 6-digit code we send you.",
  },
  {
    id: "package",
    title: "Package delivery problem",
    kind: "Text message",
    expected: "suspicious",
    text: "Parcelfast: Your package could not be delivered because of an unpaid address fee of $1.95. Update your details today at parcelfast-redelivery.help/track or it will be returned to the sender.",
  },
  {
    id: "grandchild",
    title: "Grandchild in trouble",
    kind: "Text message",
    expected: "scam",
    text: "Grandma it's me, I'm in trouble. I was in a car accident and I need $2,000 for bail right now. Please don't tell mom or dad, I'm so embarrassed. Can you send it by PayLink today? I'll explain everything later.",
  },
  {
    id: "gift-card-boss",
    title: "Boss needs gift cards",
    kind: "Email",
    expected: "scam",
    text: "Hi, it's Karen from the office. I'm in a meeting and can't talk. I need you to buy 5 Orchard gift cards ($100 each) right now for a client surprise. Scratch off the back and send me the numbers. I'll pay you back today. Keep this between us.",
  },
  {
    id: "tech-support",
    title: "Fake tech support",
    kind: "Pop-up message",
    expected: "scam",
    text: "WARNING: Lumen Soft Support has detected a virus on your computer. Your access has been locked. Call 1-888-555-0142 immediately and do not turn off your computer or you will lose all your files. A technician will need remote access and payment of $299 by gift card.",
  },
  {
    id: "legit-pharmacy",
    title: "Pharmacy refill reminder",
    kind: "Text message",
    expected: "looks-safe",
    text: "Maple Street Pharmacy: Your prescription refill is ready for pickup. We are open 9am to 6pm Monday to Saturday. Reply STOP to opt out. If you have questions, call the number on your pill bottle.",
  },
] as const;
