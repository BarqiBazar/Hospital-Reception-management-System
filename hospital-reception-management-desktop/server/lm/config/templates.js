/**
 * @module LM/Config/Templates
 *
 * Reusable result-template STRUCTURES. A template is an ordered list of sections, each holding fields; a field has
 * a code, a label, a type and a required flag. A template holds structure only: units, precision, options and
 * reference ranges are supplied per test (server/lm/config/tests.js), so one template serves many tests and the
 * technician never builds a form. Nothing medical is preloaded; the five generic starter layouts below are
 * structural patterns (no units, ranges or test names) that the Super Admin may copy and edit.
 *
 * Versioning: every change to the structure writes an immutable `lms:tplver:<CODE>:<n>`. A test pins the template
 * version it was configured against, so editing a template can never break a test or an already-submitted result.
 */
const { LmError } = require("../common/errors");
const { normalizeCode, str, bool, isObj, head, touch, bad, sameJson } = require("./common");

const FIELD_TYPES = ["numeric", "decimal", "percentage", "text", "dropdown", "multiselect", "posneg"];
const TYPE = "lms_template";
const RESERVED_CODE = /^(PRICE|PRICES|FEE|FEES|AMOUNT|COST|CHARGE|CHARGES)$/;      // laboratory documents never carry money fields
const VERSION_TYPE = "lms_template_version";

/** Five generic starter layouts: structure only. */
const STARTERS = [
  { key: "single_value", name: "Single value", description: "One value to enter.", sections: [{ code: "MAIN", title: "Result", fields: [{ code: "VALUE", label: "Result", type: "decimal", required: true }] }] },
  { key: "parameter_table", name: "Table of parameters", description: "Several values entered one under another.", sections: [{ code: "PARAMS", title: "Parameters", fields: [
    { code: "P1", label: "Parameter 1", type: "decimal", required: true }, { code: "P2", label: "Parameter 2", type: "decimal", required: true }, { code: "P3", label: "Parameter 3", type: "decimal", required: true }] }] },
  { key: "positive_negative", name: "Positive / negative", description: "A positive or negative outcome with an optional note.", sections: [{ code: "MAIN", title: "Result", fields: [
    { code: "OUTCOME", label: "Outcome", type: "posneg", required: true }, { code: "NOTE", label: "Note", type: "text", required: false }] }] },
  { key: "selection_list", name: "Selection from a list", description: "One choice from a list with an optional note.", sections: [{ code: "MAIN", title: "Result", fields: [
    { code: "SELECTION", label: "Selection", type: "dropdown", required: true }, { code: "NOTE", label: "Note", type: "text", required: false }] }] },
  { key: "narrative", name: "Text / narrative", description: "Free text.", sections: [{ code: "MAIN", title: "Report", fields: [{ code: "FINDINGS", label: "Findings", type: "text", required: true }] }] },
];

/** Validate and normalise a template definition. Returns the clean definition. */
const validateDefinition = (def) => {
  if (!isObj(def) || !Array.isArray(def.sections) || def.sections.length < 1) throw bad("definition", "A template needs at least one section.");
  if (def.sections.length > 20) throw bad("definition", "At most 20 sections per template.");
  const sectionCodes = new Set(); const fieldCodes = new Set(); let total = 0;
  const sections = def.sections.map((s, i) => {
    const at = `sections[${i + 1}]`;
    if (!isObj(s)) throw bad(at, "Each section must be an object.");
    const code = normalizeCode(s.code, `${at}.code`);
    if (sectionCodes.has(code)) throw bad(`${at}.code`, `Section code ${code} is used twice.`);
    sectionCodes.add(code);
    if (!Array.isArray(s.fields) || s.fields.length < 1) throw bad(`${at}.fields`, `Section ${code} needs at least one field.`);
    const fields = s.fields.map((f, j) => {
      const fa = `${at}.fields[${j + 1}]`;
      if (!isObj(f)) throw bad(fa, "Each field must be an object.");
      const fcode = normalizeCode(f.code, `${fa}.code`);
      if (RESERVED_CODE.test(fcode)) throw bad(`${fa}.code`, `${fcode} is a reserved word. Choose another field code.`);
      if (fieldCodes.has(fcode)) throw bad(`${fa}.code`, `Field code ${fcode} is used twice in this template.`);
      fieldCodes.add(fcode);
      if (!FIELD_TYPES.includes(f.type)) throw bad(`${fa}.type`, `Field type must be one of: ${FIELD_TYPES.join(", ")}.`);
      total += 1;
      return { code: fcode, label: str(f.label, `${fa}.label`, { max: 120 }), type: f.type, required: bool(f.required, `${fa}.required`, true) };
    });
    return { code, title: str(s.title, `${at}.title`, { max: 120 }), fields };
  });
  if (total > 200) throw bad("definition", "At most 200 fields per template.");
  return { sections };
};

const fieldsOf = (definition) => definition.sections.flatMap((s) => s.fields);

const createTemplateService = ({ store, audit, activeTestsUsing, testsEverUsing, now = () => new Date() }) => {
  const idFor = (code) => `lms:tpl:${code}`;
  const verIdFor = (code, n) => `lms:tplver:${code}:${n}`;

  const list = async (hospitalId, { includeInactive = true } = {}) => {
    const rows = await store.query("configByType", { startkey: [hospitalId, TYPE], endkey: [hospitalId, TYPE, {}], include_docs: true });
    const docs = rows.map((r) => r.doc).filter(Boolean);
    return includeInactive ? docs : docs.filter((d) => d.active);
  };

  const get = async (hospitalId, rawCode) => {
    const doc = await store.get(idFor(normalizeCode(rawCode)));
    return doc && doc.type === TYPE && doc.hospitalId === hospitalId ? doc : null;
  };

  /** A specific immutable version (falls back to the head when the version document is not there yet). */
  const getVersion = async (hospitalId, rawCode, n) => {
    const code = normalizeCode(rawCode);
    const v = await store.get(verIdFor(code, n));
    if (v && v.hospitalId === hospitalId) return v;
    const headDoc = await get(hospitalId, code);
    return headDoc && headDoc.version === Number(n) ? { code, version: headDoc.version, name: headDoc.name, definition: headDoc.definition } : null;
  };

  const writeVersion = async ({ hospitalId, user, code, version, name, definition }) => {
    const doc = {
      ...head({ id: verIdFor(code, version), type: VERSION_TYPE, hospitalId, nowIso: now().toISOString(), user }),
      code, version, name, definition,
    };
    try { await store.create(doc); } catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; }
  };

  const create = async ({ hospitalId, user, body }) => {
    const code = normalizeCode(body && body.code);
    const definition = validateDefinition(body.definition);
    const name = str(body.name, "name", { max: 120 });
    const doc = {
      ...head({ id: idFor(code), type: TYPE, hospitalId, nowIso: now().toISOString(), user }),
      code, name, description: str(body.description, "description", { required: false, max: 300 }), active: true, version: 1, definition,
    };
    if (body.source === "starter") doc.source = "starter";      // starter/demo data marker
    try { await store.create(doc); } catch (e) {
      if (e instanceof LmError && e.code === "LMS_DUPLICATE") throw new LmError("LMS_CODE_EXISTS", `Template code ${code} already exists.`, 409, { field: "code" });
      throw e;
    }
    await writeVersion({ hospitalId, user, code, version: 1, name, definition });
    await audit.record({ hospitalId, user, action: "template.create", target: { type: TYPE, id: code, ref: name }, detail: { version: 1 } });
    return doc;
  };

  /** Copy one of the generic starter layouts into a new template. */
  const createFromStarter = async ({ hospitalId, user, body }) => {
    const starter = STARTERS.find((s) => s.key === (body && body.starter));
    if (!starter) throw bad("starter", `Unknown starter layout. Available: ${STARTERS.map((s) => s.key).join(", ")}.`);
    return create({ hospitalId, user, body: { code: body.code, name: body.name || starter.name, description: starter.description, definition: { sections: JSON.parse(JSON.stringify(starter.sections)) } } });
  };

  const update = async ({ hospitalId, user, code: rawCode, body }) => {
    const code = normalizeCode(rawCode);
    const current = await get(hospitalId, code);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Template not found.", 404);
    if (body.expectedVersion !== undefined && body.expectedVersion !== current.version) throw new LmError("LMS_VERSION_CONFLICT", "The template was changed by someone else. Reload it and try again.", 409);
    const nextDef = body.definition !== undefined ? validateDefinition(body.definition) : null;
    const structureChanged = nextDef && !sameJson(nextDef, current.definition);
    let newVersion = current.version;
    const { doc } = await store.update(idFor(code), (d) => {
      if (body.expectedVersion !== undefined && d.version !== body.expectedVersion) throw new LmError("LMS_VERSION_CONFLICT", "The template was changed by someone else. Reload it and try again.", 409);
      if (body.name !== undefined) d.name = str(body.name, "name", { max: 120 });
      if (body.description !== undefined) d.description = str(body.description, "description", { required: false, max: 300 });
      if (structureChanged) { d.definition = nextDef; d.version += 1; }
      newVersion = d.version;
      return touch(d, { nowIso: now().toISOString(), user });
    });
    if (structureChanged) await writeVersion({ hospitalId, user, code, version: newVersion, name: doc.name, definition: doc.definition });
    await audit.record({ hospitalId, user, action: "template.update", target: { type: TYPE, id: code, ref: doc.name }, detail: { version: doc.version, structureChanged: !!structureChanged } });
    return doc;
  };

  const setActive = async ({ hospitalId, user, code: rawCode, active }) => {
    const code = normalizeCode(rawCode);
    const flag = bool(active, "active", undefined);
    if (flag === undefined) throw bad("active", "active is required.");
    const current = await get(hospitalId, code);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Template not found.", 404);
    if (!flag && activeTestsUsing) {
      const n = await activeTestsUsing(hospitalId, code);
      if (n > 0) throw new LmError("LMS_IN_USE", `${n} active test(s) use this template. Deactivate them first.`, 409);
    }
    const { doc } = await store.update(idFor(code), (d) => { if (d.active === flag) return null; d.active = flag; return touch(d, { nowIso: now().toISOString(), user }); });
    await audit.record({ hospitalId, user, action: `template.${flag ? "activate" : "deactivate"}`, target: { type: TYPE, id: code, ref: doc.name } });
    return doc;
  };

  /**
   * Delete a template for good: its head and every immutable version document. Allowed ONLY when inactive and never
   * used by any test, active or not (a deactivated test's setup still pins a template version).
   */
  const remove = async ({ hospitalId, user, code: rawCode }) => {
    const code = normalizeCode(rawCode);
    const current = await get(hospitalId, code);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Template not found.", 404);
    if (current.active) throw new LmError("LMS_STILL_ACTIVE", "This template is still active. Deactivate it first.", 409);
    const used = testsEverUsing ? await testsEverUsing(hospitalId, code) : 0;
    if (used > 0) throw new LmError("LMS_IN_USE", `${used} test${used === 1 ? "" : "s"} (active or not) still use this template, so it cannot be deleted for good. Change their template first.`, 409, { uses: used });
    if (!store.removeConfigEntry) throw new LmError("LMS_UNAVAILABLE", "Deleting is not available.", 503);
    await store.removeConfigEntry(idFor(code), [TYPE]);
    for (let n = current.version; n >= 1; n -= 1) await store.removeConfigEntry(verIdFor(code, n), [VERSION_TYPE]);
    await audit.record({ hospitalId, user, action: "template.delete", target: { type: TYPE, id: code, ref: current.name }, detail: { versions: current.version } });
    return { code, name: current.name };
  };

  return { list, get, getVersion, create, createFromStarter, update, setActive, remove, starters: () => JSON.parse(JSON.stringify(STARTERS)) };
};

module.exports = { createTemplateService, validateDefinition, fieldsOf, STARTERS, FIELD_TYPES };
