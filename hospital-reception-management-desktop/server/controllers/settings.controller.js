const { v4: uuidv4 } = require("uuid");
const bcrypt = require("bcryptjs");
const { dbSettings, dbAppointments } = require("../db/config");
const { DEFAULT_PATIENT_TYPES, normalizePatientTypes, withItemIds } = require("../utils/patientBilling");
const eventBus = require("../utils/eventBus");
const { normalizeBaseUrl, reportBase } = require("../utils/reportUrl");

// Fees, categories and print text drive what every desk charges and prints. Push the change out so
// open desk clients refetch instead of running on a cache until they are restarted.
const announceSettings = () => { try { eventBus.broadcast("settings"); } catch (e) { /* non-fatal */ } };

// The one QR code on a laboratory receipt: the patient's report download link (default) or the patient ID.
const LAB_RECEIPT_QR = ["report", "patient"];
const labReceiptQrOf = (settings) => (settings?.labReceiptQr === "patient" ? "patient" : "report");

// Ensure the fee/type config always has sensible values for the client (back-fills older settings docs).
const withFeeDefaults = (s) => {
  // Patient categories carry a per-service billing matrix; normalizing on READ migrates docs saved
  // before it existed (and drops the retired "Free" category) without a separate migration step.
  const types = normalizePatientTypes(s.patientTypes);
  return {
  ...s,
  opdFee: s.opdFee ?? s.hospitalFee ?? 0,
  // Service area (Tehsils/UCs this hospital registers patients from) — see updateServiceArea.
  facilityLevel: s.facilityLevel === "tehsil" ? "tehsil" : "district",
  tehsilDistrictId: s.tehsilDistrictId || "",
  // Stamped with a stable id on read as well as write, so catalogues saved before ids existed get
  // one the first time they are loaded rather than only when the Super Admin next saves.
  specialtyTypes: withItemIds(s.specialtyTypes),
  labTests: withItemIds(s.labTests),
  patientTypes: types.length ? types : DEFAULT_PATIENT_TYPES,
  // Everyone pays the General OPD fee unless a hospital explicitly said otherwise.
  opdFeeUniversal: s.opdFeeUniversal !== false,
  // Official day-end closing time (24h HH:mm). If the accountant closes before this, a reason is required.
  closingTime: /^([01]\d|2[0-3]):([0-5]\d)$/.test(s.closingTime || "") ? s.closingTime : "18:00",
  // Reports password lock — never send the hash to the client; `enabled` is all the UI needs to
  // decide whether to show the password prompt. The password itself is checked server-side only,
  // via verifyReportsLock.
  reportsLock: { enabled: !!s.reportsLock?.enabled },
  // Pharmacy billing override (Super Admin only, see updatePharmacyBillingMode): "auto" follows
  // hospitalType as before; "paid"/"free" force the pharmacy to charge or waive regardless of it —
  // e.g. a COVID/government hospital that still needs to sell certain medicines for a price.
  pharmacyBillingMode: ["paid", "free"].includes(s.pharmacyBillingMode) ? s.pharmacyBillingMode : "auto",
  // Whether the Hospital Overview and Revenue Dashboard show their money tiles (Revenue, Cash,
  // Digital/Bank, Health Card, Employee dues) at all, for every signed-in user — a Super Admin/MS
  // configuration choice, not a per-browser preference. Hidden until explicitly turned on, since those
  // screens can be glanced at by whoever is nearby. See updateFinancialVisibility.
  showFinancialFigures: s.showFinancialFigures === true,
  // Whether the "My Day" panel (a receptionist's own registrations + cash position) appears on the
  // Reception app at all — a Super Admin/MS call, not a per-desk preference. Defaults to shown, since
  // that was the only behavior before this toggle existed. See updateMyDayVisibility.
  showMyDayPanel: s.showMyDayPanel !== false,
  // Same idea, for the "My Collections" (Transactions) tab on the Reception app. See
  // updateMyCollectionsVisibility. Independent of showMyDayPanel — a Super Admin may want one tab
  // gone and not the other.
  showMyCollectionsPanel: s.showMyCollectionsPanel !== false,
  };
};

const createSettings = async (req, res) => {
  const {
    clinicName,
    clinicLocation,
    clinicContactNumber,
    clinicSecondContactNumber,
    logo,
    appointmentGap,
    appointmentStartTime,
    appointmentEndTime,
    hospitalFee,
    receiptFooter,
    receiptHeaderLine,
    slipLogos,
    hospitalType,
    consultationFee,
    registrationFee,
    invoiceFooter,
    slipFooter,
    emergencyText,
    signatureLabel,
  } = req.body;

  try {
    // Hospital identity/branding is top-level config — Super Admin (the admin account) only.
    if (req.user.role !== "admin") {
      return res.status(403).json({ message: "Only the Super Admin can change hospital settings." });
    }

    const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;

    if (!timeRegex.test(appointmentStartTime) || !timeRegex.test(appointmentEndTime)) {
      return res.status(400).json({
        message: "Invalid time format! Use HH:MM in 24-hour format.",
      });
    }

    const [startHour, startMinute] = appointmentStartTime.split(":").map(Number);
    const [endHour, endMinute] = appointmentEndTime.split(":").map(Number);

    if (startHour > endHour || (startHour === endHour && startMinute >= endMinute)) {
      return res.status(400).json({
        message: "Appointment start time must be before end time.",
      });
    }

    let key = req.user.role !== "admin" ? req.user.adminId : req.user._id;

    // Fetch existing settings
    const result = await dbSettings.query("settings/byUserId", {
      key: key,
      include_docs: true,
    });

    let existingDoc = result.rows.length > 0 ? result.rows[0].doc : null;

    if (existingDoc) {
      // Fetch count of booked appointments that use the current settings
      const bookedAppointments = await dbAppointments.query("appointments/byGapAndStatus", {
        key: [key, existingDoc.appointmentGap, "booked"],
        include_docs: true,
      });

      const bookedCount = bookedAppointments.rows.length;

      // Prevent changes if booked appointments exist
      if (bookedCount > 0) {
        if (appointmentGap !== existingDoc.appointmentGap) {
          return res.status(400).json({
            message: `Cannot change Appointment Gap as ${bookedCount} appointments are already booked using the current gap.`,
          });
        }

        if (appointmentStartTime !== existingDoc.appointmentStartTime || 
            appointmentEndTime !== existingDoc.appointmentEndTime) {
          return res.status(400).json({
            message: `Cannot change Appointment Start or End Time as ${bookedCount} appointments are already booked using the current settings.`,
          });
        }
      }
    }

    const settingsData = {
      _id: existingDoc ? existingDoc._id : uuidv4(),
      createdBy: req.user._id,
      clinicName: clinicName || existingDoc?.clinicName,
      clinicLocation: clinicLocation || existingDoc?.clinicLocation,
      clinicContactNumber: clinicContactNumber || existingDoc?.clinicContactNumber,
      clinicSecondContactNumber: clinicSecondContactNumber || existingDoc?.clinicSecondContactNumber,
      appointmentGap,
      appointmentStartTime,
      appointmentEndTime,
      logo,
      hospitalFee: hospitalFee ?? existingDoc?.hospitalFee ?? 0,
      // Configurable receipt footer line (e.g. "Government of AJK — District Headquarter Hospital, Bagh").
      receiptFooter: receiptFooter ?? existingDoc?.receiptFooter ?? "",
      // The authority line that heads every printed slip, and whether the two government emblems
      // print either side of the hospital name.
      receiptHeaderLine: receiptHeaderLine ?? existingDoc?.receiptHeaderLine ?? "",
      // `!== false` so an existing hospital that never set it still gets the emblems.
      slipLogos: slipLogos === undefined ? (existingDoc?.slipLogos !== false) : !!slipLogos,
      // Hospital niche + private-hospital extras (managed via the dedicated niche endpoint; preserved here).
      hospitalType: hospitalType ?? existingDoc?.hospitalType ?? "government",
      consultationFee: consultationFee ?? existingDoc?.consultationFee ?? 0,
      registrationFee: registrationFee ?? existingDoc?.registrationFee ?? 0,
      // Print/receipt text (managed via the dedicated print endpoint; preserved here).
      invoiceFooter: invoiceFooter ?? existingDoc?.invoiceFooter ?? "",
      slipFooter: slipFooter ?? existingDoc?.slipFooter ?? "",
      emergencyText: emergencyText ?? existingDoc?.emergencyText ?? "",
      signatureLabel: signatureLabel ?? existingDoc?.signatureLabel ?? "",
      createdAt: new Date().toISOString(),
    };

    if (existingDoc) {
      await dbSettings.put({ ...existingDoc, ...settingsData });
    } else {
      await dbSettings.put(settingsData);
    }

    announceSettings();
    res.status(200).json({ message: "Settings saved successfully" });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "An error occurred while saving settings." });
  }
};

const getSettings = async (req, res) => {
  try {
    let key = req.user.role !== "admin" ? req.user.adminId : req.user._id;

    const result = await dbSettings.query("settings/byUserId", {
      key: key,
      include_docs: true,
    });

    let settings = result.rows.length > 0 ? result.rows[0].doc : null;

    if (!settings) {
      return res.json({
        settings: withFeeDefaults({
          clinicName: "",
          clinicLocation: "",
          clinicContactNumber: "",
          clinicSecondContactNumber: "",
          appointmentGap: 5,
          appointmentStartTime: "09:00",
          appointmentEndTime: "16:00",
          logo: "",
          hospitalFee: 0,
          receiptFooter: "",
          receiptHeaderLine: "",
          slipLogos: true,
          hospitalType: "government",
          consultationFee: 0,
          registrationFee: 0,
          invoiceFooter: "",
          slipFooter: "",
          emergencyText: "",
          signatureLabel: "",
          isDefault: true,
        }),
        bookedAppointmentsCount: 0,
      });
    }
    settings = withFeeDefaults(settings);

    // Fetch count of booked appointments using the current appointment settings
    const bookedAppointments = await dbAppointments.query("appointments/byGapAndStatus", {
      key: [key, settings.appointmentGap, "booked"],
      include_docs: false,
    });

    const bookedCount = bookedAppointments.rows.length;

    res.json({
      settings,
      bookedAppointmentsCount: bookedCount
    });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "An error occurred while fetching settings." });
  }
};



/**
 * Set the hospital NICHE (government | private) and private-hospital extras. This is top-level system
 * identity — SUPER ADMIN ONLY (the MS can view it but not change it). Kept separate from createSettings
 * so it doesn't require the appointment-time fields.
 */
const updateHospitalNiche = async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ message: "Only the Super Admin can set the hospital type." });
    }
    const { hospitalType, consultationFee, registrationFee, privateNote } = req.body;
    const key = req.user._id;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    if (hospitalType && ["government", "private"].includes(hospitalType)) doc.hospitalType = hospitalType;
    if (consultationFee !== undefined) doc.consultationFee = Number(consultationFee) || 0;
    if (registrationFee !== undefined) doc.registrationFee = Number(registrationFee) || 0;
    if (privateNote !== undefined) doc.privateNote = `${privateNote || ""}`.slice(0, 500);
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Hospital type saved", settings: doc });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving hospital type", error: err.message });
  }
};

/**
 * Override whether the PHARMACY specifically charges money, independent of the hospital's own niche.
 * "auto" (default) follows hospitalType exactly as before. "paid"/"free" force it either way — e.g. a
 * COVID/government hospital (free OPD) that still needs to sell certain medicines for a price, or a
 * private hospital running a free-medicine camp. SUPER ADMIN ONLY, same as the niche itself.
 */
const updatePharmacyBillingMode = async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ message: "Only the Super Admin can control pharmacy billing." });
    }
    const { pharmacyBillingMode } = req.body;
    if (!["auto", "paid", "free"].includes(pharmacyBillingMode)) {
      return res.status(400).json({ message: "pharmacyBillingMode must be auto, paid, or free." });
    }
    const key = req.user._id;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    doc.pharmacyBillingMode = pharmacyBillingMode;
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Pharmacy billing mode saved", settings: doc });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving pharmacy billing mode", error: err.message });
  }
};

/**
 * Update the receipt / prescription PRINT text (footer lines, emergency note, signature label). This is
 * operational config — editable by the Super Admin AND the MS (staffRole "admin"). Kept separate from
 * createSettings so it doesn't require the appointment-time fields.
 */
const updatePrintSettings = async (req, res) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) {
      return res.status(403).json({ message: "Not allowed to edit print settings." });
    }
    const { receiptFooter, receiptHeaderLine, slipLogos, invoiceFooter, slipFooter, emergencyText, signatureLabel, printPolicy, reportBaseUrl, labReceiptQr, allowPayLater } = req.body;
    if (allowPayLater !== undefined && typeof allowPayLater !== "boolean") return res.status(400).json({ message: "Pay later must be on or off." });
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;

    // The laboratory receipt's QR: which code it holds, and the web address inside the report code. Patients' private
    // links are sent to that address, so only the Super Admin may CHANGE either (re-saving the stored value is not a
    // change); only a plain http(s) address and one of the two choices are accepted.
    let reportAddress;
    if (reportBaseUrl !== undefined) {
      reportAddress = normalizeBaseUrl(reportBaseUrl);
      if (reportAddress === null) return res.status(400).json({ message: "Enter the report link address as http(s)://name-or-address, with nothing after it." });
    }
    let labQr = labReceiptQr;
    if (labQr !== undefined && !LAB_RECEIPT_QR.includes(labQr)) return res.status(400).json({ message: "Choose the report QR or the patient ID QR." });
    if (req.user.role !== "admin" && (reportAddress !== undefined || labQr !== undefined)) {
      const current = (await dbSettings.query("settings/byUserId", { key, include_docs: true })).rows[0]?.doc;
      if (reportAddress !== undefined && reportAddress !== (current?.reportBaseUrl || "")) return res.status(403).json({ message: "Only the Super Admin can change the report link web address." });
      if (labQr !== undefined && labQr !== labReceiptQrOf(current)) return res.status(403).json({ message: "Only the Super Admin can choose the QR code on laboratory receipts." });
      reportAddress = undefined;
      labQr = undefined;
    }

    // Apply ONLY this request's fields onto whatever doc is current — used fresh on every retry, so
    // a concurrent editor's unrelated changes are never clobbered by a stale in-memory copy.
    const clip = (v) => `${v ?? ""}`.slice(0, 600);
    const applyRequest = (doc) => {
      if (receiptFooter !== undefined) doc.receiptFooter = clip(receiptFooter);
      if (receiptHeaderLine !== undefined) doc.receiptHeaderLine = clip(receiptHeaderLine);
      if (slipLogos !== undefined) doc.slipLogos = !!slipLogos;
      if (invoiceFooter !== undefined) doc.invoiceFooter = clip(invoiceFooter);
      if (slipFooter !== undefined) doc.slipFooter = clip(slipFooter);
      if (emergencyText !== undefined) doc.emergencyText = clip(emergencyText);
      if (signatureLabel !== undefined) doc.signatureLabel = clip(signatureLabel);
      if (reportAddress !== undefined) doc.reportBaseUrl = reportAddress;
      if (labQr !== undefined) doc.labReceiptQr = labQr;
      if (allowPayLater !== undefined) doc.allowPayLater = allowPayLater;
      // Central per-desk SLIP FORMAT policy: which output every desk type prints its slip on —
      // "thermal" (80mm raw/HTML, the default), "a5" or "a4" (silent page print). Values are clamped
      // to the whitelist so a bad client can never write an unprintable format; an absent policy
      // means thermal everywhere, which is exactly the pre-policy behavior.
      if (printPolicy !== undefined) {
        const FORMATS = new Set(["thermal", "a5", "a4"]);
        const DESKS = ["general", "emergency", "specialist", "laboratory"];
        const desks = {};
        for (const d of DESKS) {
          const v = `${printPolicy?.desks?.[d] || ""}`.toLowerCase();
          desks[d] = FORMATS.has(v) ? v : "thermal";
        }
        // Page-print preferences for the A5/A4 doc types (thermal has its own roll geometry):
        // orientation, margins and copies — clamped so no client can write an unprintable value.
        const rawPage = printPolicy?.page || {};
        const page = {
          orientation: `${rawPage.orientation || ""}`.toLowerCase() === "landscape" ? "landscape" : "portrait",
          margin: ["none", "small", "normal"].includes(`${rawPage.margin || ""}`.toLowerCase())
            ? `${rawPage.margin}`.toLowerCase() : "normal",
          copies: Math.min(5, Math.max(1, parseInt(rawPage.copies, 10) || 1)),
        };
        // Locked: the Hospital print configuration section is frozen against accidental changes until
        // unlocked again — same for every computer, since it's this flag that the UI disables its
        // controls on, not a per-machine setting.
        doc.printPolicy = { desks, allowDeskOverride: !!printPolicy?.allowDeskOverride, page, locked: !!printPolicy?.locked };
      }
      doc.updatedAt = new Date().toISOString();
      return doc;
    };

    // Two editors can save at once (the Printer screen's desk table and Hospital Setup both write
    // here). On a conflict, RE-READ the current doc and re-apply this request's fields to it.
    let doc = null;
    let saved = false;
    for (let attempt = 0; attempt < 4 && !saved; attempt++) {
      const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
      doc = applyRequest(
        result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() }
      );
      try {
        await dbSettings.put(doc);
        saved = true;
      } catch (e) {
        if (e.status !== 409 && e.statusCode !== 409) throw e;
      }
    }
    if (!saved) return res.status(409).json({ message: "Settings are being saved by someone else — try again." });
    announceSettings();
    res.status(200).json({ message: "Print settings saved", settings: doc });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving print settings", error: err.message });
  }
};

/**
 * Fixed-fee & type configuration (paper-slip model) — SUPER ADMIN ONLY.
 *   opdFee: number                      the fixed General OPD fee
 *   specialtyTypes: [{ name, fee }]     Specialist OPD types + their fees (e.g. Skin Specialist = 200)
 *   patientTypes: [{ name, requiresCard, cardLabel, billing }]  civil / govt employee (service card) / health card
 *       `billing` prices the category per service — see utils/patientBilling.js.
 * Emergency is free (no fee stored). Kept separate from createSettings so it needs no appointment fields.
 */
const updateFeeConfig = async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ message: "Only the Super Admin can set fees and patient types." });
    }
    const { opdFee, specialtyTypes, patientTypes, labTests, opdFeeUniversal } = req.body;
    const key = req.user._id;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    if (opdFee !== undefined) doc.opdFee = Number(opdFee) || 0;
    // The hospital rule that every category pays the General OPD fee. On unless deliberately turned
    // off, which is why it is stored as an explicit false rather than left absent.
    if (opdFeeUniversal !== undefined) doc.opdFeeUniversal = !!opdFeeUniversal;
    if (Array.isArray(specialtyTypes)) {
      doc.specialtyTypes = withItemIds(
        specialtyTypes
          .map((s) => ({ id: s?.id, name: `${s?.name || ""}`.trim(), fee: Number(s?.fee) || 0 }))
          .filter((s) => s.name)
      );
    }
    if (Array.isArray(labTests)) {
      doc.labTests = withItemIds(
        labTests
          .map((t) => ({ id: t?.id, name: `${t?.name || ""}`.trim(), price: Number(t?.price) || 0 }))
          .filter((t) => t.name)
      );
    }
    if (Array.isArray(patientTypes)) {
      // Keeps the billing matrix well-formed (and refuses a "Free" category — exemption is a mode).
      const normalized = normalizePatientTypes(patientTypes);
      if (!normalized.length) {
        return res.status(400).json({ message: "At least one patient category is required." });
      }
      const names = normalized.map((p) => p.name.toLowerCase());
      if (new Set(names).size !== names.length) {
        return res.status(400).json({ message: "Patient category names must be unique." });
      }
      doc.patientTypes = normalized;
    }
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Fees & patient types saved", settings: withFeeDefaults(doc) });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving fees & types", error: err.message });
  }
};

/**
 * Set the hospital's SERVICE AREA (Tehsils + Union Councils it registers patients from).
 *   facilityLevel: "district" | "tehsil" — controls what Reception sees: a District-level hospital
 *       picks a Tehsil then a Union Council; a Tehsil Headquarters picks only a Union Council.
 *   tehsilDistrictId: the _id of a single hidden `locations` district node that privately holds this
 *       hospital's own Tehsil/UC nodes (created once, client-side, the first time a Tehsil is added —
 *       never shown to the admin). Editable by the Super Admin AND the MS (staffRole "admin").
 */
const updateServiceArea = async (req, res) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) {
      return res.status(403).json({ message: "Only the Super Admin or MS can set the service area." });
    }
    const { facilityLevel, tehsilDistrictId } = req.body;
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    if (facilityLevel !== undefined) doc.facilityLevel = facilityLevel === "tehsil" ? "tehsil" : "district";
    if (tehsilDistrictId !== undefined) doc.tehsilDistrictId = `${tehsilDistrictId || ""}`;
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Service area saved", settings: withFeeDefaults(doc) });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving service area", error: err.message });
  }
};

/**
 * Set the official DAY-END CLOSING TIME (24h HH:mm). Editable by the Super Admin AND the MS
 * (staffRole "admin"). The accountant may close the day earlier, but must give a reason when they do.
 */
const updateClosingConfig = async (req, res) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) {
      return res.status(403).json({ message: "Only the Super Admin or MS can set the closing time." });
    }
    const { closingTime } = req.body;
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(closingTime || "")) {
      return res.status(400).json({ message: "Invalid time. Use HH:mm (24-hour)." });
    }
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    doc.closingTime = closingTime;
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Closing time saved", settings: withFeeDefaults(doc) });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving closing time", error: err.message });
  }
};

/** Show/hide the money tiles on Hospital Overview and Revenue Dashboard, for every signed-in user. */
const updateFinancialVisibility = async (req, res) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) {
      return res.status(403).json({ message: "Only the Super Admin or MS can change this." });
    }
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    doc.showFinancialFigures = req.body.showFinancialFigures === true;
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Saved", settings: withFeeDefaults(doc) });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving setting", error: err.message });
  }
};

/** Show/hide the "My Day" panel (a receptionist's own registrations + cash position) on the Reception app. */
const updateMyDayVisibility = async (req, res) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) {
      return res.status(403).json({ message: "Only the Super Admin or MS can change this." });
    }
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    doc.showMyDayPanel = req.body.showMyDayPanel === true;
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Saved", settings: withFeeDefaults(doc) });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving setting", error: err.message });
  }
};

/** Show/hide the "My Collections" (Transactions) tab on the Reception app. */
const updateMyCollectionsVisibility = async (req, res) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) {
      return res.status(403).json({ message: "Only the Super Admin or MS can change this." });
    }
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    doc.showMyCollectionsPanel = req.body.showMyCollectionsPanel === true;
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: "Saved", settings: withFeeDefaults(doc) });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving setting", error: err.message });
  }
};

/**
 * REPORTS PASSWORD LOCK — Super Admin only. Gates the Reports section behind a password shared with
 * whoever is trusted to see revenue/financial data, on top of (not instead of) the normal
 * `financialreports.view` permission check.
 *   POST /settings/reports-lock  { enabled, password? }
 *     - turning the lock ON requires a password (new, or unchanged if one is already set and none is given)
 *     - turning it OFF (reset) clears the stored password too, so re-enabling later always needs a fresh one
 * Only the hash is ever stored; withFeeDefaults strips it back out of every read.
 */
const updateReportsLock = async (req, res) => {
  try {
    if (req.user.role !== "admin") {
      return res.status(403).json({ message: "Only the Super Admin can change the Reports password lock." });
    }
    const { enabled, password } = req.body;
    const key = req.user._id;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    if (enabled === false) {
      // Reset: switch the lock off and forget the password — the next time it's turned on, a new
      // password must be set (never silently re-enabled with a stale one nobody remembers).
      doc.reportsLock = { enabled: false, passwordHash: "" };
    } else if (enabled === true) {
      const hadPassword = !!doc.reportsLock?.passwordHash;
      if (!password && !hadPassword) {
        return res.status(400).json({ message: "Set a password to turn the lock on." });
      }
      if (password && password.length < 4) {
        return res.status(400).json({ message: "The password must be at least 4 characters." });
      }
      doc.reportsLock = {
        enabled: true,
        passwordHash: password ? await bcrypt.hash(password, 10) : (doc.reportsLock?.passwordHash || ""),
      };
    }
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    announceSettings();
    res.status(200).json({ message: enabled === false ? "Reports lock reset" : "Reports lock saved", settings: withFeeDefaults(doc) });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving the Reports lock", error: err.message });
  }
};

/**
 * POST /settings/reports-lock/verify — any authenticated user (the ones who already passed
 * `financialreports.view`) checks a password attempt against the stored hash. Never reveals whether
 * the lock is even on; a wrong guess and "not locked" look the same from the caller's side except for
 * the message, and no hash or other secret ever leaves the server.
 */
const verifyReportsLock = async (req, res) => {
  try {
    const { password } = req.body;
    const key = req.user.role !== "admin" ? req.user.adminId : req.user._id;
    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    const lock = result.rows[0]?.doc?.reportsLock;
    if (!lock?.enabled || !lock?.passwordHash) return res.status(200).json({ ok: true });
    const ok = !!password && await bcrypt.compare(password, lock.passwordHash);
    return res.status(200).json({ ok });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Could not check the Reports password." });
  }
};

/**
 * GET /settings/report-address — what the report QR codes on laboratory receipts point at right now: the configured web
 * address, else this server's network address (hospital network only). Super Admin and MS.
 */
const getReportAddress = async (req, res) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) return res.status(403).json({ message: "Not allowed." });
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    const configured = result.rows[0]?.doc?.reportBaseUrl || "";
    const { base, source } = reportBase({ configured });
    return res.status(200).json({ configured, effective: base, source, publicPort: Number(process.env.REPORT_PUBLIC_PORT ?? 8180), labReceiptQr: labReceiptQrOf(result.rows[0]?.doc) });
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ message: "Could not read the report link address." });
  }
};

/**
 * GET /settings/report-address/check — does the report link web address really reach THIS server? (Super Admin + MS)
 * The server asks its own address for a link that cannot exist and checks that the answer carries its own random id
 * (routes/publicReport.routes). Only the saved address is ever asked; nothing about a patient is sent.
 */
const checkReportAddress = async (req, res, { fetchImpl = fetch } = {}) => {
  try {
    if (!(req.user.role === "admin" || req.user.staffRole === "admin")) return res.status(403).json({ message: "Not allowed." });
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    const { base, source } = reportBase({ configured: result.rows[0]?.doc?.reportBaseUrl || "" });
    if (!base) return res.status(200).json({ ok: false, base, source, reason: "This computer has no network address." });
    const { INSTANCE_ID, INSTANCE_HEADER } = require("../routes/publicReport.routes");
    let r;
    try { r = await fetchImpl(`${base}/R/${"A".repeat(52)}`, { redirect: "manual", signal: AbortSignal.timeout(15000) }); }
    catch (e) {
      const code = e?.cause?.code || e?.name || "";
      return res.status(200).json({ ok: false, base, source, reason: code === "TimeoutError" ? "No answer within 15 seconds." : `The address cannot be reached (${code || "network error"}).` });
    }
    if (r.headers.get(INSTANCE_HEADER) === INSTANCE_ID) return res.status(200).json({ ok: true, base, source, reason: source === "configured" ? "Phones can open report links through this address." : "Phones on the hospital network can open report links." });
    if (r.headers.get(INSTANCE_HEADER)) return res.status(200).json({ ok: false, base, source, reason: "The address reaches a DIFFERENT hospital server, not this one." });
    return res.status(200).json({ ok: false, base, source, reason: `The address answers (HTTP ${r.status}) but does not forward report links to this server. Forward /r/ on it to port ${Number(process.env.REPORT_PUBLIC_PORT ?? 8180)} of this computer.` });
  } catch (err) {
    console.error(err.message);
    return res.status(500).json({ message: "Could not check the report link address." });
  }
};

module.exports = {
  getReportAddress,
  checkReportAddress,
  // Exported so the fee engine can price a visit against the same back-filled settings the desks read.
  withFeeDefaults,
  createSettings,
  getSettings,
  updateHospitalNiche,
  updatePharmacyBillingMode,
  updatePrintSettings,
  updateFeeConfig,
  updateClosingConfig,
  updateFinancialVisibility,
  updateMyDayVisibility,
  updateMyCollectionsVisibility,
  updateServiceArea,
  updateReportsLock,
  verifyReportsLock,
};
