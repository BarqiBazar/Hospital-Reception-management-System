const { test } = require("node:test");
const assert = require("node:assert");
const { setup, H, pdfText, recep } = require("./phase5Env");

test("reception search: visible as soon as submitted; Pending Approval = preliminary copy, Approved = final; filters", async () => {
  const s = await setup();
  try {
    await s.submitted("tx-1", 1);                                        // result submitted, no approval recorded
    let rows = await s.reports.deskSearch({ hospitalId: H, user: recep });
    assert.equal(rows.length >= 1, true);
    const row = () => rows.find((r) => r.transactionId === "tx-1" && r.lineNo === 1);
    assert.equal(row().status, "pending_approval"); assert.equal(row().final, false); assert.equal(row().canDownload, true, "a submitted result is viewable at once"); assert.equal(row().source, "copy"); assert.equal(row().reportNo, 0); assert.ok(row().design, "design = order choice or hospital default");
    const early = await s.reports.downloadForReception(s.r("tx-1", 1, recep));
    assert.ok(early.buffer.toString("latin1").startsWith("%PDF-1.4"));
    assert.ok(pdfText(early.buffer).join(String.fromCharCode(10)).includes("NOT APPROVED"), "the copy is stamped NOT APPROVED");
    assert.ok(!JSON.stringify(rows).includes('"values"'), "no result values in the list");

    await s.reports.approve({ ...s.r(), expectedVersion: 1 });
    rows = await s.reports.deskSearch({ hospitalId: H, user: recep });
    assert.equal(row().status, "approved"); assert.equal(row().final, true, "recorded manual approval = Approved / Final"); assert.equal(row().approvalStatus, "Approved");
    const appr = await s.reports.downloadForReception(s.r("tx-1", 1, recep));
    const apprText = pdfText(appr.buffer).join(String.fromCharCode(10));
    assert.ok(apprText.includes("Approved (manual approval recorded)") && !apprText.includes("NOT APPROVED"), "the approved copy carries the approved status label, not the preliminary stamp");
    assert.ok(!/Manual approval completed|Result entered|Order no|Sample ID/.test(apprText), "the approval notice, who entered it and the order / sample block are not printed");
    await s.reports.generate(s.r());

    await s.reports.publish(s.r());
    rows = await s.reports.deskSearch({ hospitalId: H, user: recep });
    assert.equal(row().status, "approved"); assert.equal(row().canDownload, true); assert.equal(row().approvalStatus, "Approved");
    assert.ok(row().design, "the design stored with the report is reported"); assert.ok(row().designName);
    assert.ok(row().reportDate);

    const q = (extra) => s.reports.deskSearch({ hospitalId: H, user: recep, ...extra });
    assert.equal((await q({ status: "approved" })).filter((r) => r.transactionId === "tx-1").length, 1);
    assert.equal((await q({ status: "pending" })).filter((r) => r.transactionId === "tx-1" && r.lineNo === 1).length, 0);
    assert.equal((await q({ orderNumber: "NOPE" })).length, 0);
    assert.equal((await q({ test: "zzzz" })).length, 0);
    assert.equal((await q({ from: "2999-01-01" })).length, 0);
    assert.equal((await q({ to: "2000-01-01" })).length, 0);
    await assert.rejects(() => q({ status: "bogus" }), (e) => e.code === "LMS_BAD_QUERY");
    await assert.rejects(() => q({ from: "not-a-date" }), (e) => e.code === "LMS_BAD_QUERY");
    assert.equal((await s.reports.deskSearch({ hospitalId: "other-hospital", user: recep })).length, 0, "another hospital sees nothing");
  } finally { await s.cleanup(); }
});
