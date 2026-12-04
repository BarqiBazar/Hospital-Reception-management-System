/**
 * Patient categories & their billing rules — the client mirror of `server/utils/patientBilling.js`.
 * Keep the two in step.
 *
 * A category ("Civil", "Health Card", "Government Employee", …) decides, PER SERVICE:
 *   • how much the patient pays   — mode: charge | free | percent | fixed
 *   • how the payment is recorded — method: cash | health_card | bank_transfer | digital_wallet
 * Emergency is free by hospital rule, so it is not part of the matrix.
 */


/**
 * A STABLE KEY FOR A CATALOGUE ITEM — mirrors server/utils/patientBilling.js.
 *
 * Special prices used to be stored under the item's NAME, so renaming a test silently detached every
 * exception pointing at it. Items now carry an `id` that never changes; `itemKey()` prefers it and
 * falls back to the name so anything saved before ids existed keeps working.
 */
export const slugId = (name) => `i-${`${name || ""}`.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
export const itemKey = (item) => (item && item.id ? `${item.id}` : slugId(item && item.name));
export const withItemIds = (list) =>
  (Array.isArray(list) ? list : []).map((x) => {
    const name = `${(x && x.name) || ""}`.trim();
    return { ...x, name, id: (x && x.id) ? `${x.id}` : slugId(name) };
  });

// The billable services a category can be priced differently for (order = column order in Setup).
export const SERVICES = [
  { key: "general", label: "General OPD", icon: "pi pi-id-card" },
  { key: "specialist", label: "Specialist OPD", icon: "pi pi-user-plus" },
  { key: "laboratory", label: "Laboratory", icon: "pi pi-flask" },
];
export const SERVICE_KEYS = SERVICES.map((s) => s.key);

/**
 * TWO SEPARATE QUESTIONS, and keeping them apart is the whole point:
 *   • mode   — HOW MUCH the visit costs
 *   • method — WHO pays it: the patient at the desk, or their card
 *
 * "Free" and "the card pays" are NOT the same thing, and the hospital needs to tell them apart:
 *   Full fee + Cash        → the patient hands over Rs 20
 *   Full fee + Card pays   → the patient hands over nothing, and the card OWES the hospital Rs 20
 *   Free                   → the patient hands over nothing and nobody owes anything
 *
 * Collapsing the two loses every rupee the card scheme should be paying back.
 */
export const BILLING_MODES = [
  { label: "Full fee", value: "charge", hint: "The normal price." },
  { label: "Free", value: "free", hint: "Costs nothing, and nobody is charged." },
  { label: "Discount %", value: "percent", hint: "A percentage off the normal price." },
  { label: "Fixed price", value: "fixed", hint: "A set amount, whatever the normal price is." },
];

export const PAYMENT_METHODS = [
  { label: "Cash", value: "cash" },
  { label: "Card pays (no cash)", value: "health_card" },
  { label: "Card machine", value: "card" },
  { label: "Bank transfer", value: "bank_transfer" },
  { label: "Digital wallet", value: "digital_wallet" },
];

/**
 * How the PATIENT can hand over their share. "health_card" is absent on purpose: that is not a way of
 * paying, it is the card scheme owing the money instead of the patient — decided by the category, not
 * by the desk.
 */
export const TENDER_METHODS = PAYMENT_METHODS.filter((m) => m.value !== "health_card");
export const isTenderMethod = (m) => TENDER_METHODS.some((x) => x.value === m);

/** True when the CARD pays instead of the patient handing over money at the desk. */
export const isProgrammeMethod = (method) => method === "health_card";
export const isCardPays = isProgrammeMethod;

const isCardProgramme = (name) => /card/i.test(`${name || ""}`);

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
 * elsewhere. The concessions apply to what the OPD fee does not cover:
 *   • a card programme (Health Card) — the fee is still DUE on specialist/lab, the programme is billed;
 *   • a government employee — specialist/lab waived outright, nobody is billed (their service card
 *     entitles them);
 *   • everyone else (Civil) — pays cash at every desk.
 *
 * These are only what an UNSET rule falls back to. The "everyone pays the OPD fee" rule itself is
 * `settings.opdFeeUniversal` below, so it also holds for categories saved under the older defaults.
 */
export const defaultRuleFor = (name, serviceKey) => {
  if (serviceKey === "general") return { ...PAY_CASH };
  if (isCardProgramme(name)) return { mode: "charge", value: 0, method: "health_card" };
  if (isGovEmployee(name)) return { mode: "free", value: 0, method: "cash" };
  return { ...PAY_CASH };
};

const normalizeRuleWith = (raw, fallback) => {
  let mode = BILLING_MODES.some((m) => m.value === raw?.mode) ? raw.mode : fallback.mode;
  let method = PAYMENT_METHODS.some((m) => m.value === raw?.method) ? raw.method : fallback.method;
  let value = Number(raw?.value);
  if (!Number.isFinite(value) || value < 0) value = 0;
  if (mode === "percent") value = Math.min(100, value);
  if (mode === "charge" || mode === "free") value = 0;
  // MIGRATION: "free + card programme" was how the old model said "the scheme covers it". Nothing is
  // due under a free rule, so a programme would be billed nothing — read it as the full fee, billed.
  if (mode === "free" && isProgrammeMethod(method)) mode = "charge";
  // A waiver is settled by nobody; pinning it to cash keeps the settlement split unambiguous.
  if (mode === "free") method = "cash";
  return { mode, value, method };
};

export const normalizeRule = (raw, name, serviceKey) => normalizeRuleWith(raw, defaultRuleFor(name, serviceKey));

/**
 * EXCEPTIONS — services made of many priced items (specialties, lab tests) can override the category
 * rule for one item: "Government Employee is free, EXCEPT the X-Ray, which is Rs 300 cash".
 * An exception defaults to charging in cash, because that is the reason one is added.
 */
export const ITEMISED_SERVICE_KEYS = ["specialist", "laboratory"];
const CHARGE_RULE = { mode: "charge", value: 0, method: "cash" };
export const normalizeItemRule = (raw) => normalizeRuleWith(raw, CHARGE_RULE);
const normalizeItems = (raw) =>
  raw && typeof raw === "object"
    ? Object.entries(raw).reduce((acc, [k, v]) => {
      const key = `${k || ""}`.trim();
      return key ? { ...acc, [key]: normalizeItemRule(v) } : acc;
    }, {})
    : {};

export const normalizeBilling = (raw, name) =>
  SERVICE_KEYS.reduce((acc, k) => {
    const rule = normalizeRule(raw?.[k], name, k);
    if (ITEMISED_SERVICE_KEYS.includes(k)) rule.items = normalizeItems(raw?.[k]?.items);
    return { ...acc, [k]: rule };
  }, {});

export const normalizePatientType = (p) => {
  const name = `${p?.name || ""}`.trim();
  return {
    name,
    requiresCard: p?.requiresCard === undefined ? isCardProgramme(name) : !!p.requiresCard,
    cardLabel: `${p?.cardLabel || ""}`.trim(),
    billing: normalizeBilling(p?.billing, name),
  };
};

/**
 * Folds a legacy "Service Card" category into "Government Employee" — a service-card holder IS a
 * government employee. The card is what entitles them, so the surviving category inherits the service
 * card's card requirement, label AND billing matrix; if no Government Employee category exists, the
 * legacy one is renamed into it. Mirrors the server.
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

// "Free" is not a category — an exemption is a billing MODE on a real category. Legacy ones are dropped,
// and a legacy "Service Card" is merged into "Government Employee".
export const normalizePatientTypes = (list) =>
  mergeServiceCardIntoGov(
    (Array.isArray(list) ? list : [])
      .map(normalizePatientType)
      .filter((p) => p.name && !/^free$/i.test(p.name))
  );

/**
 * Maps a category name stored on a PATIENT record onto today's configured list. Patients registered
 * before a category was retired keep the old name on their doc, so:
 *   • an exact (case-insensitive) match wins;
 *   • a legacy "Service Card" patient reads as "Government Employee" (the card moved there);
 *   • anything else — e.g. the retired "Free" — resolves to "" so the desk falls back to the default
 *     instead of silently sticking on a category nobody can select.
 */
export const resolvePatientTypeName = (list, storedName) => {
  const stored = `${storedName || ""}`.trim();
  if (!stored) return "";
  const types = Array.isArray(list) ? list : [];
  const exact = types.find((t) => t.name.toLowerCase() === stored.toLowerCase());
  if (exact) return exact.name;
  if (isServiceCard(stored)) return types.find((t) => isGovEmployee(t.name))?.name || "";
  return "";
};

/** The rule that applies to one category at one desk (carrying its exceptions). Always usable. */
export const ruleFor = (type, serviceKey) => {
  const raw = type?.billing?.[serviceKey];
  const rule = normalizeRule(raw, type?.name, serviceKey);
  if (ITEMISED_SERVICE_KEYS.includes(serviceKey)) rule.items = normalizeItems(raw?.items);
  return rule;
};

/**
 * "EVERYONE PAYS THE OPD FEE" — the hospital rule, on unless a hospital turns it off.
 *
 * The General OPD fee is what admits a patient, so no category escapes it: a government employee's
 * service card and a Health Card both start working at the specialist and laboratory desks, not at the
 * front counter. Enforcing it here rather than through the category defaults means it also holds for
 * categories saved under the older defaults, with no migration to run. Mirrors the server.
 */
export const isOpdFeeUniversal = (settings) => settings?.opdFeeUniversal !== false;

/** The General OPD rule actually applied: the hospital rule if it is on, else the category's own. */
export const opdRuleFor = (settings, type) =>
  isOpdFeeUniversal(settings) ? { ...PAY_CASH } : ruleFor(type, "general");

/**
 * The rule for ONE priced item — a specialty or a lab test. An exception configured for that exact
 * item wins; otherwise the category's rule for the whole service applies.
 */
export const ruleForItem = (type, serviceKey, item) => {
  const rule = ruleFor(type, serviceKey);
  if (!rule.items) return rule;
  // `item` may be a catalogue entry (preferred — it carries the stable id) or just a name.
  const candidates = typeof item === "object" && item ? [item.id, item.name] : [item];
  for (const raw of candidates) {
    const key = `${raw || ""}`.trim();
    if (!key) continue;
    const hit = rule.items[key] || Object.entries(rule.items).find(([k]) => k.toLowerCase() === key.toLowerCase())?.[1];
    if (hit) return hit;
  }
  return rule;
};

/** Every exception on a category, flattened for display/editing. */
export const exceptionsOf = (type) =>
  ITEMISED_SERVICE_KEYS.flatMap((key) =>
    Object.entries(ruleFor(type, key).items || {}).map(([item, rule]) => ({ service: key, item, rule })));

export const exceptionCount = (type, serviceKey) =>
  Object.keys(ruleFor(type, serviceKey).items || {}).length;

/** What the visit COSTS under `rule` — discount applied, before deciding who pays it. */
export const applyBilling = (base, rule) => {
  const amount = Math.max(0, Number(base) || 0);
  const r = normalizeRule(rule, "");
  if (r.mode === "free") return 0;
  if (r.mode === "percent") return Math.max(0, Math.round(amount * (1 - r.value / 100)));
  if (r.mode === "fixed") return Math.max(0, Math.round(r.value));
  return amount;
};

/**
 * A CARD THAT IS NOT ACTIVE CANNOT BE BILLED — mirrors the server.
 *
 * A Health Card is only worth what the scheme will honour. When the desk finds the card inactive
 * (expired, blocked, not yet issued), the patient pays at the desk and the hospital still pursues the
 * money. That pursued amount is `recovery`: once the scheme pays, it is REFUNDED TO THE PATIENT.
 *
 * `unknown` is read as honoured, so patients registered before card status existed keep behaving as
 * they did; the desk asks for a real answer before it will take a Health Card visit.
 */
export const CARD_STATUSES = ["active", "inactive", "unknown"];
export const normalizeCardStatus = (s) => (CARD_STATUSES.includes(s) ? s : "unknown");
export const isCardHonoured = (status) => normalizeCardStatus(status) !== "inactive";

/**
 * Splits the cost three ways: what the card owes, what is taken in cash at the desk, and what of that
 * cash is only held until the scheme pays (and is then refunded to the patient).
 *
 * `recovery` is deliberately NOT part of `programme` — the visit's total must stay the price of the
 * visit. Counting an inactive-card fee as both cash IN and a scheme receivable doubles the visit.
 */
export const splitDue = (due, rule, cardStatus) => {
  const amount = Math.max(0, Number(due) || 0);
  const r = normalizeRule(rule, "");
  if (!isProgrammeMethod(r.method)) return { programme: 0, collected: amount, recovery: 0 };
  if (isCardHonoured(cardStatus)) return { programme: amount, collected: 0, recovery: 0 };
  return { programme: 0, collected: amount, recovery: amount };
};

/** One priced line: its list price, what is due after the category rule, and who settles it. */
export const priceLine = (price, rule, cardStatus) => {
  const list = Math.max(0, Number(price) || 0);
  const due = applyBilling(list, rule);
  return { list, due, ...splitDue(due, rule, cardStatus), rule };
};

/**
 * Prices a list of picked items (lab tests / a specialty) under a category. Each line carries the rule
 * that priced it, so the desk can show WHY a line is free and which method a charged line uses.
 */
export const priceItems = (type, serviceKey, items, cardStatus) =>
  // `it` is the catalogue entry, so its stable id is what matches a special price.
  (items || []).map((it) => ({ ...it, ...priceLine(it.price, ruleForItem(type, serviceKey, it), cardStatus) }));

/**
 * Rolls priced lines into the ONE settlement a transaction can record.
 *
 * A bill can genuinely be mixed — a Health Card patient whose X-Ray is a charged exception — so the
 * programme and cash portions are kept as separate numbers instead of being forced into one bucket.
 * That is what lets reports show the scheme's receivable without inflating collected revenue.
 */
export const settle = (lines, tender) => {
  const rows = lines || [];
  const programme = rows.reduce((s, l) => s + (Number(l.programme) || 0), 0);
  const collected = rows.reduce((s, l) => s + (Number(l.collected) || 0), 0);
  // Cash taken only because a card was not active — refundable to the patient once the scheme pays.
  const recovery = rows.reduce((s, l) => s + (Number(l.recovery) || 0), 0);
  const methods = [...new Set(rows.filter((l) => l.collected > 0).map((l) => l.rule.method))];
  // HOW the patient hands over their share is the desk's call (cash, card machine, transfer…) — it
  // changes no amount. HOW MUCH, and whether the card owes it, stays with the category's rules.
  const chosen = isTenderMethod(tender) ? tender : null;
  const method = collected > 0 ? (chosen || (methods.length === 1 ? methods[0] : "cash"))
    : programme > 0 ? "health_card" : "cash";
  const status = programme > 0 && collected > 0 ? "partial"
    : programme > 0 ? "health_card"
      : collected > 0 ? "paid" : "free";
  // `total` is the price of the visit — recovery is money already inside `collected`, never added on.
  return { programme, collected, recovery, total: programme + collected, method, status };
};

/** Short plain-language summary of a rule, for chips in Hospital Setup and hints at the desk. */
export const describeRule = (rule) => {
  const r = normalizeRule(rule, "");
  const amount = r.mode === "free" ? "Free"
    : r.mode === "percent" ? (r.value > 0 ? `${r.value}% off` : "Full fee")
      : r.mode === "fixed" ? `Rs ${r.value} fixed` : "Full fee";
  // The patient hands over nothing either way — but only one of these means the card owes the money.
  if (!isCardPays(r.method)) return amount;
  return r.mode === "charge" ? "Card pays" : `${amount} · card pays`;
};

/** True when the patient hands over nothing at the desk (waived, or the programme is billed). */
export const isFreeToPatient = (rule) => {
  const r = normalizeRule(rule, "");
  return r.mode === "free" || isProgrammeMethod(r.method);
};

export const methodLabel = (m) => PAYMENT_METHODS.find((x) => x.value === m)?.label || m || "Cash";

export const cardFieldLabel = (type) =>
  (type?.cardLabel || "").trim() || `${type?.name || "Card"} Number`;
