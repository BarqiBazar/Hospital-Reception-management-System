/**
 * Patient categories & their billing rules (paper-slip model).
 *
 * A patient category ("Civil", "Health Card", "Government Employee", …) decides TWO INDEPENDENT things
 * at the reception desk, PER SERVICE (General OPD · Specialist OPD · Laboratory):
 *   1. mode   — HOW MUCH is due: charge | free | percent | fixed
 *   2. method — WHO settles it: cash | bank_transfer | digital_wallet | health_card (a billed scheme)
 *
 * Keeping them apart is the point: "Full fee + card programme" means the patient pays nothing and the
 * scheme OWES the hospital the fee, while "Free" means nothing is due and nobody is billed. Collapsing
 * the two hides the scheme's receivable from every report.
 *
 * Emergency is free by hospital rule and is therefore not part of the matrix.
 *
 * The client mirrors this file at
 *   interface/src/features/settings/utils/patientBilling.js
 * — keep the two in step.
 */


/**
 * A STABLE KEY FOR A CATALOGUE ITEM.
 *
 * Special prices used to be stored under the item's NAME. Rename "X-Ray Chest" to "X-Ray (Chest)" and
 * every exception pointing at it silently stopped applying — the patient quietly went back to the
 * category rule with nothing on screen to say so. Renames made through Hospital Setup are carried
 * across, but an import, a script or a sync had no such protection.
 *
 * Items now carry an `id` that never changes. `itemKey()` prefers it and falls back to the name, so
 * catalogues and exceptions saved before ids existed keep working untouched.
 */
const slugId = (name) => `i-${`${name || ""}`.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
const itemKey = (item) => (item && item.id ? `${item.id}` : slugId(item && item.name));

/** Ensure every entry of a priced catalogue has an id, without disturbing the ones that do. */
const withItemIds = (list) =>
  (Array.isArray(list) ? list : []).map((x) => {
    const name = `${(x && x.name) || ""}`.trim();
    return { ...x, name, id: (x && x.id) ? `${x.id}` : slugId(name) };
  });

// The billable services a category can be priced differently for.
const SERVICE_KEYS = ["general", "specialist", "laboratory"];
const BILLING_MODES = ["charge", "free", "percent", "fixed"];
const PAYMENT_METHODS = ["cash", "bank_transfer", "digital_wallet", "health_card", "card"];

// How the PATIENT can hand over their share. "health_card" is not a way of paying — it means the card
// scheme owes the money instead of the patient, which the category decides, not the desk.
const TENDER_METHODS = ["cash", "card", "bank_transfer", "digital_wallet"];
const isTenderMethod = (m) => TENDER_METHODS.includes(m);

// A card programme (Health Card) is an entitlement scheme: the fee is still due, the scheme is billed.
const isCardProgramme = (name) => /card/i.test(`${name || ""}`);
const isProgrammeMethod = (method) => method === "health_card";

// "Service Card" is no longer its own category: a service-card holder IS a government employee, so the
// card moved onto "Government Employee" (which now asks for the service card number at the desk).
const GOV_EMPLOYEE = "Government Employee";
const SERVICE_CARD_LABEL = "Service Card No.";
const isServiceCard = (name) => /^service\s*card$/i.test(`${name || ""}`.trim());
const isGovEmployee = (name) => /^gov/i.test(`${name || ""}`.trim());

const PAY_CASH = { mode: "charge", value: 0, method: "cash" };

/**
 * Defaults, and they differ per CATEGORY and per SERVICE on purpose.
 *
 * General OPD is the hospital's admission fee: **everyone pays it**, whatever concession they carry
 * elsewhere — a government employee and a Health Card holder still hand over the OPD fee at the desk.
 * The concessions apply to what the OPD fee does not cover:
 *   • a card programme (Health Card) — the fee is still DUE on specialist/lab, the scheme is billed;
 *   • a government employee — specialist/lab waived outright, nobody is billed (their service card
 *     entitles them);
 *   • everyone else (Civil) — pays cash at every desk.
 *
 * These are only what an UNSET rule falls back to; the Super Admin can still price any cell. The
 * "everyone pays the OPD fee" rule itself is enforced by `settings.opdFeeUniversal` (see feeEngine),
 * so it survives a category whose general rule was saved under the older defaults.
 */
const defaultRuleFor = (name, serviceKey) => {
  if (serviceKey === "general") return { ...PAY_CASH };
  if (isCardProgramme(name)) return { mode: "charge", value: 0, method: "health_card" };
  if (isGovEmployee(name)) return { mode: "free", value: 0, method: "cash" };
  return { ...PAY_CASH };
};

const normalizeRuleWith = (raw, fallback) => {
  let mode = BILLING_MODES.includes(raw?.mode) ? raw.mode : fallback.mode;
  let method = PAYMENT_METHODS.includes(raw?.method) ? raw.method : fallback.method;
  let value = Number(raw?.value);
  if (!Number.isFinite(value) || value < 0) value = 0;
  if (mode === "percent") value = Math.min(100, value);
  if (mode === "charge" || mode === "free") value = 0; // no amount applies
  // MIGRATION: "free + card programme" was how the old model said "the scheme covers it". Nothing is
  // due under a free rule, so a programme would be billed nothing — read it as the full fee, billed.
  if (mode === "free" && isProgrammeMethod(method)) mode = "charge";
  // A waiver is settled by nobody; pinning it to cash keeps the settlement split unambiguous.
  if (mode === "free") method = "cash";
  return { mode, value, method };
};

const normalizeRule = (raw, name, serviceKey) => normalizeRuleWith(raw, defaultRuleFor(name, serviceKey));

/**
 * EXCEPTIONS — services made of many priced items (specialties, lab tests) can override the category
 * rule for one item: "Government Employee is free, EXCEPT the X-Ray, which is Rs 300 cash".
 * An exception defaults to charging in cash, because that is the reason one is added.
 */
const ITEMISED_SERVICE_KEYS = ["specialist", "laboratory"];
const CHARGE_RULE = { mode: "charge", value: 0, method: "cash" };
const normalizeItemRule = (raw) => normalizeRuleWith(raw, CHARGE_RULE);
const normalizeItems = (raw) =>
  raw && typeof raw === "object"
    ? Object.entries(raw).reduce((acc, [k, v]) => {
      const key = `${k || ""}`.trim();
      return key ? { ...acc, [key]: normalizeItemRule(v) } : acc;
    }, {})
    : {};

// Back-fills a whole billing matrix, so older settings docs (which had no `billing` at all) keep working.
const normalizeBilling = (raw, name) =>
  SERVICE_KEYS.reduce((acc, k) => {
    const rule = normalizeRule(raw?.[k], name, k);
    if (ITEMISED_SERVICE_KEYS.includes(k)) rule.items = normalizeItems(raw?.[k]?.items);
    return { ...acc, [k]: rule };
  }, {});

/**
 * One patient category. `requiresCard` makes the desk demand a card number + holder details, which are
 * then stored on the patient record and reused on every later visit.
 */
const normalizePatientType = (p) => {
  const name = `${p?.name || ""}`.trim();
  const requiresCard = p?.requiresCard === undefined ? isCardProgramme(name) : !!p.requiresCard;
  return {
    name,
    requiresCard,
    // What the card-number field is called at the desk & on the slip ("Health Card No.").
    cardLabel: `${p?.cardLabel || ""}`.trim(),
    billing: normalizeBilling(p?.billing, name),
  };
};

/**
 * Folds a legacy "Service Card" category into "Government Employee" — a service-card holder IS a
 * government employee, so one category covers both.
 *
 * The card is what entitles them, so the surviving category inherits the service card's card
 * requirement, label AND billing matrix: a hospital that had Service Card free and Government Employee
 * paying keeps the exemption rather than silently starting to charge every government employee. If no
 * Government Employee category exists, the legacy one is simply renamed into it.
 */
const mergeServiceCardIntoGov = (list) => {
  const legacy = list.find((p) => isServiceCard(p.name));
  if (!legacy) return list;
  const kept = list.filter((p) => !isServiceCard(p.name));
  const cardLabel = legacy.cardLabel || SERVICE_CARD_LABEL;
  if (kept.some((p) => isGovEmployee(p.name))) {
    return kept.map((p) =>
      isGovEmployee(p.name) ? { ...p, requiresCard: true, cardLabel: p.cardLabel || cardLabel, billing: legacy.billing } : p
    );
  }
  return [...kept, { ...legacy, name: GOV_EMPLOYEE, requiresCard: true, cardLabel }];
};

/**
 * Normalizes a saved/incoming list. "Free" is NOT a patient category — an exemption is a billing mode
 * on a real category — so any legacy "Free" type is dropped here (migrates old settings docs on read),
 * and a legacy "Service Card" is merged into "Government Employee".
 */
const normalizePatientTypes = (list) =>
  mergeServiceCardIntoGov(
    (Array.isArray(list) ? list : [])
      .map(normalizePatientType)
      .filter((p) => p.name && !/^free$/i.test(p.name))
  );

const DEFAULT_PATIENT_TYPES = normalizePatientTypes([
  { name: "Civil", requiresCard: false },
  // Government employees are identified by their service card, so the desk takes the card number.
  { name: GOV_EMPLOYEE, requiresCard: true, cardLabel: SERVICE_CARD_LABEL },
  { name: "Health Card", requiresCard: true, cardLabel: "Health Card No." },
]);

/**
 * Maps a category name stored on a PATIENT record onto today's configured list. Patients registered
 * before a category was retired keep the old name on their doc, so:
 *   • an exact (case-insensitive) match wins;
 *   • a legacy "Service Card" patient reads as "Government Employee" (the card moved there);
 *   • anything else — e.g. the retired "Free" — resolves to "" so the desk falls back to the default
 *     instead of silently sticking on a category nobody can select.
 */
const resolvePatientTypeName = (list, storedName) => {
  const stored = `${storedName || ""}`.trim();
  if (!stored) return "";
  const types = Array.isArray(list) ? list : [];
  const exact = types.find((t) => t.name.toLowerCase() === stored.toLowerCase());
  if (exact) return exact.name;
  if (isServiceCard(stored)) return types.find((t) => isGovEmployee(t.name))?.name || "";
  return "";
};

/** The rule that applies to one category at one desk (carrying its exceptions). Always usable. */
const ruleFor = (type, serviceKey) => {
  const raw = type?.billing?.[serviceKey];
  const rule = normalizeRule(raw, type?.name, serviceKey);
  if (ITEMISED_SERVICE_KEYS.includes(serviceKey)) rule.items = normalizeItems(raw?.items);
  return rule;
};

/**
 * "EVERYONE PAYS THE OPD FEE" — the hospital rule, on unless a hospital turns it off.
 *
 * The General OPD fee is what admits a patient to the hospital, so no category escapes it: a
 * government employee's service card and a Health Card both start working at the specialist and
 * laboratory desks, not at the front counter. Enforcing it here rather than through the category
 * defaults means it also holds for categories saved under the older defaults (where Government
 * Employee was waived everywhere), with no migration to run.
 *
 * `settings.opdFeeUniversal === false` hands General OPD back to the per-category rule.
 */
const isOpdFeeUniversal = (settings) => settings?.opdFeeUniversal !== false;

/** The General OPD rule actually applied: the hospital rule if it is on, else the category's own. */
const opdRuleFor = (settings, type) =>
  isOpdFeeUniversal(settings) ? { ...PAY_CASH } : ruleFor(type, "general");

/** The rule for ONE priced item — an exception on that exact item wins over the service rule. */
const ruleForItem = (type, serviceKey, item) => {
  const rule = ruleFor(type, serviceKey);
  if (!rule.items) return rule;
  // `item` may be a catalogue entry (preferred — it carries the stable id) or just a name.
  const candidates = typeof item === "object" && item
    ? [item.id, item.name]
    : [item];
  for (const raw of candidates) {
    const key = `${raw || ""}`.trim();
    if (!key) continue;
    const hit = rule.items[key]
      || Object.entries(rule.items).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1];
    if (hit) return hit;
  }
  return rule;
};

/** Whether this exact item carries an exception (as opposed to inheriting the service rule). */
const hasException = (type, serviceKey, item) => {
  const items = ruleFor(type, serviceKey).items || {};
  const keys = (typeof item === "object" && item ? [item.id, item.name] : [item])
    .map((k) => `${k || ""}`.trim().toLowerCase())
    .filter(Boolean);
  return Object.keys(items).some((k) => keys.includes(k.toLowerCase()));
};

/** The amount DUE for a `base` price under `rule` — the concession, before deciding who settles it. */
const applyBilling = (base, rule) => {
  const amount = Math.max(0, Number(base) || 0);
  const r = normalizeRule(rule, "");
  if (r.mode === "free") return 0;
  if (r.mode === "percent") return Math.max(0, Math.round(amount * (1 - r.value / 100)));
  if (r.mode === "fixed") return Math.max(0, Math.round(r.value));
  return amount;
};

/**
 * A CARD THAT IS NOT ACTIVE CANNOT BE BILLED.
 *
 * A Health Card is only worth what the scheme will honour. When the desk finds the card inactive
 * (expired, blocked, not yet issued), the hospital cannot simply bill the scheme and let the patient
 * walk — so the patient pays at the desk, and the hospital still pursues the money. That pursued
 * amount is `recovery`: a receivable that, once the scheme pays, is REFUNDED TO THE PATIENT, not kept.
 *
 * `unknown` is read as honoured, so a patient registered before card status existed keeps behaving
 * exactly as they did; the desk asks for a real answer before it will take a Health Card visit.
 */
const CARD_STATUSES = ["active", "inactive", "unknown"];
const normalizeCardStatus = (s) => (CARD_STATUSES.includes(s) ? s : "unknown");
const isCardHonoured = (status) => normalizeCardStatus(status) !== "inactive";

/**
 * Splits an amount due three ways: what the programme is billed, what is taken at the desk, and what
 * of that desk cash is only being held until the programme pays (and is then refunded).
 *
 * `recovery` is deliberately NOT part of `programme`: the transaction's total must stay the price of
 * the visit. Counting an inactive-card fee as both cash IN and a scheme receivable would double every
 * such visit in revenue.
 */
const splitDue = (due, rule, cardStatus) => {
  const amount = Math.max(0, Number(due) || 0);
  const r = normalizeRule(rule, "");
  if (!isProgrammeMethod(r.method)) return { programme: 0, collected: amount, recovery: 0 };
  if (isCardHonoured(cardStatus)) return { programme: amount, collected: 0, recovery: 0 };
  return { programme: 0, collected: amount, recovery: amount };
};

/** One priced line: list price, amount due after the rule, and who settles it. */
const priceLine = (price, rule, cardStatus) => {
  const list = Math.max(0, Number(price) || 0);
  const due = applyBilling(list, rule);
  return { list, due, ...splitDue(due, rule, cardStatus), rule };
};

/**
 * Rolls priced lines into the ONE settlement a transaction records. A bill can genuinely be mixed —
 * a Health Card patient whose X-Ray is a charged exception — so the programme and cash portions stay
 * separate numbers rather than being forced into one bucket.
 */
const settle = (lines, tender) => {
  const rows = lines || [];
  const programme = rows.reduce((s, l) => s + (Number(l.programme) || 0), 0);
  const collected = rows.reduce((s, l) => s + (Number(l.collected) || 0), 0);
  // Cash taken only because a card was not active — refundable to the patient once the scheme pays.
  const recovery = rows.reduce((s, l) => s + (Number(l.recovery) || 0), 0);
  const methods = [...new Set(rows.filter((l) => l.collected > 0).map((l) => l.rule.method))];
  // The desk may choose HOW the patient pays their share; it can never change the amount.
  const chosen = isTenderMethod(tender) ? tender : null;
  const method = collected > 0 ? (chosen || (methods.length === 1 ? methods[0] : "cash"))
    : programme > 0 ? "health_card" : "cash";
  const status = programme > 0 && collected > 0 ? "partial"
    : programme > 0 ? "health_card"
      : collected > 0 ? "paid" : "free";
  // `total` is the price of the visit — recovery is money already inside `collected`, never added on.
  return { programme, collected, recovery, total: programme + collected, method, status };
};

module.exports = {
  SERVICE_KEYS,
  slugId,
  itemKey,
  withItemIds,
  TENDER_METHODS,
  isTenderMethod,
  ITEMISED_SERVICE_KEYS,
  isProgrammeMethod,
  CARD_STATUSES,
  normalizeCardStatus,
  isCardHonoured,
  isOpdFeeUniversal,
  opdRuleFor,
  ruleFor,
  ruleForItem,
  hasException,
  applyBilling,
  splitDue,
  priceLine,
  settle,
  BILLING_MODES,
  PAYMENT_METHODS,
  DEFAULT_PATIENT_TYPES,
  defaultRuleFor,
  normalizeBilling,
  normalizePatientType,
  normalizePatientTypes,
  resolvePatientTypeName,
};
