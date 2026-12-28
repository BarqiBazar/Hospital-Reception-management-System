import { test } from "node:test";
import assert from "node:assert";
import { barWidth, dashboardLabels, formatTime, recoveryStatus } from "../src/features/lm/utils/dashboardHelpers.js";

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

test("recovery card: unresolved operations are flagged, pending retries are informational, nothing waiting is calm, no data is harmless", () => {
  assert.equal(recoveryStatus({ unresolved: 2, retrying: 1 }).severity, "warning");
  assert.match(recoveryStatus({ unresolved: 2, retrying: 1 }).label, /2 need attention/);
  assert.equal(recoveryStatus({ unresolved: 0, retrying: 3 }).severity, "info");
  assert.equal(recoveryStatus({ unresolved: 0, retrying: 0 }).label, "Nothing waiting");
  assert.equal(recoveryStatus(null).available, false);
  assert.equal(recoveryStatus({ unresolved: "x", retrying: -4 }).unresolved, 0);
});
