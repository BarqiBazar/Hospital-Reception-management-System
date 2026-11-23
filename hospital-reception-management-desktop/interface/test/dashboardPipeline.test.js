/**
 * Dashboard: the pipeline stages, the "needs attention" total, the today-vs-yesterday change and the weekday labels.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { attentionTotal, pipelineStages, trendDelta, weekdayLabel } from "../src/features/lm/utils/dashboardHelpers.js";

const queues = (over = {}) => ({
  work: { awaitingSample: 2, readyForResult: 3, readyOrders: 2 },
  samples: { collected: 1, received: 0, processing: 0 },
  results: { drafts: 1, openCorrections: 2 },
  needsAction: { toApprove: 4, toGenerate: 1, toPublish: 2, waitingForReception: 17 },
  ...over,
});

test("five stages in the order a test travels, each with a deep link", () => {
  const st = pipelineStages(queues());
  assert.deepEqual(st.map((s) => s.key), ["awaitingSample", "toReceive", "readyForResult", "drafts", "withReception"]);
  assert.deepEqual(st.map((s) => s.step), [1, 2, 3, 4, 5]);
  assert.deepEqual(st.map((s) => s.value), [2, 1, 3, 3, 17]);
  for (const s of st) assert.match(s.to, /^\/lms\//);
  assert.equal(st[0].to, "/lms/orders?status=received");
  assert.equal(st[1].to, "/lms/samples?status=collected");
  assert.equal(st[4].to, "/lms/reports?tab=approved");
});

test("attention counts the technician's own work and leaves out what only reception can do", () => {
  assert.equal(attentionTotal(pipelineStages(queues())), 2 + 1 + 3 + 3);
  assert.equal(attentionTotal(pipelineStages(queues({ needsAction: { waitingForReception: 50 } }))), 2 + 1 + 3 + 3, "published reports alone are not 'attention'");
});

test("an empty or older server answer gives zeros, never NaN", () => {
  for (const q of [undefined, null, {}, { needsAction: {} }]) {
    const st = pipelineStages(q);
    assert.equal(st.length, 5);
    assert.ok(st.every((s) => s.value === 0), JSON.stringify(q));
    assert.equal(attentionTotal(st), 0);
  }
  assert.equal(attentionTotal(undefined), 0);
});

test("today against yesterday", () => {
  const trend = [{ resultsSubmitted: 0 }, { resultsSubmitted: 2 }, { resultsSubmitted: 5 }];
  assert.deepEqual(trendDelta(trend, "resultsSubmitted"), { today: 5, yesterday: 2, diff: 3, direction: "up" });
  assert.equal(trendDelta([{ a: 4 }, { a: 1 }], "a").direction, "down");
  assert.equal(trendDelta([{ a: 2 }, { a: 2 }], "a").direction, "same");
  assert.deepEqual(trendDelta(undefined, "a"), { today: 0, yesterday: 0, diff: 0, direction: "same" });
  assert.equal(trendDelta([{ a: 3 }], "a").yesterday, 0, "a single day has no yesterday");
});

test("weekday labels come from the local date and survive bad input", () => {
  assert.equal(weekdayLabel("2026-11-22"), "Sun");
  assert.equal(weekdayLabel("2026-11-23"), "Mon");
  assert.equal(weekdayLabel("nonsense"), "");
  assert.equal(weekdayLabel(undefined), "");
});
