const { v4: uuidv4 } = require("uuid");
const { dbPatients, dbAppointments, dbPatientsId } = require("../db/config");
const { generatePatientId } = require("../utils/helpers");
const { canonicalSeriesId, foldIdQuery, idSearchText, idNumber, comparePatientIds } = require("../utils/patientId");
const { normalizeCardStatus } = require("../utils/patientBilling");
const { isValidCnic, CNIC_REQUIRED } = require("../utils/cnic");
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
  [p?.name, p?.fatherHusbandName, idSearchText(p?.patient_id), p?.phone, p?.cnic, p?.cardNumber, p?.location?.district]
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
  // Read a healthy candidate window even for a single word: the caller substring-refines, so an
  // over-broad prefix read costs a little memory but never hides a match inside the window.
  const resp = await dbPatients.query("patients/search", {
    startkey: [owner, seek],
    endkey: [owner, seek + "￿"],
    reduce: false,
    limit: SCAN_CAP,
  });
  const ids = new Set(resp.rows.map((r) => r.id));

  // MID-STRING fallback. A prefix seek cannot find "hmed" inside "Ahmed" or "234" inside "P-001234".
  // When the prefix seek finds nothing (or very little) and the term is substantial, sweep a bounded
  // slice of the token index and substring-match the tokens themselves. Bounded by SCAN_CAP rows —
  // this is the recovery path for a fragment, not the primary search.
  if (ids.size < SEARCH_CAP && seek.length >= 3) {
    const sweep = await dbPatients.query("patients/search", {
      startkey: [owner],
      endkey: [owner, "￿"],
      reduce: false,
      limit: SCAN_CAP,
    });
    for (const r of sweep.rows) {
      const token = `${(r.key && r.key[1]) || ""}`;
      if (token.includes(seek)) ids.add(r.id);
    }
  }
  return [...ids];
};

/**
 * Normalise what a human (or a worn ticket) offers as a patient ID to a stored form: `THQ-KH-AAA-0001`
 * (also "AAA1", no hyphens) or the earlier `P-000123` (also "P123", "123"). Case and missing zero-padding
 * are forgiven. Returns candidate refs to try in order, the raw input last as a fallback.
 */
const normalizeRefCandidates = (raw) => {
  const ref = `${raw || ""}`.trim().toUpperCase().replace(/\s+/g, "");
  if (!ref) return [];
  const candidates = [];
  const series = canonicalSeriesId(ref);
  if (series) candidates.push(series);
  const m = ref.match(/^(?:P-?)?0*(\d+)$/i);
  if (m) candidates.push(`P-${m[1].padStart(6, "0")}`);
  if (!candidates.includes(ref)) candidates.push(ref);
  return candidates;
};

const patientByRef = async (owner, ref) => {
  const result = await dbPatients.query("patients/byPatientRef", { key: [owner, ref], include_docs: true, limit: 1 });
  return result.rows[0]?.doc || null;
};

/** The new-series patients whose ID ends in this number: THQ-KH-AAA-0005, THQ-KH-AAB-0005, ... */
const seriesPatientsByNumber = async (owner, number) => {
  const result = await dbPatients.query("patients/byIdNumber", { key: [owner, number], include_docs: true, limit: SEARCH_CAP });
  return result.rows.map((r) => r.doc).filter(Boolean);
};

const createPatient = async (req, res) => {
  const patientUUID = uuidv4();
  let key = req.user._id;

  if (req.user.role !== "admin") {
    key = req.user.adminId;
  }

  // A card claimed for a patient who then fails to save must be released, or it stays locked.
  let cardClaimed = false;
  let saved = false;

  try {
    // Every patient has a CNIC (a child: the parent's). Checked first, so a refusal uses up no card claim or patient ID.
    if (!isValidCnic(req.body.cnic)) return res.status(400).json(CNIC_REQUIRED);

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

    cardClaimed = true;

    const patientId = await generatePatientId(key);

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
      // Government service card: the holder's employing department and designation — the register
      // fields the card entitles them (and their relatives, via cardHolderRelation) to service under.
      employerDepartment: req.body.employerDepartment || "",
      employeeDesignation: req.body.employeeDesignation || "",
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
    saved = true;
    eventBus.broadcast("patients");

    res.status(201).json({
      message: "Patient created successfully",
      patient,
    });
  } catch (err) {
    if (cardClaimed && !saved) await releaseCardNumber(key, req.body.cardNumber, patientUUID);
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
    const filter = foldIdQuery(req.query.filter); // Global filter value, lower-cased, typed IDs normalised
    const typedNumber = /^\d+$/.test(filter) ? Number(filter) : 0; // may be the end of an old and a new ID
    // Structured filters (all optional, combinable with the text filter):
    //   patientType  the billing category ("Civil", "Health Card", …)
    //   gender       male | female | other
    //   district     location.district name
    //   startDate / endDate  registration-date window, inclusive YYYY-MM-DD
    const typeFilter = `${req.query.patientType || ""}`.trim().toLowerCase();
    const genderFilter = `${req.query.gender || ""}`.trim().toLowerCase();
    const districtFilter = `${req.query.district || ""}`.trim().toLowerCase();
    const startDate = `${req.query.startDate || ""}`.trim();
    const endDate = `${req.query.endDate || ""}`.trim();
    const hasStructured = !!(typeFilter || genderFilter || districtFilter || startDate || endDate);

    const matchesStructured = (p) => {
      if (typeFilter && `${p?.patientType || ""}`.toLowerCase() !== typeFilter) return false;
      if (genderFilter && `${p?.gender || ""}`.toLowerCase() !== genderFilter) return false;
      if (districtFilter && `${p?.location?.district || ""}`.toLowerCase() !== districtFilter) return false;
      return true;
    };

    // FAST PATH: unfiltered list → page DB-side via the [adminId, patient_id] index. Only the requested
    // page of docs is materialised; the total comes from doc_count. Never loads the whole patient table
    // into memory (the old byAdminOrStaff + slice pattern). patient_id is the only sortable column, so
    // this covers every unfiltered list the UI can ask for.
    if (!filter && !hasStructured) {
      const descending = sortOrder === -1; // default: newest (highest patient ID) first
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

    // FILTERED PATHS. Candidates come from the narrowest index available:
    //   • text filter          → `patients/search` token index (prefix seek + bounded mid-string sweep)
    //   • date window (no text)→ `patients/byCreatedAt` [owner, createdAt] range
    //   • structured only      → newest slice of the [owner, patient_id] index, bounded by SCAN_CAP
    // Structured filters then refine the candidate docs in memory.
    let patients = [];
    let candidatesCapped = false;
    if (filter) {
      const ids = await searchPatientIds(key, filter);
      const docsResp = ids.length
        ? await dbPatients.allDocs({ keys: ids, include_docs: true })
        : { rows: [] };
      patients = docsResp.rows.map((r) => r.doc).filter(Boolean);
      // A broad number ("1") can fill the index window before every ID ending in it is reached.
      if (typedNumber) {
        const have = new Set(patients.map((p) => p._id));
        const exact = [await patientByRef(key, normalizeRefCandidates(filter)[0]), ...(await seriesPatientsByNumber(key, typedNumber))];
        patients.push(...exact.filter((p) => p && !have.has(p._id)));
      }
    } else if (startDate || endDate) {
      // createdAt is a UTC ISO string but the desk asks in LOCAL days — pad the index range a day
      // each side, then keep exactly the local-day window. (Same discipline as the fee reports.)
      const shift = (ymdStr, days) => {
        if (!ymdStr) return "";
        const d = new Date(`${ymdStr}T00:00:00`);
        d.setDate(d.getDate() + days);
        const p = (x) => `${x}`.padStart(2, "0");
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      };
      const lo = startDate ? shift(startDate, -1) : "";
      const hi = (endDate ? shift(endDate, 1) : "￿") + "￿";
      const resp = await dbPatients.query("patients/byCreatedAt", {
        startkey: [key, lo],
        endkey: [key, hi],
        include_docs: true,
        reduce: false,
        // Bounded: a very wide window (or a mass import that landed on one day) must not drag tens of
        // thousands of docs into memory. The capped flag below tells the UI to narrow the range.
        limit: SCAN_CAP,
      });
      candidatesCapped = resp.rows.length >= SCAN_CAP;
      patients = resp.rows.map((r) => r.doc).filter(Boolean).filter((p) => {
        const at = p?.createdAt ? new Date(p.createdAt) : null;
        if (!at || isNaN(at.getTime())) return false;
        const pd = (x) => `${x}`.padStart(2, "0");
        const local = `${at.getFullYear()}-${pd(at.getMonth() + 1)}-${pd(at.getDate())}`;
        return (!startDate || local >= startDate) && (!endDate || local <= endDate);
      });
    } else {
      const resp = await dbPatients.query("patients/byPatientRef", {
        include_docs: true,
        reduce: false,
        startkey: [key, {}],
        endkey: [key],
        descending: true,
        limit: SCAN_CAP,
      });
      patients = resp.rows.map((r) => r.doc).filter(Boolean);
      candidatesCapped = resp.rows.length >= SCAN_CAP;
    }

    // Refine: every word of the query must appear somewhere in the patient's searchable text —
    // including the seek term (the mid-string sweep can hand back near-misses), and any date window
    // when a text search was the candidate source.
    const terms = filter.split(/\s+/).filter(Boolean);
    if (terms.length) {
      patients = patients.filter((p) => {
        const hay = haystack(p);
        return terms.every((t) => hay.includes(t));
      });
    }
    if (hasStructured) {
      patients = patients.filter(matchesStructured);
      if (filter && (startDate || endDate)) {
        patients = patients.filter((p) => {
          const at = p?.createdAt ? new Date(p.createdAt) : null;
          if (!at || isNaN(at.getTime())) return false;
          const pd = (x) => `${x}`.padStart(2, "0");
          const local = `${at.getFullYear()}-${pd(at.getMonth() + 1)}-${pd(at.getDate())}`;
          return (!startDate || local >= startDate) && (!endDate || local <= endDate);
        });
      }
    }
    patients.sort((a, b) => {
      if (sortField === "patient_id") return comparePatientIds(a.patient_id, b.patient_id) * sortOrder;
      const aValue = a[sortField]?.toString().toLowerCase() || "";
      const bValue = b[sortField]?.toString().toLowerCase() || "";
      if (aValue < bValue) return -1 * sortOrder;
      if (aValue > bValue) return 1 * sortOrder;
      return 0;
    });

    // A typed number: the patients whose ID ends in exactly that number go to the top of the list.
    if (typedNumber) {
      const rank = (p) => (idNumber(p.patient_id) === typedNumber ? 0 : 1);
      patients.sort((a, b) => rank(a) - rank(b));
    }

    // Cap AFTER sorting, so a very broad term keeps the most relevant end of the range (newest
    // patients by default) rather than an arbitrary slice of the index. Text searches are for finding
    // ONE person; structured/date lists are working lists and keep their full (windowed) size.
    const matchedCount = patients.length;
    const capApplies = !!filter && matchedCount > SEARCH_CAP;
    if (capApplies) patients = patients.slice(0, SEARCH_CAP);

    const paginatedPatients = patients.slice(page * rows, (page + 1) * rows);

    res.status(200).json({
      patients: paginatedPatients,
      patientsCount: patients.length,
      // Honest counting: true when there were MORE matches than the search cap (narrow the term), or
      // when the structured-only candidate window hit its bound (add a date range to see further back).
      patientsCountIsCapped: capApplies || candidatesCapped,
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

// GET /patients/by-ref/:ref — instant exact lookup by the printed patient ID (e.g. THQ-KH-AAA-0001) through
// the [owner, patient_id] index. Used when a ticket's QR/barcode is scanned, so a busy desk resolves the
// patient in ONE indexed hit instead of a full text search over every patient.
const getPatientByRef = async (req, res) => {
  try {
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;
    // Forgive what a human or a worn ticket gets wrong: case, missing hyphens or zero-padding
    // ("thqkhaaa0001", "AAA1", "P-123"). Each candidate is still ONE exact indexed hit.
    const candidates = normalizeRefCandidates(req.params.ref);
    if (!candidates.length) return res.status(400).json({ message: "A patient ID is required" });
    let patient = null;
    for (const ref of candidates) {
      patient = await patientByRef(key, ref);
      if (patient) break;
    }
    // A bare number can belong to an old patient (P-000005) and to new ones (…-AAA-0005). Never guess:
    // one match is loaded, more than one is left for the desk to pick from the search list.
    const typed = `${req.params.ref || ""}`.replace(/\s+/g, "");
    if (/^\d+$/.test(typed) && Number(typed)) {
      const matches = [patient, ...(await seriesPatientsByNumber(key, Number(typed)))].filter(Boolean);
      if (matches.length > 1) {
        return res.status(404).json({ message: "More than one patient has this number. Pick from the list.", ambiguous: true });
      }
      patient = matches[0] || null;
    }
    if (patient) return res.status(200).json(patient);
    return res.status(404).json({ message: "Patient not found" });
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
      lastPaymentMethod, lastPaymentRef, cardStatus, employerDepartment, employeeDesignation } = req.body;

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

    // A changed CNIC must be whole. An older record without one can still be saved as it is, but a CNIC is never
    // removed or half written.
    if (cnic !== undefined && `${cnic ?? ""}` !== `${patient.cnic || ""}` && !isValidCnic(cnic)) return res.status(400).json(CNIC_REQUIRED);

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
      employerDepartment: employerDepartment !== undefined ? employerDepartment : patient.employerDepartment || "",
      employeeDesignation: employeeDesignation !== undefined ? employeeDesignation : patient.employeeDesignation || "",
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
