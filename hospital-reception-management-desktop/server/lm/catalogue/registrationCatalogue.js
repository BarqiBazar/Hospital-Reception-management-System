/**
 * @module LM/Catalogue/Registration
 * Read-only views for the reception desk. Nothing here stores anything, and no price is ever written:
 *
 *  - `registrationCatalogue`: the Hospital Setup lab catalogue (the one source of prices) joined with the laboratory
 *    configuration (code, group, subgroup, active). Used by Patient Registration to show Group -> Subgroup -> Test -> Price.
 *    An item whose laboratory test is INACTIVE is returned with `selectable: false`. An item the laboratory has not
 *    configured yet is returned under the group "Not yet grouped" (still billable, as before this feature).
 *  - `tokenStatus`: per test line of one order, the group and the sample-submission state from the real sample workflow.
 *    A test is SUBMITTED when its sample(s) have been registered (collected) and not rejected. Payment is never consulted.
 */

const { testPrices } = require("../../utils/labCharge");

const UNGROUPED = "Not yet grouped";

/** Group (top-level category) and subgroup (the rest of the path) names for a category code. */
const pathOf = (code, byCode) => {
  const chain = []; const seen = new Set();
  let cur = code ? byCode.get(code) : null;
  while (cur && !seen.has(cur.code)) { seen.add(cur.code); chain.unshift(cur); cur = cur.parentCode ? byCode.get(cur.parentCode) : null; }
  return { group: chain[0] ? chain[0].name : "", groupCode: chain[0] ? chain[0].code : "", subgroup: chain.length > 1 ? chain.slice(1).map((c) => c.name).join(" > ") : "", subgroupCode: chain.length > 1 ? chain[chain.length - 1].code : "" };
};

const createRegistrationCatalogue = ({ fetchCatalogue, tests, categories, attributes }) => {
  const registrationCatalogue = async (hospitalId) => {
    const [items, defs, cats, pricing] = await Promise.all([fetchCatalogue(hospitalId), tests.list(hospitalId), categories.list(hospitalId), attributes ? attributes.pricingByHmsTest(hospitalId) : new Map()]);
    const byHms = new Map(defs.map((d) => [d.hmsTestId, d]));
    const byCode = new Map(cats.map((c) => [c.code, c]));
    const rows = items.map((i) => {
      const d = byHms.get(i.id);
      const p = d ? pathOf(d.categoryCode, byCode) : { group: "", groupCode: "", subgroup: "", subgroupCode: "" };
      const catInactive = !!(d && d.categoryCode && byCode.get(d.categoryCode) && !byCode.get(d.categoryCode).active);
      const ap = pricing.get(i.id);
      const attrs = ap ? ap.attributes : [];
      // Full price = every active attribute; minimum = the Administrator's percentage of it. The desk shows both, the server bills with them.
      const tp = ap ? testPrices(attrs, ap.minPercent) : null;
      return {
        id: i.id, name: i.name, code: d ? d.code : "", price: ap ? tp.fullPrice : i.price,
        pricing: ap ? "attributes" : "test", wholePrice: i.price,
        ...(tp ? { fullPrice: tp.fullPrice, minPercent: tp.minPercent, minPrice: tp.minPrice } : {}),
        attributes: attrs.map((a) => ({ id: a.id, code: a.code, name: a.name, price: a.price })),
        group: p.group || UNGROUPED, groupCode: p.groupCode, subgroup: p.subgroup, subgroupCode: p.subgroupCode,
        configured: !!d, active: d ? !!d.active && !catInactive : true,
        selectable: d ? !!d.active && !catInactive : true,
      };
    });
    rows.sort((a, b) => a.group.localeCompare(b.group) || a.subgroup.localeCompare(b.subgroup) || a.name.localeCompare(b.name));
    return { tests: rows, ungroupedLabel: UNGROUPED };
  };

  return { registrationCatalogue };
};

/**
 * Pure: the token's laboratory section from sample-workflow lines (see sampleService.orderDetail) and the group names.
 * `lines` = [{ lineNo, name, hmsTestId, lineStatus, sampleIds }], `samples` = sample docs of the order.
 */
const SUBMITTED_STATUSES = new Set(["collected", "received", "processing", "completed"]);

const buildTokenStatus = ({ lines, samples, groupOf }) => {
  const byId = new Map((samples || []).map((s) => [s.sampleId, s]));
  return (lines || []).map((l) => {
    const covering = (l.sampleIds || []).map((id) => byId.get(id)).filter(Boolean);
    const submitted = SUBMITTED_STATUSES.has(l.lineStatus);
    const times = covering.map((s) => s.collectedAt).filter(Boolean).sort();
    const g = groupOf ? groupOf(l) : { group: "", subgroup: "" };
    return {
      lineNo: l.lineNo, name: l.name, hmsTestId: l.hmsTestId || null, group: g.group || "", subgroup: g.subgroup || "",
      submitted, submissionStatus: l.lineStatus, submittedAt: submitted && times.length ? times[times.length - 1] : null,
    };
  });
};

/** Pure: names of billed tests ({id,name}) whose laboratory test is inactive or whose category is inactive. Unconfigured tests are NOT blocked. */
const findInactive = ({ tests, defs, cats }) => {
  const byHms = new Map((defs || []).map((d) => [d.hmsTestId, d]));
  const inactiveCat = new Set((cats || []).filter((c) => !c.active).map((c) => c.code));
  return (tests || []).filter((x) => { const d = x && x.id ? byHms.get(x.id) : null; return d && (!d.active || inactiveCat.has(d.categoryCode)); }).map((x) => x.name);
};

module.exports = { findInactive, createRegistrationCatalogue, buildTokenStatus, pathOf, UNGROUPED };
