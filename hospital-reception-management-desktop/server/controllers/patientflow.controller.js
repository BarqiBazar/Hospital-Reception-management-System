/**
 * PATIENT FLOW — who comes through this hospital, where they go, and what they are here for.
 *
 * Deliberately NOT part of the fee report. That one answers "what did we take today" and every money
 * screen depends on its shape; this one answers "how does the hospital run" and is read by the Medical
 * Superintendent and the Super Admin. Keeping them apart means a question asked here can never change
 * a number in the day's closing.
 *
 * Counts are VISITS, not rupees. A free emergency case and a Rs 600 specialist visit are one patient
 * arrival each, and that is the unit this screen is about.
 */

const { dbTransactions } = require("../db/config");
const { logError } = require("../utils/logger");

const DESK_LABELS = {
  general: "General OPD",
  emergency: "Emergency OPD",
  specialist: "Specialist OPD",
  laboratory: "Laboratory",
};

const isoDay = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : null);
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Adds one visit to a bucket, keeping a label beside the key. */
const bump = (map, key, label, by = 1) => {
  if (!key) return;
  if (!map[key]) map[key] = { key, label: label || key, visits: 0 };
  map[key].visits += by;
};

/**
 * Ranked, with each row's SHARE of the whole. "Gynecologist: 42" answers less than "Gynecologist: 42
 * (31% of specialist visits)" — the share is what says whether a number is worth acting on.
 */
const ranked = (map, limit) => {
  const rows = Object.values(map).sort((a, b) => b.visits - a.visits);
  const total = rows.reduce((sum, r) => sum + r.visits, 0) || 1;
  const withShare = rows.map((r) => ({ ...r, share: Math.round((r.visits / total) * 1000) / 10 }));
  return limit ? withShare.slice(0, limit) : withShare;
};

/** Adds one visit to a two-level bucket: the thing, and the kind of patient who came for it. */
const bumpMix = (map, key, label, type) => {
  if (!key) return;
  if (!map[key]) map[key] = { key, label: label || key, visits: 0, types: {} };
  map[key].visits += 1;
  map[key].types[type] = (map[key].types[type] || 0) + 1;
};

/** Flattens a two-level bucket into ranked rows, each carrying its own ranked type mix. */
const rankedMix = (map, limit) =>
  Object.values(map)
    .sort((a, b) => b.visits - a.visits)
    .slice(0, limit || undefined)
    .map((row) => ({
      key: row.key,
      label: row.label,
      visits: row.visits,
      top: Object.entries(row.types).sort((a, b) => b[1] - a[1])[0]?.[0] || "",
      types: Object.entries(row.types)
        .map(([label, visits]) => ({ label, visits }))
        .sort((a, b) => b.visits - a.visits),
    }));

/**
 * GET /reports/patient-flow?startDate&endDate[&desk]
 *
 * Everything the screen draws comes from ONE pass over the window — the desk mix, the case mix inside
 * each desk, the tests, the specialties and the hour-by-hour arrival curve. Reading the window four
 * times to answer four questions would be four scans of the same rows.
 */
const getPatientFlow = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const startDate = isoDay(req.query.startDate);
    const endDate = isoDay(req.query.endDate) || startDate;
    if (!startDate) return res.status(400).json({ message: "A valid startDate (YYYY-MM-DD) is required." });

    const startMs = new Date(`${startDate}T00:00:00`).getTime();
    const endMs = new Date(`${endDate}T23:59:59.999`).getTime();

    // Same indexed day-range read the fee report uses, padded a day each side to absorb any local/UTC
    // boundary difference; the exact window is applied in memory over that small slice.
    const resp = await dbTransactions.query("transactions/listByDate", {
      startkey: [adminId, dayKey(startMs - 86400000)],
      endkey: [adminId, dayKey(endMs + 86400000) + "￰"],
      reduce: false,
    });

    const deskFilter = `${req.query.desk || ""}`.trim();
    // Filtering by CATEGORY answers a different question from filtering by desk: "where do Health Card
    // patients actually go?" rather than "who comes to the laboratory?". Both narrow the same pass.
    const typeFilter = `${req.query.type || ""}`.trim().toLowerCase();
    const txns = resp.rows
      .map((r) => r.value)
      .filter((t) => t && t.category && t.status !== "delete" && t.status !== "void")
      .filter((t) => {
        const ts = new Date(t.createdAt || 0).getTime();
        return ts >= startMs && ts <= endMs;
      })
      .filter((t) => !deskFilter || (t.category?.code || "other") === deskFilter)
      .filter((t) => !typeFilter || `${t.patient_type || "Not recorded"}`.toLowerCase() === typeFilter);

    const byDesk = {};
    // The deeper cut: WHO came for each specialty and each test, not just how many.
    const specialtyMix = {};
    const testMix = {};
    const byPatientType = {};
    const bySpecialty = {};
    const byTest = {};
    const byDistrict = {};
    const byTriage = {};
    const byGender = {};
    // Case mix INSIDE each desk — "of the people who came to Laboratory, which kind were they".
    const deskMix = {};
    // The arrival curve: 24 hourly buckets. This is the "flow" the screen is named for.
    const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, visits: 0 }));
    const byDay = {};

    const patients = new Set();
    let free = 0;
    let programme = 0;

    for (const t of txns) {
      const deskCode = t.category?.code || "other";
      const deskLabel = DESK_LABELS[deskCode] || t.opd?.name || "Other";
      const type = `${t.patient_type || "Not recorded"}`;

      bump(byDesk, deskCode, deskLabel);
      bump(byPatientType, type, type);

      if (!deskMix[deskCode]) deskMix[deskCode] = { key: deskCode, label: deskLabel, visits: 0, types: {} };
      deskMix[deskCode].visits += 1;
      deskMix[deskCode].types[type] = (deskMix[deskCode].types[type] || 0) + 1;

      // A specialist visit's category NAME is the specialty that was chosen at the desk.
      if (deskCode === "specialist" && t.category?.name) {
        bump(bySpecialty, t.category.name, t.category.name);
        bumpMix(specialtyMix, t.category.name, t.category.name, type);
      }
      // Laboratory visits carry the tests themselves, so this counts TESTS, not visits.
      for (const test of Array.isArray(t.fee?.tests) ? t.fee.tests : []) {
        if (test?.name) { bump(byTest, test.name, test.name); bumpMix(testMix, test.name, test.name, type); }
      }
      if (t.emergencyLevel) bump(byTriage, t.emergencyLevel, t.emergencyLevel);
      if (t.patient_gender) bump(byGender, t.patient_gender, t.patient_gender);
      if (t.patient_district) bump(byDistrict, t.patient_district, t.patient_district);

      const when = new Date(t.createdAt || Date.now());
      byHour[when.getHours()].visits += 1;
      const d = dayKey(when.getTime());
      byDay[d] = (byDay[d] || 0) + 1;

      if (t.patient_ref) patients.add(t.patient_ref);
      if ((Number(t.grandTotal ?? t.fee?.total) || 0) <= 0) free += 1;
      if ((Number(t.fee?.programme) || 0) > 0) programme += 1;
    }

    // FLOOR, not round. The window runs 00:00:00.000 → 23:59:59.999, so a single day is 86,399,999 ms
    // — which rounds UP to a whole day and made every one-day report claim two, halving "per day".
    const days = Math.max(1, Math.floor((endMs - startMs) / 86400000) + 1);
    const busiest = byHour.reduce((a, b) => (b.visits > a.visits ? b : a), byHour[0]);

    return res.status(200).json({
      window: { startDate, endDate, days, desk: deskFilter || "", type: req.query.type || "" },
      totals: {
        visits: txns.length,
        patients: patients.size,
        perDay: Math.round((txns.length / days) * 10) / 10,
        free,
        programme,
        busiestHour: busiest.visits ? busiest.hour : null,
      },
      byDesk: ranked(byDesk),
      byPatientType: ranked(byPatientType),
      // The mix inside each desk, biggest desk first, each desk's own types biggest first.
      deskMix: Object.values(deskMix)
        .sort((a, b) => b.visits - a.visits)
        .map((d) => ({
          ...d,
          types: Object.entries(d.types).map(([label, visits]) => ({ label, visits })).sort((a, b) => b.visits - a.visits),
        })),
      bySpecialty: ranked(bySpecialty, 12),
      byTest: ranked(byTest, 12),
      // Same rankings, each row carrying the patient mix behind it — "Gynecologist, mostly Civil".
      specialtyMix: rankedMix(specialtyMix, 12),
      testMix: rankedMix(testMix, 12),
      byDistrict: ranked(byDistrict, 10),
      byTriage: ranked(byTriage),
      byGender: ranked(byGender),
      byHour,
      byDay: Object.entries(byDay).map(([date, visits]) => ({ date, visits })).sort((a, b) => a.date.localeCompare(b.date)),
    });
  } catch (err) {
    logError("PATIENT FLOW CONTROLLER: ", err);
    return res.status(500).json({ message: "Could not build the patient flow report." });
  }
};

module.exports = { getPatientFlow };
