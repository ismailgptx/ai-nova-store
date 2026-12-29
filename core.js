"use strict";
/* Payment logic with no Firebase imports, so it can be tested with plain Node. */
const crypto = require("crypto");

class PayError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function verifySignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) return false;
  const expected = Buffer.from(crypto.createHmac("sha256", secret).update(rawBody).digest("hex"));
  const given = Buffer.from(String(signature));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/* The price always comes from the database, never from the browser. */
async function createOrder({ db, uid, appId, createRemoteOrder, testMode, now = Date.now() }) {
  if (!uid) throw new PayError("unauthenticated", "Please sign in first.");
  if (typeof appId !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(appId)) throw new PayError("invalid-argument", "Unknown assistant.");
  const [blocked, appSnap, file, owned] = await Promise.all([
    db.doc("blocked/" + uid).get(), db.doc("apps/" + appId).get(),
    db.doc("appFiles/" + appId).get(), db.doc("purchases/" + uid + "_" + appId).get()
  ]);
  if (blocked.exists) throw new PayError("permission-denied", "This account cannot make purchases.");
  if (!appSnap.exists) throw new PayError("not-found", "This assistant is no longer listed.");
  const app = appSnap.data();
  if (app.publishAt && app.publishAt > now) throw new PayError("failed-precondition", "This assistant is not on sale yet.");
  if (!Number.isInteger(app.price) || app.price < 1 || app.price > 100000) throw new PayError("failed-precondition", "This assistant is not a paid listing.");
  if (!file.exists || !String(file.data().link || "").startsWith("https://")) throw new PayError("failed-precondition", "The download is not ready yet.");
  if (owned.exists && owned.data().status === "paid") throw new PayError("already-exists", "You already own this assistant.");

  const amount = app.price * 100;
  const remote = await createRemoteOrder({ amount, currency: "INR", receipt: ("n" + now + uid).slice(0, 40), notes: { appId, uid } });
  if (!remote || !remote.id) throw new PayError("unavailable", "The payment provider did not respond.");
  await db.doc("orders/" + remote.id).set({
    uid, appId, appName: String(app.name || "").slice(0, 60), developerUid: app.ownerUid || "",
    amount, currency: "INR", status: "created", testMode: !!testMode, createdAt: now
  });
  return { orderId: remote.id, amount, currency: "INR" };
}

/* Called only after the webhook signature has been checked. Safe to run more than once. */
async function applyEvent({ db, event, now = Date.now() }) {
  const type = event && event.event;
  const payment = event && event.payload && event.payload.payment && event.payload.payment.entity;
  if (!payment || !payment.order_id || !/^[A-Za-z0-9_]+$/.test(payment.order_id)) return "ignored";
  if (type !== "payment.captured" && type !== "order.paid" && type !== "refund.processed") return "ignored";

  const orderRef = db.doc("orders/" + payment.order_id);
  return db.runTransaction(async tx => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) return "unknown-order";
    const o = orderSnap.data();
    const purchaseRef = db.doc("purchases/" + o.uid + "_" + o.appId);
    const saleRef = db.doc("sales/" + payment.order_id);
    const purchase = await tx.get(purchaseRef);
    const sale = { developerUid: o.developerUid, appId: o.appId, appName: o.appName, amount: o.amount, testMode: o.testMode };

    if (type === "refund.processed") {
      // Partial refunds keep access.
      if (!(payment.amount_refunded >= o.amount)) return "partial-refund";
      tx.update(orderRef, { status: "refunded", paymentId: payment.id, refundedAt: now });
      tx.set(saleRef, Object.assign(sale, { status: "refunded", paidAt: o.paidAt || now }));
      if (purchase.exists && purchase.data().orderId === payment.order_id) tx.update(purchaseRef, { status: "refunded", refundedAt: now });
      return "refunded";
    }

    if (o.status === "paid" || o.status === "refunded") return "already-done";
    if (payment.status !== "captured" || payment.amount !== o.amount || payment.currency !== o.currency) return "mismatch";
    // A second paid order for the same assistant is flagged so the owner can refund it.
    const duplicate = purchase.exists && purchase.data().status === "paid";
    tx.update(orderRef, { status: "paid", paymentId: payment.id, paidAt: now, duplicate });
    tx.set(saleRef, Object.assign(sale, { status: "paid", paidAt: now, duplicate }));
    if (!duplicate) tx.set(purchaseRef, {
      uid: o.uid, appId: o.appId, appName: o.appName, amount: o.amount,
      orderId: payment.order_id, status: "paid", testMode: o.testMode, paidAt: now
    });
    return duplicate ? "duplicate" : "granted";
  });
}

module.exports = { PayError, verifySignature, createOrder, applyEvent };
