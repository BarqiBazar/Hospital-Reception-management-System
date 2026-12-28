/**
 * "Approval done - release": the chain approve -> generate -> publish, with a fake API. Fixtures are fake.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { releaseReport, releaseSteps, releaseSummary } from "../src/features/lm/utils/releaseReport.js";

const fakeApi = (failAt) => {
  const calls = [];
  const step = (key, ...args) => { calls.push([key, ...args]); if (failAt === key) throw new Error(`${key} failed`); return Promise.resolve({}); };
  return { calls, api: { approve: (...a) => step("approve", ...a), generate: (...a) => step("generate", ...a), publish: (...a) => step("publish", ...a) } };
};

test("which steps remain depends on the stage", () => {
  assert.deepEqual(releaseSteps("awaiting_approval"), ["approve", "generate", "publish"]);
  assert.deepEqual(releaseSteps("approved"), ["generate", "publish"]);
  assert.deepEqual(releaseSteps("generated"), ["publish"]);
  for (const s of ["published", "viewed", "confirmed", "superseded", "no_result", undefined]) assert.deepEqual(s === undefined ? releaseSteps("x") : releaseSteps(s), []);
});

test("a full release runs approve (bound to the submitted version, with the optional pathologist), generate, publish, in that order", async () => {
  const { api, calls } = fakeApi();
  const r = await releaseReport({ api, txId: "tx-1", lineNo: 2, resultVersion: 3, note: "paper approval", pathologistCode: "PATH1", design: "blue-classic" });
  assert.deepEqual(r, { ok: true, done: ["approve", "generate", "publish"], failedAt: null, error: null });
  assert.deepEqual(calls, [["approve", "tx-1", 2, 3, "paper approval", "PATH1"], ["generate", "tx-1", 2, "blue-classic"], ["publish", "tx-1", 2]]);
});

test("the note, pathologist and design are optional and simply omitted", async () => {
  const { api, calls } = fakeApi();
  await releaseReport({ api, txId: "t", lineNo: 1, resultVersion: 1, note: "", pathologistCode: "", design: "" });
  assert.deepEqual(calls[0], ["approve", "t", 1, 1, undefined, undefined]);
  assert.deepEqual(calls[1], ["generate", "t", 1, undefined]);
});

test("it stops at the first failure and reports what was done (nothing later is attempted)", async () => {
  for (const [failAt, done, attempted] of [["approve", [], ["approve"]], ["generate", ["approve"], ["approve", "generate"]], ["publish", ["approve", "generate"], ["approve", "generate", "publish"]]]) {
    const { api, calls } = fakeApi(failAt);
    const r = await releaseReport({ api, txId: "t", lineNo: 1, resultVersion: 1 });
    assert.equal(r.ok, false);
    assert.equal(r.failedAt, failAt);
    assert.deepEqual(r.done, done);
    assert.deepEqual(calls.map((c) => c[0]), attempted);
    assert.equal(r.error.message, `${failAt} failed`);
  }
});

test("finishing a half-released report only runs the remaining steps (never approves twice)", async () => {
  const a = fakeApi(); await releaseReport({ api: a.api, txId: "t", lineNo: 1, resultVersion: 1, stage: "approved" });
  assert.deepEqual(a.calls.map((c) => c[0]), ["generate", "publish"]);
  const g = fakeApi(); await releaseReport({ api: g.api, txId: "t", lineNo: 1, resultVersion: 1, stage: "generated" });
  assert.deepEqual(g.calls.map((c) => c[0]), ["publish"]);
  const p = fakeApi(); const r = await releaseReport({ api: p.api, txId: "t", lineNo: 1, resultVersion: 1, stage: "published" });
  assert.deepEqual(p.calls, []); assert.equal(r.ok, true); assert.deepEqual(r.done, []);
});

test("the message says exactly what happened and what is left", () => {
  assert.equal(releaseSummary({ ok: true, done: ["approve", "generate", "publish"] }).severity, "success");
  assert.match(releaseSummary({ ok: true, done: ["generate", "publish"] }).detail, /^PDF generated and published/);
  assert.equal(releaseSummary({ ok: true, done: [] }).summary, "Nothing to release");
  const half = releaseSummary({ ok: false, done: ["approve"], failedAt: "generate" }, "The result changed.");
  assert.equal(half.severity, "warn");
  assert.match(half.summary, /generating the pdf did not complete/i);
  assert.match(half.detail, /manual approval recorded/);
  assert.match(half.detail, /The result changed\./);
  assert.match(half.detail, /Finish release/);
  assert.match(releaseSummary({ ok: false, done: [], failedAt: "approve" }).detail, /^Nothing was changed\./);
});

test("wording: the approval is only ever 'recorded', never signed or approved by the software", () => {
  const all = JSON.stringify([releaseSummary({ ok: true, done: ["approve", "generate", "publish"] }), releaseSummary({ ok: false, done: ["approve"], failedAt: "publish" })]);
  assert.ok(!/signature|signed|auto-?approv/i.test(all));
});
