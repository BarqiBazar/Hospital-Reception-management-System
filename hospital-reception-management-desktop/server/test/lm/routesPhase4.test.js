const { test, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const express = require("express");
const { createLmRouter } = require("../../lm/routes");
const { setup, tx, GOOD } = require("./phase4Env");

/** Result routes over HTTP on Express 4: every route against every kind of account, and the whole flow. */
const USERS = {
  superadmin: { role: "admin", _id: "admin-1", name: "Super Admin" },
  tech: { _id: "t-1", adminId: "admin-1", staffRole: "lab_technician", name: "Tech One", permissions: { laborders: { view: true, create: true, edit: true } } },
  viewOnly: { _id: "t-2", adminId: "admin-1", staffRole: "lab_technician", name: "Viewer", permissions: { laborders: { view: true } } },
  createOnly: { _id: "t-3", adminId: "admin-1", staffRole: "lab_technician", name: "Creator", permissions: { laborders: { view: true, create: true } } },
  editOnly: { _id: "t-4", adminId: "admin-1", staffRole: "lab_technician", name: "Editor", permissions: { laborders: { view: true, edit: true } } },
  noView: { _id: "t-5", adminId: "admin-1", staffRole: "lab_technician", name: "NoView", permissions: { laborders: { create: true, edit: true } } },
  noFlags: { _id: "t-6", adminId: "admin-1", staffRole: "lab_technician", permissions: {} },
  receptionist: { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", permissions: { laborders: { view: true, create: true, edit: true }, labreports: { view: true, edit: true } } },
  ms: { _id: "ms-1", adminId: "admin-1", staffRole: "admin", permissions: { laborders: { view: true, create: true, edit: true }, staff: { view: true } } },
  accountant: { _id: "a-1", adminId: "admin-1", staffRole: "accountant", permissions: { financialreports: { view: true } } },
  // a technician of ANOTHER hospital (the Super Admin of either hospital is refused these routes altogether: results are technician work)
  otherHospital: { _id: "t-9", adminId: "admin-2", staffRole: "lab_technician", name: "Other Tech", permissions: { laborders: { view: true, create: true, edit: true } } },
};
const ALL = Object.keys(USERS);
let s; let server; let base;

before(async () => {
  s = await setup();
  await s.sample("tx-1", [1, 2], "received");
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { const h = req.headers["x-test-user"]; if (h) req.user = USERS[h]; next(); });
  app.use("/lms", createLmRouter({ orders: s.orders, audit: s.audit, backup: {}, fetchTransactions: async () => [], samples: s.samples, results: s.results }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((r) => server.close(r)); await s.cleanup(); });

const call = async (method, path, user, body) => {
  const hasBody = method !== "GET" && method !== "HEAD" && body !== undefined && body !== null;
  const res = await fetch(`${base}/lms${path}`, { method, headers: { "content-type": "application/json", ...(user ? { "x-test-user": user } : {}) }, body: hasBody ? JSON.stringify(body) : undefined });
  let json = null; try { json = await res.json(); } catch (e) { /* empty */ }
  return { status: res.status, json, headers: res.headers };
};
const R = (tx_ = "tx-1", line = 1) => `/orders/${tx_}/lines/${line}/result`;

test("UNAUTHENTICATED: every result route answers 401", async () => {
  for (const [m, p] of [["GET", "/results/desks"], ["GET", "/results/search?orderNumber=R-1001"], ["GET", R()], ["GET", `${R()}/versions/1`], ["POST", `${R()}/check`], ["PUT", `${R()}/draft`], ["POST", `${R()}/submit`], ["POST", `${R()}/correction`], ["PUT", `${R()}/correction/draft`], ["POST", `${R()}/correction/submit`], ["POST", `${R()}/correction/discard`]]) {
    assert.equal((await call(m, p, null, {})).status, 401, `${m} ${p}`);
  }
});

test("PERMISSION MATRIX - VIEW routes: search, desks, open a result, check, versions (view flag; create/edit alone are not enough)", async () => {
  const allowed = ["tech", "viewOnly", "createOnly", "editOnly", "otherHospital"];   // never the Super Admin
  const rows = [["GET", "/results/desks"], ["GET", "/results/search?orderNumber=R-1001"], ["GET", R(), null, 200], ["POST", `${R()}/check`, { values: {} }, 200]];
  for (const [m, p, b] of rows) for (const u of ALL) {
    const r = await call(m, p, u, b);
    if (allowed.includes(u)) assert.ok([200, 404].includes(r.status) && r.status !== 403, `${m} ${p} as ${u} should be allowed, got ${r.status}`);
    else assert.equal(r.status, 403, `${m} ${p} as ${u} must be forbidden, got ${r.status}`);
  }
});

test("PERMISSION MATRIX - ENTER routes (save draft, submit): create flag + view flag", async () => {
  const allowed = ["tech", "createOnly", "otherHospital"];   // (another hospital's technician holds the permission; the order is simply not theirs: 404)
  for (const [m, p, b] of [["PUT", `${R("tx-1", 2)}/draft`, { values: {} }], ["POST", `${R("tx-1", 2)}/submit`, { expectedRev: "x" }]]) for (const u of ALL) {
    const r = await call(m, p, u, b);
    if (allowed.includes(u)) assert.notEqual(r.status, 403, `${m} ${p} as ${u} should be allowed`);
    else assert.equal(r.status, 403, `${m} ${p} as ${u} must be forbidden, got ${r.status}`);
  }
});

test("PERMISSION MATRIX - CORRECTION routes: edit flag + view flag (a technician who may only create cannot correct)", async () => {
  const allowed = ["tech", "editOnly", "otherHospital"];
  for (const [m, p, b] of [["POST", `${R()}/correction`, { reason: "reason text", expectedRev: "x" }], ["PUT", `${R()}/correction/draft`, { values: {}, expectedRev: "x" }], ["POST", `${R()}/correction/submit`, { expectedRev: "x" }], ["POST", `${R()}/correction/discard`, { expectedRev: "x" }]]) for (const u of ALL) {
    const r = await call(m, p, u, b);
    if (allowed.includes(u)) assert.notEqual(r.status, 403, `${m} ${p} as ${u} should be allowed`);
    else assert.equal(r.status, 403, `${m} ${p} as ${u} must be forbidden, got ${r.status}`);
  }
});

test("THE SUPER ADMIN cannot search, open, enter, submit or correct results (technician work, enforced on the server)", async () => {
  for (const [m, p, b] of [["GET", "/results/desks"], ["GET", "/results/search?orderNumber=R-1001"], ["GET", "/results/waiting"], ["GET", R()], ["PUT", `${R("tx-1", 2)}/draft`, { values: {} }], ["POST", `${R("tx-1", 2)}/submit`, { expectedRev: "x" }], ["POST", `${R()}/correction`, { reason: "reason text", expectedRev: "x" }]]) {
    assert.equal((await call(m, p, "superadmin", b)).status, 403, `${m} ${p}`);
  }
});

test("NO ROUTE EDITS A SUBMITTED RESULT OR A VERSION: PUT/PATCH/DELETE on the result and its versions do not exist", async () => {
  for (const [m, p] of [["PUT", R()], ["PATCH", R()], ["DELETE", R()], ["POST", R()], ["PUT", `${R()}/versions/1`], ["PATCH", `${R()}/versions/1`], ["DELETE", `${R()}/versions/1`], ["POST", `${R()}/versions/1`], ["DELETE", `${R()}/draft`]]) {
    const r = await call(m, p, "superadmin", { values: { N: "1" } });
    assert.ok([404, 405].includes(r.status), `${m} ${p} -> ${r.status}`);
  }
});

test("FLOW over HTTP: open the form, save an incomplete draft, live check, validation blocks, submit, read-only", async () => {
  const form = await call("GET", R(), "tech");
  assert.equal(form.status, 200); assert.equal(form.json.canStart, true); assert.equal(form.json.test.version, 1);
  assert.equal(form.json.definition.sections[0].fields.length, 7); assert.equal(form.json.patientBasis.gender, "male");
  assert.ok(!/"price"/i.test(JSON.stringify(form.json)));
  assert.equal(form.headers.get("cache-control"), "no-store");

  const d1 = await call("PUT", `${R()}/draft`, "tech", { values: { D: "9" } });
  assert.equal(d1.status, 200); assert.equal(d1.json.result.status, "draft"); assert.equal(d1.json.canSubmit, false);
  assert.equal(d1.json.warnings[0].kind, "above"); assert.match(d1.json.warnings[0].message, /Outside the reference range/);
  const chk = await call("POST", `${R()}/check`, "tech", { values: { N: "9.5", D: "3.5", DD: "One" } });
  assert.equal(chk.json.canSubmit, false); assert.ok(chk.json.errors.some((e) => /whole number/.test(e.message)));

  const stale = await call("PUT", `${R()}/draft`, "tech", { values: { N: "1" }, expectedRev: "1-bogus" });
  assert.equal(stale.status, 409); assert.equal(stale.json.code, "LMS_STALE_DRAFT");
  const bad = await call("PUT", `${R()}/draft`, "tech", { values: { ZZ: "1" }, expectedRev: d1.json.result.rev });
  assert.equal(bad.status, 400); assert.equal(bad.json.code, "LMS_VALIDATION");

  const d2 = await call("PUT", `${R()}/draft`, "tech", { values: { N: "5", D: "9", DD: "One" }, expectedRev: d1.json.result.rev });
  assert.equal(d2.json.canSubmit, true);
  const inval = await call("PUT", `${R()}/draft`, "tech", { values: { N: "1.5", D: "3.5", DD: "One" }, expectedRev: d2.json.result.rev });
  const blocked = await call("POST", `${R()}/submit`, "tech", { expectedRev: inval.json.result.rev });
  assert.equal(blocked.status, 422); assert.equal(blocked.json.code, "LMS_RESULT_INVALID"); assert.match(blocked.json.details.errors[0].message, /whole number/);
  const d3 = await call("PUT", `${R()}/draft`, "tech", { values: { N: "5", D: "9", DD: "One" }, expectedRev: inval.json.result.rev });
  const ok = await call("POST", `${R()}/submit`, "tech", { expectedRev: d3.json.result.rev });
  assert.equal(ok.status, 200); assert.equal(ok.json.result.status, "submitted"); assert.equal(ok.json.version.version, 1); assert.equal(ok.json.warnings.length, 1, "warning shown, not blocking");

  const locked = await call("PUT", `${R()}/draft`, "tech", { values: { N: "1" }, expectedRev: ok.json.result.rev });
  assert.equal(locked.status, 409); assert.equal(locked.json.code, "LMS_RESULT_LOCKED");
  assert.equal((await call("POST", `${R()}/submit`, "tech", { expectedRev: ok.json.result.rev })).json.code, "LMS_ALREADY_SUBMITTED");
  const v = await call("GET", `${R()}/versions/1`, "viewOnly");
  assert.equal(v.status, 200); assert.deepEqual(v.json.version.values, { N: "5", D: "9", DD: "One" });
  assert.equal((await call("GET", `${R()}/versions/2`, "tech")).status, 404);
  assert.equal((await call("GET", `${R()}/versions/abc`, "tech")).status, 400);
});

test("FLOW over HTTP: correction with a reason -> version 2; the permission to submit it is 'edit'", async () => {
  const cur = (await call("GET", R(), "tech")).json.result;
  assert.equal((await call("POST", `${R()}/correction`, "createOnly", { reason: "a valid reason", expectedRev: cur.rev })).status, 403);
  assert.equal((await call("POST", `${R()}/correction`, "tech", { reason: "", expectedRev: cur.rev })).status, 400);
  const st = await call("POST", `${R()}/correction`, "tech", { reason: "typing mistake", expectedRev: cur.rev });
  assert.equal(st.status, 200); assert.equal(st.json.result.status, "correcting");
  assert.equal((await call("PUT", `${R()}/draft`, "tech", { values: { N: "6" }, expectedRev: st.json.result.rev })).json.code, "LMS_RESULT_LOCKED", "a normal draft save cannot change a result under correction");
  const cd = await call("PUT", `${R()}/correction/draft`, "tech", { values: { N: "6", D: "3.5", DD: "Two" }, expectedRev: st.json.result.rev });
  assert.equal(cd.status, 200);
  assert.equal((await call("POST", `${R()}/correction/submit`, "createOnly", { expectedRev: cd.json.result.rev })).status, 403);
  const done = await call("POST", `${R()}/correction/submit`, "editOnly", { expectedRev: cd.json.result.rev });
  assert.equal(done.status, 200, JSON.stringify(done.json)); assert.equal(done.json.version.version, 2); assert.equal(done.json.version.reason, "typing mistake");
  assert.deepEqual(done.json.version.changes.map((c) => c.fieldCode).sort(), ["D", "DD", "N"]);
  const view = await call("GET", R(), "viewOnly");
  assert.deepEqual(view.json.versions.map((x) => x.version), [1, 2]);
  assert.deepEqual((await call("GET", `${R()}/versions/1`, "viewOnly")).json.version.values, { N: "5", D: "9", DD: "One" }, "version 1 is unchanged");
});

test("FLOW over HTTP: discarding a correction", async () => {
  const cur = (await call("GET", R(), "tech")).json.result;
  const st = await call("POST", `${R()}/correction`, "tech", { reason: "second thoughts", expectedRev: cur.rev });
  const out = await call("POST", `${R()}/correction/discard`, "editOnly", { expectedRev: st.json.result.rev });
  assert.equal(out.status, 200); assert.equal(out.json.result.status, "submitted"); assert.equal(out.json.result.currentVersion, 2);
  assert.equal((await call("POST", `${R()}/correction/discard`, "tech", { expectedRev: out.json.result.rev })).json.code, "LMS_NO_CORRECTION");
});

test("SEARCH over HTTP: by order number, patient ID and token; token search needs all three parts", async () => {
  await s.orders.syncFromTransaction(tx({ _id: "tx-t", orderNumber: "R-T", tokenNumber: 41, createdAt: "2026-11-03T10:00:00.000Z", opd: { id: "opd-general", name: "General OPD" } }));
  const a = await call("GET", "/results/search?orderNumber=R-1001", "tech");
  assert.equal(a.status, 200); assert.equal(a.json.orders[0].lines[0].resultStatus, "submitted"); assert.equal(a.json.orders[0].lines[1].resultStatus, "draft", "(line 2 holds the empty draft that the permission-matrix test saved as an allowed user)");
  assert.equal((await call("GET", "/results/search?patientRef=P-000001", "tech")).json.orders.length >= 1, true);
  const tok = await call("GET", "/results/search?token=41&desk=opd-general&month=2026-11", "tech");
  assert.deepEqual(tok.json.orders.map((o) => o.orderNumber), ["R-T"]);
  for (const q of ["token=41", "token=41&desk=opd-general", "token=41&month=2026-11", "desk=opd-general&month=2026-11"]) {
    const r = await call("GET", `/results/search?${q}`, "tech");
    assert.equal(r.status, 400, q); assert.equal(r.json.code, "LMS_TOKEN_SEARCH", q); assert.ok(Array.isArray(r.json.details.missing));
  }
  assert.equal((await call("GET", "/results/search?token=41&desk=opd-general&month=2026-13", "tech")).status, 400);
  assert.equal((await call("GET", "/results/search", "tech")).status, 400);
  assert.equal((await call("GET", "/results/search?orderNumber=R-1&patientRef=P-1", "tech")).status, 400);
  assert.equal((await call("GET", "/results/search?token=41&desk=opd-general&month=2026-11", "otherHospital")).json.orders.length, 0);
  const desks = await call("GET", "/results/desks", "viewOnly");
  assert.deepEqual(desks.json.desks.map((d) => d.deskId).sort(), ["opd-general", "opd-laboratory"]);
});

test("a result of another hospital cannot be read or written over HTTP", async () => {
  assert.equal((await call("GET", R(), "otherHospital")).status, 404);
  assert.equal((await call("PUT", `${R()}/draft`, "otherHospital", { values: {} })).status, 404);
  assert.equal((await call("GET", `${R()}/versions/1`, "otherHospital")).status, 404);
});

test("input hygiene: bad ids, bad bodies and internal errors never leak details", async () => {
  assert.equal((await call("GET", "/orders/..%2Fx/lines/1/result", "tech")).status, 400);
  assert.equal((await call("GET", "/orders/tx-1/lines/abc/result", "tech")).status, 400);
  assert.equal((await call("PUT", `${R("tx-1", 2)}/draft`, "tech", [1, 2])).status, 400, "an array body is not an object");
  const realGet = s.results.getResult;
  s.results.getResult = async () => { throw new Error("secret C:\\path\\leveldb failure"); };
  try { const r = await call("GET", R(), "tech"); assert.equal(r.status, 500); assert.equal(r.json.message, "Internal server error"); assert.ok(!JSON.stringify(r.json).includes("leveldb")); } finally { s.results.getResult = realGet; }
});

test("audit over HTTP: results actions are attributed to the signed-in account", async () => {
  const entries = (await s.store.allLmDocs()).filter((x) => x.type === "lms_audit" && x.action.startsWith("result."));
  assert.ok(entries.some((e) => e.action === "result.submit" && e.actor.id === "t-1"));
  assert.ok(entries.some((e) => e.action === "result.correction.submit" && e.actor.id === "t-4" && e.actor.name === "Editor"), "the correction was submitted by the 'edit' technician");
  assert.ok(entries.some((e) => e.action === "result.correction.discard"));
  void GOOD;
});
