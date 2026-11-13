import { test } from "node:test";
import assert from "node:assert";
import { barWidth, dashboardLabels, formatTime } from "../src/features/lms/utils/dashboardHelpers.js";

test("barWidth: zero stays empty, small values stay visible, the maximum is 100%", () => {
  assert.equal(barWidth(0, 10), "0%");
  assert.equal(barWidth(1, 1000), "2%");
  assert.equal(barWidth(10, 10), "100%");
  assert.equal(barWidth(50, 10), "100%");
  assert.equal(barWidth("x", 10), "0%");
  assert.equal(barWidth(5, 0), "0%");
});

test("every figure the server counts has a plain label", () => {
  for (const k of ["ordersReceived", "samplesRegistered", "samplesReceived", "samplesRejected", "resultsSubmitted", "correctionsSubmitted", "approvalsRecorded", "reportsGenerated", "reportsPublished", "receiptsConfirmed"]) {
    assert.ok(dashboardLabels.activity[k], k);
  }
});

test("formatTime never throws on bad input", () => {
  assert.equal(formatTime(null), "never");
  assert.equal(formatTime("not a date"), "never");
});
