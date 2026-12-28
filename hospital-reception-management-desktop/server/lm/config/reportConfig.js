/**
 * @module LM/Config/ReportConfig
 * What is printed at the top and bottom of a laboratory report (names, address, footer note). Entered by the Super
 * Admin; EMPTY by default (nothing is invented). One document `lms:cfg:report`. Plain Latin text only, because the
 * report PDF uses the standard PDF fonts.
 */
const { LmError } = require("../common/errors");
const { unwrapBrackets } = require("../common/text");
const { head, touch, isObj, bad } = require("./common");
const { designIds, isDesign, DEFAULT_DESIGN } = require("../reports/reportDesigns");
const { FOOTER_NOTE } = require("../common/brand");

const ID = "lms:cfg:report";
const TYPE = "lms_config";
// The HOSPITAL name is not stored here: it always comes from the system configuration (Hospital Name). An old client may still send it; it is ignored.
const FIELDS = { labName: 120, address: 200, phone: 60, email: 120, footerNote: 200 };
const LATIN = /^[\x20-\x7E -ÿ]*$/;

const clean = (body) => {
  if (!isObj(body)) throw bad("report", "Report settings must be an object.");
  for (const k of Object.keys(body)) if (!(k in FIELDS) && k !== "hospitalName") throw bad(k, `Unknown report setting ${k}.`);
  const out = {};
  for (const [k, max] of Object.entries(FIELDS)) {
    if (k === "footerNote") { out[k] = FOOTER_NOTE; continue; }     // fixed: whatever an (old) client sends is ignored
    const v = body[k] === undefined || body[k] === null ? "" : body[k];
    if (typeof v !== "string") throw bad(k, `${k} must be text.`);
    const t = unwrapBrackets(v);                                   // "[LAB1]" is stored (and printed) as "LAB1"
    if (t.length > max) throw bad(k, `${k} must be at most ${max} characters.`);
    if (!LATIN.test(t)) throw bad(k, `${k} may contain only Latin letters, digits and common punctuation (the PDF fonts cannot show other scripts).`);
    out[k] = t;
  }
  return out;
};

/**
 * OUTER REPORT DESIGN preferences (presentation only), kept in this same settings document, separate from every
 * clinical template: `defaultDesign` (what a new report uses) and `enabledDesigns` (what technicians may choose).
 */
const cleanDesigns = (body) => {
  if (!isObj(body)) throw bad("designs", "Design settings must be an object.");
  for (const k of Object.keys(body)) if (!["defaultDesign", "enabledDesigns", "reset"].includes(k)) throw bad(k, `Unknown design setting ${k}.`);
  if (body.reset === true) return { defaultDesign: DEFAULT_DESIGN, enabledDesigns: designIds() };
  const enabled = body.enabledDesigns === undefined ? designIds() : body.enabledDesigns;
  if (!Array.isArray(enabled) || enabled.some((x) => !isDesign(x))) throw bad("enabledDesigns", "enabledDesigns must be a list of known design ids.");
  const list = designIds().filter((id) => enabled.includes(id));            // canonical order, no duplicates
  if (!list.length) throw bad("enabledDesigns", "At least one report design must stay active.");
  const def = body.defaultDesign === undefined ? (list.includes(DEFAULT_DESIGN) ? DEFAULT_DESIGN : list[0]) : body.defaultDesign;
  if (!isDesign(def)) throw bad("defaultDesign", "defaultDesign is not a known design.");
  if (!list.includes(def)) throw bad("defaultDesign", "The default design must be one of the active designs.");
  return { defaultDesign: def, enabledDesigns: list };
};

const createReportConfigService = ({ store, audit, hospitalNameOf = async () => "", now = () => new Date() }) => {
  const empty = () => ({ ...Object.fromEntries(Object.keys(FIELDS).map((k) => [k, ""])), footerNote: FOOTER_NOTE });
  const designsOf = (doc) => {
    const enabled = doc && Array.isArray(doc.enabledDesigns) ? designIds().filter((id) => doc.enabledDesigns.includes(id)) : designIds();
    const list = enabled.length ? enabled : designIds();
    const def = doc && isDesign(doc.defaultDesign) && list.includes(doc.defaultDesign) ? doc.defaultDesign : (list.includes(DEFAULT_DESIGN) ? DEFAULT_DESIGN : list[0]);
    return { defaultDesign: def, enabledDesigns: list };
  };
  const get = async (hospitalId) => {
    const doc = await store.get(ID);
    let hospitalName = "";
    try { hospitalName = unwrapBrackets(String((await hospitalNameOf(hospitalId)) || "")); } catch (e) { hospitalName = ""; }   // never block a report on the settings lookup
    if (doc && doc.hospitalId === hospitalId) return { ...empty(), ...Object.fromEntries(Object.keys(FIELDS).map((k) => [k, doc[k] || ""])), footerNote: FOOTER_NOTE, hospitalName, ...designsOf(doc), isDefault: false };
    return { ...empty(), footerNote: FOOTER_NOTE, hospitalName, ...designsOf(null), isDefault: true };
  };
  const save = async ({ hospitalId, user, body }) => {
    const c = clean(body);
    const nowIso = now().toISOString();
    const existing = await store.get(ID);
    if (existing && existing.hospitalId !== hospitalId) throw new LmError("LMS_NOT_FOUND", "Report settings not found.", 404);
    if (!existing) {
      try { await store.create({ ...head({ id: ID, type: TYPE, hospitalId, nowIso, user }), ...c }); } catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user })); }
    } else {
      await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user }));
    }
    await audit.record({ hospitalId, user, action: "reportSettings.update", detail: c });
    return get(hospitalId);
  };
  /** Super Admin: default design, which designs are active, or restore the defaults ({ reset: true }). */
  const saveDesigns = async ({ hospitalId, user, body }) => {
    const c = cleanDesigns(body);
    const nowIso = now().toISOString();
    const existing = await store.get(ID);
    if (existing && existing.hospitalId !== hospitalId) throw new LmError("LMS_NOT_FOUND", "Report settings not found.", 404);
    if (!existing) {
      try { await store.create({ ...head({ id: ID, type: TYPE, hospitalId, nowIso, user }), ...c }); } catch (e) { if (!(e instanceof LmError && e.code === "LMS_DUPLICATE")) throw e; await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user })); }
    } else {
      await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user }));
    }
    await audit.record({ hospitalId, user, action: "reportSettings.designs", detail: { ...c, reset: !!(body && body.reset === true) } });
    return get(hospitalId);
  };
  return { get, save, saveDesigns };
};

module.exports = { createReportConfigService, FIELDS };
