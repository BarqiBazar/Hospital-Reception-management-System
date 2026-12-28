/**
 * @module LM/Config/TestUsage
 * How many orders used a test. An order line points at its test by the stable price-list id (`hmsTestId`) or, on old lines that have none, by name.
 * This is the proof the test service needs before it may PERMANENTLY delete a test definition: a test that was ever on an order is needed by that
 * order's results and reports and is never deleted. Read-only.
 */
const norm = (s) => String(s || "").trim().toLowerCase();

const createTestUsage = ({ store }) => async (hospitalId, test) => {
  const rows = await store.query("ordersByTime", { startkey: [hospitalId], endkey: [hospitalId, {}], include_docs: true, limit: 100000 });
  const name = norm(test.hmsTestName);
  let used = 0;
  for (const r of rows) {
    const o = r.doc;
    if (!o || o.hospitalId !== hospitalId) continue;
    if ((o.tests || []).some((l) => (l.hmsTestId ? l.hmsTestId === test.hmsTestId : !!name && norm(l.name) === name))) used += 1;
  }
  return used;
};

module.exports = { createTestUsage };
