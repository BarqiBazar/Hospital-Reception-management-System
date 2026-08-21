const { test } = require("node:test");
const assert = require("node:assert");
const { computeBill } = require("../utils/feeEngine");
const { normalizePatientTypes, ruleFor } = require("../utils/patientBilling");

const settings = {
  hospitalType: "government",
  opdFee: 20,
  specialtyTypes: [{ name: "Cardiology", fee: 600 }, { name: "ENT", fee: 300 }],
  labTests: [{ name: "CBC", price: 400 }, { name: "X-Ray Chest", price: 600 }],
  patientTypes: [
    { name: "Civil" },
    { name: "Government Employee", requiresCard: true },
    {
      name: "Health Card", requiresCard: true,
      billing: { laboratory: { mode: "charge", method: "health_card", items: { "X-Ray Chest": { mode: "fixed", value: 300, method: "cash" } } } },
    },
  ],
};
const bill = (patientType, input) => computeBill(settings, { patientType }, input);

test("Civil pays the configured fee in cash", () => {
  const r = bill("Civil", { deskCode: "general" });
  assert.equal(r.fee.total, 20);
  assert.equal(r.fee.collected, 20);
  assert.equal(r.fee.programme, 0);
  assert.equal(r.settlement.status, "paid");
});

// ---- "Everyone pays the OPD fee" — the hospital rule at the front counter ----

test("a government employee still pays the OPD fee — their card starts at the specialist desk", () => {
  const r = bill("Government Employee", { deskCode: "general" });
  assert.equal(r.fee.collected, 20);
  assert.equal(r.fee.programme, 0);
  assert.equal(r.fee.discount, 0);
  assert.equal(r.settlement.status, "paid");
});

test("a Health Card holder pays the OPD fee in cash — the programme is not billed for it", () => {
  const r = bill("Health Card", { deskCode: "general" });
  assert.equal(r.fee.collected, 20);
  assert.equal(r.fee.programme, 0);
  assert.equal(r.settlement.status, "paid");
});

test("the OPD rule overrides a category saved under the older defaults", () => {
  // Government Employee used to default to free EVERYWHERE, so live settings docs carry that rule.
  const legacy = { ...settings, patientTypes: [{ name: "Government Employee", billing: { general: { mode: "free" } } }] };
  assert.equal(computeBill(legacy, { patientType: "Government Employee" }, { deskCode: "general" }).fee.collected, 20);
  assert.equal(computeBill(legacy, { patientType: "Government Employee" }, { deskCode: "general" }).audit.rules[0].source, "policy");
});

test("a hospital can hand General OPD back to the category rule", () => {
  const off = { ...settings, opdFeeUniversal: false, patientTypes: [{ name: "Government Employee", billing: { general: { mode: "free" } } }] };
  assert.equal(computeBill(off, { patientType: "Government Employee" }, { deskCode: "general" }).fee.total, 0);
});

test("a FREE government service is genuinely free — zero collected, zero billed, status 'free'", () => {
  // The business-rule guarantee: 'free' must never be a displayed 0 hiding a real charge. When the
  // hospital configures government services as free, the priced visit carries no cash, no scheme
  // receivable, no recovery — only a zero-total record for the register.
  const off = { ...settings, opdFeeUniversal: false, patientTypes: [{ name: "Government Employee", billing: { general: { mode: "free" } } }] };
  const r = computeBill(off, { patientType: "Government Employee" }, { deskCode: "general" });
  assert.equal(r.fee.total, 0);
  assert.equal(r.fee.collected, 0, "no cash taken");
  assert.equal(r.fee.programme, 0, "no scheme billed");
  assert.equal(r.fee.recovery, 0, "nothing to recover");
  assert.equal(r.settlement.status, "free");
});

test("the concession applies where the OPD fee does not — specialist is waived, not charged", () => {
  const r = bill("Government Employee", { deskCode: "specialist", specialtyName: "ENT" });
  assert.equal(r.fee.total, 0);
  assert.equal(r.fee.programme, 0);
  assert.equal(r.fee.discount, 300);      // the hospital forgave it
  assert.equal(r.settlement.status, "free");
});

test("a card programme owes the specialist fee — the patient pays nothing, the scheme is billed", () => {
  const r = bill("Health Card", { deskCode: "specialist", specialtyName: "ENT" });
  assert.equal(r.fee.collected, 0);       // nothing taken at the desk
  assert.equal(r.fee.programme, 300);     // …but the scheme owes 300. This is the whole distinction.
  assert.equal(r.fee.discount, 0);        // NOT a discount — the money is still receivable
  assert.equal(r.settlement.status, "health_card");
});

// ---- An inactive card: the patient fronts the money, the hospital recovers it for them ----

test("an inactive card is not billed — the patient pays and the amount becomes recoverable", () => {
  const r = computeBill(settings, { patientType: "Health Card" }, { deskCode: "specialist", specialtyName: "ENT", cardStatus: "inactive" });
  assert.equal(r.fee.programme, 0);       // the scheme will not honour it today
  assert.equal(r.fee.collected, 300);     // so the patient pays at the desk
  assert.equal(r.fee.recovery, 300);      // …and is owed it back when the claim is paid
  assert.equal(r.settlement.status, "paid");
});

test("recovery is NEVER added to the total — that would count the visit twice", () => {
  const r = computeBill(settings, { patientType: "Health Card" }, { deskCode: "specialist", specialtyName: "ENT", cardStatus: "inactive" });
  assert.equal(r.fee.total, 300, "the visit costs 300, whoever fronts it");
  assert.equal(r.fee.total, r.fee.programme + r.fee.collected);
});

test("the desk's answer beats the record — a card deactivated since the last visit is not billed", () => {
  const r = computeBill(settings, { patientType: "Health Card", cardStatus: "active" }, { deskCode: "specialist", specialtyName: "ENT", cardStatus: "inactive" });
  assert.equal(r.fee.recovery, 300);
  assert.equal(r.cardStatus, "inactive");
});

test("a patient with no card status recorded keeps behaving exactly as before", () => {
  const r = computeBill(settings, { patientType: "Health Card" }, { deskCode: "specialist", specialtyName: "ENT" });
  assert.equal(r.fee.programme, 300);
  assert.equal(r.fee.recovery, 0);
  assert.equal(r.cardStatus, "unknown");
});

test("an inactive card changes nothing for a category the scheme never pays for", () => {
  const r = computeBill(settings, { patientType: "Civil" }, { deskCode: "general", cardStatus: "inactive" });
  assert.equal(r.fee.collected, 20);
  assert.equal(r.fee.recovery, 0);
});

test("a mixed lab bill under an inactive card charges the covered tests too", () => {
  const r = computeBill(settings, { patientType: "Health Card" }, { deskCode: "laboratory", testNames: ["CBC", "X-Ray Chest"], cardStatus: "inactive" });
  assert.equal(r.fee.programme, 0);
  assert.equal(r.fee.collected, 700);   // CBC 400 (recoverable) + X-Ray 300 (a real charge)
  assert.equal(r.fee.recovery, 400);    // only the CBC is owed back — the X-Ray was never the scheme's
});

test("a mixed lab bill keeps the scheme and the cash apart", () => {
  const r = bill("Health Card", { deskCode: "laboratory", testNames: ["CBC", "X-Ray Chest"] });
  assert.equal(r.fee.programme, 400);     // CBC, covered by the scheme
  assert.equal(r.fee.collected, 300);     // X-Ray, a charged exception
  assert.equal(r.fee.total, 700);
  assert.equal(r.settlement.status, "partial");
});

test("an exception can charge a specialty an otherwise-exempt category would get free", () => {
  const withSpec = {
    ...settings,
    patientTypes: [{
      name: "Government Employee", requiresCard: true,
      billing: { specialist: { mode: "free", items: { Cardiology: { mode: "charge", method: "cash" } } } },
    }],
  };
  assert.equal(computeBill(withSpec, { patientType: "Government Employee" }, { deskCode: "specialist", specialtyName: "ENT" }).fee.collected, 0);
  assert.equal(computeBill(withSpec, { patientType: "Government Employee" }, { deskCode: "specialist", specialtyName: "Cardiology" }).fee.collected, 600);
});

test("prices come from settings — a test the hospital does not offer is refused, not priced", () => {
  const r = bill("Civil", { deskCode: "laboratory", testNames: ["CBC", "Invented Test"] });
  assert.equal(r.fee.total, 400);                    // only the real test is billed
  assert.equal(r.fee.tests.length, 1);
  assert.match(r.warnings.join(" "), /Invented Test/);
});

test("Emergency is free for everyone and bills no scheme", () => {
  const r = bill("Health Card", { deskCode: "emergency" });
  assert.equal(r.fee.total, 0);
  assert.equal(r.fee.programme, 0);
  assert.equal(r.settlement.status, "free");
});

test("the registration fee is added only for a new patient at a private hospital", () => {
  const priv = { ...settings, hospitalType: "private", consultationFee: 500, registrationFee: 100 };
  assert.equal(computeBill(priv, { patientType: "Civil" }, { deskCode: "general", isNewPatient: true }).fee.total, 600);
  assert.equal(computeBill(priv, { patientType: "Civil" }, { deskCode: "general", isNewPatient: false }).fee.total, 500);
});

test("a retired category falls back to paying, never to a silent exemption", () => {
  // "Free" was removed as a category; a patient still carrying it must not bill nothing by accident.
  const r = bill("Free", { deskCode: "general" });
  assert.equal(r.fee.collected, 20);
  assert.equal(r.audit.category, "");
});

test("a legacy Service Card patient is billed as a Government Employee", () => {
  const r = bill("Service Card", { deskCode: "specialist", specialtyName: "ENT" });
  assert.equal(r.audit.category, "Government Employee");
  assert.equal(r.fee.total, 0);
});

test("the audit trail names the rule behind every line", () => {
  const r = bill("Health Card", { deskCode: "laboratory", testNames: ["CBC", "X-Ray Chest"] });
  assert.deepEqual(r.audit.rules.map((x) => x.source), ["category", "exception"]);
  assert.equal(r.audit.category, "Health Card");
});

test("a legacy 'free + programme' rule is read as 'the scheme pays', not as a waiver", () => {
  const [t] = normalizePatientTypes([{ name: "Health Card", billing: { general: { mode: "free", method: "health_card" } } }]);
  assert.deepEqual(ruleFor(t, "general"), { mode: "charge", value: 0, method: "health_card" });
});

// ---- Stable catalogue ids: a special price must survive its item being renamed ----

test("a special price keyed by the item's id survives a rename", () => {
  const { withItemIds, ruleForItem, normalizePatientTypes } = require("../utils/patientBilling");
  const [xray, cbc] = withItemIds([{ name: "X-Ray Chest", price: 600 }, { name: "CBC", price: 400 }]);

  const [type] = normalizePatientTypes([{
    name: "Health Card", requiresCard: true,
    billing: { laboratory: { mode: "charge", method: "health_card", items: { [xray.id]: { mode: "fixed", value: 300, method: "cash" } } } },
  }]);

  const before = ruleForItem(type, "laboratory", xray);
  const renamed = { ...xray, name: "X-Ray (Chest PA view)" };
  assert.deepEqual(ruleForItem(type, "laboratory", renamed), before, "renaming must not detach the price");
  // A different test still follows the category rule.
  assert.equal(ruleForItem(type, "laboratory", cbc).mode, "charge");
});

test("special prices saved under a bare name (older data) still apply", () => {
  const { withItemIds, ruleForItem, normalizePatientTypes } = require("../utils/patientBilling");
  const [xray] = withItemIds([{ name: "X-Ray Chest", price: 600 }]);
  const [type] = normalizePatientTypes([{
    name: "Health Card",
    billing: { laboratory: { mode: "charge", method: "health_card", items: { "X-Ray Chest": { mode: "fixed", value: 300, method: "cash" } } } },
  }]);
  assert.equal(ruleForItem(type, "laboratory", xray).value, 300, "legacy name-keyed prices must keep working");
});

test("every catalogue entry gets an id, and existing ids are left alone", () => {
  const { withItemIds } = require("../utils/patientBilling");
  const out = withItemIds([{ name: "CBC", price: 400 }, { id: "keep-me", name: "Renamed Later", price: 1 }]);
  assert.equal(out[0].id, "i-cbc");
  assert.equal(out[1].id, "keep-me", "an id, once issued, must never change");
});
