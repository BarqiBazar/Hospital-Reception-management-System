/**
 * @module LM/Config/ResultPresets
 *
 * SUGGESTED RESULT OPTIONS, test by test. Many starter tests still ask the technician to TYPE findings that are really a short list
 * (urine microscopy, stool microscopy, semen cells, Gram stain, malaria density, the organism of a culture). This file lists, for
 * named tests and named fields only, medically customary options. Nothing here is applied automatically: the Super Admin runs it from
 * Laboratory Configuration (a dry run first), and it is a one-time helper like "price all tests by field":
 *
 *   - It only turns a field that is still a free-text box with no options into a dropdown (a NEW template version, and a new version of
 *     each affected test). It never changes a field the Administrator has already set up, and never removes anything.
 *   - Every converted dropdown also allows a typed result ("Other"), so no finding can ever be blocked by the list.
 *   - A default is offered only for a finding that is normally absent (e.g. "Nil"); the technician has to confirm every default
 *     that is left unchanged before a result can be submitted.
 *   - A test is processed once (recorded in `lms:cfg:resultoptions`), so later edits by the Administrator are never overwritten.
 *
 * `options` present = convert a text field. Only `defaultValue` = set a default on an existing dropdown (when it has that option).
 * The Administrator can change or delete any of this afterwards in Laboratory Configuration → Tests, without any code change.
 */
const { fieldsOf } = require("./templates");

// 2 = more tests (blood film, KOH, the remaining cultures) and quick values for urine pH / specific gravity. A test processed at version 1 is
// looked at again, but only fields that are STILL a free-text box with no options are converted: nothing the Administrator set up is touched.
const PRESET_VERSION = 2;

const HPF = ["Nil", "0-2 /HPF", "2-4 /HPF", "4-6 /HPF", "6-10 /HPF", "10-20 /HPF", "20-50 /HPF", "Plenty"];
const CS_COUNT = ["No growth", "Scanty growth", "Light growth", "Moderate growth", "Heavy growth", "Profuse growth"];
const CELLS_STOOL = ["Nil", "Occasional", "0-2 /HPF", "2-5 /HPF", "5-10 /HPF", "Plenty"];

const PRESETS = [
  // ---- urine routine examination: the microscopy
  { test: "URINE-RE", fields: {
    RBCS: { options: HPF, allowCustom: true },
    WBCS: { options: HPF, allowCustom: true },
    EPITHELIAL: { options: ["Nil", "Occasional", "Few", "Moderate", "Plenty"], allowCustom: true },
    CRYSTALS: { options: ["Nil", "Calcium oxalate", "Uric acid", "Amorphous urates", "Amorphous phosphates", "Triple phosphate", "Calcium phosphate", "Cystine"], allowCustom: true, defaultValue: "Nil" },
    CASTS: { options: ["Nil", "Hyaline", "Granular", "Waxy", "RBC casts", "WBC casts", "Fatty"], allowCustom: true, defaultValue: "Nil" },
    SG: { quickValues: ["1.000", "1.005", "1.010", "1.015", "1.020", "1.025", "1.030"] },
    PH: { quickValues: ["5.0", "5.5", "6.0", "6.5", "7.0", "7.5", "8.0", "8.5", "9.0"] },
    OTHER: { options: ["Nil", "Bacteria (few)", "Bacteria (moderate)", "Bacteria (plenty)", "Yeast cells", "Trichomonas vaginalis", "Spermatozoa", "Mucus threads"], allowCustom: true, defaultValue: "Nil" },
  } },
  // ---- stool routine examination
  { test: "STOOL-RE", fields: {
    PUS: { options: CELLS_STOOL, allowCustom: true },
    RBCS: { options: CELLS_STOOL, allowCustom: true },
    OVA: { options: ["Not seen", "Ascaris lumbricoides ova", "Hookworm ova", "Trichuris trichiura ova", "Hymenolepis nana ova", "Taenia ova", "Giardia lamblia cysts / trophozoites", "Entamoeba histolytica cysts", "Entamoeba coli cysts", "Strongyloides larvae"], allowCustom: true, defaultValue: "Not seen" },
    OTHER: { options: ["Nil", "Yeast cells", "Fat globules", "Starch granules", "Vegetable cells", "Muscle fibres"], allowCustom: true, defaultValue: "Nil" },
    MUCUS: { defaultValue: "Absent" },
    BLOOD: { defaultValue: "Absent" },
    FOOD: { defaultValue: "Nil" },
  } },
  // ---- semen analysis
  { test: "SEMEN", fields: {
    PUS: { options: CELLS_STOOL, allowCustom: true },
    RBCS: { options: CELLS_STOOL, allowCustom: true },
  } },
  // ---- Gram stain
  { test: "GRAM", fields: {
    CELLS: { options: ["No pus cells seen", "Few pus cells", "Moderate pus cells", "Plenty of pus cells", "Epithelial cells seen"], allowCustom: true },
    ORGANISMS: { options: ["No organisms seen", "Gram-positive cocci in clusters", "Gram-positive cocci in chains", "Gram-positive cocci in pairs", "Gram-negative bacilli", "Gram-negative diplococci", "Gram-positive bacilli", "Yeast cells with pseudohyphae"], allowCustom: true },
  } },
  // ---- malarial parasite smear: semi-quantitative thick-film density
  { test: "MP-SMEAR", fields: {
    DENSITY: { options: ["+ (1-10 parasites per 100 thick-film fields)", "++ (11-100 per 100 fields)", "+++ (1-10 per field)", "++++ (more than 10 per field)"], allowCustom: true },
  } },
  // ---- peripheral blood film: morphology in a few words (the Impression stays a sentence)
  { test: "PBF", fields: {
    RBCMORPH: { options: ["Normocytic normochromic", "Microcytic hypochromic", "Macrocytic", "Dimorphic picture", "Anisocytosis", "Anisopoikilocytosis", "Target cells seen", "Sickle cells seen"], allowCustom: true },
    WBCMORPH: { options: ["Normal morphology", "Neutrophilia", "Lymphocytosis", "Eosinophilia", "Toxic granulation seen", "Atypical lymphocytes seen", "Blast cells seen"], allowCustom: true },
  } },
  // ---- KOH mount
  { test: "KOH", fields: { FINDINGS: { options: ["No fungal elements seen", "Budding yeast cells seen", "Pseudohyphae seen", "Septate hyphae seen"], allowCustom: true } } },
  // ---- cultures: the organism isolated, by specimen
  { test: "URINE-CS", fields: {
    ORGANISM: { options: ["Escherichia coli", "Klebsiella pneumoniae", "Proteus mirabilis", "Pseudomonas aeruginosa", "Enterococcus faecalis", "Staphylococcus aureus", "Staphylococcus saprophyticus", "Candida albicans"], allowCustom: true },
    COUNT: { options: ["Less than 10^3 CFU/mL", "10^3 - 10^4 CFU/mL", "10^4 - 10^5 CFU/mL", "10^5 CFU/mL or more"], allowCustom: true },
  } },
  { test: "CSF-CS", fields: {
    ORGANISM: { options: ["Streptococcus pneumoniae", "Neisseria meningitidis", "Haemophilus influenzae", "Escherichia coli", "Klebsiella pneumoniae", "Staphylococcus aureus", "Cryptococcus neoformans"], allowCustom: true },
    COUNT: { options: CS_COUNT, allowCustom: true },
  } },
  { test: "FLUID-CS", fields: {
    ORGANISM: { options: ["Escherichia coli", "Klebsiella pneumoniae", "Staphylococcus aureus", "Enterococcus species", "Pseudomonas aeruginosa", "Mycobacterium tuberculosis"], allowCustom: true },
    COUNT: { options: CS_COUNT, allowCustom: true },
  } },
  { test: "STOOL-CS", fields: { COUNT: { options: CS_COUNT, allowCustom: true }, ORGANISM: { options: ["Salmonella Typhi", "Salmonella Paratyphi", "Shigella species", "Vibrio cholerae", "Campylobacter species", "Escherichia coli (pathogenic strain)"], allowCustom: true } } },
  { test: "THROAT-CS", fields: { COUNT: { options: CS_COUNT, allowCustom: true }, ORGANISM: { options: ["Streptococcus pyogenes (Group A)", "Staphylococcus aureus", "Streptococcus pneumoniae", "Haemophilus influenzae", "Candida albicans"], allowCustom: true } } },
  { test: "BLOOD-CS", fields: { ORGANISM: { options: ["Staphylococcus aureus", "Coagulase-negative staphylococci", "Salmonella Typhi", "Salmonella Paratyphi", "Escherichia coli", "Klebsiella pneumoniae", "Streptococcus pneumoniae", "Pseudomonas aeruginosa", "Candida species"], allowCustom: true } } },
  { test: "WOUND-CS", fields: { ORGANISM: { options: ["Staphylococcus aureus", "Pseudomonas aeruginosa", "Escherichia coli", "Klebsiella pneumoniae", "Proteus species", "Streptococcus pyogenes", "Enterococcus species"], allowCustom: true } } },
  { test: "SPUTUM-CS", fields: { COUNT: { options: CS_COUNT, allowCustom: true }, ORGANISM: { options: ["Streptococcus pneumoniae", "Haemophilus influenzae", "Klebsiella pneumoniae", "Pseudomonas aeruginosa", "Staphylococcus aureus", "Moraxella catarrhalis"], allowCustom: true } } },
  { test: "HVS-CS", fields: { COUNT: { options: CS_COUNT, allowCustom: true }, ORGANISM: { options: ["Candida albicans", "Gardnerella vaginalis", "Group B Streptococcus", "Escherichia coli", "Staphylococcus aureus", "Neisseria gonorrhoeae"], allowCustom: true } } },
];

const norm = (s) => String(s || "").trim().toLowerCase();

/**
 * Pure planning. `tests` and `templateHeads` are Maps (code -> document); `applied` is { [testCode]: presetVersion } from the marker.
 * Returns { tests: [{ code, name, templateCode, convert:[field codes], items:[{field,label,action}], fieldConfig, expectedVersion }],
 *           templates: [{ code, fields:[codes], head }], skipped:[{ test, field?, reason }] }.
 */
const planResultOptions = ({ tests, templateHeads, applied = {} }) => {
  const out = { tests: [], templates: [], skipped: [] };
  const tplFields = new Map();
  for (const p of PRESETS) {
    const t = tests.get(p.test);
    if (!t) { out.skipped.push({ test: p.test, reason: "This test is not configured in this hospital." }); continue; }
    if ((applied[t.code] || 0) >= PRESET_VERSION) { out.skipped.push({ test: t.code, reason: "Already processed earlier; later changes by the Administrator are kept." }); continue; }
    const tpl = templateHeads.get(t.templateCode);
    if (!tpl) { out.skipped.push({ test: t.code, reason: "The test has no result template." }); continue; }
    if (t.templateVersion !== tpl.version) { out.skipped.push({ test: t.code, reason: `The test uses template version ${t.templateVersion}; the newest is ${tpl.version}. Move the test to the newest version first.` }); continue; }
    const byCode = new Map(fieldsOf(tpl.definition).map((f) => [f.code, f]));
    const fieldConfig = JSON.parse(JSON.stringify(t.fieldConfig || {}));
    const items = []; const convert = [];
    for (const [fc, preset] of Object.entries(p.fields)) {
      const f = byCode.get(fc);
      if (!f) { out.skipped.push({ test: t.code, field: fc, reason: "The template has no such field." }); continue; }
      const cur = fieldConfig[fc] || {};
      if (preset.options) {
        if (f.type === "text" && !(cur.options || []).length) {
          const next = { ...cur }; delete next.maxLength;
          next.options = [...preset.options];
          if (preset.allowCustom) next.allowCustom = true;
          if (preset.defaultValue) next.defaultValue = preset.defaultValue;
          fieldConfig[fc] = next; convert.push(fc);
          items.push({ field: fc, label: cur.label || f.label, action: "dropdown" });
        } else out.skipped.push({ test: t.code, field: fc, reason: "Already set up by the Administrator." });
      } else if (preset.quickValues) {
        if ((f.type === "decimal" || f.type === "numeric" || f.type === "percentage") && !(cur.quickValues || []).length) {
          fieldConfig[fc] = { ...cur, quickValues: [...preset.quickValues] };
          items.push({ field: fc, label: cur.label || f.label, action: "quick values" });
        } else out.skipped.push({ test: t.code, field: fc, reason: "Already set up by the Administrator." });
      } else if (preset.defaultValue) {
        const match = f.type === "dropdown" ? (cur.options || []).find((o) => norm(o) === norm(preset.defaultValue)) : null;
        if (match && !cur.defaultValue) { fieldConfig[fc] = { ...cur, defaultValue: match }; items.push({ field: fc, label: cur.label || f.label, action: "default" }); }
        else out.skipped.push({ test: t.code, field: fc, reason: match ? "A default is already set." : "Not a dropdown with that option." });
      }
    }
    if (convert.length) {
      if (!tplFields.has(tpl.code)) tplFields.set(tpl.code, new Set());
      for (const c of convert) tplFields.get(tpl.code).add(c);
    }
    out.tests.push({ code: t.code, name: t.name, templateCode: t.templateCode, convert, items, fieldConfig, expectedVersion: t.version });
  }
  for (const [code, set] of tplFields) out.templates.push({ code, fields: [...set], head: templateHeads.get(code) });
  return out;
};

module.exports = { PRESETS, PRESET_VERSION, planResultOptions };
