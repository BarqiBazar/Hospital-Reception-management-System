const { dbPatientsId, dbProducts, dbSettings, dbTransactionsRef } = require("../db/config");
const crypto = require("crypto");
const { derivePrefix, formatPatientId } = require("./patientId");

/**
 * Function to convert time to minutes.
 * @param {*} time
 * @returns
 */
const convertTimeToMinutes = (time) => {
  const [hours, minutes] = time.split(":");
  return parseInt(hours) * 60 + parseInt(minutes);
};

/**
 * Function to check the time conflict for appointment booking.
 * @param {*} startTime
 * @param {*} endTime
 * @param {*} existingStart
 * @param {*} existingEnd
 * @returns
 */
const isTimeOverlapping = (startTime, endTime, existingStart, existingEnd) => {
  return startTime < existingEnd && endTime > existingStart;
};


/**
 * A function to generate unique ids like P-0001.
 * @returns ID
 */

/**
 * The first part of every NEW patient ID, from Hospital Setup: initials of the hospital name and of its location
 * (District Head Quater + Khuirrata -> DHQ-KH). Never throws: with no settings yet it falls back to HMS-XX.
 */
const getPatientIdPrefix = async (owner) => {
  try {
    if (dbSettings && owner) {
      const r = await dbSettings.query("settings/byUserId", { key: owner, include_docs: true });
      const doc = r.rows.length ? r.rows[0].doc : null;
      if (doc) return derivePrefix(doc.clinicName, doc.clinicLocation);
    }
  } catch (err) { /* use the default below */ }
  return derivePrefix("", "");
};

const generatePatientId = async (owner) => {
  try {
    let idCounterDoc;
    try {
      // Try to fetch the id_counter document
      idCounterDoc = await dbPatientsId.get("id_counter");
    } catch (err) {
      if (err.status === 404) {
        // If the document doesn't exist, create it
        idCounterDoc = {
          _id: "id_counter",
          last_patient_id: 0,
        };
        await dbPatientsId.put(idCounterDoc);

        // Retrieve the newly created document
        idCounterDoc = await dbPatientsId.get("id_counter");
      } else {
        throw err;
      }
    }

    // Increment the patient ID counter
    const newPatientId = idCounterDoc.last_patient_id + 1;

    // Format the new patient ID as HOSPITAL-LOCATION-AAA-0001 (e.g. THQ-KH-AAA-0001, then ...-AAA-9999, ...-AAB-0001).
    // Printed on the slip; used to pull the patient at any desk. Patients registered earlier keep their P-000123.
    const formattedPatientId = formatPatientId(newPatientId, await getPatientIdPrefix(owner));

    // Update the document with the new patient ID
    idCounterDoc.last_patient_id = newPatientId;
    await dbPatientsId.put(idCounterDoc);

    return formattedPatientId;
  } catch (err) {
    // PouchDB conflict errors carry `status`; some adapters/versions use `statusCode`. Confirmed by
    // stress testing: with no retry here, 20.6% of concurrent patient-creation requests hit this
    // conflict (another desk incremented the same counter doc first) and failed outright. Same
    // retry-on-409 pattern as generateTransactionRef/generateTokenNumber below.
    if (err.status === 409 || err.statusCode === 409) {
      return await generatePatientId(owner);
    }
    console.error("Error generating patient ID:", err.message);
    throw new Error("Unable to generate patient ID.");
  }
};


/**
 * A function to generate Transaction Ref Number like T-1-25, which includes current year at the end
 * @returns Transaction Reference ID
 */
const generateTransactionRef = async () => {
  try {
    // Fetch the latest transaction ID from the database
    const result = await dbTransactionsRef.query('transaction_ref/latestTransactionRef');

    let lastTransactionRef = 0;
    let idCounterDoc = { _id: "id_counter", last_transaction_ref: 0 };

    if (result.rows.length > 0) {
      lastTransactionRef = result.rows[0].value;
      // Fetch the full document to get the _rev
      idCounterDoc = await dbTransactionsRef.get("id_counter");
    }

    // Increment the transaction ID counter
    const newTransactionId = lastTransactionRef + 1;

    // Get the current year
    const currentYear = new Date().getFullYear();

    // Format the new transaction reference ID
    const formattedTransactionRefId = `T-${newTransactionId}-${currentYear}`;

    // Update the document with the new transaction ID and the latest _rev
    idCounterDoc.last_transaction_ref = newTransactionId;
    await dbTransactionsRef.put(idCounterDoc);

    return formattedTransactionRefId;
  } catch (err) {
    // PouchDB conflict errors carry `status`; some adapters/versions use `statusCode`. Checking only
    // one of them made concurrent desks 500 on "Document update conflict" instead of retrying.
    if (err.status === 409 || err.statusCode === 409) {
      // Handle conflict by retrying
      return await generateTransactionRef();
    } else {
      console.error("Error generating transaction reference ID:", err.message);
      throw new Error("Unable to generate transaction reference ID.");
    }
  }
};

/**
 * Generate a per-OPD, per-day token number for an OPD visit (government-hospital model, Phase 5).
 * Tokens restart at 1 each day for each OPD. Collision-safe across reception desks via the same
 * counter-doc + 409-retry pattern used by generateTransactionRef. Counter docs live in
 * dbTransactionsRef with a distinct `token-...` id (a `count` field, so they don't affect the
 * transaction_ref view which keys off `last_transaction_ref`).
 *
 * @param {string} key    owner key (admin id) for multi-tenant isolation of the counter
 * @param {string} opdId  the OPD/department id (falls back to "default" when unassigned)
 * @param {string} [dateStr] YYYY-MM-DD; defaults to today (UTC date)
 * @returns {Promise<number>} the next token number (a plain integer)
 */
const generateTokenNumber = async (key, opdId, dateStr) => {
  const day = dateStr || new Date().toISOString().slice(0, 10);
  // "Monthly OPD Serial No." — resets each month, per OPD (matches the government OPD ticket).
  const month = day.slice(0, 7); // YYYY-MM
  const docId = `token-${key}-${opdId || "default"}-${month}`;
  try {
    let doc;
    try {
      doc = await dbTransactionsRef.get(docId);
    } catch (err) {
      if (err.status === 404) {
        doc = { _id: docId, count: 0, type: "token_counter", opdId: opdId || "default", month };
      } else {
        throw err;
      }
    }
    const next = (doc.count || 0) + 1;
    doc.count = next;
    await dbTransactionsRef.put(doc);
    return next;
  } catch (err) {
    if (err.status === 409 || err.statusCode === 409) {
      // Another desk incremented first — retry to get a fresh, non-colliding number.
      return await generateTokenNumber(key, opdId, day);
    }
    console.error("Error generating token number:", err.message);
    throw new Error("Unable to generate token number.");
  }
};

/**
 * A function to get product by id
 * @param {*} key User id
 * @param {*} id Product id
 * @returns
 */
const getProductById = async (key, id) => {
  try {
    const response = await dbProducts.query("products/byUserIdAndId", {
      key: [key, id],
      include_docs: true,
    });
    if (response.rows.length === 0) {
      return "Product not found";
    }

    const product = response.rows[0].doc;
    return product;
  } catch (err) {
    console.error("Error in getProductById:", err);
    return null;
  }
};

/**
 * Combine products and stock
 * @param {*} products 
 * @param {*} stock 
 * @returns array
 */
const combineProductsAndStock = (products, stock) => {
  // Create a map of products for quick lookup by _id
  const productMap = new Map(products.map((product) => [product._id, product]));

  // Create a flattened list of "product-like" entries for each stock entry
  const combined = stock.map((stockItem) => {
    const product = productMap.get(stockItem.product?._id); // Get the corresponding product
    if (!product) return null; // Skip if product not found (optional safeguard)

    return {
      ...product,
      stock: stockItem, // Attach the specific stock entry
      batchNumber: stockItem.batchNumber, // Optional: Include batch info for clarity
    };
  });

  // Filter out any null entries (in case of missing product-stock links)
  return combined.filter((item) => item !== null);
};

const getSettings = async (key) => {
  try {
    let settings;

    const result = await dbSettings.query("settings/byUserId", {
      key: key,
      include_docs: true,
    });

    if (result.rows.length > 0) {
      settings = result.rows[0].doc;
    }

    if (!settings) {
      const defaultSettings = {
        clinicName: "",
        clinicLocation: "",
        clinicContactNumber: "",
        currencySymbol: "$",
        chargeVat: "0",
        vatPercentage: 0,
        logo: "",
        isDefault: true,
      };
      return defaultSettings;
    }

    return settings;
  } catch (err) {
  }
};

const getFieldValue = (obj, fieldPath) =>
  (fieldPath || "")
    .split(".")
    .filter(Boolean)
    .reduce((acc, k) => (acc?.[k] !== undefined ? acc[k] : undefined), obj);

const normalizeSortOrder = (val) =>
  val === -1 || val === "-1" ? -1 : 1;

const parseIntSafe = (v, d = 0) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
};

const toLower = (v) => (v ?? "").toString().toLowerCase();

module.exports = {
  convertTimeToMinutes,
  isTimeOverlapping,
  generatePatientId,
  getPatientIdPrefix,
  generateTransactionRef,
  generateTokenNumber,
  getProductById,
  combineProductsAndStock,
  getSettings,
  getFieldValue,
  normalizeSortOrder,
  parseIntSafe,
  toLower,
};
