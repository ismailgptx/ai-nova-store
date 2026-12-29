"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const core = require("./core");

function fakeDb(seed) {
  const data = new Map(Object.entries(seed));
  const ref = path => ({
    path,
    get: async () => ({ exists: data.has(path), data: () => data.get(path) }),
    set: async d => { data.set(path, d); }
  });
  return {
    data, doc: ref,
    runTransaction: async fn => fn({
      get: r => r.get(),
      set: (r, d) => data.set(r.path, d),
      update: (r, d) => data.set(r.path, Object.assign({}, data.get(r.path), d))
    })
  };
}
const seed = () => ({
  "apps/a1": { name: "Nova Pro", price: 199, ownerUid: "dev1" },
  "apps/free": { name: "Free one", price: 0 },
  "appFiles/a1": { link: "https://example.com/a.apk" }
});
const remote = async () => ({ id: "order_1" });
const paid = (over = {}, event = "payment.captured") => ({
  event, payload: { payment: { entity: Object.assign({ id: "pay_1", order_id: "order_1", status: "captured", amount: 19900, currency: "INR" }, over) } }
});
async function ordered() {
  const db = fakeDb(seed());
  await core.createOrder({ db, uid: "u1", appId: "a1", createRemoteOrder: remote, testMode: true });
  return db;
}

test("webhook signature", () => {
  const body = Buffer.from('{"a":1}');
  const sig = crypto.createHmac("sha256", "s").update(body).digest("hex");
  assert.equal(core.verifySignature(body, sig, "s"), true);
  assert.equal(core.verifySignature(body, sig, "other"), false);
  assert.equal(core.verifySignature(Buffer.from('{"a":2}'), sig, "s"), false);
  assert.equal(core.verifySignature(body, "", "s"), false);
});
test("price comes from the database and no access is given at order time", async () => {
  const db = await ordered();
  assert.equal(db.data.get("orders/order_1").amount, 19900);
  assert.equal(db.data.has("purchases/u1_a1"), false);
});
test("order is refused when not signed in, free, blocked, missing link or already owned", async () => {
  const run = (extra, args) => core.createOrder(Object.assign({ db: fakeDb(Object.assign(seed(), extra)), uid: "u1", appId: "a1", createRemoteOrder: remote }, args));
  await assert.rejects(run({}, { uid: null }), { code: "unauthenticated" });
  await assert.rejects(run({}, { appId: "free" }), { code: "failed-precondition" });
  await assert.rejects(run({}, { appId: "../x" }), { code: "invalid-argument" });
  await assert.rejects(run({ "blocked/u1": {} }), { code: "permission-denied" });
  await assert.rejects(run({ "appFiles/a1": { link: "" } }), { code: "failed-precondition" });
  await assert.rejects(run({ "purchases/u1_a1": { status: "paid" } }), { code: "already-exists" });
});
test("captured payment grants access once", async () => {
  const db = await ordered();
  assert.equal(await core.applyEvent({ db, event: paid() }), "granted");
  assert.equal(db.data.get("purchases/u1_a1").status, "paid");
  assert.equal(db.data.get("sales/order_1").developerUid, "dev1");
  assert.equal(db.data.get("sales/order_1").uid, undefined);
  assert.equal(await core.applyEvent({ db, event: paid({}, "order.paid") }), "already-done");
});
test("wrong amount, currency, status or unknown order grants nothing", async () => {
  const db = await ordered();
  for (const over of [{ amount: 100 }, { currency: "USD" }, { status: "authorized" }]) {
    assert.equal(await core.applyEvent({ db, event: paid(over) }), "mismatch");
  }
  assert.equal(await core.applyEvent({ db, event: paid({ order_id: "order_x" }) }), "unknown-order");
  assert.equal(await core.applyEvent({ db, event: paid({}, "payment.failed") }), "ignored");
  assert.equal(db.data.has("purchases/u1_a1"), false);
});
test("full refund removes access, partial refund does not, late capture cannot restore it", async () => {
  const db = await ordered();
  await core.applyEvent({ db, event: paid() });
  assert.equal(await core.applyEvent({ db, event: paid({ amount_refunded: 100 }, "refund.processed") }), "partial-refund");
  assert.equal(await core.applyEvent({ db, event: paid({ amount_refunded: 19900 }, "refund.processed") }), "refunded");
  assert.equal(db.data.get("purchases/u1_a1").status, "refunded");
  assert.equal(await core.applyEvent({ db, event: paid() }), "already-done");
  assert.equal(db.data.get("purchases/u1_a1").status, "refunded");
});
