/* AI NOVA STORE marketplace layer: home sections, paid listings, account and dashboards.
   Loaded after the main script in index.html and shares its globals (apps, uid, safe, num ...). */
"use strict";

const PAY = Object.assign({ enabled: false, region: "asia-south1" }, window.NOVA_PAYMENTS || {});
const hasFb = () => !!(window.firebase && firebase.apps && firebase.apps.length);
const store = () => firebase.firestore();
const money = n => "₹" + Math.round(num(n)).toLocaleString("en-IN");
const field = (...p) => new firebase.firestore.FieldPath(...p);
let owned = {}, myProfile = null, accTab = "profile", adminCache = null, adminAt = 0, userUnsubs = [];

function toast(text) {
  let t = $("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = text; t.hidden = false;
  clearTimeout(toast.tm); toast.tm = setTimeout(() => { t.hidden = true; }, 6000);
}

/* ---------- listing form (free / paid, platforms, images) ---------- */
function paintType() {
  const paid = $("fTy").value === "paid";
  $("fldPr").hidden = !paid; $("paidNote").hidden = !paid; $("fPr").required = paid;
}
function setForm(a) {
  const list = plats(a).length ? plats(a) : ["Android"];
  $("fPs").querySelectorAll("input").forEach(i => { i.checked = list.includes(i.value); });
  $("fTy").value = num(a.price) ? "paid" : "free";
  $("fPr").value = num(a.price) || "";
  $("fFt").value = (a.features || []).join("\n");
  paintType();
}
function readForm(link) {
  const platforms = [...$("fPs").querySelectorAll("input:checked")].map(i => i.value);
  if (!platforms.length) throw new Error("Choose at least one platform.");
  let price = 0;
  if ($("fTy").value === "paid") {
    const v = Number($("fPr").value);
    if (!Number.isInteger(v) || v < 1 || v > 100000) throw new Error("Enter a price from ₹1 to ₹1,00,000 (whole rupees).");
    if (!link) throw new Error("A paid assistant needs a download link.");
    price = v;
  }
  return { platforms, price };
}
async function loadPrivateLink(id) {
  try {
    const s = await store().doc("appFiles/" + id).get();
    if (s.exists && editing && editing.id === id) $("fL").value = s.data().link || "";
  } catch (e) { $("fm").textContent = "Could not load the private download link. Close and try again."; }
}
/* Developer images are kept in their own document so the submissions document stays small. */
async function devMedia(id, prev, iconUrl, shotUrls) {
  const iconFile = $("fI").files[0], shotFiles = [...$("fSh").files].slice(0, 5);
  const ref = store().doc("submissionMedia/" + uid + "_" + id);
  let old = { icon: "", shots: [] };
  if (prev.media) { const s = await ref.get(); if (s.exists) old = Object.assign(old, s.data()); }
  for (const f of [iconFile, ...shotFiles].filter(Boolean)) {
    if (!f.type.startsWith("image/")) throw new Error("Only image files are allowed.");
    if (f.size > 8 * 1024 * 1024) throw new Error("Images must be under 8 MB.");
  }
  const icon = iconFile ? await shrink(iconFile, 256) : (iconUrl ? "" : old.icon);
  let shots = [];
  if (shotFiles.length) for (const f of shotFiles) shots.push(await shrink(f, 640));
  else if (!shotUrls.length) shots = old.shots;
  if (icon.length > 190000 || shots.some(x => x.length > 180000)) throw new Error("One image is too detailed. Please use a smaller one.");
  const stored = !!(icon || shots.length);
  if (stored || prev.media) await ref.set({ icon, shots });
  return { icon: iconUrl, shots: shotUrls, stored };
}
/* Admin save: the public listing and the private paid link are written together. */
async function saveListing(id, data, link) {
  const fs = store(), ref = id ? fs.collection("apps").doc(id) : fs.collection("apps").doc();
  const priv = fs.doc("appFiles/" + ref.id), had = (await priv.get()).exists;
  const batch = fs.batch();
  batch.set(ref, data);
  if (data.price > 0 || had) batch.set(priv, { link, ownerUid: data.ownerUid || "" });
  await batch.commit();
}
/* Admin decision on a developer submission. */
async function decideSub(u, id, ok) {
  const doc = subDocs.find(r => r.uid === u), it = doc && doc.items ? doc.items[id] : null;
  if (!it) return;
  const fs = store(), sub = fs.doc("submissions/" + u);
  if (!ok) {
    if (it.del) await sub.update(field("items", id, "del"), false, field("items", id, "status"), "approved");
    else await sub.update(field("items", id, "status"), "rejected");
    return;
  }
  const ref = fs.doc("apps/" + id), priv = fs.doc("appFiles/" + id);
  const [ex, pv] = await Promise.all([ref.get(), priv.get()]);
  const o = ex.exists ? ex.data() : null, pd = pv.exists ? pv.data() : null;
  if ((o && o.ownerUid !== u) || (pd && pd.ownerUid !== u)) {
    alert("Blocked: this submission uses the ID of an assistant that belongs to someone else. Reject it.");
    throw new Error("owner mismatch");
  }
  if (it.del) {
    if (o) await ref.delete();
    await sub.update(field("items", id), firebase.firestore.FieldValue.delete());
    return;
  }
  const dev = await fs.doc("developers/" + u).get();
  if (!dev.exists || dev.data().status !== "approved") { alert("This developer is not approved."); throw new Error("developer not approved"); }
  let media = { icon: "", shots: [] };
  if (it.media) { const m = await fs.doc("submissionMedia/" + u + "_" + id).get(); if (m.exists) media = m.data(); }
  const clean = cleanSub(Object.assign({}, it, {
    dev: dev.data().name,
    icon: media.icon || it.icon,
    shots: media.shots && media.shots.length ? media.shots : it.shots
  }));
  if (clean.price && !clean.link) { alert("A paid assistant needs a download link."); throw new Error("missing link"); }
  const prev = o || {};
  const data = Object.assign(clean, {
    emoji: "✦", featured: !!prev.featured, verified: !!prev.verified,
    rating: num(prev.rating), ratings: Math.round(num(prev.ratings)), downloads: Math.round(num(prev.downloads)),
    publishAt: num(prev.publishAt), ownerUid: u, created: prev.created || Date.now(), updated: Date.now()
  });
  const link = data.link;
  if (data.price) data.link = "";
  const batch = fs.batch();
  batch.set(ref, data);
  if (data.price || pd) batch.set(priv, { link, ownerUid: u });
  batch.update(sub, field("items", id, "status"), "approved", field("items", id, "live"), true);
  await batch.commit();
}

/* ---------- paid assistants ---------- */
const canOpen = a => isAdmin || (!!uid && (!!owned[a.id] || a.ownerUid === uid));
const paidCardBtn = a => `<button class="ab" data-d="${safe(a.id)}">${canOpen(a) ? "Open" : "Buy Now"}</button>`;
function paidMainBtn(a) {
  if (canOpen(a)) return `<button class="b2" data-get="${safe(a.id)}">Get your download</button>`;
  if (!PAY.enabled) {
    // Manual sale: the buyer chats with the store owner, who sends the file after checking the payment.
    const wa = String(contactNow().whatsapp || "").replace(/\D/g, "");
    if (wa.length < 8) return `<button class="b2" disabled>Buy Now (payments opening soon)</button>`;
    const msg = `Hello, I want to buy "${a.name}" (${money(a.price)}) from AI NOVA STORE.`;
    return `<a class="b2" href="https://wa.me/${wa}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener noreferrer">Buy on WhatsApp · ${money(a.price)}</a><p class="note">You pay the store owner directly. After checking the payment, the owner sends your download on WhatsApp.</p>`;
  }
  return `<button class="b2" data-buy="${safe(a.id)}">Buy Now · ${money(a.price)}</button>${PAY.testMode ? '<p class="note">Test mode: no real money is taken.</p>' : ""}`;
}
async function revealDownload(btn) {
  const id = btn.dataset.get; btn.disabled = true; btn.textContent = "Checking your access…";
  try {
    const s = await store().doc("appFiles/" + id).get();
    const link = s.exists ? s.data().link : "";
    if (!okLink(link)) throw new Error("no link");
    const a = document.createElement("a");
    a.className = "b2"; a.href = link; a.target = "_blank"; a.rel = "noopener noreferrer";
    a.dataset.track = id; a.textContent = "Download now";
    btn.replaceWith(a);
  } catch (e) { btn.disabled = false; btn.textContent = "Could not open. Tap to retry"; }
}
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js"; s.onload = res;
    s.onerror = () => { s.remove(); rej(new Error("Could not load the payment window. Check your connection.")); };
    document.head.appendChild(s);
  });
}
async function buy(btn) {
  const a = apps.find(x => x.id === btn.dataset.buy); if (!a) return;
  if (!uid) { $("au").classList.add("show"); return; }
  const label = btn.textContent; btn.disabled = true; btn.textContent = "Creating your order…";
  try {
    const create = firebase.app().functions(PAY.region).httpsCallable("createOrder");
    const [{ data: o }] = await Promise.all([create({ appId: a.id }), loadCheckout()]);
    new Razorpay({
      key: o.keyId, order_id: o.orderId, amount: o.amount, currency: o.currency,
      name: "AI NOVA STORE", description: a.name,
      prefill: { email: (firebase.auth().currentUser || {}).email || "" },
      // This only says the payment window finished. Access is granted by the server's webhook.
      handler: () => toast("Payment submitted. Your download unlocks here once the server verifies it.")
    }).open();
  } catch (e) {
    toast(e && e.message && e.message !== "internal" ? e.message : "Could not start the payment. Please try again.");
  }
  btn.disabled = false; btn.textContent = label;
}

/* ---------- home page ---------- */
const ICONS = {
  "AI Assistant": '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h.01M12 10h.01M16 10h.01"/>',
  "Voice Assistant": '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  "Coding Assistant": '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  "Creative Assistant": '<path d="M12 3l2 6 6 3-6 3-2 6-2-6-6-3 6-3z"/>',
  "Personal Assistant": '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>',
  "Study Assistant": '<path d="m2 9 10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5"/>',
  "Productivity Assistant": '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'
};
const svg = c => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[c]}</svg>`;
function shelf(title, list, more) {
  if (!list.length) return "";
  return `<section class="bx"><div class="top"><h2>${title}</h2>${more ? `<button class="see" data-more-list="${more}">See all</button>` : ""}</div><div class="hs">${list.slice(0, 10).map(card).join("")}</div></section>`;
}
function paintHome(filtering) {
  const cats = $("cats"), rows = $("pbRows");
  $("top").classList.add("solo");
  cats.hidden = filtering; rows.hidden = filtering;
  if (filtering) { rows.innerHTML = ""; $("devPromo").hidden = true; return; }
  cats.innerHTML = CATS.map(c => {
    const n = apps.filter(a => a.category === c).length;
    return `<button class="cat" data-cat="${c}">${svg(c)}<b>${CN[c]}</b><span>${n ? n + (n === 1 ? " assistant" : " assistants") : "Coming soon"}</span></button>`;
  }).join("");
  const by = (f, cmp) => apps.filter(f).sort(cmp);
  const down = (a, b) => dlTotal(b) - dlTotal(a);
  rows.innerHTML =
    shelf("Trending this week", by(a => dlWeek[a.id], (a, b) => dlWeek[b.id] - dlWeek[a.id]), "trend") +
    shelf("Featured", apps.filter(a => a.featured)) +
    shelf("Recently added", by(() => true, (a, b) => num(b.created) - num(a.created)), "new") +
    shelf("Most downloaded", by(a => dlTotal(a) > 0, down), "dl") +
    shelf("Top rated", by(a => a.rating >= 4, (a, b) => b.rating - a.rating || b.ratings - a.ratings), "rate") +
    shelf("Free assistants", by(a => !num(a.price), down), "free") +
    shelf("Premium assistants", by(a => num(a.price), down), "paid") +
    shelf("Recently viewed", recent.map(id => apps.find(a => a.id === id)).filter(Boolean));
  $("devPromo").hidden = false;
}
function showList(kind) {
  if (kind === "free" || kind === "paid") fPrice = kind;
  else {
    sort = kind;
    document.querySelectorAll(".sc").forEach(x => x.classList.toggle("on", x.dataset.sort === kind));
  }
  render(); $("res").scrollIntoView({ behavior: "smooth" });
}

/* ---------- signed-in user data ---------- */
function syncWish() {
  if (!uid || !hasFb()) return;
  store().doc("users/" + uid).set({ wishlist: wish.slice(0, 100) }, { merge: true }).catch(() => {});
}
function redraw() {
  render();
  if (currentId && $("dm").classList.contains("show")) openD(currentId);
  if ($("acct").classList.contains("show")) paintAccount();
}
async function onUser(u) {
  userUnsubs.forEach(f => f()); userUnsubs = []; owned = {}; myProfile = null; adminCache = null;
  if (!u) { $("acct").classList.remove("show"); redraw(); return; }
  userUnsubs.push(store().collection("purchases").where("uid", "==", u.uid).onSnapshot(s => {
    const before = owned, next = {};
    s.docs.forEach(d => { const p = d.data(); if (p.status === "paid") next[p.appId] = p; });
    owned = next; myPurchases = s.docs.map(d => d.data());
    const fresh = Object.keys(next).find(k => !before[k] && Date.now() - num(next[k].paidAt) < 600000);
    if (fresh) toast("Payment verified. “" + next[fresh].appName + "” is unlocked.");
    redraw();
  }, () => {}));
  try {
    const ref = store().doc("users/" + u.uid), s = await ref.get(), old = s.exists ? s.data() : {};
    wish = [...new Set(wish.concat(old.wishlist || []))].slice(0, 100);
    try { localStorage.setItem("nova_wish", JSON.stringify(wish)); } catch (e) {}
    myProfile = {
      name: old.name || (u.displayName || "").slice(0, 40), email: u.email || "",
      created: old.created || Date.now(), lastSeen: Date.now(), wishlist: wish
    };
    await ref.set(myProfile);
    render();
  } catch (e) { /* profile is optional: the store keeps working without it */ }
}
let myPurchases = [];

/* ---------- account ---------- */
const TABS = [["profile", "Profile"], ["downloads", "My Downloads"], ["purchases", "My Purchases"], ["reviews", "My Reviews"], ["wishlist", "Wishlist"], ["notes", "Notifications"], ["recent", "Recently Viewed"], ["settings", "Settings"]];
const empty = t => `<p class="empty">${t}</p>`;
const appRow = (id, sub, name) => {
  const a = apps.find(x => x.id === id);
  return `<div class="ci"><div class="i">${a ? ico(a) : "✦"}</div><div class="m"><b>${safe(a ? a.name : name || "No longer listed")}</b><div class="mt">${sub || ""}</div>${a ? `<button class="l" data-d="${safe(id)}">Open</button>` : ""}${!a && owned[id] ? `<button class="b3" data-get="${safe(id)}">Get your download</button>` : ""}</div></div>`;
};
function notifications() {
  const out = [], name = id => (apps.find(a => a.id === id) || {}).name || "an assistant";
  myPurchases.forEach(p => out.push({ ts: p.refundedAt || p.paidAt, text: p.status === "paid" ? "Purchase verified: " + p.appName : "Refunded, access removed: " + p.appName }));
  const mine = (revDocs.find(r => r.uid === uid) || {}).items || {};
  Object.keys(mine).forEach(k => { if (mine[k].status !== "pending") out.push({ ts: mine[k].ts, text: "Your review of " + name(k) + " was " + (mine[k].status === "approved" ? "published." : "not approved.") }); });
  Object.values(mySubs()).forEach(x => { if (x.status !== "pending") out.push({ ts: x.ts, text: "Your assistant “" + x.name + "” was " + (x.status === "approved" ? "approved." : "not approved.") }); });
  Object.values(myRep).forEach(x => { if (x.status !== "open") out.push({ ts: x.done, text: "Your report about " + x.app + " was reviewed." }); });
  Object.keys(watch).forEach(id => { const a = apps.find(x => x.id === id); if (a && watch[id] !== sigOf(a)) out.push({ ts: a.updated, text: a.name + " has an update." }); });
  return out.sort((a, b) => num(b.ts) - num(a.ts));
}
async function paintAccount() {
  if (!uid) return;
  const tab = accTab, u = firebase.auth().currentUser || {};
  $("acctTabs").innerHTML = TABS.map(t => `<button class="sc${t[0] === tab ? " on" : ""}" data-tab="${t[0]}">${t[1]}</button>`).join("");
  let h = "";
  if (tab === "profile") {
    const p = myProfile || {};
    h = `<h3>${safe(p.name || "Your profile")}</h3><p class="mt">${safe(u.email || "")}</p><p class="mt">Member since ${safe(fdate(p.created)) || "—"}</p><div class="kpis"><div class="kpi"><b>${Object.keys(owned).length}</b><span>Purchases</span></div><div class="kpi"><b>${wish.length}</b><span>Wishlist</span></div></div>`;
  } else if (tab === "downloads") {
    let m = {};
    try { const s = await store().doc("dl/" + uid).get(); m = s.exists ? (s.data().apps || {}) : {}; } catch (e) {}
    if (accTab !== tab) return;
    const ids = Object.keys(m).sort((a, b) => m[b] - m[a]);
    h = ids.length ? ids.map(id => appRow(id, safe(fdate(m[id])))).join("") : empty("Nothing downloaded yet.");
  } else if (tab === "purchases") {
    h = myPurchases.length ? myPurchases.slice().sort((a, b) => b.paidAt - a.paidAt).map(p => appRow(p.appId, `${money(p.amount / 100)} · ${safe(fdate(p.paidAt))} · ${p.status === "paid" ? "Verified" : "Refunded"}<br>Order ${safe(p.orderId)}`, p.appName)).join("") : empty("No purchases yet.");
  } else if (tab === "reviews") {
    const mine = (revDocs.find(r => r.uid === uid) || {}).items || {}, ids = Object.keys(mine);
    h = ids.length ? ids.map(id => { const r = mine[id]; return appRow(id, `${r.stars ? stars(r.stars) + " · " : ""}${safe(r.status)}${r.text ? "<br>" + safe(r.text) : ""}`); }).join("") : empty("You have not written a review.");
  } else if (tab === "wishlist") {
    h = wish.length ? wish.map(id => appRow(id)).join("") : empty("Tap ♡ on an assistant to save it.");
  } else if (tab === "notes") {
    const l = notifications();
    h = l.length ? l.map(n => `<div class="rvw">${safe(n.text)}<div class="mt">${safe(fdate(n.ts))}</div></div>`).join("") : empty("No notifications yet.");
  } else if (tab === "recent") {
    h = recent.length ? recent.map(id => appRow(id)).join("") : empty("Assistants you open appear here.");
  } else {
    h = `<div class="field"><label for="acName">Display name</label><input id="acName" maxlength="40" value="${safe((myProfile || {}).name || "")}"></div><button class="b2" data-ac="name">Save name</button>
    <p><button class="b3" data-ac="reset">Send password reset email</button></p><p><button class="b3" data-ac="lang">English / हिंदी</button></p><p><button class="b3" data-ac="privacy">Privacy and analytics</button></p><p><button class="dng" data-ac="out">Sign out</button></p><p class="msg" id="acMsg" role="status"></p>`;
  }
  $("acctB").innerHTML = h;
}
function openAccount() {
  if (!uid) { $("au").classList.add("show"); return; }
  accTab = "profile"; paintAccount(); $("acct").classList.add("show");
}
async function accountAction(k) {
  const say = t => { const m = $("acMsg"); if (m) { m.textContent = t; m.className = "msg ok"; } };
  if (k === "lang") $("langBtn").click();
  else if (k === "out") $("signOutLink").click();
  else if (k === "privacy") { $("acct").classList.remove("show"); openInfo("privacy"); }
  else if (k === "reset") {
    try { await firebase.auth().sendPasswordResetEmail(firebase.auth().currentUser.email); say("Email sent."); }
    catch (e) { say("Could not send. Google accounts manage their password with Google."); }
  } else if (k === "name") {
    const name = $("acName").value.replace(/[<>]/g, "").trim().slice(0, 40);
    try { await store().doc("users/" + uid).set({ name }, { merge: true }); myProfile.name = name; say("Saved."); }
    catch (e) { say("Could not save."); }
  }
}

/* ---------- developer dashboard extras ---------- */
async function devExtra(approvedDev) {
  let box = $("devSales");
  if (!box) { box = document.createElement("div"); box.id = "devSales"; $("sml").before(box); }
  box.innerHTML = "";
  if (!approvedDev || !uid) return;
  const live = apps.filter(a => a.ownerUid === uid);
  const rated = live.filter(a => a.ratings);
  const count = rated.reduce((t, a) => t + a.ratings, 0);
  const avg = count ? (rated.reduce((t, a) => t + a.rating * a.ratings, 0) / count).toFixed(1) + "★" : "—";
  let sales = [], failed = false;
  try { sales = (await store().collection("sales").where("developerUid", "==", uid).get()).docs.map(d => d.data()); }
  catch (e) { failed = true; }
  const paid = sales.filter(s => s.status === "paid");
  box.innerHTML = `<div class="kpis"><div class="kpi"><b>${fmtN(live.reduce((t, a) => t + dlTotal(a), 0))}</b><span>Downloads</span></div><div class="kpi"><b>${avg}</b><span>Average rating</span></div><div class="kpi"><b>${failed ? "—" : paid.length}</b><span>Verified sales</span></div><div class="kpi"><b>${failed ? "—" : money(paid.reduce((t, s) => t + s.amount, 0) / 100)}</b><span>Gross sales</span></div></div>
  ${failed ? '<p class="note">Sales could not be loaded.</p>' : salesTable(sales)}`;
}
const salesTable = list => list.length
  ? `<h3 class="dsec">Orders</h3><div class="scroll"><table class="cmpT"><tr><th>Date</th><th>Assistant</th><th>Amount</th><th>Status</th></tr>${list.slice().sort((a, b) => b.paidAt - a.paidAt).slice(0, 50).map(s => `<tr><td>${safe(fdate(s.paidAt))}</td><td>${safe(s.appName)}</td><td>${money(s.amount / 100)}</td><td>${safe(s.status)}${s.testMode ? " (test)" : ""}</td></tr>`).join("")}</table></div>`
  : '<p class="note">No orders yet.</p>';

/* ---------- admin dashboard extras ---------- */
async function adminData() {
  if (adminCache && Date.now() - adminAt < 30000) return adminCache;
  const get = async c => (await store().collection(c).get()).docs.map(d => Object.assign({ id: d.id }, d.data()));
  const [users, sales] = await Promise.all([get("users"), get("sales")]);
  adminAt = Date.now();
  return (adminCache = { users, sales });
}
async function adminExtra() {
  if (!isAdmin) return;
  const box = document.createElement("div"); box.id = "admX"; box.innerHTML = '<p class="note">Loading users and orders…</p>';
  $("dsb").prepend(box);
  let d;
  try { d = await adminData(); }
  catch (e) { box.innerHTML = '<p class="note">Could not load users and orders. Publish the new firestore.rules.</p>'; return; }
  if (!box.isConnected) return;
  const real = d.sales.filter(s => s.status === "paid" && !s.testMode);
  const test = d.sales.filter(s => s.status === "paid" && s.testMode).length;
  const subs = pendingSubs(), paidN = apps.filter(a => num(a.price)).length;
  const tile = (n, l) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`;
  const byApp = {};
  real.forEach(s => { byApp[s.appName] = byApp[s.appName] || [0, 0]; byApp[s.appName][0]++; byApp[s.appName][1] += s.amount / 100; });
  const blocked = new Set(blockDocs.map(b => b.uid));
  box.innerHTML = `<div class="kpis">${tile(d.users.length, "Users (signed in since this update)")}${tile(apps.length, "AI assistants")}${tile(apps.length - paidN, "Free listings")}${tile(paidN, "Paid listings")}${tile(apps.reduce((t, a) => t + dlTotal(a), 0), "Total downloads")}${tile(real.length, "Verified orders" + (test ? " (+" + test + " test)" : ""))}${tile(money(real.reduce((t, s) => t + s.amount, 0) / 100), "Verified sales")}${tile(pendingDevs().length, "Pending developers")}${tile(subs.filter(x => !x.live).length, "Pending assistants")}${tile(subs.filter(x => x.live).length, "Pending updates")}</div>
  <p><button class="b2" data-adm="queue">Open approvals, reports and feedback</button></p>
  <h3 class="dsec">Sales report</h3>${Object.keys(byApp).length ? `<div class="scroll"><table class="cmpT"><tr><th>Assistant</th><th>Orders</th><th>Sales</th></tr>${Object.keys(byApp).map(k => `<tr><td>${safe(k)}</td><td>${byApp[k][0]}</td><td>${money(byApp[k][1])}</td></tr>`).join("")}</table></div><button class="b3" data-adm="csv">Download orders (CSV)</button>` : '<p class="note">No verified orders yet.</p>'}${salesTable(d.sales)}
  <details class="hlp"><summary>Featured assistants</summary>${apps.map(a => `<div class="drow2"><span>${safe(a.name)}</span><button class="b3" data-feat="${safe(a.id)}">${a.featured ? "★ Featured" : "☆ Feature"}</button></div>`).join("") || '<p class="note">No assistants yet.</p>'}</details>
  <details class="hlp"><summary>Users (${d.users.length})</summary>${d.users.slice(0, 200).map(u => `<div class="drow2"><span>${safe(u.name || "User")}<small>${safe(u.email)}</small></span>${blocked.has(u.id) ? `<button class="b3" data-unblk="${safe(u.id)}">Unblock</button>` : `<button class="b3" data-blk="${safe(u.id)}" data-bn="${safe(u.name || u.email)}">Block</button>`}</div>`).join("")}</details>
  <details class="hlp"><summary>Published reviews</summary>${Object.keys(approved).flatMap(id => (approved[id] || []).map(r => `<div class="drow2"><span>${stars(r.stars)} ${safe(r.name)}<small>${safe((apps.find(a => a.id === id) || {}).name || "Removed assistant")}: ${safe(r.text || "")}</small></span><button class="b3" data-rrm="${safe(r.uid)}" data-ra="${safe(id)}">Remove</button></div>`)).join("") || '<p class="note">No reviews yet.</p>'}</details>`;
}
function downloadCsv() {
  const cell = v => '"' + String(v == null ? "" : v).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""') + '"';
  const rows = [["date", "order", "assistant", "amount_inr", "status", "test"]]
    .concat(adminCache.sales.map(s => [new Date(s.paidAt).toISOString(), s.id, s.appName, s.amount / 100, s.status, !!s.testMode]));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(",")).join("\n")], { type: "text/csv" }));
  a.download = "ainova-orders.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 500);
}

/* ---------- wiring ---------- */
document.querySelector("main").insertAdjacentHTML("beforeend",
  `<section class="promo" id="devPromo" hidden><div><h2>Publish your AI assistant</h2><p>Create a developer account, get approved, then list your assistant as free or premium.</p></div><button class="cta" data-promo>Become a developer</button></section>`);
document.body.insertAdjacentHTML("beforeend",
  `<div class="modal" id="acct"><div class="dlg sm"><button class="x" data-close aria-label="Close">×</button><h2>My account</h2><div class="sorts" id="acctTabs"></div><div id="acctB"></div></div></div>`);
$("fTy").addEventListener("change", paintType);
document.addEventListener("click", async e => {
  const q = s => e.target.closest && e.target.closest(s);
  let el;
  if ((el = q("[data-buy]"))) return buy(el);
  if ((el = q("[data-get]"))) return revealDownload(el);
  if ((el = q("[data-more-list]"))) return showList(el.dataset.moreList);
  if (q("[data-promo]")) return openMine();
  if ((el = q("[data-tab]"))) { accTab = el.dataset.tab; return paintAccount(); }
  if ((el = q("[data-ac]"))) return accountAction(el.dataset.ac);
  if (q("#acct [data-d]")) $("acct").classList.remove("show");
  if ((el = q("[data-adm]"))) {
    if (el.dataset.adm === "csv") return downloadCsv();
    $("ds").classList.remove("show"); paintQueue(); $("rm").classList.add("show"); return;
  }
  if ((el = q("[data-feat]")) && isAdmin) {
    const a = apps.find(x => x.id === el.dataset.feat); if (!a) return;
    el.disabled = true;
    try { await store().doc("apps/" + a.id).update({ featured: !a.featured }); el.textContent = a.featured ? "☆ Feature" : "★ Featured"; }
    catch (err) { el.textContent = "Failed"; }
    el.disabled = false;
  }
});
if (hasFb()) firebase.auth().onAuthStateChanged(onUser);
window.addEventListener("offline", () => toast("You are offline. Some things may not work."));
window.paidCardBtn = paidCardBtn; window.paidMainBtn = paidMainBtn; window.paintHome = paintHome;
render();
if (loaded && location.hash.startsWith("#app-")) route();
