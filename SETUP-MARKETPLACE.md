# AI NOVA STORE: going live with the upgrade

Do the parts in order. Part A makes the new website live with free listings. Part B switches on paid sales.

## Part A: website and rules (free Spark plan)

1. On the live site, open Dashboard and tap **Download backup**. Keep your old files too.
2. In Firebase console, open Firestore and check the `apps` collection for any `price` above 0 left from an old version. Set it to 0, or that app will now show as paid.
3. Firebase console > Firestore > **Rules**: replace everything with `firestore.rules` and tap **Publish**. To undo, pick the previous version in the Rules history.
4. Upload to your GitHub repository (same repository, so the URL stays the same): `index.html`, `market.js`, `market.css`, `firebase-config.js`, `sw.js`, `manifest.webmanifest`, `SETUP.txt`, `SETUP-MARKETPLACE.md`. The images, `sitemap.xml` and verification tag are unchanged.
5. Open the site twice (the second load picks up the new offline cache).

## Part B: paid sales (test mode first)

You need:
- The Firebase **Blaze** plan. Server functions cannot be deployed on the free plan. Blaze needs a billing card and has a free allowance; set a budget alert.
- A **Razorpay** account. Test keys (`rzp_test_...`) work before verification.
- A computer with Node.js 24 and this whole folder.

```
npm install -g firebase-tools
firebase login
cd functions && npm install && npm test && cd ..
cp functions/.env.example functions/.env      # put your rzp_test_ Key ID in this file
firebase functions:secrets:set RAZORPAY_KEY_SECRET
firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET   # any long random text you choose
firebase deploy --only functions
```

Then:
1. Razorpay dashboard (Test mode) > Webhooks > add the `razorpayWebhook` URL printed by the deploy. Use the same webhook secret. Tick `payment.captured`, `order.paid`, `refund.processed`.
2. Make sure payments are captured automatically in Razorpay settings. An authorised but uncaptured payment unlocks nothing.
3. In `firebase-config.js` set `enabled: true` under `NOVA_PAYMENTS` and upload that file.
4. Test: publish a paid listing, buy it from a second account with Razorpay test details, confirm it appears in My Purchases, then refund it in Razorpay and confirm access is removed.

Secret keys go only into `firebase functions:secrets:set`. Never put them in a website file or on GitHub.

### Real money
Only after the test passes: complete Razorpay verification, set the live Key ID and `PAYMENT_MODE=live` in `functions/.env`, set the live secrets, add a live webhook, redeploy, and set `testMode: false`.

## Before you sell, know this
- **Developer payouts are manual.** All money goes to your Razorpay account. The dashboard shows what each assistant sold; you pay developers yourself.
- **Links can be shared.** Only verified buyers can see a paid download link, but a buyer can pass on a MediaFire link. For stronger protection the developer needs a login or licence check inside the assistant.
- Publish a refund policy and contact details. Payment providers usually ask for them. Ask an accountant about GST.
- Refunds are made in the Razorpay dashboard. A full refund removes access; a partial one does not.
- A function log saying `duplicate` means someone paid twice: refund the second payment.

## What changed in behaviour
- Ratings now come only from approved reviews, and download counts only from real taps. Old typed-in numbers stay in the database but are not shown.
- Approval now refuses a submission that reuses another owner's assistant ID.
- Approved developers can no longer rename themselves.
- Total users counts people who have signed in since this update.
- "Trending" means signed-in download taps in the last 7 days. Guest downloads are not counted, as before.
- Notifications appear inside My account. There are no push or email notifications.

## Known limits
- Assistant pages use `#app-name` links, so Google indexes the home page, not each assistant.
- Images are stored in the database. This is fine for a small catalogue; move to file storage when you have many listings.
- As before, the `dl` collection is publicly readable and holds user IDs (not names or emails) with what they downloaded. Moving counts to the server would fix this.
