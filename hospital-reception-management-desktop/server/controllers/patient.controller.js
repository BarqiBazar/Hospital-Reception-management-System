const { v4: uuidv4 } = require("uuid");
const { dbPatients, dbAppointments, dbPatientsId } = require("../db/config");
const { generatePatientId } = require("../utils/helpers");
const { normalizeCardStatus } = require("../utils/patientBilling");
const { logError } = require("../utils/logger");
const eventBus = require("../utils/eventBus");

// A search never returns more than this many patients, and never reads more than SCAN_CAP index rows
// to find them. Reception searches are for locating ONE person, so a very broad term ("a") is
// truncated rather than allowed to drag the whole table into memory.
const SEARCH_CAP = 200;
const SCAN_CAP = 4000;

// Everything a patient can be found by, as one lower-cased haystack — used to refine a multi-word
// query in memory (substring, so "hme" still narrows "Ahmed" once the first word has seeked).
const haystack = (p) =>
  [p?.name, p?.fatherHusbandName, p?.patient_id, p?.phone, p?.cnic, p?.cardNumber, p?.location?.district]
    .filter(Boolean).join(" ").toLowerCase();

/**
 * Is this card number already on ANOTHER patient?
 *
 * A Health Card / service card number is the entitlement itself, so the same number on two patients
 * means the scheme gets billed twice for one beneficiary. `patients/search` already indexes
 * cardNumber, so this is one indexed seek, not a scan.
 *
 * @param {string} owner    admin id (multi-tenant scope)
 * @param {string} card     the card number being registered
 * @param {string|null} selfId  the patient being edited, who may of course keep their own card
 * @returns {Promise<object|null>} the conflicting patient doc, or null
 */
/**
 * Claim a card number ATOMICALLY.
 *
 * The search-index lookup below is a check-then-write: two desks registering the same card at the same
 * moment can both find nothing and both succeed. A claim document whose _id IS the card number closes
 * that window — the database itself refuses the second write, because a document id can only exist
 * once. The index check still runs first so the error can name the existing holder.
 *
 * Claims live in the id-counter database, NOT among the patients: getAllPatients' fast path takes its
 * total from that database's doc_count, so a claim stored there would show up as an extra patient.
 *
 * @returns {Promise<boolean>} false when the card is already claimed by a different patient.
 */
const claimCardNumber = async (owner, card, patientId) => {
  const token = `${card || ""}`.trim().toLowerCase();
  if (!token) return true;
  const _id = `cardclaim:${owner}:${token}`;
  try {
    await dbPatientsId.put({ _id, type: "cardclaim", adminId: owner, card: `${card}`.trim(), patientId });
    return true;
  } catch (err) {
    if (err.status === 409 || err.name === "conflict") {
      // Someone holds it. Ours already? Then this is a re-save, not a clash.
      try {
        const existing = await dbPatientsId.get(_id);
        return existing.patientId === patientId;
      } catch (e) { return false; }
    }
    throw err;
  }
};

/** Release a card number so it can be re-issued (patient deleted, or their card changed). */
const releaseCardNumber = async (owner, card, patientId) => {
  const token = `${card || ""}`.trim().toLowerCase();
  if (!token) return;
  try {
    const doc = await dbPatientsId.get(`cardclaim:${owner}:${token}`);
    if (doc.patientId === patientId) await dbPatientsId.remove(doc);
  } catch (e) { /* nothing claimed */ }
};

const findCardHolder = async (owner, card, selfId) => {
  const token = `${card || ""}`.trim().toLowerCase();
  if (!token) return null;
  const rows = await dbPatients.query("patients/search", {
    startkey: [owner, token], endkey: [owner, token + "￿"], limit: 20, include_docs: true,
  });
  for (const r of rows.rows) {
    const doc = r.doc;
    if (!doc || doc._id === selfId) continue;
    if (`${doc.cardNumber || ""}`.trim().toLowerCase() === token) return doc;
  }
  return null;
};

/**
 * Resolve a free-text patient search to a list of document ids.
 *
 * The most selective (longest) word of the query drives an indexed PREFIX seek on `patients/search`
 * ([owner, token] … [owner, token + "￿"]), bounded by SCAN_CAP rows — so cost is capped no matter how
 * broad the term is. Any remaining words then refine that candidate set in memory. Nothing here scans
 * the patient table.
 *
 * @param {string} owner  admin id (multi-tenant scope)
 * @param {string} filter raw, already lower-cased search text
 * @returns {Promise<string[]>} candidate patient doc ids (refined further by the caller)
 */
const searchPatientIds = async (owner, filter) => {
  // Split on whitespace only: "P-000123", "0300-1234567" and a CNIC keep their punctuation, which the
  // index emits whole, so they prefix-match exactly as printed.
  const terms = filter.split(/\s+/).map((t) => t.trim()).filter(Boolean);
  if (!terms.length) return [];

  const seek = [...terms].sort((a, b) => b.length - a.length)[0];
  // A single-word query needs no in-memory refinement, so there is no reason to read more index rows
  // than we can return — this is what keeps a 1-character query (typed on the way to a real one)
  // snappy. Multi-word queries read a wider candidate set so the remaining words can narrow it.
  const resp = await dbPatients.query("patients/search", {
    startkey: [owner, seek],
    endkey: [owner, seek + "￿"],
    reduce: false,
    limit: terms.length > 1 ? SCAN_CAP : SEARCH_CAP * 3,
  });
  return [...new Set(resp.rows.map((r) => r.id))];
};

const createPatient = async (req, res) => {
  const patientUUID = uuidv4();
  let key = req.user._id;

  if (req.user.role !== "admin") {
    key = req.user.adminId;
  }

  try {
    // Phone is optional and NOT unique — several patients (e.g. a family) may share one number. The
    // reception UI shows a "same phone?" prompt so the receptionist can pick an existing patient or
    // deliberately register a new one on the same number.
    const phone = (req.body.patientPhone || "").trim();

    // A card number IS the entitlement — two patients holding the same one means the scheme is being
    // billed twice for one beneficiary. Warn on a clash (the desk decides) rather than silently
    // creating a second claim against it.
    const cardClash = await findCardHolder(key, req.body.cardNumber, null);
    if (cardClash) {
      return res.status(409).json({
        message: `Card number ${req.body.cardNumber} is already registered to ${cardClash.name} (${cardClash.patient_id}). Check the card before registering a second patient on it.`,
        conflict: { _id: cardClash._id, patient_id: cardClash.patient_id, name: cardClash.name, patientType: cardClash.patientType },
      });
    }

    // Atomic claim — closes the gap between the check above and the write below.
    if (!(await claimCardNumber(key, req.body.cardNumber, patientUUID))) {
      return res.status(409).json({
        message: `Card number ${req.body.cardNumber} was just registered to another patient. Check the card and try again.`,
      });
    }

    const patientId = await generatePatientId();

    const rawAge = req.body.age;
    const patient = {
      _id: patientUUID,
      patient_id: patientId,
      name: req.body.patientName,
      // Government-hospital registration fields (Phase 4).
      cnic: req.body.cnic || "",
      fatherHusbandName: req.body.fatherHusbandName || "",
      gender: req.body.gender || "",
      age: rawAge !== undefined && rawAge !== null && rawAge !== "" ? Number(rawAge) || 0 : null,
      dob: req.body.dob || "", // optional date of birth (YYYY-MM-DD); age can be derived from it
      phone: phone,
      // Denormalized location snapshot: { district, tehsil, unionCouncil, village } names.
      location: req.body.location || null,
      // Paper-slip model: patient category (Civil / Health Card / …) + card number for card types.
      patientType: req.body.patientType || "",
      cardNumber: req.body.cardNumber || "",
      // Card types (Health Card / Government Employee) also capture the card holder + the patient's relation to them.
      cardHolderName: req.body.cardHolderName || "",
      cardHolderRelation: req.body.cardHolderRelation || "",
      // Whether the scheme will honour this card TODAY. An inactive card cannot be billed, so the
      // patient pays and the hospital recovers the money for them later — see utils/patientBilling.
      cardStatus: normalizeCardStatus(req.body.cardStatus),
      cardStatusAt: req.body.cardStatus ? new Date().toISOString() : "",
      cardStatusBy: req.body.cardStatus ? (req.user.name || req.user.username || req.user._id) : "",
      // How this patient last handed over money, and its slip/transfer reference. The desk pre-selects
      // these on the next visit so a regular payer is not re-asked every time.
      lastPaymentMethod: req.body.lastPaymentMethod || "",
      lastPaymentRef: req.body.lastPaymentRef || "",
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      patient.admin = req.user.adminId;
    }

    await dbPatients.put(patient);
    eventBus.broadcast("patients");

    res.status(201).json({
      message: "Patient created successfully",
      patient,
    });
  } catch (err) {
    console.error("Error creating patient:", err.message);
    logError("PATIENT CONTROLLER - CREATE PATIENT: ", err.message);
    res.status(400).json({
      message: "An error occurred while creating the patient.",
    });
  }
};

const getAllPatients = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const page = parseInt(req.query.page) || 0; // Current page
    const rows = parseInt(req.query.rows) || 10; // Rows per page
    const sortField = req.query.sortField || "patient_id"; // Default sort field
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1; // 1 for ascending, -1 for descending
    const filter = req.query.filter?.toLowerCase() || ""; // Global filter value

    // FAST PATH: unfiltered list → page DB-side via the [adminId, patient_id] index. Only the requested
    // page of docs is materialised; the total comes from doc_count. Never loads the whole patient table
    // into memory (the old byAdminOrStaff + slice pattern). patient_id is the only sortable column, so
    // this covers every unfiltered list the UI can ask for.
    if (!filter) {
      const descending = sortOrder === -1; // default: newest (highest P-number) first
      const info = await dbPatients.info();
      const patientsCount = Math.max(0, (info.doc_count || 0) - 1); // minus the single design doc
      const pageResp = await dbPatients.query("patients/byPatientRef", {
        include_docs: true,
        reduce: false,
        startkey: descending ? [key, {}] : [key],
        endkey: descending ? [key] : [key, {}],
        descending,
        skip: page * rows,
        limit: rows,
      });
      const patients = pageResp.rows.map((r) => r.doc).filter(Boolean);
      return res.status(200).json({ patients, patientsCount });
    }

    // SEARCH PATH: an indexed prefix seek on the `patients/search` token index, NOT a scan of every
    // patient. (The old byAdminOrStaff + in-memory filter took ~13s over 30k patients, which is what
    // made search — and the same-phone check behind "Register & Print" — feel frozen.)
    const ids = await searchPatientIds(key, filter);

    const docsResp = ids.length
      ? await dbPatients.allDocs({ keys: ids, include_docs: true })
      : { rows: [] };
    let patients = docsResp.rows.map((r) => r.doc).filter(Boolean);

    // Refine: every word of the query must appear somewhere in the patient's searchable text. Only the
    // seek term was matched DB-side, so this is what makes "ahmed 0300" narrow properly.
    const terms = filter.split(/\s+/).filter(Boolean);
    if (terms.length > 1) {
      patients = patients.filter((p) => {
        const hay = haystack(p);
        return terms.every((t) => hay.includes(t));
      });
    }
    patients.sort((a, b) => {
      if (sortField === "patient_id") {
        // Numeric order on the padded P-###### ref.
        const num = (id) => {
          const m = (id || "").match(/p-(\d+)/i);
          return m ? parseInt(m[1], 10) : 0;
        };
        return (num(a.patient_id) - num(b.patient_id)) * sortOrder;
      }
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    // Cap AFTER sorting, so a very broad term keeps the most relevant end of the range (newest
    // patients by default) rather than an arbitrary slice of the index.
    if (patients.length > SEARCH_CAP) patients = patients.slice(0, SEARCH_CAP);

    const paginatedPatients = patients.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      patients: paginatedPatients,
      patientsCount: patients.length,
    });

  } catch (err) {
    console.error("Error fetching patients:", err.message);
    if ((err.reason && err.reason === "missing") || err.reason === "deleted") {
      return res.status(404).json({ message: "Not found" });
    }
    res
      .status(500)
      .json({ message: "An error occurred while fetching the patients." });
  }
};

const getPatientById = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role != "admin") {
      key = req.user.adminId;
    }

    const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, req.params.id],
      include_docs: true,
    });
    if (patientDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found" });
    }

    const patient = patientDocResult.rows[0].doc;
    res.status(200).json(patient);
  } catch (err) {
    logError("PATIENT CONTROLLER - GET BY ID: ", err);
  }
};

// GET /patients/by-ref/:ref — instant exact lookup by the printed patient ID (e.g. P-000123) through the
// [owner, patient_id] index. Used when a ticket's QR/barcode is scanned, so a busy desk resolves the
// patient in ONE indexed hit instead of a full text search over every patient.
const getPatientByRef = async (req, res) => {
  try {
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const ref = `${req.params.ref || ""}`.trim();
    if (!ref) return res.status(400).json({ message: "A patient ID is required" });
    const result = await dbPatients.query("patients/byPatientRef", {
      key: [key, ref], include_docs: true, limit: 1,
    });
    if (!result.rows.length) return res.status(404).json({ message: "Patient not found" });
    res.status(200).json(result.rows[0].doc);
  } catch (err) {
    logError("PATIENT CONTROLLER - GET BY REF: ", err);
    res.status(500).json({ message: "Error looking up patient", error: err.message });
  }
};
// GET /patients/by-phone/:phone — every patient registered on one number, via the [owner, digits]
// index. Backs the "same phone number found?" prompt at registration. Comparing on digits only means
// 0300-1234567 and 03001234567 are the same key, so the caller needs no normalisation.
const getPatientsByPhone = async (req, res) => {
  try {
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const digits = `${req.params.phone || ""}`.replace(/\D/g, "");
    if (!digits) return res.status(200).json({ patients: [] });

    const result = await dbPatients.query("patients/byPhoneDigits", {
      key: [key, digits],
      include_docs: true,
    });
    const patients = result.rows.map((r) => r.doc).filter(Boolean);
    res.status(200).json({ patients, patientsCount: patients.length });
  } catch (err) {
    logError("PATIENT CONTROLLER - GET BY PHONE: ", err);
    res.status(500).json({ message: "Error looking up patients by phone", error: err.message });
  }
};

const updatePatient = async (req, res) => {
  try {
    const { id, patientName, patientPhone, fatherHusbandName, gender, age, dob, location, patientType, cardNumber, cardHolderName, cardHolderRelation, cnic,
      lastPaymentMethod, lastPaymentRef, cardStatus } = req.body;

    if (!id) {
      return res.status(400).json({ message: "Patient ID is required" });
    }

    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    // Check if the patient exists
    const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, id],
      include_docs: true,
    });

    if (patientDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found" });
    }

    const patient = patientDocResult.rows[0].doc;

    // Same rule as registration: a card number may not move onto a second patient. Only checked when
    // it actually changes, so re-saving a patient's own card is never blocked.
    if (cardNumber && `${cardNumber}`.trim() !== `${patient.cardNumber || ""}`.trim()) {
      const cardClash = await findCardHolder(key, cardNumber, patient._id);
      if (!cardClash && !(await claimCardNumber(key, cardNumber, patient._id))) {
        return res.status(409).json({
          message: `Card number ${cardNumber} was just registered to another patient.`,
          field: "cardNumber",
        });
      }
      if (!cardClash) await releaseCardNumber(key, patient.cardNumber, patient._id);
      if (cardClash) {
        return res.status(409).json({
          message: `Card number ${cardNumber} is already registered to ${cardClash.name} (${cardClash.patient_id}).`,
          conflict: { _id: cardClash._id, patient_id: cardClash.patient_id, name: cardClash.name, patientType: cardClash.patientType },
        });
      }
    }

    // Check if the phone number already exists for another patient
    if (patientPhone && patientPhone !== patient.phone) {
      const existingPatient = await dbPatients.query(
        "patients/byUserIdAndPhoneNumber",
        {
          key: [key, patientPhone],
        }
      );
      if (existingPatient.rows.length > 0) {
        return res
          .status(400)
          .json({ message: "Phone Number already assigned to another patient." });
      }
    }

    // Update patient details
    const updatedPatient = {
      ...patient,
      name: patientName || patient.name,
      cnic: cnic !== undefined ? cnic : patient.cnic || "",
      phone: patientPhone || patient.phone,
      fatherHusbandName:
        fatherHusbandName !== undefined ? fatherHusbandName : patient.fatherHusbandName || "",
      gender: gender !== undefined ? gender : patient.gender || "",
      age:
        age !== undefined
          ? age !== null && age !== ""
            ? Number(age) || 0
            : null
          : patient.age ?? null,
      location: location !== undefined ? location : patient.location || null,
      dob: dob !== undefined ? dob : patient.dob || "",
      patientType: patientType !== undefined ? patientType : patient.patientType || "",
      cardNumber: cardNumber !== undefined ? cardNumber : patient.cardNumber || "",
      lastPaymentMethod: lastPaymentMethod !== undefined ? (lastPaymentMethod || "") : (patient.lastPaymentMethod || ""),
      lastPaymentRef: lastPaymentRef !== undefined ? (lastPaymentRef || "") : (patient.lastPaymentRef || ""),
      cardHolderName: cardHolderName !== undefined ? cardHolderName : patient.cardHolderName || "",
      cardHolderRelation: cardHolderRelation !== undefined ? cardHolderRelation : patient.cardHolderRelation || "",
      // Card status is stamped with WHO answered and WHEN — an inactive card costs the patient money
      // up front, so "who said so" has to be answerable months later.
      ...(cardStatus !== undefined && normalizeCardStatus(cardStatus) !== normalizeCardStatus(patient.cardStatus)
        ? {
          cardStatus: normalizeCardStatus(cardStatus),
          cardStatusAt: new Date().toISOString(),
          cardStatusBy: req.user.name || req.user.username || req.user._id,
        }
        : {}),
      updatedAt: new Date().toISOString(),
    };

    // Save the updated patient document
    await dbPatients.put(updatedPatient);

    // --------- NEW: Update all appointments referencing this patient ---------
    const appointmentsResult = await dbAppointments.query(
      "appointments/byUserIdAndPatientId",
      {
        key: [key, id],
        include_docs: true,
      }
    );

    if (appointmentsResult.rows.length > 0) {
      const updatedAppointments = appointmentsResult.rows.map(row => ({
        ...row.doc,
        patient: { ...updatedPatient }, // Update embedded patient object
        updatedAt: new Date().toISOString(),
      }));

      await dbAppointments.bulkDocs(updatedAppointments);
    }
    // ------------------------------------------------------------------------

    eventBus.broadcast("patients");
    res.status(200).json({
      message: "Patient updated successfully",
      patient: updatedPatient,
      appointmentsUpdated: appointmentsResult.rows.length,
    });
  } catch (err) {
    console.error("Error updating patient:", err.message);
    logError("PATIENT CONTROLLER - UPDATE PATIENT: ", err.message);
    res.status(500).json({
      message: "An error occurred while updating the patient.",
    });
  }
};

const deletePatient = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({ message: "Patient ID is required" });
    }

    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    // Check if the patient exists
    const patientDocResult = await dbPatients.query("patients/byUserIdAndId", {
      key: [key, id],
      include_docs: true,
    });

    if (patientDocResult.rows.length === 0) {
      return res.status(404).json({ message: "Patient not found" });
    }

    const patient = patientDocResult.rows[0].doc;

    // Mark the patient as deleted (soft delete) or delete the document
    await dbPatients.remove(patient._id, patient._rev);
    eventBus.broadcast("patients");

    res.status(200).json({ message: "Patient deleted successfully" });
  } catch (err) {
    console.error("Error deleting patient:", err.message);
    logError("PATIENT CONTROLLER - DELETE PATIENT: ", err.message);
    res.status(500).json({
      message: "An error occurred while deleting the patient.",
    });
  }
};

module.exports = {
  createPatient,
  getAllPatients,
  getPatientById,
  getPatientByRef,
  getPatientsByPhone,
  updatePatient,
  deletePatient,
};
