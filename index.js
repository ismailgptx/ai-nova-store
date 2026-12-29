"use strict";
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");
const logger = require("firebase-functions/logger");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const core = require("./core");

initializeApp();

const KEY_ID = defineString("RAZORPAY_KEY_ID");
const KEY_SECRET = defineSecret("RAZORPAY_KEY_SECRET");
const WEBHOOK_SECRET = defineSecret("RAZORPAY_WEBHOOK_SECRET");
// Live keys are refused unless this is deliberately set to "live".
const MODE = defineString("PAYMENT_MODE", { default: "test" });
const REGION = "asia-south1";

exports.createOrder = onCall({ region: REGION, secrets: [KEY_SECRET], maxInstances: 5 }, async req => {
  const keyId = KEY_ID.value(), testMode = keyId.startsWith("rzp_test_");
  if (!testMode && MODE.value() !== "live") throw new HttpsError("failed-precondition", "Live payments are not switched on.");
  try {
    const order = await core.createOrder({
      db: getFirestore(), uid: req.auth && req.auth.uid, appId: req.data && req.data.appId, testMode,
      createRemoteOrder: async body => {
        const res = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Basic " + Buffer.from(keyId + ":" + KEY_SECRET.value()).toString("base64")
          },
          body: JSON.stringify(body)
        });
        if (!res.ok) { logger.error("Razorpay order failed", res.status); return null; }
        return res.json();
      }
    });
    return Object.assign(order, { keyId });
  } catch (e) {
    if (e instanceof core.PayError) throw new HttpsError(e.code, e.message);
    logger.error("createOrder failed", e);
    throw new HttpsError("internal", "Could not start the payment.");
  }
});

exports.razorpayWebhook = onRequest({ region: REGION, secrets: [WEBHOOK_SECRET], maxInstances: 5 }, async (req, res) => {
  if (req.method !== "POST") return res.status(405).send("POST only");
  if (!core.verifySignature(req.rawBody, req.get("x-razorpay-signature"), WEBHOOK_SECRET.value())) {
    return res.status(401).send("bad signature");
  }
  try {
    const result = await core.applyEvent({ db: getFirestore(), event: req.body });
    logger.info("webhook", req.body.event, result);
    if (result === "mismatch" || result === "duplicate") logger.warn("Check this order in Razorpay", result);
    return res.status(200).send(result);
  } catch (e) {
    logger.error("webhook failed", e);
    return res.status(500).send("retry"); // Razorpay sends it again
  }
});
