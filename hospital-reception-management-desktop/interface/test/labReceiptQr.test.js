/**
 * The ONE QR code on a laboratory receipt: the Super Admin's choice between the report link and the patient ID.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { labQrMode, labQrValue, SAMPLE_REPORT_LINK } from "../src/utils/labReceiptQr.js";

const t = { _id: "t", patient_ref: "P-000001", _reportUrl: "HTTPS://X/R/ABC" };

test("the report code until the Super Admin chooses the patient ID", () => {
  for (const s of [null, undefined, {}, { labReceiptQr: "report" }, { labReceiptQr: "anything" }]) {
    assert.equal(labQrMode(s), "report");
    assert.equal(labQrValue(t, s), "HTTPS://X/R/ABC");
  }
  assert.equal(labQrMode({ labReceiptQr: "patient" }), "patient");
  assert.equal(labQrValue(t, { labReceiptQr: "patient" }), "P-000001");
});

test("one code only: the two are never mixed or substituted for each other", () => {
  assert.equal(labQrValue({ patient_ref: "P-000001" }, {}), "", "no link yet: nothing, never the patient ID instead");
  assert.equal(labQrValue({ _reportUrl: "HTTPS://X/R/ABC" }, { labReceiptQr: "patient" }), "", "a walk-in: no code, never the report link instead");
});

test("the stand-in on printer test slips is as long as a real link", () => {
  assert.equal(SAMPLE_REPORT_LINK.split("/R/")[1].length, 52);
});

test("the longer patient ID still makes the smallest QR code, so the receipt keeps its size", async () => {
  const { qrMatrix } = await import("../src/utils/escposRaster.js");
  for (const id of ["P-000001", "THQ-KH-AAA-0001", "THQ-KH-WWW-9999"]) assert.equal(qrMatrix(id, "M").size, 21, id);
});
