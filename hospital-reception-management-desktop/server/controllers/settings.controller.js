const { v4: uuidv4 } = require("uuid");
const { dbSettings, dbAppointments } = require("../db/config");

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
        settings: {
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
          hospitalType: "government",
          consultationFee: 0,
          registrationFee: 0,
          invoiceFooter: "",
          slipFooter: "",
          emergencyText: "",
          signatureLabel: "",
          isDefault: true,
        },
        bookedAppointmentsCount: 0,
      });
    }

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
    res.status(200).json({ message: "Hospital type saved", settings: doc });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving hospital type", error: err.message });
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
    const { receiptFooter, invoiceFooter, slipFooter, emergencyText, signatureLabel } = req.body;
    const key = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const result = await dbSettings.query("settings/byUserId", { key, include_docs: true });
    let doc = result.rows.length > 0 ? result.rows[0].doc : { _id: uuidv4(), createdBy: key, createdAt: new Date().toISOString() };

    const clip = (v) => `${v ?? ""}`.slice(0, 600);
    if (receiptFooter !== undefined) doc.receiptFooter = clip(receiptFooter);
    if (invoiceFooter !== undefined) doc.invoiceFooter = clip(invoiceFooter);
    if (slipFooter !== undefined) doc.slipFooter = clip(slipFooter);
    if (emergencyText !== undefined) doc.emergencyText = clip(emergencyText);
    if (signatureLabel !== undefined) doc.signatureLabel = clip(signatureLabel);
    doc.updatedAt = new Date().toISOString();

    await dbSettings.put(doc);
    res.status(200).json({ message: "Print settings saved", settings: doc });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ message: "Error saving print settings", error: err.message });
  }
};

module.exports = {
  createSettings,
  getSettings,
  updateHospitalNiche,
  updatePrintSettings,
};
