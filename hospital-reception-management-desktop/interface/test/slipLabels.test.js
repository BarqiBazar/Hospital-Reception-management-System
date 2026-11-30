/**
 * What the reception slips SAY, read back from the real composers: the raw printer bytes and the rendered A5 and roll slips.
 * Every registration slip writes the patient ID as "ID: …", and the laboratory token carries no "Lab No".
 */
import test from "node:test";
import assert from "node:assert/strict";
import { loadFromApp } from "./support/bundle.js";

const loadSlips = () => loadFromApp(`
  export * from "@/features/feecollection/escposSlips";
  export * from "@/features/feecollection/components/OutDoorTicket";
  export * from "@/features/feecollection/components/PatientHistorySheet";
  export * from "@/features/feecollection/components/LabTicket";
  export * from "@/features/feecollection/components/PageSlip";
  export { createElement } from "react";
  export { renderToStaticMarkup } from "react-dom/server";
`);

const SETTINGS = { clinicName: "Test Hospital", clinicLocation: "Town" };
const visit = (code, name) => ({
  _id: "t1", patient_ref: "THQ-KH-AAA-0001", patient_name: "Sana Newface", patient_father: "Khan", patient_age: 30, patient_gender: "female",
  tokenNumber: 7777, receiptNumber: "T-123-2026", createdAt: "2026-11-30T09:15:00.000Z", category: { code, name },
  fee: { tests: code === "laboratory" ? [{ name: "CBC", price: 400 }] : [], total: 400 }, paymentStatus: "paid",
});
const OPD = visit("general", "General OPD");
const ER = visit("emergency", "Emergency OPD");
const LAB = visit("laboratory", "Laboratory");

const OLD_LABELS = /Lab ?No|Lab ID|CRP:|CRP No|B\. ?No/i;
const words = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("raw printer slips: every desk prints ID:, and the laboratory token has no Lab No", async () => {
  const slips = await loadSlips();
  for (const t of [OPD, ER, LAB]) {
    const paper = Buffer.from(slips.escposForTransaction(t, SETTINGS)).toString("latin1");
    assert.ok(paper.includes("ID: THQ-KH-AAA-0001"), `${t.category.code}: the ID line is missing`);
    assert.doesNotMatch(paper, OLD_LABELS, t.category.code);
    assert.ok(paper.includes("Date:"), `${t.category.code}: the date is missing`);
    assert.equal(paper.includes("Serial:"), t !== LAB, `${t.category.code}: only the OPD and emergency tokens carry a serial`);
    if (t === LAB) assert.ok(!paper.includes("7777"), "the laboratory token number is not printed");
  }
});

test("roll and A5 / A4 slips: the same two rules", async () => {
  const slips = await loadSlips();
  const render = (Component, t) => words(slips.renderToStaticMarkup(slips.createElement(Component, { transaction: t, settings: SETTINGS })));
  for (const [Component, t] of [[slips.OutDoorTicket, OPD], [slips.PatientHistorySheet, ER], [slips.LabTicket, LAB]]) {
    const text = render(Component, t);
    assert.match(text, /ID: THQ-KH-AAA-0001/, t.category.code);
    assert.doesNotMatch(text, OLD_LABELS, t.category.code);
    assert.match(text, /Date:/, t.category.code);
    assert.equal(text.includes("7777"), t !== LAB, t.category.code);
  }
  for (const t of [OPD, ER, LAB]) {
    const text = render(slips.PageSlip, t);
    assert.match(text, /\bID THQ-KH-AAA-0001/, t.category.code);
    assert.doesNotMatch(text, OLD_LABELS, t.category.code);
    assert.equal(text.includes("7777"), t !== LAB, t.category.code);
  }
});
