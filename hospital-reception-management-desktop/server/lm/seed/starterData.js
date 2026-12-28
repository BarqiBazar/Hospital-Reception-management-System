/**
 * @module LM/Seed/StarterData
 *
 * STARTER / DEMO laboratory catalogue: categories, sample types, rejection reasons, result templates and test
 * definitions. Pure data + builders, no database access. Loaded by `seedService.js`.
 *
 * IMPORTANT - read before relying on any number here:
 *  - Every reference range is PROVISIONAL (flagged `provisional: true`). The figures are commonly published adult
 *    intervals in conventional units. They were NOT verified against a specific analyser, method, population or a
 *    laboratory's own validated intervals, and they are not clinically approved. The laboratory must review and edit
 *    them (Laboratory -> Configuration -> Tests) before clinical use. Reference text points out where age, sex,
 *    pregnancy or method matter and the starter range does not cover them.
 *  - Prices are DEMO PRICES in PKR, not official hospital prices. They are written to Hospital Setup (settings.labTests)
 *    by the seed runner, never to the laboratory database, and the Super Admin changes them there.
 *  - Test codes are this system's own codes (no LOINC codes are claimed).
 */

const BASIS = "Provisional starter interval (commonly published adult range); not verified for this laboratory's method.";
const RANGE_NOTE_ADULT = "Adult interval. Children/neonates, pregnancy and method-specific intervals must be added by the laboratory.";

// ---------------------------------------------------------------- range helpers
const rng = (gender, low, high, o = {}) => {
  const r = { gender };
  if (low !== null && low !== undefined) r.low = low;
  if (high !== null && high !== undefined) r.high = high;
  Object.assign(r, o);
  r.provisional = true;
  r.basis = o.basis || BASIS;
  return r;
};
const any = (lo, hi, o) => rng("any", lo, hi, o);
const male = (lo, hi, o) => rng("male", lo, hi, o);
const female = (lo, hi, o) => rng("female", lo, hi, o);
const adult = 12;     // age from which the starter "adult" intervals are offered (years)

// ---------------------------------------------------------------- field-setting helpers
/** Numeric field settings. `dec` = decimals (0 for a whole-number field). */
const n = (unit, dec, ranges = [], o = {}) => {
  const cfg = { unit, precision: dec, validation: { min: o.min === undefined ? 0 : o.min }, referenceRanges: ranges };
  if (o.max !== undefined) cfg.validation.max = o.max;
  if (o.label) cfg.label = o.label;
  if (o.ref) cfg.referenceText = o.ref;
  return cfg;
};
const dd = (options, o = {}) => ({ options, ...(o.ref ? { referenceText: o.ref } : {}), ...(o.label ? { label: o.label } : {}) });
const tx = (o = {}) => ({ ...(o.ref ? { referenceText: o.ref } : {}), ...(o.max ? { maxLength: o.max } : {}), ...(o.label ? { label: o.label } : {}) });
const pn = (o = {}) => ({ ...(o.ref ? { referenceText: o.ref } : {}), ...(o.label ? { label: o.label } : {}) });

// ---------------------------------------------------------------- sample types
const SAMPLE_TYPES = [
  { code: "WB", name: "Whole Blood", description: "Anticoagulated whole blood (haematology, HbA1c, blood bank, molecular, culture bottles).", container: "EDTA tube (lavender top); citrate, heparin or culture bottles where a test states so", collectionInstructions: "Venepuncture with aseptic technique. Fill the tube to the mark and mix gently by inversion 8-10 times; do not shake. Label at the bedside." },
  { code: "SERUM", name: "Serum", description: "Clotted blood, centrifuged (chemistry, serology, immunology, hormones).", container: "Plain red-top or gel serum separator tube (gold/yellow top), 3-5 mL blood", collectionInstructions: "Allow to clot 30 minutes at room temperature, centrifuge, avoid haemolysis. Fasting 8-12 h is requested only where the test says so." },
  { code: "PLASMA", name: "Plasma", description: "Anticoagulated blood, centrifuged (coagulation, glucose, some chemistry and viral loads).", container: "Citrate (light blue), fluoride/oxalate (grey), heparin (green) or EDTA tube, as the test states", collectionInstructions: "Use the anticoagulant stated for the test; citrate tubes must be filled exactly to the mark. Centrifuge promptly and separate plasma." },
  { code: "URINE", name: "Urine", description: "Random, early-morning, midstream or timed urine.", container: "Clean, dry, wide-mouth urine container (sterile for culture); 24-hour container for timed collections", collectionInstructions: "Early-morning midstream sample after cleaning the genital area. For culture use a sterile container and deliver within 2 hours or refrigerate." },
  { code: "STOOL", name: "Stool", description: "Freshly passed stool.", container: "Clean, dry, leak-proof stool container with spoon (sterile for culture)", collectionInstructions: "Collect a walnut-sized portion (or 5 mL if liquid) without urine or water contamination. Deliver within 1-2 hours; do not use stool from a toilet bowl." },
  { code: "SPUTUM", name: "Sputum", description: "Deep-cough respiratory sample.", container: "Sterile screw-cap sputum container", collectionInstructions: "Early-morning specimen after rinsing the mouth with water; deep cough, not saliva. For AFB collect two to three specimens as advised." },
  { code: "CSF", name: "CSF", description: "Cerebrospinal fluid from lumbar puncture.", container: "Sterile CSF tubes, numbered in order of collection", collectionInstructions: "Collected by a clinician under aseptic conditions. Deliver immediately at room temperature; never refrigerate a CSF specimen for culture." },
  { code: "SWAB", name: "Swab", description: "Throat, wound, ear, vaginal or other swabs.", container: "Sterile swab in transport medium (Amies/Stuart)", collectionInstructions: "Sample the site of infection (avoid surface contamination), place in transport medium and label the site. Deliver within 2-4 hours." },
  { code: "TISSUE", name: "Tissue", description: "Biopsy or surgical specimen, or cytology material.", container: "Leak-proof container with 10% neutral buffered formalin (about 10 times the specimen volume)", collectionInstructions: "Place in fixative immediately; label with site and laterality; send the request form with clinical history. Do not freeze." },
  { code: "SEMEN", name: "Semen", description: "Semen for analysis.", container: "Sterile wide-mouth container (not a condom)", collectionInstructions: "After 2-7 days of abstinence; collect the whole ejaculate by masturbation, keep at body temperature and deliver within 1 hour with the collection time written." },
  { code: "BM", name: "Bone Marrow", description: "Bone marrow aspirate and trephine biopsy.", container: "EDTA tube, prepared smears and formalin/decalcification container for the trephine", collectionInstructions: "Collected by a clinician. Make smears at the bedside; send aspirate in EDTA and the trephine in fixative with a recent CBC." },
  { code: "BFLUID", name: "Body Fluids", description: "Pleural, ascitic, synovial, pericardial and other aspirated fluids.", container: "Sterile container plus EDTA tube (cell count) and plain tube (chemistry); culture bottle if culture is requested", collectionInstructions: "Aspirated by a clinician with aseptic technique. Note the fluid site; deliver promptly at room temperature." },
];

const REJECTION_REASONS = [
  ["HEMOLYZED", "Hemolyzed Sample", "Red-cell lysis interferes with the result (e.g. potassium, LDH, AST)."],
  ["INSUFFICIENT", "Insufficient Sample", "Not enough volume for the requested test(s)."],
  ["CLOTTED", "Clotted Sample", "Anticoagulated sample contains clots."],
  ["WRONG-CONTAINER", "Incorrect Container", "Wrong tube/anticoagulant or container for the test."],
  ["WRONG-TYPE", "Wrong Sample Type", "The sample type does not match the requested test."],
  ["LEAKING", "Leaking Container", "Container leaked or was damaged in transit."],
  ["UNLABELLED", "Unlabelled Sample", "No label, or the label cannot be read."],
  ["MISMATCH", "Mismatched Patient Details", "Label and request form do not agree."],
  ["CONTAMINATED", "Contaminated Sample", "Visible or suspected contamination."],
  ["IMPROPER-STORAGE", "Improper Storage", "Stored at the wrong temperature or for too long before receipt."],
  ["DELAYED", "Delayed Transportation", "Received after the stability limit for the test."],
].map(([code, name, description]) => ({ code, name, description }));

// ---------------------------------------------------------------- categories (top level + subcategories)
const TOP = [
  ["HEM", "Hematology", "Blood cells, coagulation and blood bank."],
  ["BIO", "Clinical Biochemistry", "Routine chemistry: glucose, liver, kidney, lipids, electrolytes, cardiac and pancreatic enzymes."],
  ["MIC", "Microbiology", "Culture and sensitivity, smears and stains."],
  ["SER", "Serology", "Infectious-disease antigen/antibody tests."],
  ["IMM", "Immunology", "Inflammation, autoimmunity, immunoglobulins and tumour markers."],
  ["CPA", "Clinical Pathology", "Body fluids, semen and other non-blood, non-urine examinations."],
  ["URN", "Urine Analysis", "Urine examination and urine chemistry."],
  ["STL", "Stool Examination", "Stool examination and stool-based tests."],
  ["HIS", "Histopathology", "Histopathology, cytology and bone marrow."],
  ["SPC", "Special Chemistry", "Hormones, thyroid, vitamins, iron studies and specialised markers."],
  ["MOL", "Molecular Diagnostics", "Nucleic-acid tests (PCR / viral load)."],
];
const SUB = [
  ["HEM", "HEM-RTN", "Routine Hematology"], ["HEM", "HEM-COAG", "Coagulation"], ["HEM", "HEM-SPL", "Special Hematology"], ["HEM", "HEM-BB", "Blood Bank"],
  ["BIO", "BIO-GLU", "Glucose and Diabetes"], ["BIO", "BIO-LFT", "Liver Function"], ["BIO", "BIO-RFT", "Renal Function"], ["BIO", "BIO-LIP", "Lipids"],
  ["BIO", "BIO-ELE", "Electrolytes and Minerals"], ["BIO", "BIO-CARD", "Cardiac Markers"], ["BIO", "BIO-PANC", "Pancreatic Enzymes"],
  ["MIC", "MIC-CS", "Culture and Sensitivity"], ["MIC", "MIC-SM", "Smears and Stains"],
  ["SER", "SER-HEP", "Hepatitis and Viral Serology"], ["SER", "SER-FEV", "Fever and Parasite Serology"], ["SER", "SER-STI", "Syphilis and Other Infections"],
  ["IMM", "IMM-INF", "Inflammation and Autoimmunity"], ["IMM", "IMM-IG", "Immunoglobulins and Complement"], ["IMM", "IMM-TM", "Tumour Markers"],
  ["CPA", "CPA-FLD", "Body Fluids"], ["CPA", "CPA-SEM", "Semen"], ["CPA", "CPA-PRG", "Pregnancy"],
  ["URN", "URN-RTN", "Routine Urine"], ["URN", "URN-QNT", "Quantitative Urine Chemistry"],
  ["STL", "STL-RTN", "Stool Tests"],
  ["HIS", "HIS-HST", "Histopathology"], ["HIS", "HIS-CYT", "Cytology and Bone Marrow"],
  ["SPC", "SPC-THY", "Thyroid"], ["SPC", "SPC-END", "Hormones"], ["SPC", "SPC-VIT", "Vitamins and Iron Studies"], ["SPC", "SPC-MRK", "Other Specialised Markers"],
  ["MOL", "MOL-VIR", "Viral Molecular Tests"], ["MOL", "MOL-BAC", "Bacterial Molecular Tests"],
];
const CATEGORIES = [
  ...TOP.map(([code, name, description]) => ({ code, name, description, parentCode: null })),
  ...SUB.map(([parentCode, code, name]) => ({ code, name, description: "", parentCode })),
];

// ---------------------------------------------------------------- templates (structure only)
const F = (code, label, type, required = true) => ({ code, label, type, required });
const sec = (code, title, ...fields) => ({ code, title, fields });
const NEG_POS = ["Negative", "Trace", "1+", "2+", "3+", "4+"];

const TEMPLATES = {
  "TPL-CBC": { name: "Complete Blood Count", description: "Haemogram with indices, platelet count and five-part differential.", sections: [
    sec("HAEMOGRAM", "Haemogram", F("HGB", "Hemoglobin", "decimal"), F("RBC", "RBC Count", "decimal"), F("HCT", "Hematocrit (PCV)", "decimal"), F("MCV", "MCV", "decimal"), F("MCH", "MCH", "decimal"), F("MCHC", "MCHC", "decimal"), F("RDW", "RDW", "decimal"), F("WBC", "WBC Count", "decimal"), F("PLT", "Platelet Count", "numeric")),
    sec("DIFFERENTIAL", "Differential Count", F("NEUT", "Neutrophils", "percentage"), F("LYMPH", "Lymphocytes", "percentage"), F("MONO", "Monocytes", "percentage"), F("EOS", "Eosinophils", "percentage"), F("BASO", "Basophils", "percentage"))] },
  "TPL-LFT": { name: "Liver Function Test", description: "Transaminases, ALP, bilirubin fractions and proteins.", sections: [
    sec("LFT", "Liver Function", F("ALT", "ALT (SGPT)", "decimal"), F("AST", "AST (SGOT)", "decimal"), F("ALP", "Alkaline Phosphatase (ALP)", "decimal"), F("TBIL", "Total Bilirubin", "decimal"), F("DBIL", "Direct Bilirubin", "decimal"), F("IBIL", "Indirect Bilirubin", "decimal"), F("ALB", "Albumin", "decimal"), F("TP", "Total Protein", "decimal"))] },
  "TPL-RFT": { name: "Renal Function Test", description: "Urea, creatinine, uric acid and electrolytes.", sections: [
    sec("RFT", "Renal Function", F("UREA", "Urea", "decimal"), F("CREAT", "Creatinine", "decimal"), F("URIC", "Uric Acid", "decimal"), F("NA", "Sodium", "decimal"), F("K", "Potassium", "decimal"), F("CL", "Chloride", "decimal"))] },
  "TPL-LIPID": { name: "Lipid Profile", description: "Cholesterol fractions and triglycerides.", sections: [
    sec("LIPID", "Lipid Profile", F("TCHOL", "Total Cholesterol", "decimal"), F("TG", "Triglycerides", "decimal"), F("HDL", "HDL Cholesterol", "decimal"), F("LDL", "LDL Cholesterol", "decimal"), F("VLDL", "VLDL Cholesterol", "decimal"), F("RATIO", "Total Cholesterol / HDL Ratio", "decimal", false))] },
  "TPL-ELEC": { name: "Serum Electrolytes", description: "Sodium, potassium, chloride and bicarbonate.", sections: [sec("ELEC", "Electrolytes", F("NA", "Sodium", "decimal"), F("K", "Potassium", "decimal"), F("CL", "Chloride", "decimal"), F("HCO3", "Bicarbonate", "decimal", false))] },
  "TPL-OGTT": { name: "Oral Glucose Tolerance Test", description: "Fasting and 2-hour glucose after a 75 g glucose load.", sections: [sec("OGTT", "OGTT", F("FASTING", "Fasting Glucose", "decimal"), F("TWOHR", "2-Hour Glucose", "decimal"))] },
  "TPL-THYROID": { name: "Thyroid Profile", description: "Total T3, total T4 and TSH.", sections: [sec("THY", "Thyroid Profile", F("T3", "Total T3", "decimal"), F("T4", "Total T4", "decimal"), F("TSH", "TSH", "decimal"))] },
  "TPL-IRON": { name: "Iron Studies", description: "Serum iron, TIBC and transferrin saturation.", sections: [sec("IRON", "Iron Studies", F("IRON", "Serum Iron", "decimal"), F("TIBC", "TIBC", "decimal"), F("TSAT", "Transferrin Saturation", "percentage", false))] },
  "TPL-IG": { name: "Immunoglobulins", description: "IgG, IgA and IgM.", sections: [sec("IG", "Immunoglobulins", F("IGG", "IgG", "decimal"), F("IGA", "IgA", "decimal"), F("IGM", "IgM", "decimal"))] },
  "TPL-PT": { name: "Prothrombin Time", description: "PT, control and INR.", sections: [sec("PT", "Prothrombin Time", F("PT", "Patient PT", "decimal"), F("CONTROL", "Control PT", "decimal"), F("INR", "INR", "decimal"))] },
  "TPL-APTT": { name: "APTT", description: "APTT with control.", sections: [sec("APTT", "APTT", F("APTT", "Patient APTT", "decimal"), F("CONTROL", "Control APTT", "decimal"))] },
  "TPL-QUANT": { name: "Single Quantitative Value (decimal)", description: "One decimal result; unit, decimals and ranges are set per test.", sections: [sec("RESULT", "Result", F("VALUE", "Result", "decimal"))] },
  "TPL-QINT": { name: "Single Quantitative Value (whole number)", description: "One whole-number result; unit and ranges are set per test.", sections: [sec("RESULT", "Result", F("VALUE", "Result", "numeric"))] },
  "TPL-QPCT": { name: "Single Percentage Value", description: "One percentage result (0-100).", sections: [sec("RESULT", "Result", F("VALUE", "Result", "percentage"))] },
  "TPL-POSNEG": { name: "Qualitative Positive / Negative", description: "A positive or negative result (rapid / screening tests).", sections: [sec("RESULT", "Result", F("RESULT", "Result", "posneg"))] },
  "TPL-POSNEG-QUANT": { name: "Qualitative with Optional Value", description: "Positive/negative with an optional quantitative value.", sections: [sec("RESULT", "Result", F("RESULT", "Result", "posneg"), F("VALUE", "Quantitative Value", "decimal", false))] },
  "TPL-TITRE": { name: "Qualitative with Titre", description: "Reactive / non-reactive with optional titre (e.g. VDRL, Brucella).", sections: [sec("RESULT", "Result", F("RESULT", "Result", "posneg"), F("TITRE", "Titre", "dropdown", false))] },
  "TPL-WIDAL": { name: "Widal Test", description: "Salmonella O and H agglutination titres.", sections: [sec("WIDAL", "Agglutination Titres", F("TO", "S. Typhi O", "dropdown"), F("TH", "S. Typhi H", "dropdown"), F("AH", "S. Paratyphi AH", "dropdown", false), F("BH", "S. Paratyphi BH", "dropdown", false))] },
  "TPL-IGMIGG": { name: "IgM / IgG Antibody Pair", description: "Separate IgM and IgG results (e.g. dengue, Typhidot).", sections: [sec("AB", "Antibodies", F("IGM", "IgM", "posneg"), F("IGG", "IgG", "posneg"))] },
  "TPL-ANA": { name: "ANA (Immunofluorescence)", description: "Result, titre and staining pattern.", sections: [sec("ANA", "ANA", F("RESULT", "Result", "posneg"), F("TITRE", "Titre", "dropdown", false), F("PATTERN", "Pattern", "dropdown", false))] },
  "TPL-PBF": { name: "Peripheral Blood Film", description: "Morphology report of a stained blood film.", sections: [sec("PBF", "Blood Film", F("RBCMORPH", "RBC Morphology", "text"), F("WBCMORPH", "WBC Morphology", "text"), F("PLTEST", "Platelets", "dropdown"), F("PARASITES", "Parasites", "dropdown", false), F("IMPRESSION", "Impression", "text"))] },
  "TPL-RETIC": { name: "Reticulocyte Count", description: "Reticulocyte percentage.", sections: [sec("RETIC", "Reticulocytes", F("VALUE", "Reticulocytes", "percentage"))] },
  "TPL-BGROUP": { name: "Blood Group and Rh", description: "ABO group and Rh (D) type.", sections: [sec("BG", "Blood Group", F("ABO", "ABO Group", "dropdown"), F("RH", "Rh (D)", "dropdown"))] },
  "TPL-MP": { name: "Malarial Parasite Smear", description: "Thick/thin film result.", sections: [sec("MP", "Malarial Parasite", F("RESULT", "Result", "dropdown"), F("DENSITY", "Parasite Density", "text", false))] },
  "TPL-HBELEC": { name: "Hemoglobin Electrophoresis", description: "Haemoglobin fractions and interpretation.", sections: [sec("HB", "Haemoglobin Fractions", F("HBA", "HbA", "decimal"), F("HBA2", "HbA2", "decimal"), F("HBF", "HbF", "decimal"), F("HBS", "HbS", "decimal", false), F("INTERP", "Interpretation", "text", false))] },
  "TPL-DCT": { name: "Direct Coombs Test", description: "Direct antiglobulin test.", sections: [sec("DCT", "Direct Coombs", F("RESULT", "Result", "posneg"), F("GRADE", "Strength", "dropdown", false))] },
  "TPL-CULTURE": { name: "Culture and Sensitivity", description: "Growth result, organism, count and antibiotic sensitivity.", sections: [sec("CULT", "Culture", F("GROWTH", "Culture Result", "dropdown"), F("ORGANISM", "Organism Isolated", "text", false), F("COUNT", "Colony Count / Quantity", "text", false), F("SENS", "Antibiotic Sensitivity", "text", false))] },
  "TPL-BLOODCULT": { name: "Blood Culture", description: "Blood culture result with incubation period.", sections: [sec("BC", "Blood Culture", F("GROWTH", "Culture Result", "dropdown"), F("DAYS", "Days Incubated", "numeric", false), F("ORGANISM", "Organism Isolated", "text", false), F("SENS", "Antibiotic Sensitivity", "text", false))] },
  "TPL-GRAM": { name: "Gram Stain", description: "Cells and organisms seen on a Gram-stained smear.", sections: [sec("GRAM", "Gram Stain", F("CELLS", "Pus Cells / Epithelial Cells", "text"), F("ORGANISMS", "Organisms Seen", "text"))] },
  "TPL-AFB": { name: "AFB Smear (Ziehl-Neelsen)", description: "Acid-fast bacilli grading.", sections: [sec("AFB", "AFB Smear", F("GRADE", "AFB Grade", "dropdown"))] },
  "TPL-KOH": { name: "KOH Mount", description: "Fungal elements on a KOH preparation.", sections: [sec("KOH", "KOH Mount", F("RESULT", "Fungal Elements", "dropdown"), F("FINDINGS", "Findings", "text", false))] },
  "TPL-URINE-RE": { name: "Urine Complete Examination", description: "Physical, chemical and microscopic examination of urine.", sections: [
    sec("PHYSICAL", "Physical Examination", F("COLOUR", "Colour", "dropdown"), F("APPEARANCE", "Appearance", "dropdown"), F("SG", "Specific Gravity", "decimal"), F("PH", "pH", "decimal")),
    sec("CHEMICAL", "Chemical Examination", F("PROTEIN", "Protein", "dropdown"), F("GLUCOSE", "Glucose", "dropdown"), F("KETONES", "Ketones", "dropdown"), F("BLOOD", "Blood", "dropdown"), F("BILIRUBIN", "Bilirubin", "dropdown"), F("UROBILINOGEN", "Urobilinogen", "dropdown"), F("NITRITE", "Nitrite", "dropdown", false), F("LEUKO", "Leukocyte Esterase", "dropdown", false)),
    sec("MICROSCOPIC", "Microscopic Examination", F("RBCS", "RBCs", "text"), F("WBCS", "WBCs (Pus Cells)", "text"), F("EPITHELIAL", "Epithelial Cells", "text"), F("CRYSTALS", "Crystals", "text"), F("CASTS", "Casts", "text"), F("OTHER", "Bacteria / Yeast / Other", "text", false))] },
  "TPL-URINE-24H": { name: "24-Hour Urine Chemistry", description: "Volume, concentration and total excretion over 24 hours.", sections: [sec("U24", "24-Hour Collection", F("VOLUME", "Total Volume", "numeric"), F("CONC", "Concentration", "decimal"), F("TOTAL", "Total per 24 Hours", "decimal"))] },
  "TPL-STOOL-RE": { name: "Stool Complete Examination", description: "Macroscopic and microscopic stool examination.", sections: [
    sec("MACRO", "Macroscopic", F("COLOUR", "Colour", "dropdown"), F("CONSISTENCY", "Consistency", "dropdown"), F("MUCUS", "Mucus", "dropdown"), F("BLOOD", "Visible Blood", "dropdown")),
    sec("MICRO", "Microscopic", F("PUS", "Pus Cells", "text"), F("RBCS", "RBCs", "text"), F("OVA", "Ova / Cysts / Parasites", "text"), F("FOOD", "Undigested Food", "dropdown", false), F("OTHER", "Other Findings", "text", false))] },
  "TPL-REDUCING": { name: "Stool Reducing Substances", description: "Benedict's / Clinitest grade.", sections: [sec("RS", "Reducing Substances", F("RESULT", "Result", "dropdown"), F("PH", "Stool pH", "decimal", false))] },
  "TPL-SEMEN": { name: "Semen Analysis", description: "Macroscopic and microscopic semen analysis.", sections: [
    sec("MACRO", "Macroscopic", F("VOLUME", "Volume", "decimal"), F("COLOUR", "Colour", "dropdown"), F("LIQUEFACTION", "Liquefaction", "dropdown"), F("VISCOSITY", "Viscosity", "dropdown", false), F("PH", "pH", "decimal")),
    sec("MICRO", "Microscopic", F("CONC", "Sperm Concentration", "decimal"), F("TOTAL", "Total Sperm Count", "decimal"), F("TOTMOT", "Total Motility", "percentage"), F("PROGMOT", "Progressive Motility", "percentage"), F("VITAL", "Vitality", "percentage", false), F("MORPH", "Normal Forms", "percentage"), F("PUS", "Pus Cells", "text", false), F("RBCS", "RBCs", "text", false))] },
  "TPL-CSF": { name: "CSF Examination", description: "Cytology and chemistry of cerebrospinal fluid.", sections: [
    sec("PHYS", "Physical", F("COLOUR", "Colour", "dropdown"), F("APPEARANCE", "Appearance", "dropdown")),
    sec("CELLS", "Cell Count", F("WBC", "Total WBC", "numeric"), F("POLY", "Polymorphs", "percentage", false), F("LYMPH", "Lymphocytes", "percentage", false), F("RBC", "RBC", "numeric")),
    sec("CHEM", "Chemistry", F("PROTEIN", "Protein", "decimal"), F("GLUCOSE", "Glucose", "decimal"))] },
  "TPL-FLUID-RE": { name: "Body Fluid Examination", description: "Physical, cell count and chemistry of a body fluid.", sections: [
    sec("PHYS", "Physical", F("COLOUR", "Colour", "dropdown"), F("APPEARANCE", "Appearance", "dropdown")),
    sec("CELLS", "Cell Count", F("WBC", "Total WBC", "numeric"), F("NEUT", "Neutrophils", "percentage", false), F("LYMPH", "Lymphocytes", "percentage", false), F("RBC", "RBC", "numeric", false)),
    sec("CHEM", "Chemistry", F("PROTEIN", "Protein", "decimal"), F("GLUCOSE", "Glucose", "decimal"), F("LDH", "LDH", "decimal", false))] },
  "TPL-HISTO": { name: "Histopathology Report", description: "Specimen, gross and microscopic description and diagnosis.", sections: [sec("HISTO", "Histopathology", F("SPECIMEN", "Specimen", "text"), F("GROSS", "Gross Description", "text"), F("MICRO", "Microscopic Description", "text"), F("DIAGNOSIS", "Diagnosis", "text"))] },
  "TPL-CYTO": { name: "Cytology Report", description: "FNAC / fluid cytology report.", sections: [sec("CYTO", "Cytology", F("SITE", "Site / Specimen", "text"), F("FINDINGS", "Microscopic Findings", "text"), F("DIAGNOSIS", "Cytological Diagnosis", "text"))] },
  "TPL-PAP": { name: "Pap Smear (Bethesda)", description: "Cervical cytology reporting.", sections: [sec("PAP", "Cervical Cytology", F("ADEQUACY", "Specimen Adequacy", "dropdown"), F("CATEGORY", "General Categorisation", "dropdown"), F("FINDINGS", "Interpretation / Result", "text"))] },
  "TPL-BMA": { name: "Bone Marrow Examination", description: "Aspirate and trephine report.", sections: [sec("BM", "Bone Marrow", F("CELLULARITY", "Cellularity", "dropdown"), F("ERYTHROID", "Erythroid Series", "text"), F("MYELOID", "Myeloid Series", "text"), F("MEGA", "Megakaryocytes", "text"), F("IRONSTORES", "Iron Stores", "dropdown", false), F("IMPRESSION", "Impression", "text"))] },
  "TPL-PCR-QUAL": { name: "Qualitative Nucleic-Acid Test", description: "Detected / not detected result.", sections: [sec("PCR", "Result", F("DETECTION", "Target", "dropdown"))] },
  "TPL-VIRAL-LOAD": { name: "Quantitative Viral Load", description: "Detection status with quantitative result and log10 value.", sections: [sec("VL", "Viral Load", F("DETECTION", "Target", "dropdown"), F("VALUE", "Viral Load", "numeric", false), F("LOG10", "Log10 Value", "decimal", false))] },
  "TPL-XPERT": { name: "GeneXpert MTB/RIF", description: "M. tuberculosis detection and rifampicin resistance.", sections: [sec("XPERT", "GeneXpert MTB/RIF", F("MTB", "MTB", "dropdown"), F("RIF", "Rifampicin Resistance", "dropdown", false))] },
};
// Every starter template ends with an optional free-text comment field.
for (const t of Object.values(TEMPLATES)) {
  const last = t.sections[t.sections.length - 1];
  if (!last.fields.some((f) => f.code === "COMMENTS")) last.fields.push(F("COMMENTS", "Comments", "text", false));
}

// ---------------------------------------------------------------- containers and fasting notes
const CTR = {
  EDTA: "EDTA tube (lavender top), 2-3 mL whole blood",
  SERUM: "Plain red-top or gel serum separator tube (gold/yellow top), 3-5 mL blood",
  CITRATE: "3.2% sodium citrate tube (light blue top), filled exactly to the mark",
  FLUORIDE: "Sodium fluoride/potassium oxalate tube (grey top), 2 mL blood",
  HEPARIN: "Lithium heparin tube (green top)",
  URINE: "Clean, dry, wide-mouth urine container (60 mL)",
  URINE_ST: "Sterile wide-mouth urine container (60 mL)",
  URINE_24: "24-hour urine collection container (2-3 L, with preservative if the laboratory advises)",
  STOOL: "Clean, dry, leak-proof stool container with spoon",
  STOOL_ST: "Sterile leak-proof stool container",
  SPUTUM: "Sterile screw-cap sputum container",
  CSF: "Sterile CSF tubes (numbered 1-3)",
  SWAB: "Sterile swab in transport medium (Amies/Stuart)",
  CULTBOT: "Blood culture bottles (aerobic and anaerobic), 8-10 mL blood per bottle for adults",
  FORMALIN: "Leak-proof container with 10% neutral buffered formalin (about 10 times the specimen volume)",
  SLIDES: "Pre-labelled glass slides, fixed as instructed, in a slide mailer",
  SEMEN: "Sterile wide-mouth container",
  BM: "EDTA tube plus bone marrow smears; trephine in fixative",
  FLUID: "Sterile container plus EDTA tube (cell count) and plain tube (chemistry)",
  FLUID_ST: "Sterile container or blood culture bottle",
  PCR_EDTA: "EDTA tube (lavender top); separate plasma within 6 hours",
  SWAB_VT: "Viral transport medium swab (nasopharyngeal)",
};
const FASTING = " Fasting for 8-12 hours (water allowed) is requested.";

// ---------------------------------------------------------------- tests
/**
 * @param {string} code   unique test code     @param {string} name  test name (as shown in Hospital Setup when it already exists there)
 * @param {string} cat    category code        @param {string} sample sample type code
 * @param {string} ctr    key of CTR           @param {number} tat   turnaround hours
 * @param {number} price  DEMO price (PKR)     @param {string} tpl   template code
 * @param {object} fields field settings by template field code
 * @param {object} [o]    { desc, instr, method, fasting }
 */
const T = (code, name, cat, sample, ctr, tat, price, tpl, fields, o = {}) => ({
  code, name, category: cat, sample, container: CTR[ctr], turnaroundHours: tat, demoPrice: price, template: tpl, fieldConfig: fields,
  description: o.desc || "", collectionInstructions: o.instr || null, processingMethod: o.method || "", fasting: !!o.fasting,
});
const Q = (unit, dec, ranges, o) => ({ VALUE: n(unit, dec, ranges, o) });       // fields of the single-value templates
const POS = { RESULT: pn() };
const NPR = "Negative";
const GROWTH = ["No growth after 48 hours", "Growth of organism(s)", "Mixed growth / probable contamination"];
const IMMUNO_METHOD = "Automated immunoassay (chemiluminescence / ELISA)";
const CHEM_METHOD = "Automated photometric chemistry analyser";
const HAEM_METHOD = "Automated haematology analyser (impedance / flow cytometry)";

const TESTS = [
  // ---------------- Hematology
  T("CBC", "CBC (Complete Blood Count)", "HEM-RTN", "WB", "EDTA", 4, 400, "TPL-CBC", {
    HGB: n("g/dL", 1, [any(11.5, 15.5, { ageMinYears: 1, ageMaxYears: adult }), male(13.0, 17.0, { ageMinYears: adult, criticalLow: 7, criticalHigh: 20 }), female(12.0, 15.0, { ageMinYears: adult, criticalLow: 7, criticalHigh: 20 })], { max: 30 }),
    RBC: n("x10^12/L", 2, [any(4.0, 5.2, { ageMinYears: 1, ageMaxYears: adult }), male(4.5, 5.9, { ageMinYears: adult }), female(4.1, 5.1, { ageMinYears: adult })], { max: 12 }),
    HCT: n("%", 1, [any(34, 40, { ageMinYears: 1, ageMaxYears: adult }), male(40, 50, { ageMinYears: adult }), female(36, 46, { ageMinYears: adult })], { max: 80 }),
    MCV: n("fL", 1, [any(80, 100)], { max: 200 }), MCH: n("pg", 1, [any(27, 33)], { max: 60 }), MCHC: n("g/dL", 1, [any(32, 36)], { max: 45 }), RDW: n("%", 1, [any(11.5, 14.5)], { max: 40 }),
    WBC: n("x10^9/L", 2, [any(5.0, 14.5, { ageMinYears: 1, ageMaxYears: adult }), any(4.0, 11.0, { ageMinYears: adult, criticalLow: 2.0, criticalHigh: 30.0 })], { max: 500 }),
    PLT: n("x10^9/L", 0, [any(150, 450, { criticalLow: 20, criticalHigh: 1000 })], { max: 3000 }),
    NEUT: n("%", 0, [any(40, 75, { ageMinYears: adult })]), LYMPH: n("%", 0, [any(20, 45, { ageMinYears: adult })]), MONO: n("%", 0, [any(2, 10, { ageMinYears: adult })]), EOS: n("%", 0, [any(1, 6, { ageMinYears: adult })]), BASO: n("%", 0, [any(0, 1, { ageMinYears: adult })]),
    COMMENTS: tx(),
  }, { desc: "Haemogram, indices, platelet count and differential. Children's differentials differ from the adult ones given.", method: HAEM_METHOD, instr: "Fill the EDTA tube to the mark and mix by inversion 8-10 times. Process within 6 hours (smear within 3 hours)." }),
  T("HB", "Hemoglobin (Hb)", "HEM-RTN", "WB", "EDTA", 2, 120, "TPL-QUANT", Q("g/dL", 1, [any(11.5, 15.5, { ageMinYears: 1, ageMaxYears: adult }), male(13.0, 17.0, { ageMinYears: adult, criticalLow: 7, criticalHigh: 20 }), female(12.0, 15.0, { ageMinYears: adult, criticalLow: 7, criticalHigh: 20 })], { max: 30, label: "Hemoglobin" }), { desc: "Hemoglobin concentration. Pregnancy lowers the usual interval: use the laboratory's own pregnancy limits.", method: HAEM_METHOD }),
  T("PCV", "Hematocrit (PCV)", "HEM-RTN", "WB", "EDTA", 2, 120, "TPL-QPCT", { VALUE: n("%", 1, [any(34, 40, { ageMinYears: 1, ageMaxYears: adult }), male(40, 50, { ageMinYears: adult }), female(36, 46, { ageMinYears: adult })], { label: "Hematocrit (PCV)" }) }, { desc: "Packed cell volume.", method: HAEM_METHOD }),
  T("PLT", "Platelet Count", "HEM-RTN", "WB", "EDTA", 2, 150, "TPL-QINT", Q("x10^9/L", 0, [any(150, 450, { criticalLow: 20, criticalHigh: 1000 })], { max: 3000, label: "Platelet Count" }), { desc: "Platelet count; a very low count should be confirmed on a smear (clumping).", method: HAEM_METHOD }),
  T("ESR", "ESR (Westergren)", "HEM-RTN", "WB", "EDTA", 2, 150, "TPL-QINT", Q("mm/hr", 0, [any(0, 10, { ageMaxYears: 18 }), male(0, 15, { ageMinYears: 18, ageMaxYears: 50 }), male(0, 20, { ageMinYears: 50 }), female(0, 20, { ageMinYears: 18, ageMaxYears: 50 }), female(0, 30, { ageMinYears: 50 })], { max: 150, label: "ESR (1st hour)" }), { desc: "Erythrocyte sedimentation rate, first hour.", method: "Westergren manual method; set up within 4 hours (2 hours if not refrigerated)." }),
  T("PBF", "Peripheral Blood Film", "HEM-RTN", "WB", "EDTA", 24, 350, "TPL-PBF", {
    RBCMORPH: tx({ max: 500 }), WBCMORPH: tx({ max: 500 }), PLTEST: dd(["Adequate", "Increased", "Decreased", "Clumped"]),
    PARASITES: dd(["Not seen", "Malarial parasites seen", "Other parasites seen"]), IMPRESSION: tx({ max: 800 }), COMMENTS: tx(),
  }, { desc: "Morphology review of a stained blood film by a technologist/pathologist.", method: "Manual Leishman/Giemsa-stained film examination." }),
  T("RETIC", "Reticulocyte Count", "HEM-RTN", "WB", "EDTA", 6, 250, "TPL-RETIC", { VALUE: n("%", 1, [any(0.5, 2.5, { ageMinYears: adult })], { label: "Reticulocytes" }) }, { desc: "Reticulocyte percentage.", method: "New methylene blue manual count or automated analyser." }),
  T("MP-SMEAR", "Malarial Parasite (MP) Smear", "HEM-RTN", "WB", "EDTA", 3, 200, "TPL-MP", {
    RESULT: dd(["Not seen", "P. vivax seen", "P. falciparum seen", "Mixed infection seen", "Other Plasmodium species seen"], { ref: "Not seen" }), DENSITY: tx({ max: 200 }), COMMENTS: tx(),
  }, { desc: "Thick and thin film examination for malaria parasites.", method: "Giemsa-stained thick and thin films, manual microscopy.", instr: "Collect before antimalarial treatment where possible; make films at once. Fever spikes are not required." }),
  T("PT-INR", "Prothrombin Time (PT/INR)", "HEM-COAG", "PLASMA", "CITRATE", 4, 450, "TPL-PT", {
    PT: n("sec", 1, [any(11.0, 13.5)], { max: 300 }), CONTROL: n("sec", 1, [], { max: 300 }), INR: n("", 2, [any(0.8, 1.2, { criticalHigh: 5.0, basis: `${BASIS} Therapeutic INR targets depend on the indication.` })], { max: 20 }),
    COMMENTS: tx(),
  }, { desc: "Extrinsic coagulation pathway; INR for anticoagulant monitoring.", method: "Automated/optical coagulometer.", instr: "Fill the citrate tube exactly to the mark (9:1 blood to anticoagulant), mix gently, deliver within 4 hours." }),
  T("APTT", "APTT", "HEM-COAG", "PLASMA", "CITRATE", 4, 500, "TPL-APTT", { APTT: n("sec", 1, [any(25, 35)], { max: 300 }), CONTROL: n("sec", 1, [], { max: 300 }), COMMENTS: tx() }, { desc: "Activated partial thromboplastin time (intrinsic pathway, heparin monitoring).", method: "Automated/optical coagulometer.", instr: "Fill the citrate tube exactly to the mark, mix gently, deliver within 4 hours." }),
  T("DDIMER", "D-Dimer", "HEM-COAG", "PLASMA", "CITRATE", 4, 1800, "TPL-QUANT", Q("ng/mL FEU", 1, [any(0, 500)], { label: "D-Dimer" }), { desc: "Fibrin degradation marker; units and cut-off depend on the assay (FEU vs DDU).", method: "Immunoturbidimetric / latex-enhanced assay." }),
  T("FIBRINOGEN", "Fibrinogen", "HEM-COAG", "PLASMA", "CITRATE", 6, 900, "TPL-QUANT", Q("mg/dL", 1, [any(200, 400, { criticalLow: 100 })], { label: "Fibrinogen" }), { desc: "Clottable fibrinogen (Clauss).", method: "Clauss clotting method." }),
  T("G6PD", "G6PD (Quantitative)", "HEM-SPL", "WB", "EDTA", 24, 1200, "TPL-QUANT", Q("U/g Hb", 1, [any(4.6, 13.5)], { label: "G6PD Activity" }), { desc: "Quantitative glucose-6-phosphate dehydrogenase. The interval is method dependent; results are unreliable during haemolysis or after transfusion.", method: "Spectrophotometric enzyme assay." }),
  T("SICKLE", "Sickling Test", "HEM-SPL", "WB", "EDTA", 6, 300, "TPL-POSNEG", { RESULT: pn({ ref: "Negative" }), COMMENTS: tx() }, { desc: "Screening test for sickle haemoglobin (HbS). A positive test needs confirmation by electrophoresis.", method: "Sodium metabisulphite / solubility test." }),
  T("HB-ELEC", "Hemoglobin Electrophoresis", "HEM-SPL", "WB", "EDTA", 72, 2500, "TPL-HBELEC", {
    HBA: n("%", 1, [any(95, 98, { ageMinYears: 1 })], { max: 100 }), HBA2: n("%", 1, [any(2.0, 3.5, { ageMinYears: 1 })], { max: 100 }), HBF: n("%", 1, [any(0, 2.0, { ageMinYears: 1 })], { max: 100 }), HBS: n("%", 1, [], { max: 100, ref: "Not detected" }),
    INTERP: tx({ max: 500 }), COMMENTS: tx(),
  }, { desc: "Haemoglobin fractions for thalassaemia and haemoglobinopathy screening. Infant fractions differ.", method: "Capillary electrophoresis or HPLC." }),
  T("ABO-RH", "Blood Group & Rh", "HEM-BB", "WB", "EDTA", 2, 200, "TPL-BGROUP", { ABO: dd(["A", "B", "AB", "O"]), RH: dd(["Positive", "Negative"]), COMMENTS: tx() }, { desc: "ABO group and Rh (D) type by forward grouping.", method: "Slide/tube agglutination with anti-A, anti-B and anti-D." }),
  T("DCT", "Direct Coombs Test (DAT)", "HEM-BB", "WB", "EDTA", 4, 500, "TPL-DCT", { RESULT: pn({ ref: "Negative" }), GRADE: dd(["Weak (1+)", "2+", "3+", "4+"]), COMMENTS: tx() }, { desc: "Direct antiglobulin test for red cell sensitisation.", method: "Tube / gel antiglobulin technique." }),

  // ---------------- Clinical Biochemistry
  T("GLU-R", "Blood Sugar (Random)", "BIO-GLU", "PLASMA", "FLUORIDE", 2, 150, "TPL-QUANT", Q("mg/dL", 1, [any(70, 140, { criticalLow: 40, criticalHigh: 500 })], { label: "Random Glucose", max: 2000 }), { desc: "Random plasma glucose.", method: CHEM_METHOD + " (glucose oxidase / hexokinase)." }),
  T("GLU-F", "Blood Sugar (Fasting)", "BIO-GLU", "PLASMA", "FLUORIDE", 2, 150, "TPL-QUANT", Q("mg/dL", 1, [any(70, 100, { criticalLow: 40, criticalHigh: 500 })], { label: "Fasting Glucose", max: 2000 }), { desc: "Fasting plasma glucose after 8 hours without food.", method: CHEM_METHOD, fasting: true }),
  T("GLU-PP", "Blood Sugar (2-hr Post-Prandial)", "BIO-GLU", "PLASMA", "FLUORIDE", 3, 150, "TPL-QUANT", Q("mg/dL", 1, [any(70, 140, { criticalLow: 40, criticalHigh: 500 })], { label: "2-Hour Post-Prandial Glucose", max: 2000 }), { desc: "Glucose 2 hours after the start of a meal.", method: CHEM_METHOD, instr: "Draw exactly 2 hours after the start of a normal meal." }),
  T("OGTT", "OGTT (75 g Glucose)", "BIO-GLU", "PLASMA", "FLUORIDE", 4, 500, "TPL-OGTT", {
    FASTING: n("mg/dL", 1, [any(70, 100)], { max: 2000 }), TWOHR: n("mg/dL", 1, [any(0, 140, { basis: `${BASIS} Gestational diabetes uses different thresholds.` })], { max: 2000 }), COMMENTS: tx(),
  }, { desc: "Fasting and 2-hour glucose after a 75 g oral glucose load.", method: CHEM_METHOD, fasting: true, instr: "Fast 8-12 hours, normal diet and activity for 3 days before. Drink 75 g glucose in 250-300 mL water over 5 minutes, remain seated; draw at 2 hours." }),
  T("HBA1C", "HbA1c", "BIO-GLU", "WB", "EDTA", 6, 700, "TPL-QPCT", { VALUE: n("%", 1, [any(4.0, 5.6, { basis: `${BASIS} Diabetes targets are individual.` })], { label: "HbA1c" }) }, { desc: "Glycated haemoglobin (3-month glycaemic control). Not reliable in haemoglobin variants or recent haemolysis.", method: "HPLC or immunoassay (NGSP/IFCC aligned)." }),
  T("LFT", "Liver Function Test (LFT)", "BIO-LFT", "SERUM", "SERUM", 6, 800, "TPL-LFT", {
    ALT: n("U/L", 1, [male(7, 55, { ageMinYears: adult }), female(7, 45, { ageMinYears: adult })], { max: 10000 }),
    AST: n("U/L", 1, [male(8, 48, { ageMinYears: adult }), female(8, 43, { ageMinYears: adult })], { max: 10000 }),
    ALP: n("U/L", 1, [any(44, 147, { ageMinYears: 18, basis: `${BASIS} Children and adolescents have higher values.` })], { max: 5000 }),
    TBIL: n("mg/dL", 2, [any(0.1, 1.2, { ageMinYears: 1 })], { max: 60 }), DBIL: n("mg/dL", 2, [any(0.0, 0.3, { ageMinYears: 1 })], { max: 60 }),
    IBIL: n("mg/dL", 2, [any(0.2, 0.9, { ageMinYears: 1 })], { max: 60, label: "Indirect Bilirubin (Total - Direct)" }),
    ALB: n("g/dL", 1, [any(3.5, 5.0, { ageMinYears: 1 })], { max: 10 }), TP: n("g/dL", 1, [any(6.0, 8.3, { ageMinYears: 1 })], { max: 15 }), COMMENTS: tx(),
  }, { desc: "Liver enzymes, bilirubin fractions and proteins. Neonatal bilirubin needs age-specific limits (not included).", method: CHEM_METHOD, instr: "Avoid haemolysis and prolonged exposure to light (bilirubin)." }),
  T("ALT", "ALT (SGPT)", "BIO-LFT", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("U/L", 1, [male(7, 55, { ageMinYears: adult }), female(7, 45, { ageMinYears: adult })], { label: "ALT (SGPT)", max: 10000 }), { desc: "Alanine aminotransferase.", method: CHEM_METHOD }),
  T("AST", "AST (SGOT)", "BIO-LFT", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("U/L", 1, [male(8, 48, { ageMinYears: adult }), female(8, 43, { ageMinYears: adult })], { label: "AST (SGOT)", max: 10000 }), { desc: "Aspartate aminotransferase.", method: CHEM_METHOD }),
  T("ALP", "Alkaline Phosphatase (ALP)", "BIO-LFT", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("U/L", 1, [any(44, 147, { ageMinYears: 18 })], { label: "Alkaline Phosphatase", max: 5000 }), { desc: "Alkaline phosphatase; children, adolescents and pregnancy have higher values.", method: CHEM_METHOD }),
  T("GGT", "Gamma GT (GGT)", "BIO-LFT", "SERUM", "SERUM", 4, 350, "TPL-QUANT", Q("U/L", 1, [male(8, 61, { ageMinYears: adult }), female(5, 36, { ageMinYears: adult })], { label: "Gamma GT", max: 5000 }), { desc: "Gamma-glutamyl transferase.", method: CHEM_METHOD }),
  T("PROT-ALB", "Total Protein & Albumin", "BIO-LFT", "SERUM", "SERUM", 4, 300, "TPL-QUANT", Q("g/dL", 1, [any(6.0, 8.3, { ageMinYears: 1 })], { label: "Total Protein", max: 15 }), { desc: "Total serum protein (report albumin separately in LFT).", method: CHEM_METHOD }),
  T("LDH", "LDH", "BIO-CARD", "SERUM", "SERUM", 4, 350, "TPL-QUANT", Q("U/L", 1, [any(140, 280, { ageMinYears: adult, basis: `${BASIS} Strongly method dependent.` })], { label: "LDH", max: 10000 }), { desc: "Lactate dehydrogenase; haemolysed samples falsely raise the result.", method: CHEM_METHOD }),
  T("RFT", "Renal Function Test (RFT)", "BIO-RFT", "SERUM", "SERUM", 6, 800, "TPL-RFT", {
    UREA: n("mg/dL", 1, [any(15, 45, { ageMinYears: adult })], { max: 600 }),
    CREAT: n("mg/dL", 2, [any(0.3, 0.7, { ageMinYears: 1, ageMaxYears: adult }), male(0.7, 1.3, { ageMinYears: adult }), female(0.6, 1.1, { ageMinYears: adult })], { max: 40 }),
    URIC: n("mg/dL", 1, [male(3.5, 7.2, { ageMinYears: adult }), female(2.6, 6.0, { ageMinYears: adult })], { max: 30 }),
    NA: n("mmol/L", 1, [any(135, 145, { criticalLow: 120, criticalHigh: 160 })], { max: 250 }), K: n("mmol/L", 1, [any(3.5, 5.0, { criticalLow: 2.5, criticalHigh: 6.5 })], { max: 15 }), CL: n("mmol/L", 1, [any(98, 107)], { max: 200 }),
    COMMENTS: tx(),
  }, { desc: "Kidney function markers and electrolytes. eGFR is not calculated by the software.", method: CHEM_METHOD }),
  T("UREA", "Blood Urea", "BIO-RFT", "SERUM", "SERUM", 4, 200, "TPL-QUANT", Q("mg/dL", 1, [any(15, 45, { ageMinYears: adult })], { label: "Blood Urea", max: 600 }), { desc: "Serum urea (BUN is about 0.47 x urea).", method: CHEM_METHOD }),
  T("CREAT", "Serum Creatinine", "BIO-RFT", "SERUM", "SERUM", 4, 200, "TPL-QUANT", Q("mg/dL", 2, [any(0.3, 0.7, { ageMinYears: 1, ageMaxYears: adult }), male(0.7, 1.3, { ageMinYears: adult }), female(0.6, 1.1, { ageMinYears: adult })], { label: "Creatinine", max: 40 }), { desc: "Serum creatinine.", method: CHEM_METHOD + " (enzymatic or Jaffe)." }),
  T("URIC", "Uric Acid", "BIO-RFT", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("mg/dL", 1, [male(3.5, 7.2, { ageMinYears: adult }), female(2.6, 6.0, { ageMinYears: adult })], { label: "Uric Acid", max: 30 }), { desc: "Serum uric acid.", method: CHEM_METHOD }),
  T("LIPID", "Lipid Profile", "BIO-LIP", "SERUM", "SERUM", 6, 900, "TPL-LIPID", {
    TCHOL: n("mg/dL", 1, [any(null, 200, { ageMinYears: adult })], { max: 1500 }), TG: n("mg/dL", 1, [any(null, 150, { ageMinYears: adult })], { max: 5000 }),
    HDL: n("mg/dL", 1, [male(40, null, { ageMinYears: adult }), female(50, null, { ageMinYears: adult })], { max: 300 }), LDL: n("mg/dL", 1, [any(null, 100, { ageMinYears: adult, basis: `${BASIS} Targets depend on cardiovascular risk.` })], { max: 1000 }),
    VLDL: n("mg/dL", 1, [any(null, 30, { ageMinYears: adult })], { max: 1000 }), RATIO: n("", 1, [any(null, 5.0, { ageMinYears: adult })], { max: 50 }), COMMENTS: tx(),
  }, { desc: "Total cholesterol, triglycerides, HDL, LDL (calculated or direct) and VLDL.", method: CHEM_METHOD, fasting: true }),
  T("CHOL", "Total Cholesterol", "BIO-LIP", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("mg/dL", 1, [any(null, 200, { ageMinYears: adult })], { label: "Total Cholesterol", max: 1500 }), { desc: "Total cholesterol.", method: CHEM_METHOD }),
  T("TG", "Triglycerides", "BIO-LIP", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("mg/dL", 1, [any(null, 150, { ageMinYears: adult })], { label: "Triglycerides", max: 5000 }), { desc: "Serum triglycerides.", method: CHEM_METHOD, fasting: true }),
  T("ELEC", "Serum Electrolytes (Na/K/Cl)", "BIO-ELE", "SERUM", "SERUM", 4, 450, "TPL-ELEC", {
    NA: n("mmol/L", 1, [any(135, 145, { criticalLow: 120, criticalHigh: 160 })], { max: 250 }), K: n("mmol/L", 1, [any(3.5, 5.0, { criticalLow: 2.5, criticalHigh: 6.5 })], { max: 15 }),
    CL: n("mmol/L", 1, [any(98, 107)], { max: 200 }), HCO3: n("mmol/L", 1, [any(22, 29)], { max: 80 }), COMMENTS: tx(),
  }, { desc: "Sodium, potassium, chloride and bicarbonate. Haemolysis falsely raises potassium.", method: "Ion-selective electrode (indirect/direct)." }),
  T("CA", "Serum Calcium", "BIO-ELE", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("mg/dL", 1, [any(8.6, 10.2, { ageMinYears: adult, criticalLow: 6.5, criticalHigh: 13.0 })], { label: "Calcium", max: 30 }), { desc: "Total serum calcium; interpret with albumin.", method: CHEM_METHOD }),
  T("PHOS", "Serum Phosphorus", "BIO-ELE", "SERUM", "SERUM", 4, 250, "TPL-QUANT", Q("mg/dL", 1, [any(2.5, 4.5, { ageMinYears: adult })], { label: "Phosphorus", max: 30 }), { desc: "Inorganic phosphate; children have higher values.", method: CHEM_METHOD }),
  T("MG", "Serum Magnesium", "BIO-ELE", "SERUM", "SERUM", 4, 300, "TPL-QUANT", Q("mg/dL", 1, [any(1.7, 2.2, { ageMinYears: adult })], { label: "Magnesium", max: 15 }), { desc: "Serum magnesium.", method: CHEM_METHOD }),
  T("CK-MB", "CK-MB", "BIO-CARD", "SERUM", "SERUM", 3, 900, "TPL-QUANT", Q("U/L", 1, [any(0, 25, { ageMinYears: adult })], { label: "CK-MB", max: 5000 }), { desc: "Creatine kinase MB isoenzyme (units depend on the method; some report ng/mL).", method: CHEM_METHOD }),
  T("CPK", "CPK (Total CK)", "BIO-CARD", "SERUM", "SERUM", 3, 500, "TPL-QUANT", Q("U/L", 1, [male(39, 308, { ageMinYears: adult }), female(26, 192, { ageMinYears: adult })], { label: "CPK", max: 50000 }), { desc: "Total creatine kinase.", method: CHEM_METHOD }),
  T("TROP-I", "Troponin I", "BIO-CARD", "SERUM", "SERUM", 2, 1800, "TPL-QUANT", Q("ng/mL", 3, [any(0, 0.04, { ageMinYears: adult, basis: `${BASIS} Cut-off is assay specific (conventional vs high-sensitivity).` })], { label: "Troponin I", max: 1000 }), { desc: "Cardiac troponin I. The decision limit and units are assay specific; use the assay's 99th percentile.", method: IMMUNO_METHOD }),
  T("AMYLASE", "Serum Amylase", "BIO-PANC", "SERUM", "SERUM", 4, 500, "TPL-QUANT", Q("U/L", 1, [any(28, 100, { ageMinYears: adult })], { label: "Amylase", max: 5000 }), { desc: "Serum amylase.", method: CHEM_METHOD }),
  T("LIPASE", "Serum Lipase", "BIO-PANC", "SERUM", "SERUM", 4, 700, "TPL-QUANT", Q("U/L", 1, [any(0, 160, { ageMinYears: adult })], { label: "Lipase", max: 5000 }), { desc: "Serum lipase.", method: CHEM_METHOD }),
];

module.exports = { BASIS, RANGE_NOTE_ADULT, SAMPLE_TYPES, REJECTION_REASONS, CATEGORIES, TEMPLATES, CTR, FASTING, TESTS, helpers: { T, Q, n, dd, tx, pn, any, male, female, rng, F, sec, GROWTH, NEG_POS, POS, NPR, IMMUNO_METHOD, CHEM_METHOD, HAEM_METHOD, adult } };
