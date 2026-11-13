/**
 * @module LMS/Config/ReportConfig
 * What is printed at the top and bottom of a laboratory report (names, address, footer note). Entered by the Super
 * Admin; EMPTY by default (nothing is invented). One document `lms:cfg:report`. Plain Latin text only, because the
 * report PDF uses the standard PDF fonts.
 */
const { LmsError } = require("../common/errors");
const { head, touch, isObj, bad } = require("./common");

const ID = "lms:cfg:report";
const TYPE = "lms_config";
const FIELDS = { hospitalName: 120, labName: 120, address: 200, footerNote: 200 };
const LATIN = /^[\x20-\x7E -ÿ]*$/;

const clean = (body) => {
  if (!isObj(body)) throw bad("report", "Report settings must be an object.");
  for (const k of Object.keys(body)) if (!(k in FIELDS)) throw bad(k, `Unknown report setting ${k}.`);
  const out = {};
  for (const [k, max] of Object.entries(FIELDS)) {
    const v = body[k] === undefined || body[k] === null ? "" : body[k];
    if (typeof v !== "string") throw bad(k, `${k} must be text.`);
    const t = v.trim();
    if (t.length > max) throw bad(k, `${k} must be at most ${max} characters.`);
    if (!LATIN.test(t)) throw bad(k, `${k} may contain only Latin letters, digits and common punctuation (the PDF fonts cannot show other scripts).`);
    out[k] = t;
  }
  return out;
};

const createReportConfigService = ({ store, audit, now = () => new Date() }) => {
  const empty = () => Object.fromEntries(Object.keys(FIELDS).map((k) => [k, ""]));
  const get = async (hospitalId) => {
    const doc = await store.get(ID);
    if (doc && doc.hospitalId === hospitalId) return { ...empty(), ...Object.fromEntries(Object.keys(FIELDS).map((k) => [k, doc[k] || ""])), isDefault: false };
    return { ...empty(), isDefault: true };
  };
  const save = async ({ hospitalId, user, body }) => {
    const c = clean(body);
    const nowIso = now().toISOString();
    const existing = await store.get(ID);
    if (existing && existing.hospitalId !== hospitalId) throw new LmsError("LMS_NOT_FOUND", "Report settings not found.", 404);
    if (!existing) {
      try { await store.create({ ...head({ id: ID, type: TYPE, hospitalId, nowIso, user }), ...c }); } catch (e) { if (!(e instanceof LmsError && e.code === "LMS_DUPLICATE")) throw e; await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user })); }
    } else {
      await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user }));
    }
    await audit.record({ hospitalId, user, action: "reportSettings.update", detail: c });
    return get(hospitalId);
  };
  return { get, save };
};

module.exports = { createReportConfigService, FIELDS };
