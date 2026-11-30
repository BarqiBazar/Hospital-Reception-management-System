const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { setup, tx, H, GOOD, recep } = require("./lm/phase5Env");
const { createReportLinks } = require("../lm/reports/reportLinks");
const { parse } = require("../lm/reports/pdfMerge");
const { createPublicReportController, paymentGate, PASS_MS, MAX_TRIES, LOCK_MS } = require("../controllers/publicReport.controller");
const { createReportRouter, createPublicReportApp, createRateLimiter, clientOf } = require("../routes/publicReport.routes");
const { lanAddress, normalizeBaseUrl, reportBase, reportUrlFor, parseReportCode } = require("../utils/reportUrl");

/**
 * The patient's QR link: the one endpoint with no login. Every answer is checked end to end over HTTP, against the real
 * laboratory services (real approval, generation and release).
 */
const PENDING = "Your payment is pending. Please clear your outstanding payment.";
const NOT_READY = "Your laboratory report is not ready yet. Please check again later.";
const INVALID = "This link is not valid.";
const CANCELLED = "This laboratory order was cancelled or refunded. Please contact the reception desk.";
const NO_CNIC = "No CNIC is saved for this order. Please visit the reception desk.";
const LOCKED = "Too many wrong CNIC numbers. Please try again after 15 minutes.";
const ASK = 'name="cnic"';
const CNIC = "12345-1234567-1";

const paidTx = (over = {}) => tx({ grandTotal: 1000, paidAmount: 1000, paymentStatus: "paid", fee: { ...tx().fee, programme: 0, collected: 1000 }, ...over });
const unpaid = (paidAmount, over = {}) => paidTx({ paidAmount, fee: { ...tx().fee, programme: 0, collected: paidAmount }, balance: { patientDue: 1000, settledStatus: "paid" }, collections: [], collectedLater: 0, ...over });

let s; let links; let token; let base; let publicBase; let servers = [];
const transactions = new Map();
const patients = new Map([["p-civil", { _id: "p-civil", cnic: CNIC }]]);
let available = true;
let clock = Date.now();

const listen = async (app) => { const server = http.createServer(app); await new Promise((r) => server.listen(0, "127.0.0.1", r)); servers.push(server); return `http://127.0.0.1:${server.address().port}`; };

before(async () => {
  s = await setup();
  links = createReportLinks({ store: s.store });
  transactions.set("tx-1", paidTx());
  token = await links.tokenFor({ hospitalId: H, txId: "tx-1" });
  const controller = createPublicReportController({
    services: () => (available ? { reportLinks: links, reports: s.reports } : null),
    getTransaction: async (id) => { const t = transactions.get(id); if (!t) { const e = new Error("missing"); e.status = 404; throw e; } return t; },
    findPatient: async (hospitalId, id) => (hospitalId === H ? patients.get(id) || null : null),
    hospitalName: async () => "Test <Hospital>",
    now: () => clock,
  });
  const unlimited = () => true;
  const app = express();
  app.use(createReportRouter({ controller, limiter: unlimited }));
  base = await listen(app);
  publicBase = await listen(createPublicReportApp({ controller, limiter: unlimited }));
});
after(async () => { for (const x of servers) await new Promise((r) => x.close(r)); await s.cleanup(); });

const open = async (url, init) => {
  const res = await fetch(url, { redirect: "manual", ...init });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get("content-type") || "", headers: res.headers, body, text: body.toString("utf8") };
};
const type = (url, cnic = CNIC) => open(url, { method: "POST", body: new URLSearchParams({ cnic }) });
/** A patient who scans, types the right CNIC and presses Download. Answers given before the CNIC come back as they are. */
const scan = async (txId = "tx-1", t = token, init) => {
  const url = `${base}/r/${txId}/${t}`;
  const first = await open(url);
  if (!first.text.includes(ASK)) return init ? open(url, init) : first;
  const typed = await type(url);
  assert.equal(typed.status, 303, typed.text.slice(0, 400));
  return open(`${url}${typed.headers.get("location")}&download=1`, init);
};
const message = async (expected, status = 200, ...args) => {
  const r = await scan(...args);
  assert.equal(r.status, status, r.text.slice(0, 400));
  assert.match(r.type, /text\/html/);
  assert.ok(r.text.includes(expected), `expected "${expected}" in:\n${r.text}`);
  assert.ok(!r.text.includes("Civil Person") && !r.text.includes("P-000001"), "no patient details on a message page");
  return r;
};
const release = async (lineNo, txId = "tx-1", version = 1) => {
  await s.reports.approve({ ...s.r(txId, lineNo), expectedVersion: version });
  await s.reports.generate(s.r(txId, lineNo));
  await s.reports.publish(s.r(txId, lineNo));
};

test("a genuine link only: wrong token, another order's token and unknown orders all answer the same", async () => {
  transactions.set("tx-2", paidTx({ _id: "tx-2", orderNumber: "R-1002" }));
  const other = await links.tokenFor({ hospitalId: H, txId: "tx-2" });
  assert.notEqual(other, token, "every order has its own token");
  assert.match(token, /^[A-Za-z0-9_-]{22}$/);
  const answers = [];
  for (const [id, t] of [["tx-1", other], ["tx-1", `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`], ["tx-1", "short"], ["nope", token], ["tx-1", "x".repeat(400)]]) {
    answers.push((await message(INVALID, 404, id, t)).text);
  }
  assert.equal(new Set(answers).size, 1);
  // A fee that is not a laboratory visit never has a report link, even with a correct token.
  transactions.set("opd-1", { _id: "opd-1", adminId: H, category: { code: "general" }, fee: {}, grandTotal: 20, paidAmount: 20, status: "paid" });
  await message(INVALID, 404, "opd-1", await links.tokenFor({ hospitalId: H, txId: "opd-1" }));
});

test("a second installation's secret never breaks a printed receipt, and the secret is only in the shared configuration", async () => {
  await s.store.create({ _id: "lms:cfg:rlink:0000000000000000", type: "lms_report_secret", schemaVersion: 1, hospitalId: H, lmsCreatedAt: "2026-11-12T00:00:00.000Z", secret: Buffer.alloc(32, 7).toString("base64") });
  assert.equal(await links.verify({ hospitalId: H, txId: "tx-1", token }), true, "printed before the other secret arrived");
  assert.equal(await links.verify({ hospitalId: H, txId: "tx-1", token: await links.tokenFor({ hospitalId: H, txId: "tx-1" }) }), true);
  assert.equal(await links.verify({ hospitalId: "other-hospital", txId: "tx-1", token }), false);
  assert.equal((await s.store.listConfig("lms:cfg:rlink:")).length, 2);
  await assert.rejects(() => s.store.listConfig("lms:order:"), (e) => e.code === "LMS_DOC_ID");
});

test("payment is checked first: pending, remaining balance, cancelled and refunded", async () => {
  transactions.set("tx-1", unpaid(0));
  await message(PENDING);
  transactions.set("tx-1", unpaid(400));
  await message("Your remaining balance is PKR 600. Please clear your outstanding payment.");
  transactions.set("tx-1", unpaid(400, { collections: [{ id: "c", amount: 100.5, method: "cash", receivedAt: "2026-11-13T00:00:00.000Z" }], collectedLater: 100.5 }));
  await message("Your remaining balance is PKR 499.5.");
  for (const status of ["void", "delete", "refund"]) { transactions.set("tx-1", paidTx({ status })); await message(CANCELLED); }
});

test("what counts as cleared: paid, balance collected later, card covered, old card visits and free; nothing else", () => {
  const state = (t) => paymentGate(t).state;
  assert.equal(state(paidTx()), "cleared");
  assert.equal(state(unpaid(400, { collectedLater: 600 })), "cleared");
  assert.equal(state(paidTx({ paidAmount: 0, fee: { tests: [], programme: 1000, collected: 0 }, paymentStatus: "health_card" })), "cleared");
  assert.equal(state(paidTx({ paidAmount: 0, fee: { tests: [] }, paymentStatus: "health_card" })), "cleared", "recorded before the card share was stored");
  assert.equal(state(paidTx({ paidAmount: 0, grandTotal: 0, fee: { tests: [], programme: 0 } })), "cleared");
  // A card share does not make an unpaid patient share "partial": the patient has paid nothing.
  assert.equal(state(unpaid(0, { grandTotal: 700, fee: { tests: [], programme: 400, collected: 0 }, balance: { patientDue: 300, settledStatus: "partial" } })), "pending");
  assert.equal(state(null), "unavailable");
});

test("paid but not released: nothing, one of two released, approved or generated only, all say not ready", async () => {
  transactions.set("tx-1", paidTx());
  await message(NOT_READY);
  await s.submitted("tx-1", 1);
  await s.submitted("tx-1", 2);
  await message(NOT_READY);
  await release(1);
  await message(NOT_READY);
  await s.reports.approve({ ...s.r("tx-1", 2), expectedVersion: 1 });
  await message(NOT_READY);
  await s.reports.generate(s.r("tx-1", 2));
  await message(NOT_READY);
});

test("paid and every report released: one combined PDF of the stored reports, not marked viewed, recorded as a patient download", async () => {
  await s.reports.publish(s.r("tx-1", 2));
  const r = await scan();
  assert.equal(r.status, 200, r.text.slice(0, 300));
  assert.equal(r.type, "application/pdf");
  assert.equal(r.headers.get("content-disposition"), 'attachment; filename="Lab-Reports-R-1001.pdf"');
  assert.match(r.headers.get("cache-control"), /no-store/);
  const a = await s.reports.downloadForLab(s.r("tx-1", 1)); const b = await s.reports.downloadForLab(s.r("tx-1", 2));
  assert.equal(parse(r.body).kids.length, a.version.pages + b.version.pages);
  const text = r.body.toString("latin1");
  for (const w of ["RPT-R-1001-1-1", "RPT-R-1001-2-1"]) assert.ok(text.includes(w), w);
  assert.ok(!text.includes("NOT APPROVED"));
  assert.equal((await s.reports.getReport(s.r())).report.stage, "published", "the reception hand-over marker is untouched");
  const audits = (await s.store.query("auditByTime", { startkey: [H], endkey: [H, {}], include_docs: true })).map((x) => x.doc).filter((d) => d.action === "report.download" && d.detail.audience === "patient");
  assert.equal(audits.length, 2); assert.equal(audits[0].actor.role, "patient");

  const head = await scan("tx-1", token, { method: "HEAD" });
  assert.equal(head.status, 200); assert.equal(head.body.length, 0); assert.equal(head.headers.get("content-length"), String(r.body.length));
  const after2 = (await s.store.query("auditByTime", { startkey: [H], endkey: [H, {}], include_docs: true })).map((x) => x.doc).filter((d) => d.action === "report.download" && d.detail.audience === "patient");
  assert.equal(after2.length, 2, "a HEAD request is not a download");
  for (const method of ["PUT", "DELETE"]) assert.equal((await scan("tx-1", token, { method })).status, 405, method);
});

test("a released report is still withheld when money is owed or the fee is reversed: checked on every download", async () => {
  transactions.set("tx-1", unpaid(999));
  await message("Your remaining balance is PKR 1.");
  transactions.set("tx-1", paidTx({ status: "void" }));
  await message(CANCELLED);
  transactions.set("tx-1", paidTx());
  assert.equal((await scan()).type, "application/pdf");
});

test("an open correction withholds the old report until the corrected one is released", async () => {
  const head = (await s.results.getResult(s.r())).result;
  const st = (await s.results.startCorrection({ ...s.r(), reason: "typing mistake", expectedRev: head.rev })).result;
  await message(NOT_READY);
  const d = (await s.results.saveDraft({ ...s.r(), values: { ...GOOD, N: "6" }, expectedRev: st.rev, correction: true })).result;
  await s.results.submitCorrection({ ...s.r(), expectedRev: d.rev });
  await message(NOT_READY);
  await release(1, "tx-1", 2);
  const r = await scan();
  assert.equal(r.type, "application/pdf");
  assert.ok(r.body.toString("latin1").includes("RPT-R-1001-1-2"));
  assert.ok(!r.body.toString("latin1").includes("RPT-R-1001-1-1)"), "the superseded report is not included");
});

test("an order with one test gets the stored report file itself, byte for byte", async () => {
  const one = tx({ _id: "tx-9", orderNumber: "R-1009", fee: { tests: [{ id: "alpha", name: "Test Alpha" }] } });
  await s.orders.syncFromTransaction(one);
  transactions.set("tx-9", paidTx({ ...one, grandTotal: 400, paidAmount: 400, fee: { ...one.fee, programme: 0, collected: 400 } }));
  const t9 = await links.tokenFor({ hospitalId: H, txId: "tx-9" });
  await s.sample("tx-9", [1], "received");      // the fixture's default samples two lines; this order has one
  await s.submitted("tx-9", 1);
  await message(NOT_READY, 200, "tx-9", t9);
  await release(1, "tx-9");
  const r = await scan("tx-9", t9);
  assert.ok(r.body.equals((await s.reports.downloadForLab(s.r("tx-9", 1))).buffer));
  assert.equal(r.headers.get("content-disposition"), 'attachment; filename="RPT-R-1009-1-1.pdf"');
});

test("anything that cannot be checked is refused: laboratory unavailable, order missing, damaged file", async () => {
  available = false;
  await message("Please try again later.", 503);
  available = true;
  transactions.set("tx-none", paidTx({ _id: "tx-none" }));            // billed, but the laboratory order does not exist yet
  await message(NOT_READY, 200, "tx-none", await links.tokenFor({ hospitalId: H, txId: "tx-none" }));
  const ver = await s.store.get("lms:reportver:tx-9:1:1");
  fs.appendFileSync(path.join(s.dir, ver.file.id), "x");
  const r = await message("Please try again later.", 503, "tx-9", await links.tokenFor({ hospitalId: H, txId: "tx-9" }));
  assert.ok(!r.text.includes("integrity"), "no internals");
});

test("the page escapes the hospital name and carries protective headers", async () => {
  transactions.set("tx-1", unpaid(0));
  const r = await message(PENDING);
  assert.ok(r.text.includes("Test &lt;Hospital&gt;"));
  assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
  assert.match(r.headers.get("x-robots-tag"), /noindex/);
});

test("the public listener serves the report link and NOTHING else", async () => {
  const url = `${publicBase}/r/tx-1/${token}`;
  const ok = await open(url);
  assert.equal(ok.status, 200); assert.ok(ok.text.includes(ASK));
  const typed = await type(url);                       // the public listener reads the CNIC form itself
  assert.equal(typed.status, 303);
  assert.ok((await open(`${url}${typed.headers.get("location")}`)).text.includes(PENDING));
  assert.equal((await type(url, "1".repeat(5000))).status, 400, "an oversized form is refused");
  for (const [method, url] of [["GET", "/"], ["POST", "/admin/register"], ["POST", "/admin/login"], ["POST", "/staff/login"], ["GET", "/events"], ["GET", "/transactions"], ["GET", "/public/hospital"], ["GET", "/sync-progress"], ["POST", "/login/unlock"], ["GET", "/lms/orders"], ["GET", "/r/"], ["GET", `/r/tx-1/${token}/more`]]) {
    assert.equal((await fetch(`${publicBase}${url}`, { method })).status, 404, `${method} ${url}`);
  }
  const bad = await fetch(`${publicBase}/r/%E0%A4%A/${token}`);
  assert.equal(bad.status, 400); assert.ok(!(await bad.text()).includes("at "), "no stack trace");
  // The HMS server mounts the same route before authentication; the authentication list itself is unchanged.
  const index = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");
  assert.ok(index.indexOf("reportRoutes.createReportRouter()") > 0 && index.indexOf("reportRoutes.createReportRouter()") < index.indexOf("app.use(authenticateToken)"));
  assert.ok(index.indexOf("reportRoutes.createReportRouter()") < index.indexOf("systemState.isBlocked"));
  assert.match(index, /REPORT_PUBLIC_HOST \|\| '127\.0\.0\.1'/);
});

test("the compact link printed on receipts: same order and token, all capitals, accepted on both listeners", async () => {
  const txId = "fe7045c8-5d5a-4252-97e9-b61f0f59a705";
  transactions.set(txId, unpaid(0, { _id: txId }));
  const t = await links.tokenFor({ hospitalId: H, txId });
  const url = reportUrlFor("https://reports.example.org", txId, t);
  assert.match(url, /^HTTPS:\/\/REPORTS\.EXAMPLE\.ORG\/R\/[A-Z2-7]{52}$/);
  assert.ok(/^[0-9A-Z $%*+\-./:]+$/.test(url), "only characters a QR code stores densely");
  const code = url.split("/R/")[1];
  assert.deepEqual(parseReportCode(code), { txId, token: t }, "nothing is lost: the same uuid and the same 128-bit token");
  assert.deepEqual(parseReportCode(code.toLowerCase()), { txId, token: t });
  for (const base2 of [base, publicBase]) {
    for (const p of [`/R/${code}`, `/r/${code.toLowerCase()}`, `/r/${txId}/${t}`]) {
      const res = await fetch(`${base2}${p}`);
      assert.equal(res.status, 200, p); assert.ok((await res.text()).includes(ASK), p);
      const typed = await type(`${base2}${p}`);
      assert.equal(typed.status, 303, p);
      assert.ok((await open(`${base2}${p}${typed.headers.get("location")}`)).text.includes(PENDING), p);
    }
  }
  // Altered, truncated, padded or foreign codes: the one "not valid" answer.
  const swap = (c, i) => `${c.slice(0, i)}${c[i] === "A" ? "B" : "A"}${c.slice(i + 1)}`;
  for (const bad of [swap(code, 3), swap(code, 40), code.slice(0, 51), `${code}A`, code.replace(/.$/, "1"), "A".repeat(52)]) {
    const res = await fetch(`${publicBase}/R/${bad}`);
    assert.equal(res.status, 404, bad); assert.ok((await res.text()).includes(INVALID), bad);
  }
  assert.equal(parseReportCode(`${code.slice(0, 25)}B${code.slice(26)}`), null, "only the exact spelling is accepted");
  // An order id that is not a uuid keeps the long form.
  assert.equal(reportUrlFor("http://host:8100", "tx-1", token), `http://host:8100/r/tx-1/${token}`);
});

/** A fresh paid order with its link, so one test's wrong tries and passes never touch another's. */
const order = async (id, over = {}) => {
  transactions.set(id, paidTx({ _id: id, ...over }));
  return `${base}/r/${id}/${await links.tokenFor({ hospitalId: H, txId: id })}`;
};

test("a scan asks for the CNIC first and shows nothing about the patient or the money", async () => {
  const url = await order("tx-ask");
  transactions.set("tx-ask", unpaid(0, { _id: "tx-ask" }));
  const r = await open(url);
  assert.equal(r.status, 200);
  assert.ok(r.text.includes("Enter your CNIC") && r.text.includes(ASK) && r.text.includes('<form method="post">'));
  assert.ok(r.text.includes("Test &lt;Hospital&gt;"));
  for (const secret of [PENDING, "Civil Person", "P-000001", "Download report", CNIC, "1234512345671"]) assert.ok(!r.text.includes(secret), secret);
  assert.match(r.headers.get("content-security-policy"), /form-action 'self'/);
  assert.match(r.headers.get("cache-control"), /no-store/);
  assert.equal((await open(`${url}?download=1`)).type.includes("text/html"), true, "download without a pass is the form");
});

test("a correct CNIC with or without dashes opens the Download report button; the button gives the file", async () => {
  transactions.set("tx-1", paidTx());
  const url = `${base}/r/tx-1/${token}`;
  for (const typedAs of [CNIC, "1234512345671", " 12345 1234567 1 "]) {
    const typed = await type(url, typedAs);
    assert.equal(typed.status, 303, typedAs);
    const next = typed.headers.get("location");
    assert.match(next, /^\?k=[0-9a-z]+\.[A-Za-z0-9_-]{43}$/);
    const page = await open(`${url}${next}`);
    assert.ok(page.text.includes("Your report is ready"), page.text.slice(0, 300));
    assert.ok(page.text.includes(`href="${next}&amp;download=1">Download report</a>`));
    assert.match(page.headers.get("content-security-policy"), /form-action 'none'/);
    assert.equal((await open(`${url}${next}&download=1`)).type, "application/pdf");
  }
});

test("wrong CNIC: tries are counted per order, the fifth locks it for 15 minutes, a short entry costs nothing", async () => {
  const url = await order("tx-lock");
  const short = await type(url, "12345");
  assert.ok(short.text.includes("Enter all 13 digits.") && short.text.includes(ASK));
  for (let i = 1; i < MAX_TRIES; i += 1) {
    const r = await type(url, "99999-9999999-9");
    const left = MAX_TRIES - i;
    assert.equal(r.status, 200);
    assert.ok(r.text.includes(`CNIC does not match. ${left} ${left === 1 ? "try" : "tries"} left.`), r.text);
    assert.equal(r.headers.get("location"), null);
  }
  const last = await type(url, "99999-9999999-9");
  assert.equal(last.status, 429); assert.ok(last.text.includes(LOCKED));
  const right = await type(url);
  assert.equal(right.status, 429, "locked even for the right CNIC"); assert.equal(right.headers.get("location"), null);
  assert.ok((await open(url)).text.includes(LOCKED));
  assert.equal((await type(await order("tx-lock-2"))).status, 303, "another order is not locked");
  clock += LOCK_MS + 1;
  assert.equal((await type(url)).status, 303);
});

test("the pass belongs to one order, cannot be altered, and expires", async () => {
  const url = await order("tx-pass");
  const other = await order("tx-pass-2");
  const k = (await type(url)).headers.get("location");
  assert.ok(!(await open(`${url}${k}`)).text.includes(ASK));
  const [when, sig] = k.slice(3).split(".");
  const later = (parseInt(when, 36) + 60000).toString(36);
  const bad = [`${other}${k}`, `${url}?k=${later}.${sig}`, `${url}?k=${when}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`, `${url}?k=x`, `${url}${k}&k=${when}.${sig}`];
  for (const address of bad) {
    for (const extra of ["", "&download=1"]) {
      const r = await open(`${address}${extra}`);
      assert.ok(r.text.includes(ASK) && r.type.includes("text/html"), address + extra);
    }
  }
  clock += PASS_MS + 1;
  assert.ok((await open(`${url}${k}`)).text.includes(ASK), "expired");
});

test("whose CNIC: the patient's record today, else the copy on the visit; none saved means reception", async () => {
  const none = await order("tx-none-cnic", { patient_id: "p-none" });
  patients.set("p-none", { _id: "p-none", cnic: "" });
  for (const r of [await open(none), await type(none)]) {
    assert.equal(r.status, 200); assert.ok(r.text.includes(NO_CNIC)); assert.ok(!r.text.includes(ASK));
  }
  patients.set("p-none", { _id: "p-none", cnic: "22222-2222222-2" });          // reception adds it: the old token works
  assert.ok((await open(none)).text.includes(ASK));
  assert.equal((await type(none, "22222-2222222-2")).status, 303);

  const copy = await order("tx-copy", { patient_id: "p-gone", patient_cnic: "33333-3333333-3" });
  assert.equal((await type(copy, "33333-3333333-3")).status, 303);
  const corrected = await order("tx-fixed", { patient_cnic: "44444-4444444-4" });  // the record was corrected since billing
  assert.equal((await type(corrected, "44444-4444444-4")).status, 200);
  assert.equal((await type(corrected)).status, 303);
  assert.equal((await type(await order("tx-short", { patient_id: "walk-in", patient_cnic: "12345" }))).status, 200);
});

test("a wrong link never reaches the CNIC form, whatever is typed", async () => {
  const r = await type(`${base}/r/tx-1/${"x".repeat(22)}`);
  assert.equal(r.status, 404); assert.ok(r.text.includes(INVALID)); assert.ok(!r.text.includes(ASK));
});

test("rate limits: per caller and overall; forwarding headers count only on the public listener", () => {
  let t = 0;
  const limit = createRateLimiter({ perClient: 2, overall: 3, now: () => t });
  assert.deepEqual([limit("a"), limit("a"), limit("a"), limit("b"), limit("c")], [true, true, false, true, false]);
  t = 61000;
  assert.equal(limit("a"), true);
  const req = { headers: { "x-forwarded-for": "1.1.1.1, 2.2.2.2" }, socket: { remoteAddress: "127.0.0.1" } };
  assert.equal(clientOf(req, true), "2.2.2.2"); assert.equal(clientOf(req, false), "127.0.0.1");
  assert.equal(clientOf({ headers: { "cf-connecting-ip": "9.9.9.9" }, socket: {} }, true), "9.9.9.9");
});

test("the address inside the QR code: the configured web address, else this server's hospital-network address", () => {
  const nics = {
    "VMware Network Adapter VMnet8": [{ family: "IPv4", address: "192.168.200.1", internal: false }],
    "Loopback": [{ family: "IPv4", address: "127.0.0.1", internal: true }],
    "Wi-Fi": [{ family: "IPv6", address: "fe80::1", internal: false }, { family: "IPv4", address: "192.168.1.20", internal: false }],
    "Ethernet": [{ family: "IPv4", address: "169.254.3.4", internal: false }],
  };
  assert.equal(lanAddress(nics), "192.168.1.20");
  assert.deepEqual(reportBase({ configured: "", port: 8100, interfaces: nics }), { base: "http://192.168.1.20:8100", source: "network" });
  assert.deepEqual(reportBase({ configured: "https://reports.example.org/", port: 8100, interfaces: nics }), { base: "https://reports.example.org", source: "configured" });
  assert.deepEqual(reportBase({ configured: "", interfaces: {} }), { base: "", source: "none" });
  assert.equal(normalizeBaseUrl(""), "");
  assert.equal(normalizeBaseUrl(" HTTP://Host:8180 "), "http://host:8180");
  for (const bad of ["reports.example.org", "ftp://x", "https://x/path", "https://x/?a=1", "https://user:pw@x", "javascript:alert(1)"]) assert.equal(normalizeBaseUrl(bad), null, bad);
});

test("staff receive the link of one order only if they handle its receipt; the settings address is the Super Admin's to change", async () => {
  const { FakeDb, mockDbConfig, freshRequire, mockRes } = require("./helpers/fakeDb");
  const dbSettings = new FakeDb({ "settings/byUserId": (docs) => docs.map((d) => ({ id: d._id, doc: { ...d } })) }).seed([{ _id: "set", createdBy: H, reportBaseUrl: "https://reports.example.org" }]);
  const dbTransactions = new FakeDb().seed([paidTx({ createdBy: "someone-else" }), { _id: "opd-1", adminId: H, category: { code: "general" }, fee: {} }]);
  mockDbConfig({ dbSettings, dbTransactions, dbAppointments: new FakeDb(), dbPatients: new FakeDb(), dbProducts: new FakeDb(), dbStock: new FakeDb(), dbExpenses: new FakeDb(), dbRefund: new FakeDb(), dbClaims: new FakeDb(), dbTransactionsRef: new FakeDb(), dbPatientsId: new FakeDb(), dbStaff: new FakeDb(), dbRollups: new FakeDb() });
  const lm = require("../lm");
  const real = lm.getServices;
  lm.getServices = () => ({ reportLinks: links });
  try {
    for (const m of ["utils/helpers", "utils/rollup", "utils/collections"]) freshRequire(m);
    const settings = freshRequire("controllers/settings.controller");
    const controller = freshRequire("controllers/transaction.controller");
    const get = async (user, id = "tx-1") => { const res = mockRes(); await controller.getReportLink({ user, params: { id } }, res); return res; };
    const lab = { ...recep, role: "staff", allowedOpds: ["laboratory"] };
    const ok = await get(lab);
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
    assert.match(ok.body.url, /^https:\/\/reports\.example\.org\/r\/tx-1\/[A-Za-z0-9_-]{22}$/);
    assert.equal(await links.verify({ hospitalId: H, txId: "tx-1", token: ok.body.url.split("/").pop() }), true);
    assert.equal((await get({ _id: "t", adminId: H, staffRole: "lab_technician" })).statusCode, 403);
    assert.equal((await get({ ...lab, allowedOpds: ["general"] })).statusCode, 403);
    assert.equal((await get({ ...lab, adminId: "other" })).statusCode, 404);
    assert.equal((await get(lab, "opd-1")).statusCode, 400);
    assert.equal((await get(lab, "missing")).statusCode, 404);

    const save = async (user, reportBaseUrl) => { const res = mockRes(); await settings.updatePrintSettings({ user, body: { reportBaseUrl, invoiceFooter: "x" } }, res); return res; };
    const superAdmin = { role: "admin", _id: H };
    const ms = { role: "staff", staffRole: "admin", _id: "ms", adminId: H };
    assert.equal((await save(ms, "https://evil.example")).statusCode, 403);
    assert.equal((await save(ms, "https://reports.example.org")).statusCode, 200, "saving the stored value is not a change");
    assert.equal((await save(superAdmin, "not a url")).statusCode, 400);
    assert.equal((await save(superAdmin, "https://new.example.org/")).statusCode, 200);
    assert.equal(dbSettings.all()[0].reportBaseUrl, "https://new.example.org");
    assert.equal((await save(superAdmin, "")).statusCode, 200);
    assert.equal(dbSettings.all()[0].reportBaseUrl, "");

    // Which QR code laboratory receipts carry: the Super Admin's choice only; the report code until chosen otherwise.
    const choose = async (user, labReceiptQr) => { const res = mockRes(); await settings.updatePrintSettings({ user, body: { labReceiptQr, invoiceFooter: "y" } }, res); return res; };
    const shown = async (user) => { const res = mockRes(); await settings.getReportAddress({ user }, res); return res.body.labReceiptQr; };
    assert.equal(await shown(superAdmin), "report", "nothing chosen yet");
    assert.equal((await choose(ms, "patient")).statusCode, 403);
    assert.equal((await choose(ms, "report")).statusCode, 200, "saving the current choice is not a change");
    assert.equal((await choose(superAdmin, "none")).statusCode, 400);
    assert.equal((await choose(superAdmin, "")).statusCode, 400);
    assert.equal(dbSettings.all()[0].labReceiptQr, undefined, "refused requests write nothing");
    assert.equal((await choose(superAdmin, "patient")).statusCode, 200);
    assert.equal(dbSettings.all()[0].labReceiptQr, "patient"); assert.equal(await shown(ms), "patient");
    assert.equal((await choose(ms, "report")).statusCode, 403);
    const text = mockRes(); await settings.updatePrintSettings({ user: ms, body: { invoiceFooter: "z" } }, text);
    assert.equal(text.statusCode, 200); assert.equal(dbSettings.all()[0].labReceiptQr, "patient", "editing receipt text leaves the choice alone");
    assert.equal((await get(lab)).statusCode, 200, "report links can still be made and keep working whatever receipts carry");
    assert.equal((await choose(superAdmin, "report")).statusCode, 200);
  } finally { lm.getServices = real; }
});
