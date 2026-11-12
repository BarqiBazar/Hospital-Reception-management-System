/**
 * @module LMS/Config/LabelConfig
 * Sample label settings (size and what is printed). Size is configurable; printer-specific setup is out of scope.
 * One document `lms:cfg:label`. Defaults apply until the Super Admin saves different values.
 */
const { LmsError } = require("../common/errors");
const { int, bool, head, touch, isObj, bad } = require("./common");

const ID = "lms:cfg:label";
const TYPE = "lms_config";
const DEFAULTS = Object.freeze({
  widthMm: 50, heightMm: 30,
  show: Object.freeze({ patientName: true, patientId: true, orderNumber: true, sampleType: true, collectedAt: true, tests: true }),
});
const SHOW_KEYS = Object.keys(DEFAULTS.show);

const clean = (body) => {
  if (!isObj(body)) throw bad("label", "Label settings must be an object.");
  const out = { widthMm: int(body.widthMm, "widthMm", { min: 20, max: 120 }), heightMm: int(body.heightMm, "heightMm", { min: 10, max: 100 }), show: {} };
  const showIn = body.show === undefined ? {} : body.show;
  if (!isObj(showIn)) throw bad("show", "show must be an object.");
  for (const k of Object.keys(showIn)) if (!SHOW_KEYS.includes(k)) throw bad(`show.${k}`, `Unknown label field ${k}.`);
  for (const k of SHOW_KEYS) out.show[k] = bool(showIn[k], `show.${k}`, DEFAULTS.show[k]);
  return out;
};

const createLabelConfigService = ({ store, audit, now = () => new Date() }) => {
  const get = async (hospitalId) => {
    const doc = await store.get(ID);
    if (doc && doc.hospitalId === hospitalId) return { widthMm: doc.widthMm, heightMm: doc.heightMm, show: { ...DEFAULTS.show, ...(doc.show || {}) }, isDefault: false };
    return { widthMm: DEFAULTS.widthMm, heightMm: DEFAULTS.heightMm, show: { ...DEFAULTS.show }, isDefault: true };
  };

  const save = async ({ hospitalId, user, body }) => {
    const c = clean(body);
    const nowIso = now().toISOString();
    const existing = await store.get(ID);
    if (existing && existing.hospitalId !== hospitalId) throw new LmsError("LMS_NOT_FOUND", "Label settings not found.", 404);
    if (!existing) {
      try { await store.create({ ...head({ id: ID, type: TYPE, hospitalId, nowIso, user }), ...c }); } catch (e) { if (!(e instanceof LmsError && e.code === "LMS_DUPLICATE")) throw e; await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user })); }
    } else {
      await store.update(ID, (d) => touch(Object.assign(d, c), { nowIso, user }));
    }
    await audit.record({ hospitalId, user, action: "label.update", detail: c });
    return get(hospitalId);
  };

  return { get, save };
};

module.exports = { createLabelConfigService, DEFAULTS };
