/**
 * THE BILL IS COMPUTED HERE — on the server, from the server's own settings.
 *
 * The reception desk still chooses WHAT was sold (which desk, which specialty, which tests); it no
 * longer decides what that costs. A stale desk client, a hand-edited request or a mismatched settings
 * cache can therefore not post its own total.
 *
 * Mirrors the client's pricing in interface/src/features/settings/utils/patientBilling.js — both sides
 * import the same rule semantics from patientBilling, so the desk's preview and this result agree.
 */
const {
  normalizePatientTypes, resolvePatientTypeName, ruleFor, ruleForItem, hasException, priceLine, settle,
  opdRuleFor, isOpdFeeUniversal, normalizeCardStatus, isCardHonoured,
} = require("./patientBilling");

const { chargeFor, snapshotOf } = require("./labCharge");

const num = (n) => Math.max(0, Number(n) || 0);
const byName = (list, name) =>
  (Array.isArray(list) ? list : []).find((x) => `${x?.name || ""}`.trim().toLowerCase() === `${name || ""}`.trim().toLowerCase());

/**
 * @param settings  the hospital settings doc (patientTypes/specialtyTypes/labTests/opdFee/…)
 * @param patient   the patient doc — its category carries the concession
 * @param input     { deskCode, specialtyName, testNames[], isNewPatient, tender, cardStatus }
 *                  `tender` is HOW the patient hands over their share (cash / card machine / …). It is
 *                  the one thing here the desk may choose, and it changes no amount.
 *                  `cardStatus` is what the desk found on the card today — an inactive card cannot be
 *                  billed to the scheme, so the patient pays and the amount becomes recoverable.
 * @returns { fee, settlement, audit, warnings }
 */
const computeBill = (settings, patient, input = {}) => {
  const s = settings || {};
  const deskCode = `${input.deskCode || "general"}`;
  const warnings = [];
  const errors = [];     // the request cannot be priced (e.g. an attribute-priced test without a valid attribute selection): the caller refuses it

  const types = normalizePatientTypes(s.patientTypes);
  const typeName = resolvePatientTypeName(types, patient?.patientType);
  const type = types.find((t) => t.name === typeName) || null;
  // What the desk saw on the card today wins over the record — the record is only the last answer.
  const cardStatus = normalizeCardStatus(input.cardStatus || patient?.cardStatus);

  // Emergency is free by hospital rule — no category, no fee, nothing billed to anyone.
  if (deskCode === "emergency") {
    return {
      fee: { base: 0, tests: [], discount: 0, total: 0, programme: 0, collected: 0, recovery: 0 },
      settlement: { programme: 0, collected: 0, recovery: 0, total: 0, method: "cash", status: "free" },
      audit: { category: typeName || "", service: "emergency", rules: [{ item: "Emergency", mode: "free", value: 0, method: "cash", source: "policy" }] },
      warnings,
    };
  }

  const isPrivate = s.hospitalType === "private";
  const service = deskCode === "specialist" ? "specialist" : deskCode === "laboratory" ? "laboratory" : "general";

  let base = 0;
  let tests = [];
  let lines = [];

  if (service === "laboratory") {
    // Priced test by test: an exempt category can still owe for one test the Super Admin excepted.
    for (const name of Array.isArray(input.testNames) ? input.testNames : []) {
      const hit = byName(s.labTests, name);
      if (!hit) { warnings.push(`Unknown lab test ignored: ${name}`); continue; }
      if (tests.some((x) => x.name === hit.name)) { warnings.push(`Duplicate lab test ignored: ${hit.name}`); continue; }   // a test is billed once per order
      // Attribute-priced test: billed from the SELECTED attributes (server-side prices), never from the whole-test price.
      // input.attributePricing = Map<hmsTestId, { minPercent, attributes[{id,code,name,price}] }> (null = unavailable);
      // input.attributeSelections = { <test name, lower case>: [attribute id] } as sent by the desk (advisory: validated here).
      const wanted = input.attributeSelections && Array.isArray(input.attributeSelections[`${hit.name}`.toLowerCase()]) ? [...new Set(input.attributeSelections[`${hit.name}`.toLowerCase()].map(String))] : [];
      const ap = input.attributePricing && hit.id ? input.attributePricing.get(hit.id) : null;
      let charge = null;
      if (wanted.length && !input.attributePricing) { errors.push(`Attribute pricing is unavailable, so "${hit.name}" cannot be ordered by attribute right now.`); continue; }
      if (ap) {
        if (!wanted.length) { errors.push(`Choose at least one attribute for "${hit.name}".`); continue; }
        // THIS test's own charge: max(selected attributes, the Administrator's minimum percentage of the test's full price).
        // Never a fixed whole-test price, and never worked out against the other tests of the order.
        charge = chargeFor({ attributes: ap.attributes, selectedIds: wanted, minPercent: ap.minPercent });
        for (const id of charge.missing) errors.push(`Attribute ${id} is not available for "${hit.name}" (inactive or removed).`);
        if (charge.missing.length) continue;
      } else if (wanted.length) { errors.push(`"${hit.name}" is not priced by attribute; it is billed as a whole test.`); continue; }
      const listPrice = charge ? charge.finalPrice : num(hit.price);
      const rule = ruleForItem(type, "laboratory", hit);   // the catalogue entry carries the stable id
      // `id` = the stable catalogue id, so the Laboratory module can map a billed test to its definition even
      // after the test is renamed. Only added when the catalogue entry has one (old shape otherwise).
      const entry = hit.id ? { id: hit.id, name: hit.name, price: listPrice } : { name: hit.name, price: listPrice };
      // A test billed by attribute: `price` is the FINAL charge. Each attribute keeps its own price and `pricing` snapshots the
      // minimum percentage, full price, minimum price and selected total used, so later price/percentage changes never alter this bill.
      if (charge) { entry.attributes = charge.chosen.map((a) => ({ id: a.id, code: a.code, name: a.name, price: num(a.price) })); entry.pricing = snapshotOf(charge); }
      tests.push(entry);
      lines.push({ name: hit.name, item: hit, ...priceLine(listPrice, rule, cardStatus) });
    }
  } else if (service === "specialist") {
    const hit = byName(s.specialtyTypes, input.specialtyName);
    if (!hit) warnings.push(`Unknown specialty: ${input.specialtyName || "(none)"}`);
    base = num(hit?.fee);
    lines.push({ name: hit?.name || input.specialtyName || "Specialist OPD", ...priceLine(base, ruleForItem(type, "specialist", hit || input.specialtyName), cardStatus) });
  } else {
    // General OPD: the consultation/OPD fee, plus a one-time registration fee at private hospitals.
    const consult = isPrivate ? num(s.consultationFee) : num(s.opdFee ?? s.hospitalFee);
    const reg = isPrivate && input.isNewPatient ? num(s.registrationFee) : 0;
    base = consult + reg;
    // The OPD fee admits the patient, so every category pays it unless the hospital turned that rule
    // off — a concession starts at the specialist/lab desk, not at the front counter.
    lines.push({ name: "General OPD", policy: isOpdFeeUniversal(s), ...priceLine(base, opdRuleFor(s, type), cardStatus) });
  }

  const settlement = settle(lines, input.tender);
  const listTotal = service === "laboratory" ? tests.reduce((a, t) => a + t.price, 0) : base;

  return {
    fee: {
      base: service === "laboratory" ? 0 : base,
      tests,
      // What the category took off the list price. Never negative — a "fixed" rule above the list
      // price is a surcharge, not a discount.
      discount: Math.max(0, listTotal - settlement.total),
      total: settlement.total,
      programme: settlement.programme,
      collected: settlement.collected,
      // Cash held against an inactive card — refundable to the patient once the scheme pays. Part of
      // `collected`, never added to the total.
      recovery: settlement.recovery,
    },
    settlement,
    cardStatus,
    // Why this bill is what it is — kept on the transaction so an exemption can be explained later.
    audit: {
      category: typeName || "",
      service,
      rules: lines.map((l) => ({
        item: l.name, list: l.list, due: l.due,
        mode: l.rule.mode, value: l.rule.value, method: l.rule.method,
        source: l.policy ? "policy"
          : hasException(type, service, l.item || l.name) ? "exception" : "category",
      })),
    },
    warnings,
    errors,
  };
};

module.exports = { computeBill };
