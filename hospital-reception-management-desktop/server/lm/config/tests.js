/**
 * @module LM/Config/Tests
 *
 * Laboratory test definitions `lms:test:<CODE>`: the laboratory side of a test that HMS bills. A definition links to
 * exactly ONE HMS Hospital Setup catalogue item (`hmsTestId`, one-to-one, immutable) and carries: category, the
 * sample type(s) it needs, the template it uses (pinned to a template VERSION) and, per template field, the
 * test-specific settings (label, unit, precision, options, validation limits, age/gender reference ranges).
 *
 * Prices: the price of the WHOLE test is read from HMS Hospital Setup and is never stored in LM. The one exception is the
 * per-field price map `fieldPrices` ({ <field code>: PKR }) on the test HEAD document: a template field that has a price here is an
 * orderable "attribute" of this test (reception ticks it, billing sums it, the technician enters only the ticked fields). Like the
 * Administrator's `minPricePercent` it is NOT versioned content: editing it never starts a new test version, it is never copied to
 * `lms:testver:*` (so it cannot reach result entry or reports), and an omitted value in an update means "leave unchanged".
 * Nothing medical is preloaded: every value is entered by the Super Admin.
 *
 * Versioning: every content change writes an immutable `lms:testver:<CODE>:<n>`, so submitted results (Phase 4)
 * can cite the exact configuration used. Activation requires a complete, valid configuration; a draft (inactive)
 * test may be incomplete.
 */
const { LmError } = require("../common/errors");
const { normalizeCode, str, bool, int, num, money, isObj, head, touch, bad, sameJson, isCommentField, withoutCommentPrices } = require("./common");
const { validateReferenceRanges } = require("./referenceRanges");
const { fieldsOf } = require("./templates");
const { parsePercent } = require("../../utils/labCharge");
const { splitEqually } = require("./fieldPriceSplit");
const { PRESETS, PRESET_VERSION, planResultOptions } = require("./resultPresets");

const TYPE = "lms_test";
const VERSION_TYPE = "lms_test_version";
const NUMERIC_TYPES = ["numeric", "decimal", "percentage"];
const MAX_SAMPLE_REQUIREMENTS = 5;
// Decimal places, left blank: most lab values are fine at these, so activation no longer forces this field open to type a number.
const DEFAULT_DECIMAL_PRECISION = 2;
const DEFAULT_PERCENTAGE_PRECISION = 0;
const RESULT_OPTIONS_MARKER = "lms:cfg:resultoptions";      // which tests the suggested-options helper has already processed (shared configuration)

const norm = (s) => String(s || "").trim().toLowerCase();

/** Validate the settings of ONE template field for this test. `complete` = required for activation. */
const validateFieldConfig = (tplField, raw, { complete }) => {
  const at = `fieldConfig.${tplField.code}`;
  const cfg = raw === undefined || raw === null ? {} : raw;
  if (!isObj(cfg)) throw bad(at, "Field settings must be an object.");
  const out = {};
  const label = str(cfg.label, `${at}.label`, { required: false, max: 120 });
  if (label) out.label = label;
  const refText = str(cfg.referenceText, `${at}.referenceText`, { required: false, max: 200 });
  if (refText) out.referenceText = refText;
  const numeric = NUMERIC_TYPES.includes(tplField.type);

  if (numeric) {
    const unit = str(cfg.unit, `${at}.unit`, { required: false, max: 20 });
    if (unit) out.unit = unit;
    if (tplField.type === "numeric") {
      if (cfg.precision !== undefined && cfg.precision !== 0) throw bad(`${at}.precision`, "A whole-number field has no decimals (precision 0). Use a decimal field for decimals.");
      out.precision = 0;
    } else if (cfg.precision !== undefined) {
      out.precision = int(cfg.precision, `${at}.precision`, { min: tplField.type === "decimal" ? 1 : 0, max: 10 });
    } else {
      // Left blank: default rather than force every numeric field open just to type a number most tests would pick anyway.
      out.precision = tplField.type === "decimal" ? DEFAULT_DECIMAL_PRECISION : DEFAULT_PERCENTAGE_PRECISION;
    }
    // "Lowest / highest allowed value" no longer exist: an older request or stored setting that still carries `validation` is accepted
    // and ignored (never saved, never enforced), so nothing breaks and the value cannot block an entry.
    // quickValues: the few values this field usually takes (urine pH, specific gravity...). The technician picks one from a
    // dropdown or still types any other number; it is only a shortcut and is never a limit.
    if (cfg.quickValues !== undefined && cfg.quickValues !== null) {
      if (!Array.isArray(cfg.quickValues)) throw bad(`${at}.quickValues`, "Quick values must be a list.");
      const qv = cfg.quickValues.map((x, i) => str(typeof x === "number" ? String(x) : x, `${at}.quickValues[${i + 1}]`, { max: 20 }));
      for (const x of qv) if (!/^[+-]?\d+(\.\d+)?$/.test(x)) throw bad(`${at}.quickValues`, `"${x}" is not a number.`);
      if (new Set(qv).size !== qv.length) throw bad(`${at}.quickValues`, "Quick values must be different from each other.");
      if (qv.length > 60) throw bad(`${at}.quickValues`, "At most 60 quick values.");
      if (qv.length) out.quickValues = qv;
    }
  } else if (cfg.unit || cfg.precision !== undefined || (Array.isArray(cfg.quickValues) && cfg.quickValues.length)) {
    throw bad(at, `Unit, precision and quick values apply to numeric fields only (${tplField.code} is ${tplField.type}).`);
  }

  if (tplField.type === "text") {
    if (cfg.maxLength !== undefined && cfg.maxLength !== null) out.maxLength = int(cfg.maxLength, `${at}.maxLength`, { min: 1, max: 2000 });
  } else if (cfg.maxLength !== undefined) {
    throw bad(`${at}.maxLength`, "Maximum length applies to text fields only.");
  }

  if (tplField.type === "dropdown" || tplField.type === "multiselect") {
    const opts = cfg.options === undefined ? [] : cfg.options;
    if (!Array.isArray(opts)) throw bad(`${at}.options`, "Options must be a list.");
    const clean = opts.map((o, i) => str(o, `${at}.options[${i + 1}]`, { max: 100 }));
    if (new Set(clean.map(norm)).size !== clean.length) throw bad(`${at}.options`, "Options must be different from each other.");
    if (clean.length > 50) throw bad(`${at}.options`, "At most 50 options.");
    if (complete && clean.length < 1) throw bad(`${at}.options`, `Field ${tplField.code} needs at least one option.`);
    if (clean.length) out.options = clean;
  } else if (cfg.options !== undefined && !(Array.isArray(cfg.options) && cfg.options.length === 0)) {
    throw bad(`${at}.options`, "Options apply to dropdown and multi-select fields only.");
  }

  // Quick-entry settings (optional; a key is stored only when it is on, so re-saving an older test changes nothing).
  //  allowCustom   dropdown only: the technician may also TYPE a result that is not in the list (stored exactly as typed).
  //  defaultValue  dropdown (one of the options) or positive/negative: pre-selected when a NEW result is started. It is never
  //                stored until the technician saves, and the result review lists every default that was left unchanged.
  if (cfg.allowCustom !== undefined && cfg.allowCustom !== null) {
    const on = bool(cfg.allowCustom, `${at}.allowCustom`, false);
    if (on && tplField.type !== "dropdown") throw bad(`${at}.allowCustom`, "Allowing a typed value applies to dropdown fields only.");
    if (on) out.allowCustom = true;
  }
  if (cfg.defaultValue !== undefined && cfg.defaultValue !== null && cfg.defaultValue !== "") {
    const dv = str(cfg.defaultValue, `${at}.defaultValue`, { max: 100 });
    if (tplField.type === "dropdown") {
      const match = (out.options || []).find((o) => norm(o) === norm(dv));
      if (!match) throw bad(`${at}.defaultValue`, "The default must be one of the options.");
      out.defaultValue = match;
    } else if (tplField.type === "posneg") {
      if (dv !== "positive" && dv !== "negative") throw bad(`${at}.defaultValue`, "The default must be positive or negative.");
      out.defaultValue = dv;
    } else {
      throw bad(`${at}.defaultValue`, "A default applies to dropdown and positive/negative fields only.");
    }
  }

  const ranges = validateReferenceRanges(cfg.referenceRanges, `${at}.referenceRanges`, { numeric });
  if (ranges.length) out.referenceRanges = ranges;
  return out;
};

/**
 * The pricing part of a create/update body, validated against the template fields the test will use.
 *   `fieldPrices`      undefined = leave the stored map alone; null / {} = no field has a price; { CODE: 120, CODE2: "" } = set / clear.
 *   `minPricePercent`  undefined = leave alone; otherwise 0..100 (two decimals).
 * Returns { fieldPrices, minPricePercent } (each undefined when unchanged) and the map that will be in force afterwards.
 * Throws when a priced field is not in the template (a price is never silently dropped).
 */
const cleanPricing = (body, stored, tplFields) => {
  const known = new Set(tplFields.map((f) => f.code));
  let fieldPrices;
  if (body.fieldPrices !== undefined) {
    const raw = body.fieldPrices === null ? {} : body.fieldPrices;
    if (!isObj(raw)) throw bad("fieldPrices", "Field prices must be an object keyed by field code.");
    fieldPrices = {};
    for (const [code, v] of Object.entries(raw)) {
      if (isCommentField(code)) continue;                                        // Comments is never priced
      if (v === undefined || v === null || v === "") continue;                    // a blank price = the field is not orderable
      fieldPrices[code] = money(v, `fieldPrices.${code}`);
    }
  }
  const inForce = fieldPrices !== undefined ? fieldPrices : (isObj(stored.fieldPrices) ? withoutCommentPrices(stored.fieldPrices) : {});
  for (const code of Object.keys(inForce)) {
    if (!known.has(code)) throw bad(`fieldPrices.${code}`, tplFields.length ? `Field ${code} has a price but is not in the chosen template version. Remove its price first.` : "Choose a result template before pricing its fields (or remove the field prices first).");
  }
  let minPricePercent;
  if (body.minPricePercent !== undefined) {
    try { minPricePercent = parsePercent(body.minPricePercent); } catch (e) { throw bad("minPricePercent", e.message); }
  }
  return { fieldPrices, minPricePercent, inForce };
};

const createTestService = ({ store, audit, categories, sampleTypes, templates, fetchCatalogue, ordersUsing, now = () => new Date() }) => {
  const idFor = (code) => `lms:test:${code}`;
  const verIdFor = (code, n) => `lms:testver:${code}:${n}`;

  const list = async (hospitalId, { includeInactive = true } = {}) => {
    const rows = await store.query("configByType", { startkey: [hospitalId, TYPE], endkey: [hospitalId, TYPE, {}], include_docs: true });
    const docs = rows.map((r) => r.doc).filter(Boolean);
    return includeInactive ? docs : docs.filter((d) => d.active);
  };

  const get = async (hospitalId, rawCode) => {
    const doc = await store.get(idFor(normalizeCode(rawCode)));
    return doc && doc.type === TYPE && doc.hospitalId === hospitalId ? doc : null;
  };

  const getVersion = async (hospitalId, rawCode, n) => {
    const v = await store.get(verIdFor(normalizeCode(rawCode), n));
    return v && v.hospitalId === hospitalId ? v : null;
  };

  /** The definition for an HMS order line: by the stable catalogue id, or (old lines without an id) by exact name. */
  const resolveForLine = async (hospitalId, line) => {
    const all = await list(hospitalId);
    if (line && line.hmsTestId) {
      const t = all.find((x) => x.hmsTestId === line.hmsTestId);
      return t ? { test: t, matchedBy: "id" } : null;
    }
    const name = norm(line && line.name);
    const t = name ? all.find((x) => norm(x.hmsTestName) === name) : null;
    return t ? { test: t, matchedBy: "name" } : null;
  };

  const countActive = async (hospitalId, pred) => (await list(hospitalId, { includeInactive: false })).filter(pred).length;
  const countActiveInCategory = (h, code) => countActive(h, (t) => t.categoryCode === code);
  const countActiveUsingTemplate = (h, code) => countActive(h, (t) => t.templateCode === code);
  const countActiveUsingSampleType = (h, code) => countActive(h, (t) => (t.sampleRequirements || []).some((r) => r.sampleTypeCode === code));
  // "Ever used" (active or not): a deactivated test's setup still names its category/template/sample type, so permanent
  // deletion of one of those needs this stricter, all-tests count — unlike deactivation, which only checks active tests.
  const countAny = async (hospitalId, pred) => (await list(hospitalId, { includeInactive: true })).filter(pred).length;
  const countInCategory = (h, code) => countAny(h, (t) => t.categoryCode === code);
  const countUsingTemplate = (h, code) => countAny(h, (t) => t.templateCode === code);
  const countUsingSampleType = (h, code) => countAny(h, (t) => (t.sampleRequirements || []).some((r) => r.sampleTypeCode === code));

  /** Build the clean content of a test from `input` (merged over `base`), validating it. */
  const buildContent = async (hospitalId, base, input, { wantActive }) => {
    const pick = (k) => (input[k] !== undefined ? input[k] : base[k]);
    const content = {};
    content.name = str(pick("name"), "name", { max: 120 });
    content.description = str(pick("description"), "description", { required: false, max: 300 });
    // Optional laboratory details. A key is stored only when it has a value, so re-saving an older test changes nothing.
    for (const [k, max] of [["container", 200], ["collectionInstructions", 600], ["processingMethod", 300]]) {
      const v = str(pick(k), k, { required: false, max });
      if (v) content[k] = v;
    }
    const tat = pick("turnaroundHours");
    if (tat !== undefined && tat !== null && tat !== "") content.turnaroundHours = int(tat, "turnaroundHours", { min: 1, max: 2160 });

    const categoryCode = pick("categoryCode") ? normalizeCode(pick("categoryCode"), "categoryCode") : null;
    if (!categoryCode) throw bad("categoryCode", "Choose a category.");
    const cat = await categories.get(hospitalId, categoryCode);
    if (!cat) throw bad("categoryCode", `Category ${categoryCode} does not exist.`);
    if (!cat.active && categoryCode !== base.categoryCode) throw bad("categoryCode", `Category ${categoryCode} is inactive.`);
    content.categoryCode = categoryCode;

    const reqsIn = pick("sampleRequirements") === undefined ? [] : pick("sampleRequirements");
    if (!Array.isArray(reqsIn) || reqsIn.length > MAX_SAMPLE_REQUIREMENTS) throw bad("sampleRequirements", `Sample requirements must be a list of at most ${MAX_SAMPLE_REQUIREMENTS}.`);
    const seen = new Set();
    content.sampleRequirements = [];
    for (const [i, r] of reqsIn.entries()) {
      const code = normalizeCode(isObj(r) ? r.sampleTypeCode : r, `sampleRequirements[${i + 1}]`);
      if (seen.has(code)) throw bad("sampleRequirements", `Sample type ${code} is listed twice.`);
      seen.add(code);
      const st = await sampleTypes.get(hospitalId, code);
      if (!st) throw bad("sampleRequirements", `Sample type ${code} does not exist.`);
      if (!st.active && !(base.sampleRequirements || []).some((x) => x.sampleTypeCode === code)) throw bad("sampleRequirements", `Sample type ${code} is inactive.`);
      content.sampleRequirements.push({ sampleTypeCode: code });
    }

    const templateCode = pick("templateCode") ? normalizeCode(pick("templateCode"), "templateCode") : null;
    content.templateCode = templateCode;
    content.templateVersion = null;
    let tplFields = [];
    if (templateCode) {
      const tpl = await templates.get(hospitalId, templateCode);
      if (!tpl) throw bad("templateCode", `Template ${templateCode} does not exist.`);
      const sameAsBase = templateCode === base.templateCode;
      if (!tpl.active && !sameAsBase) throw bad("templateCode", `Template ${templateCode} is inactive.`);
      // The pinned version only moves when the caller asks for another one (or picks a different template).
      let version;
      if (input.templateVersion !== undefined && input.templateVersion !== null) version = input.templateVersion;
      else if (sameAsBase && base.templateVersion) version = base.templateVersion;
      else version = tpl.version;
      version = int(version, "templateVersion", { min: 1, max: tpl.version });
      const tv = await templates.getVersion(hospitalId, templateCode, version);
      if (!tv) throw bad("templateVersion", `Template ${templateCode} has no version ${version}.`);
      content.templateVersion = version;
      tplFields = fieldsOf(tv.definition);
    }

    const cfgIn = pick("fieldConfig") === undefined || pick("fieldConfig") === null ? {} : pick("fieldConfig");
    if (!isObj(cfgIn)) throw bad("fieldConfig", "Field settings must be an object keyed by field code.");
    const known = new Set(tplFields.map((f) => f.code));
    for (const k of Object.keys(cfgIn)) if (!known.has(k)) throw bad(`fieldConfig.${k}`, tplFields.length ? `The template has no field ${k}.` : "Choose a template before entering field settings.");
    content.fieldConfig = {};
    for (const f of tplFields) {
      const clean = validateFieldConfig(f, cfgIn[f.code], { complete: wantActive });
      if (Object.keys(clean).length) content.fieldConfig[f.code] = clean;
    }

    if (wantActive) {
      if (!content.sampleRequirements.length) throw bad("sampleRequirements", "An active test needs at least one sample type.");
      if (!templateCode) throw bad("templateCode", "An active test needs a result template.");
    }
    return { content, tplFields };
  };

  const CONTENT_KEYS = ["name", "description", "container", "collectionInstructions", "processingMethod", "turnaroundHours", "categoryCode", "sampleRequirements", "templateCode", "templateVersion", "fieldConfig"];
  const OPTIONAL_KEYS = ["container", "collectionInstructions", "processingMethod", "turnaroundHours"];
  const contentOf = (d) => Object.fromEntries(CONTENT_KEYS.map((k) => [k, d[k]]));

  const writeVersion = async ({ hospitalId, user, doc }) => {
    const v = {
      ...head({ id: verIdFor(doc.code, doc.version), type: VERSION_TYPE, hospitalId, nowIso: now().toISOString(), user }),
      code: doc.code, version: doc.version, hmsTestId: doc.hmsTestId, hmsTestName: doc.hmsTestName, ...contentOf(doc),
    };
    try { await store.create(v); } catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; }
  };

  const catalogueItem = async (hospitalId, hmsTestId) => {
    const items = await fetchCatalogue(hospitalId);
    return items.find((i) => i.id === hmsTestId) || null;
  };

  const create = async ({ hospitalId, user, body }) => {
    const code = normalizeCode(body && body.code);
    const hmsTestId = str(body.hmsTestId, "hmsTestId", { max: 200 });
    const item = await catalogueItem(hospitalId, hmsTestId);
    if (!item) throw bad("hmsTestId", "That test is not on the price list. Add it with New test (with its price), then configure it here.");
    const existing = (await list(hospitalId)).find((t) => t.hmsTestId === hmsTestId);
    if (existing) throw new LmError("LMS_ALREADY_MAPPED", `That test is already configured as ${existing.code}.`, 409, { field: "hmsTestId" });
    const wantActive = bool(body.active, "active", false);
    const { content, tplFields } = await buildContent(hospitalId, {}, body, { wantActive });
    const pricing = cleanPricing(body, {}, tplFields);
    const doc = {
      ...head({ id: idFor(code), type: TYPE, hospitalId, nowIso: now().toISOString(), user }),
      code, hmsTestId, hmsTestName: item.name, ...content, active: wantActive, version: 1,
    };
    if (pricing.fieldPrices && Object.keys(pricing.fieldPrices).length) doc.fieldPrices = pricing.fieldPrices;
    if (pricing.minPricePercent !== undefined) doc.minPricePercent = pricing.minPricePercent;
    if (body.source === "starter") doc.source = "starter";      // starter/demo data marker (never changed afterwards)
    try { await store.create(doc); } catch (e) {
      if (e instanceof LmError && e.code === "LMS_DUPLICATE") throw new LmError("LMS_CODE_EXISTS", `Test code ${code} already exists.`, 409, { field: "code" });
      throw e;
    }
    await writeVersion({ hospitalId, user, doc });
    await audit.record({ hospitalId, user, action: "test.create", target: { type: TYPE, id: code, ref: doc.name }, detail: { version: 1, active: doc.active } });
    return doc;
  };

  const update = async ({ hospitalId, user, code: rawCode, body }) => {
    const code = normalizeCode(rawCode);
    const current = await get(hospitalId, code);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Test not found.", 404);
    if (body.hmsTestId !== undefined && body.hmsTestId !== current.hmsTestId) throw bad("hmsTestId", "The link to the price list cannot be changed. Deactivate this test and create a new one.");
    if (body.expectedVersion !== undefined && body.expectedVersion !== current.version) throw new LmError("LMS_VERSION_CONFLICT", "The test was changed by someone else. Reload it and try again.", 409);
    const wantActive = body.active !== undefined ? bool(body.active, "active", current.active) : current.active;
    const { content, tplFields } = await buildContent(hospitalId, current, body, { wantActive });
    const pricing = cleanPricing(body, current, tplFields);
    const item = await catalogueItem(hospitalId, current.hmsTestId);
    const changed = !sameJson(content, contentOf(current));
    let bumped = false;
    const { doc } = await store.update(idFor(code), (d) => {
      if (body.expectedVersion !== undefined && d.version !== body.expectedVersion) throw new LmError("LMS_VERSION_CONFLICT", "The test was changed by someone else. Reload it and try again.", 409);
      for (const k of OPTIONAL_KEYS) delete d[k];             // an optional detail that was cleared must disappear
      Object.assign(d, content);
      // Pricing is NOT versioned content: only an explicit value changes it, and it never bumps `version`.
      if (pricing.fieldPrices !== undefined) { if (Object.keys(pricing.fieldPrices).length) d.fieldPrices = pricing.fieldPrices; else delete d.fieldPrices; }
      if (pricing.minPricePercent !== undefined) d.minPricePercent = pricing.minPricePercent;
      d.active = wantActive;
      if (item) d.hmsTestName = item.name;
      if (changed) { d.version += 1; bumped = true; }
      return touch(d, { nowIso: now().toISOString(), user });
    });
    if (bumped) await writeVersion({ hospitalId, user, doc });
    await audit.record({ hospitalId, user, action: "test.update", target: { type: TYPE, id: code, ref: doc.name }, detail: { version: doc.version, contentChanged: bumped, active: doc.active, pricingChanged: pricing.fieldPrices !== undefined || pricing.minPricePercent !== undefined } });
    return doc;
  };

  /**
   * One-time helper for the Super Admin: give every test that has NO field prices yet equal field prices that add up exactly to its current
   * Hospital Setup price (fieldPriceSplit.js), so a hospital can start from "every test is priced by field" and then edit each price.
   * Never changes a test that already has field prices, never touches the minimum percentage or the Hospital Setup price, starts no new
   * test version. `dryRun` only reports. Returns { dryRun, priced:[{code,name,fields,total}], skipped:[{code,reason}] }.
   */
  const priceAllByField = async ({ hospitalId, user, dryRun = false }) => {
    const [all, items] = await Promise.all([list(hospitalId), fetchCatalogue(hospitalId)]);
    const priceOf = new Map((items || []).map((i) => [i.id, Number(i.price)]));
    const plan = []; const skipped = [];
    for (const t of all) {
      if (isObj(t.fieldPrices) && Object.keys(withoutCommentPrices(t.fieldPrices)).length) { skipped.push({ code: t.code, reason: "already priced by field" }); continue; }
      if (!t.templateCode || !t.templateVersion) { skipped.push({ code: t.code, reason: "no result template" }); continue; }
      const whole = priceOf.get(t.hmsTestId);
      if (!(whole > 0)) { skipped.push({ code: t.code, reason: "no Hospital Setup price" }); continue; }
      const tv = await templates.getVersion(hospitalId, t.templateCode, t.templateVersion);
      const codes = tv ? fieldsOf(tv.definition).map((f) => f.code) : [];
      if (!codes.length) { skipped.push({ code: t.code, reason: "the template has no fields" }); continue; }
      plan.push({ code: t.code, name: t.name, fields: codes.length, total: whole, fieldPrices: splitEqually(whole, codes) });
    }
    const priced = [];
    for (const p of plan) {
      if (!dryRun) {
        try { await update({ hospitalId, user, code: p.code, body: { fieldPrices: p.fieldPrices } }); }
        catch (e) { skipped.push({ code: p.code, reason: `could not be saved: ${e.message}` }); continue; }
      }
      priced.push({ code: p.code, name: p.name, fields: p.fields, total: p.total });
    }
    if (!dryRun) await audit.record({ hospitalId, user, action: "tests.price-by-field", target: { type: TYPE, id: "*", ref: "all tests" }, detail: { priced: priced.length, skipped: skipped.length } });
    return { dryRun: !!dryRun, priced, skipped };
  };

  /**
   * One-time helper for the Super Admin: suggested, test-specific dropdown options for findings that are still typed as free text
   * (see resultPresets.js). Turns a text field without options into a dropdown that also allows a typed result, as a NEW template
   * version and a new version of each affected test; never touches a field the Administrator has already set up; each test is
   * processed once (marker `lms:cfg:resultoptions`), so later edits are kept. `dryRun` only reports.
   * Returns { dryRun, changed:[{ code, name, fields:[{field,label,action}] }], templates:[{ code, fields, fromVersion, toVersion }], skipped:[{test,field?,reason}] }.
   */
  const applyResultOptions = async ({ hospitalId, user, dryRun = false }) => {
    const all = await list(hospitalId);
    const byCode = new Map(all.map((t) => [t.code, t]));
    const marker = await store.get(RESULT_OPTIONS_MARKER);
    const applied = marker && marker.hospitalId === hospitalId && isObj(marker.applied) ? marker.applied : {};
    const templateHeads = new Map();
    for (const code of new Set(PRESETS.map((p) => (byCode.get(p.test) || {}).templateCode).filter(Boolean))) {
      const tpl = await templates.get(hospitalId, code);
      if (tpl) templateHeads.set(code, tpl);
    }
    const plan = planResultOptions({ tests: byCode, templateHeads, applied });
    const skipped = [...plan.skipped];
    const tplResult = [];
    const newVersionOf = new Map();
    const failedTemplates = new Set();

    if (!dryRun) {
      for (const tp of plan.templates) {
        const def = JSON.parse(JSON.stringify(tp.head.definition));
        for (const f of fieldsOf(def)) if (tp.fields.includes(f.code)) f.type = "dropdown";
        try {
          const updated = await templates.update({ hospitalId, user, code: tp.code, body: { definition: def, expectedVersion: tp.head.version } });
          newVersionOf.set(tp.code, updated.version);
          tplResult.push({ code: tp.code, fields: tp.fields, fromVersion: tp.head.version, toVersion: updated.version });
        } catch (e) { failedTemplates.add(tp.code); skipped.push({ test: `template ${tp.code}`, reason: `could not be saved: ${e.message}` }); }
      }
    } else {
      for (const tp of plan.templates) tplResult.push({ code: tp.code, fields: tp.fields, fromVersion: tp.head.version, toVersion: tp.head.version + 1 });
    }

    const changed = [];
    const processed = {};
    for (const tp of plan.tests) {
      if (tp.convert.length && failedTemplates.has(tp.templateCode)) { skipped.push({ test: tp.code, reason: "Its template could not be updated." }); continue; }
      if (tp.items.length) {
        if (!dryRun) {
          const body = { fieldConfig: tp.fieldConfig, expectedVersion: tp.expectedVersion };
          if (tp.convert.length) body.templateVersion = newVersionOf.get(tp.templateCode);
          try { await update({ hospitalId, user, code: tp.code, body }); }
          catch (e) { skipped.push({ test: tp.code, reason: `could not be saved: ${e.message}` }); continue; }
        }
        changed.push({ code: tp.code, name: tp.name, fields: tp.items });
      }
      processed[tp.code] = PRESET_VERSION;
    }

    if (!dryRun) {
      if (Object.keys(processed).length) {
        const nowIso = now().toISOString();
        if (!marker) {
          try { await store.create({ ...head({ id: RESULT_OPTIONS_MARKER, type: "lms_config", hospitalId, nowIso, user }), applied: processed }); }
          catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; }
        } else {
          await store.update(RESULT_OPTIONS_MARKER, (d) => { d.applied = { ...(isObj(d.applied) ? d.applied : {}), ...processed }; return touch(d, { nowIso, user }); });
        }
      }
      await audit.record({ hospitalId, user, action: "tests.result-options", target: { type: TYPE, id: "*", ref: "suggested result options" }, detail: { tests: changed.length, templates: tplResult.length, skipped: skipped.length } });
    }
    return { dryRun: !!dryRun, changed, templates: tplResult, skipped };
  };

  const setActive = async ({ hospitalId, user, code: rawCode, active }) => {
    const flag = bool(active, "active", undefined);
    if (flag === undefined) throw bad("active", "active is required.");
    return update({ hospitalId, user, code: rawCode, body: { active: flag } });
  };

  /**
   * Delete a test for good. Allowed ONLY when the test is inactive, no longer on the price list and was never used on any order: a test that was
   * ever ordered is needed by those orders' results and reports, so it stays (hidden) and this refuses with the number of orders. The head and all
   * its versions go; nothing else (category, template, sample type) is touched.
   */
  const purge = async ({ hospitalId, user, code: rawCode }) => {
    const t = await get(hospitalId, rawCode);
    if (!t) throw new LmError("LMS_NOT_FOUND", "That test does not exist.", 404);
    if (t.active) throw new LmError("LMS_STILL_ACTIVE", "This test is still active. Deactivate it first.", 409);
    if (!ordersUsing || !store.removeTestDefinition) throw new LmError("LMS_UNAVAILABLE", "Deleting tests is not available.", 503);
    if (fetchCatalogue && (await fetchCatalogue(hospitalId)).some((i) => i.id === t.hmsTestId)) throw new LmError("LMS_ON_PRICE_LIST", "This test is still on the price list. Delete it from the price list first.", 409);
    const used = await ordersUsing(hospitalId, t);
    if (used > 0) throw new LmError("LMS_TEST_IN_USE", `${t.name} has been used on ${used} order${used === 1 ? "" : "s"}, so it cannot be deleted for good: its results and reports need it. It stays hidden.`, 409, { orders: used });
    await store.removeTestDefinition(idFor(t.code));                       // the head first: from here on the test is gone from every list
    for (let n = t.version; n >= 1; n -= 1) await store.removeTestDefinition(verIdFor(t.code, n));
    if (audit) await audit.record({ hospitalId, user, action: "tests.purge", target: { type: TYPE, id: t.code, ref: t.name }, detail: { versions: t.version } });
    return { code: t.code, name: t.name };
  };

  return { list, get, getVersion, create, update, priceAllByField, applyResultOptions, setActive, purge, resolveForLine, countActiveInCategory, countActiveUsingTemplate, countActiveUsingSampleType, countInCategory, countUsingTemplate, countUsingSampleType, validateFieldConfig, NUMERIC_TYPES };
};

module.exports = { createTestService, validateFieldConfig };
