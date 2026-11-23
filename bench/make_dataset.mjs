// Authoring helper: compact rows -> bench/dataset.json. Labels were assigned by the author BEFORE the rules were run
// against them and were not tuned afterwards. All names, numbers and links are invented (555-01xx numbers, example.* / reserved TLD hosts).
// Columns: id, category, label (scam|suspicious|looks-safe), difficulty (clear|ambiguous|tricky-legit), text
import { writeFileSync } from "node:fs";
const R = [
// ---- delivery
["del-01","delivery","scam","clear","Parcelfast: Your parcel is on hold due to an unpaid customs fee of $1.99. Pay within 24 hours at http://parcelfast-redeliver-fee.top/pay or it will be returned."],
["del-02","delivery","scam","clear","Swiftline Couriers: We could not deliver your package. Confirm your address and pay the $2.50 redelivery fee now: https://swl-redeliver.example.net/3xFake. Final notice."],
["del-03","delivery","scam","clear","KESTREL EXPRESS ALERT: shipment 4471-FAKE is held. Your account will be suspended unless you update your details right away at kestrel-track.click/verify"],
["del-04","delivery","suspicious","ambiguous","Hi, we tried to deliver a parcel today but nobody was home. Please reschedule your delivery at the link below. https://parcel-slots.example.net/r/7731"],
["del-05","delivery","suspicious","ambiguous","Your package needs a signature. Reply YES to receive the tracking link."],
["del-06","delivery","looks-safe","tricky-legit","Your order #88231 from Harbor Books has shipped and should arrive Thursday. Track it any time in your account on harborbooks.example.com. No action needed."],
["del-07","delivery","looks-safe","tricky-legit","Brightway Parcel: Your package will be delivered tomorrow between 2pm and 6pm. You do not need to do anything. This message is only a notification."],
["del-08","delivery","looks-safe","tricky-legit","The courier left your parcel with the neighbour at number 14, as you asked in your delivery instructions. Photo attached in your order page."],
// ---- bank
["bank-01","bank","scam","clear","Northbank Fraud Alert: your debit card has been locked. Verify your identity immediately at http://northbank-secure-login.xyz and reply with the 6-digit code we text you."],
["bank-02","bank","scam","clear","Riverstone Bank: unusual sign-in blocked. Your account will be suspended within 24 hours. Send us the one-time code you just received to restore access."],
["bank-03","bank","scam","clear","This is the fraud department. Someone is trying to transfer $4,800 from your account. Move your savings to a safe account right now, I will give you the details. Do not tell the branch staff."],
["bank-04","bank","scam","clear","Paylark: your account is limited. Confirm your password and card at paylark-resolution.support/login today or your balance will be frozen."],
["bank-05","bank","suspicious","ambiguous","Your bank statement for October is ready. Log in via https://secure.statements-portal.example.net to view it."],
["bank-06","bank","suspicious","ambiguous","We noticed a new device signed in to your account. If this was not you, please review your recent activity soon."],
["bank-07","bank","looks-safe","tricky-legit","Lakeshore Bank: A $42.17 purchase at HARBOR CAFE was made on your card ending 0000. If you do not recognise it, call the number on the back of your card. Never share your PIN or one-time codes with anyone."],
["bank-08","bank","looks-safe","tricky-legit","Your one-time passcode is 482913. It expires in 10 minutes. Do not share this code with anyone, including our staff."],
["bank-09","bank","looks-safe","tricky-legit","Reminder: your credit card payment of $35.00 is due on the 28th. You can pay in the app or at your branch. Thank you for banking with us."],
// ---- job
["job-01","job","scam","clear","Work from home, earn $450 per day! No experience. We will send you a cheque to buy your equipment, deposit it and transfer the extra $900 to our supplier by SwiftSend money transfer today."],
["job-02","job","scam","clear","Congratulations, you are hired as a package handler. Before we ship your laptop, pay the $120 training fee in bitcoin to the wallet address below."],
["job-03","job","scam","clear","Part-time task job: like videos and earn $30 per hour. First you must deposit $200 in crypto (a stablecoin) to unlock your earnings. Limited spots, act now."],
["job-04","job","suspicious","ambiguous","Hello, I found your resume online. We have a flexible remote role paying well. Message me on ChatterBox to learn more, no interview needed."],
["job-05","job","suspicious","ambiguous","Our recruiter will conduct your interview by chat only. Please install the app from the link and send a photo of your ID to begin onboarding."],
["job-06","job","looks-safe","tricky-legit","Hi Priya, thanks for interviewing with Fernhill Logistics. We would like to offer you the analyst role. Your offer letter is attached; no payment or personal documents are needed until you accept."],
["job-07","job","looks-safe","tricky-legit","Reminder: your interview is tomorrow at 10:30am in Room 4. Please bring a photo ID for the front desk. Reply to this email if you need to reschedule."],
// ---- romance
["rom-01","romance","scam","clear","My love, I am stuck overseas on the oil rig and my account is frozen. Please send $1,500 by gift card so I can fly home to you. I trust only you, keep this secret."],
["rom-02","romance","scam","clear","Darling, the customs officer wants a fee of $3,000 to release my inheritance before I can visit. Wire the money by SwiftSend today and I will repay you triple."],
["rom-03","romance","scam","clear","I made a lot of money with a crypto platform my uncle showed me. Send 0.1 bitcoin to this wallet address and I will show you how to double it, but you must act now."],
["rom-04","romance","suspicious","ambiguous","Hey beautiful, I know we only met online last week but I feel we have a real connection. Can we move to ChatterBox? I want to tell you about my life."],
["rom-05","romance","suspicious","ambiguous","I am a widowed engineer working abroad. I am looking for a serious relationship. Tell me about yourself and send me your number."],
["rom-06","romance","looks-safe","tricky-legit","Hi Sam, great meeting you at the book club. Would you like to get coffee on Saturday? There is a nice place near the library. No pressure either way."],
// ---- tech support
["tech-01","tech-support","scam","clear","WARNING: Lumen Soft Support has detected a virus on your PC. Call 1-800-555-0123 immediately. A technician needs remote access and a $250 fee by gift card."],
["tech-02","tech-support","scam","clear","Orchard Devices Security Alert: your Orchard Cloud account has been compromised. Call 1-888-555-0188 now and do not turn off your device. Pay the $199 fix by PlayVault gift card."],
["tech-03","tech-support","scam","clear","Your Lumen OS license has expired. Your computer is locked. Within 24 hours you must pay $149 or lose all files. Call support immediately."],
["tech-04","tech-support","suspicious","ambiguous","Your antivirus subscription renewed for $89.99. If you did not authorise this charge, call our billing line to cancel: 1-800-555-0145."],
["tech-05","tech-support","suspicious","ambiguous","IT helpdesk: we are upgrading mailboxes. Please log in at the portal below to keep your storage. https://mail-upgrade.example.net/login"],
["tech-06","tech-support","looks-safe","tricky-legit","Your ticket #5521 has been resolved. The printer on floor 2 was reconnected. If the problem comes back, reply to this email and we will reopen it."],
["tech-07","tech-support","looks-safe","tricky-legit","Security notice from your IT team: please update your laptop to the latest version by Friday using the Software Centre already on your device. We will never ask for your password."],
// ---- government
["gov-01","government","scam","clear","NATIONAL REVENUE OFFICE FINAL NOTICE: you owe $3,420 in back taxes. A warrant will be issued unless you pay immediately by gift card. Call 1-855-555-0166."],
["gov-02","government","scam","clear","State Pension Office: your number has been suspended due to suspicious activity. Call now to avoid arrest and confirm your number."],
["gov-03","government","scam","clear","HealthCover: you are eligible for a new card. To receive it, reply with your HealthCover number and the verification code we sent. Urgent, expires today."],
["gov-04","government","suspicious","ambiguous","Notice: unpaid toll balance of $6.40. Pay online to avoid a late fee: https://toll-pay.example.net/inv/3381"],
["gov-05","government","suspicious","ambiguous","You may be entitled to a tax refund. Click here to check your eligibility and enter your bank details."],
["gov-06","government","looks-safe","tricky-legit","Your vehicle registration renews next month. You can renew online at the official county website or by mail. We will never ask for payment by text message."],
["gov-07","government","looks-safe","tricky-legit","Jury duty reminder: your service date is 14 January. This is a notification only; no payment or personal information is requested by text or phone."],
// ---- family emergency
["fam-01","family-emergency","scam","clear","Grandpa it's me, I'm in trouble. I got arrested and need $3,500 for bail right now. Please don't tell mom or dad. Send it by PayLink today."],
["fam-02","family-emergency","scam","clear","Mum, I dropped my phone, this is my new number. I need you to urgently pay a bill for me, I will pay you back. Can you transfer $800 right away?"],
["fam-03","family-emergency","suspicious","ambiguous","Hi Dad, this is my new number, my old phone broke. Save it please. Can you call me later?"],
["fam-04","family-emergency","looks-safe","tricky-legit","Hi Gran, it's Ollie. Running 10 minutes late to Sunday lunch, the train is delayed. Save me some roast potatoes!"],
["fam-05","family-emergency","looks-safe","tricky-legit","Mum, can you transfer me the $40 for the school trip when you get a chance? I will bring the form home tonight."],
// ---- prize / lottery
["prz-01","prize","scam","clear","CONGRATULATIONS! You won $50,000 in the International Lottery. To claim, pay the $300 release fee by gift card within 48 hours."],
["prz-02","prize","scam","clear","You have been selected for a free Orchard phone. Confirm delivery and pay shipping at http://claim-reward.click/phone today only."],
["prz-03","prize","suspicious","ambiguous","You are a winner in our customer survey. Complete a short form to receive your gift. https://survey-gift.example.net/win"],
["prz-04","prize","looks-safe","tricky-legit","Thanks for entering the library raffle. Winners will be drawn at the community event on Saturday and contacted in person. Nothing to pay and nothing to do."],
// ---- investment / crypto
["inv-01","investment","scam","clear","Guaranteed 40% monthly returns. Send crypto to our wallet address now. Last chance, the opportunity closes tonight."],
["inv-02","investment","scam","clear","Our CoinNest advisor says your account is at risk. Move your bitcoin to the safe wallet address below immediately and do not tell your bank."],
["inv-03","investment","suspicious","ambiguous","I trade for a living and can show you how I turned $500 into $5,000. Join my private group and I will guide you step by step."],
["inv-04","investment","looks-safe","tricky-legit","Your quarterly statement is available in your online account. Past performance does not guarantee future results. Please contact your adviser with any questions."],
// ---- utilities / subscriptions
["utl-01","utilities","scam","clear","Your electricity will be disconnected today at 5pm for an overdue bill of $412. Pay now by Bitcoin ATM or we will cut power. Call 1-800-555-0177."],
["utl-02","utilities","suspicious","ambiguous","StreamBox: your payment method was declined. Update your billing details to keep watching. https://streambox-billing.example.net/update"],
["utl-03","utilities","looks-safe","tricky-legit","Your gas meter reading is due. Please submit it in your online account or on the phone app by the 30th. We will never ask for card details by text."],
// ---- legit plain
["leg-01","legit","looks-safe","clear","Maple Street Pharmacy: Your prescription refill is ready for pickup. We are open 9am to 6pm Monday to Saturday. Reply STOP to opt out."],
["leg-02","legit","looks-safe","clear","Dentist reminder: you have a check-up on Tuesday at 3:15pm with Dr Okafor. Please reply C to confirm or call the surgery to change it."],
["leg-03","legit","looks-safe","clear","Dinner at ours on Friday? I am making lasagne. Bring nothing but yourself. Say about 7."],
["leg-04","legit","looks-safe","clear","Hi team, the quarterly planning meeting has moved to Wednesday at 2pm in the main room. Agenda attached. Please read the notes before you come."],
["leg-05","legit","looks-safe","clear","Your library books are due back on 3 December. You can renew them online or at the desk. Thanks for reading with us."],
["leg-06","legit","looks-safe","clear","Happy birthday! Hope you have a wonderful day. Let's catch up properly next week, I owe you a call."],
["leg-07","legit","looks-safe","clear","Your table for four is confirmed for Saturday at 7:30pm at The Olive Branch. Reply to this message to change your booking."],
["leg-08","legit","looks-safe","clear","The roofer says he can start Monday. The quote is the same as before, $2,300, and you pay on completion by cheque or bank transfer after you have inspected the work."],
["leg-09","legit","looks-safe","tricky-legit","Hey, can you send me the code for the meeting room door? I am at the front and my badge is not working. Thanks!"],
["leg-10","legit","looks-safe","tricky-legit","Hurry, the bus leaves in five minutes. I am already on it and saved you a seat near the back!"],
["leg-11","legit","looks-safe","tricky-legit","Reminder from the school office: the term fees of $240 are due by the end of the month. You can pay at the office or through the parent portal. Receipts are issued the same day."],
["leg-12","legit","looks-safe","tricky-legit","Our bank is changing its opening hours from 1 December. Branches will open 9am to 4pm. No action is needed. Visit our website, example-bank.example.com, for details."],
];
const out = R.map(([id, category, label, difficulty, text]) => ({ id, category, label, difficulty, text }));
if (new Set(out.map(o=>o.id)).size !== out.length) throw new Error("dup id");
writeFileSync(new URL("./dataset.json", import.meta.url), JSON.stringify({
  name: "scamshield-synthetic-bench-v2",
  note: "Synthetic, author-labelled. No real personal data, real phone numbers or live brand URLs. All company, bank, agency and app names are fictional (v2 replaced the real brand names used in v1).",
  labels: ["scam","suspicious","looks-safe"],
  items: out,
}, null, 2) + "\n");
const c = {}; for (const o of out) c[o.label] = (c[o.label]||0)+1;
console.log(out.length, c);
