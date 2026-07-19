const { dbSettings } = require("../db/config");
const { logError } = require("../utils/logger");

// Public (no-auth) hospital identity for the login screen — name/location/logo configured by the
// Super Admin in Settings. Single-hospital deployment: return the first non-design settings doc.
const getHospitalInfo = async (req, res) => {
  try {
    const result = await dbSettings.allDocs({ include_docs: true });
    const doc = result.rows
      .map((r) => r.doc)
      .find((d) => d && !String(d._id).startsWith("_design/"));

    res.status(200).json({
      name: doc?.clinicName || "",
      location: doc?.clinicLocation || "",
      logo: doc?.logo || "",
    });
  } catch (err) {
    logError("PUBLIC CONTROLLER - HOSPITAL INFO: ", err.message);
    res.status(200).json({ name: "", location: "", logo: "" });
  }
};

module.exports = { getHospitalInfo };
