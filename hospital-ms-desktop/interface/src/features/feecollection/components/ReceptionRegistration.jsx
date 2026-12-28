import React, { useState, useEffect, useContext, useRef, useMemo } from "react";
import { useScannerCapture } from "@/hooks/useScannerCapture";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { SelectButton } from "primereact/selectbutton";
import { InputSwitch } from "primereact/inputswitch";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { Dialog } from "primereact/dialog";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";

import { feeCollectionApi } from "../api/feeCollectionApi";
import { useSettings } from "@/hooks/useSettings";
import { useLocation } from "@/features/locations/hooks/useLocation";
import { usePatient } from "@/features/patients/hooks/usePatient";
import { useOpd } from "@/features/opds/hooks/useOpd";
import { useFeeCollection } from "../hooks/useFeeCollection";
import { useDebounce } from "@/hooks/useDebounce";
import { useFillViewport } from "@/hooks/useFillViewport";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { ReceiptModal } from "./ReceiptModal";
import { printTransactionSlip, resolveSlipFormat, pagePrefsOf, pageLayoutOf } from "../printSlip";
import { looksThermalPrinter } from "@/utils/printReceipt";
import { PageSlip } from "./PageSlip";
import { DeskPrinterPicker } from "./DeskPrinterPicker";
import { OutDoorTicket } from "./OutDoorTicket";
import { PatientHistorySheet } from "./PatientHistorySheet";
import { LabTicket } from "./LabTicket";
import { LabTestPicker } from "@/features/lm/components/LabTestPicker";
import { AttributeChargeSummary } from "@/features/lm/components/AttributeChargeSummary";
import { chargeForRow, chargeOfLine, snapshotOf } from "@/features/lm/utils/labCharge";
import { lmApi } from "@/features/lm/api/lmApi";
import { useDoctor } from "@/features/doctors/hooks/useDoctor";
import { REFERRAL_TYPES, EMPTY_REFERRAL, referralMissing, buildReferralPayload, previewReferral } from "@/features/lm/utils/referredBy";
import { rowsOrFallback } from "@/features/lm/utils/registrationCatalogue";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { PatientRecordPanel } from "./PatientRecordPanel";
import { patientApi } from "@/features/patients/api/patientApi";
import { newRequestId } from "@/utils/idempotency";
import { CollectBalanceDialog } from "./CollectBalanceDialog";
import { attachReportLink } from "@/utils/reportLink";
import { outstandingOf } from "@/utils/balance";
import {
  normalizePatientTypes, ruleFor, ruleForItem, opdRuleFor, priceLine, priceItems, settle,
  describeRule, methodLabel, cardFieldLabel, resolvePatientTypeName,
  TENDER_METHODS, isTenderMethod, SERVICE_KEYS, isCardPays,
} from "@/features/settings/utils/patientBilling";

const SEX_OPTIONS = [{ label: "Male", value: "male" }, { label: "Female", value: "female" }, { label: "Other", value: "other" }];
// Who is receiving the service on this card. "Self" = the employee/card holder themselves; anything
// else = a relative using the holder's entitlement — the distinction reports and audits need.
const RELATION_OPTIONS = ["Self", "Father", "Mother", "Husband", "Wife", "Son", "Daughter", "Brother", "Sister", "Other"]
  .map((v) => ({ label: v, value: v }));
const AGE_MODES = [{ label: "Age", value: "age" }, { label: "D.O.B", value: "dob" }];
const LEVELS = ["P1", "P2", "P3", "P4", "P5"].map((v) => ({ label: v, value: v }));
const ARRIVAL_MODES = ["Walk-in", "Ambulance", "Referred", "Police"].map((v) => ({ label: v, value: v }));
const DISTRICTS = ["Bagh", "Muzaffarabad", "Poonch (Rawalakot)", "Sudhanoti (Pallandri)", "Haveli (Forward Kahuta)", "Hattian Bala", "Neelum", "Kotli", "Mirpur", "Bhimber"];
const FORMAT_LABEL = { thermal: "Thermal roll", a5: "A5 page", a4: "A4 page" };
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

// PK mobile: 11 digits starting 03, shown as 03XX-XXXXXXX.
const formatPkPhone = (raw) => {
  const d = (raw || "").replace(/\D/g, "").slice(0, 11);
  return d.length > 4 ? `${d.slice(0, 4)}-${d.slice(4)}` : d;
};
const isValidPkPhone = (p) => /^03\d{2}-?\d{7}$/.test((p || "").trim());

const emptyForm = {
  name: "", father: "", cnic: "", gender: "", age: null, dob: null, phone: "", email: "", district: "Bagh",
  // Tehsil/Union Council the patient is linked with (optional — System Config -> Hospital Identity).
  tehsilId: null, tehsil: "", ucId: null, unionCouncil: "", village: "",
  patientType: "", cardNumber: "", cardHolderName: "", cardHolderRelation: "",
  // Government-employee card extras: which department employs the card holder, and their designation.
  employerDepartment: "", employeeDesignation: "",
  // What the desk found on the card today: "" (not answered yet) | "active" | "inactive".
  cardStatus: "",
  specialtyName: "", doctorName: "", level: "", tests: [], attrs: {},   // attrs: { [test name]: [attribute id] } for tests priced by attribute
  // Laboratory: money received now. null = the full amount; a number = a part payment (0 = pay later); "" = box cleared.
  amountPaid: null,
  // Laboratory "Referred By": walk-in / self until the desk says otherwise (see features/lm/utils/referredBy).
  ...EMPTY_REFERRAL,
  // How the patient hands over their share, and the slip/transfer reference for a non-cash one.
  tender: "cash", paymentRef: "",
  // Emergency extras (arrival time is the token's save time — no manual picker)
  unknown: false, arrivalMode: "", broughtName: "", broughtRelation: "",
  mlc: false, mlcStation: "", mlcRef: "",
};

const ageFromDob = (dob) => {
  if (!dob) return null;
  const d = new Date(dob), now = new Date();
  let a = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a -= 1;
  return a >= 0 && a < 200 ? a : null;
};

// Per-desk config (paper-slip model). deskType comes from the logged-in receptionist's OPD Desk.
const DESKS = {
  general: { code: "general", title: "General OPD", opdName: "General OPD" },
  emergency: { code: "emergency", title: "Emergency OPD", opdName: "Emergency OPD" },
  specialist: { code: "specialist", title: "Specialist OPD", opdName: "Specialist OPD" },
  laboratory: { code: "laboratory", title: "Laboratory", opdName: "Laboratory" },
};

/**
 * Reception — Patient Registration, adapted to the receptionist's desk:
 *  • General   — fixed OPD fee → Out-Door Patient Ticket
 *  • Specialist— pick specialty (fee auto) + type doctor name → Out-Door Patient Ticket
 *  • Emergency — free, triage level P1–P5 → Patient History Sheet
 */
export const ReceptionRegistration = ({ deskType = "general" }) => {
  const desk = DESKS[deskType] || DESKS.general;
  const isEmergency = deskType === "emergency";
  const isSpecialist = deskType === "specialist";
  const isLaboratory = deskType === "laboratory";
  // Specialist & Laboratory normally work on patients ALREADY registered at the General OPD: select by
  // ID/search. But a patient can arrive straight here (an outside referral for a test, say), so the
  // desk can switch into full registration instead of sending them away to another queue.
  const isReferralDesk = isSpecialist || isLaboratory;
  const [registerNew, setRegisterNew] = useState(false);
  const searchOnly = isReferralDesk && !registerNew;

  // Which billed service this desk sells — it selects the patient category's billing rule.
  // (Emergency is free by hospital rule, so it has none.)
  const deskService = isEmergency ? null : isSpecialist ? "specialist" : isLaboratory ? "laboratory" : "general";

  const { settings } = useSettings();
  const { getChildren: getLocationChildren } = useLocation();
  const opdFee = Number(settings?.opdFee ?? 0);
  // The desk must NEVER be without patient categories: if the hospital's configured list has not
  // arrived yet (cold start, settings still loading), fall back to the standard set. The server
  // prices every visit from ITS OWN settings, so a fallback tile can never charge a wrong amount.
  const patientTypes = useMemo(() => {
    const configured = normalizePatientTypes(settings?.patientTypes);
    if (configured.length) return configured;
    return normalizePatientTypes([
      { name: "Civil", requiresCard: false },
      { name: "Government Employee", requiresCard: true, cardLabel: "Service Card No." },
      { name: "Health Card", requiresCard: true, cardLabel: "Health Card No." },
    ]);
  }, [settings?.patientTypes]);
  const specialtyTypes = settings?.specialtyTypes || [];
  const labTests = settings?.labTests || [];
  // Private hospitals charge a consultation fee (+ one-time registration fee for new patients).
  const isPrivate = settings?.hospitalType === "private";
  const consultationFee = Number(settings?.consultationFee ?? 0);
  const registrationFee = Number(settings?.registrationFee ?? 0);

  const { createPatient, updatePatient, getAllPatients, isLoading: patientBusy } = usePatient();
  const { getAllOpds } = useOpd();
  const { collectFee, markReceived, isLoading: feeBusy } = useFeeCollection();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [opds, setOpds] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [ageMode, setAgeMode] = useState("age");
  const [existing, setExisting] = useState(null);
  const [scanCode, setScanCode] = useState("");   // USB QR-scanner buffer (holds the scanned patient ID)
  const [scanning, setScanning] = useState(false); // looking up a scanned patient (drives the spinner)
  const [history, setHistory] = useState(null);   // loaded patient's past visits (null = nobody loaded)
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showRecord, setShowRecord] = useState(false); // the patient-record dialog
  const [collecting, setCollecting] = useState(null);  // { transaction } while the collect-balance window is open
  const [search, setSearch] = useState("");
  const debounced = useDebounce(search, 400);
  const [results, setResults] = useState([]);
  // Specialist/Laboratory's patient list (below): closed by default, open only while the search box
  // is actually in use — it used to render permanently open on every visit to the desk.
  const [searchFocused, setSearchFocused] = useState(false);
  const [saved, setSaved] = useState(null);
  // The last visit actually written — kept only so a jammed or torn slip can be reprinted.
  const [lastSlip, setLastSlip] = useState(null);
  const [showLast, setShowLast] = useState(false);
  // Specialist / Laboratory pick their service in a dialog rather than down the page.
  const [servicesOpen, setServicesOpen] = useState(false);
  // Correcting a looked-up patient's own details, on the desks that do not register them.
  const [editOpen, setEditOpen] = useState(false);
  const [doneBusy, setDoneBusy] = useState(false);
  const [phoneMatches, setPhoneMatches] = useState(null); // patients found on the same phone (dialog)
  const [showPreview, setShowPreview] = useState(true);    // slip receipt shown by default
  // The desk's CONFIGURED slip format (central policy, from Hospital Setup -> Printing). Drives both
  // the live preview and the print — no override control on this screen.
  const [deskFormat, setDeskFormat] = useState("thermal");
  // The A5/A4 preview scales to whatever room this box actually has (both width AND height), so the
  // whole page is always visible without scrolling — scrolling it made the page look like it was
  // sliding away under the header bar above. Measured live (ResizeObserver): the box's real height
  // changes with the window, the patient type (taller/shorter "Amount to collect"), etc.
  const previewBoxRef = useRef(null);
  const [previewBoxSize, setPreviewBoxSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = previewBoxRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setPreviewBoxSize({ w: width, h: height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [showPreview, deskFormat]);
  const [catalogueRows, setCatalogueRows] = useState(null);   // laboratory catalogue (group / subgroup / code), null until loaded
  const [catalogueTick, setCatalogueTick] = useState(0);        // bumped when the shared laboratory configuration changes (here or on another computer)
  useLiveRefresh("lm-config", () => setCatalogueTick((t) => t + 1));
  const [testSearch, setTestSearch] = useState("");
  // The hospital's own doctors, for "Referred By -> Internal Hospital". Only the Laboratory desk needs them.
  const { getAllDoctors } = useDoctor();
  const [refDoctors, setRefDoctors] = useState([]);
  useEffect(() => {
    if (!isLaboratory) return undefined;
    let alive = true;
    getAllDoctors(0, 500, "name", 1, "").then((d) => { if (alive) setRefDoctors((d?.doctors || []).filter((x) => x.status !== "inactive")); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLaboratory]);
  // The laboratory catalogue (groups, subgroups, codes, active state) is read live from Laboratory Configuration; reloaded whenever the
  // Hospital Setup test list changes. If it cannot be loaded the picker falls back to the flat Hospital Setup list.
  useEffect(() => {
    if (!isLaboratory) return undefined;
    let alive = true;
    lmApi.registrationCatalogue().then((c) => { if (alive) setCatalogueRows(c.tests || []); }).catch(() => { if (alive) setCatalogueRows(null); });
    return () => { alive = false; };
  }, [isLaboratory, settings?.labTests, catalogueTick]);        // search within the lab-tests box
  const [specSearch, setSpecSearch] = useState("");        // search within the specialty box
  const nameRef = useRef(null);
  const formRef = useRef(null);
  const submitRef = useRef(null);
  // One registration = ONE submission. The button's disabled/loading props are React state and lag a
  // render behind the click, so a double-click (or Enter + click) could fire two POSTs before the
  // first spinner even appears. This ref locks synchronously — a second entry returns before any
  // network call. Every submit entry point (button, phone-match dialog) goes through withSubmitLock.
  const submitLockRef = useRef(false);
  // Idempotency key for the CURRENT submission — reused across retries of the same visit, rotated
  // after a confirmed save (or a cleared desk). The server records at most one fee per key.
  const requestIdRef = useRef(newRequestId());
  const withSubmitLock = async (fn) => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    try { await fn(); } finally { submitLockRef.current = false; }
  };
  // The saved slip, rendered offscreen purely so the HTML fallback has something to print.
  const printRef = useRef(null);
  const scanRef = useRef(null);
  const screenRef = useRef(null);
  // The desk fills the viewport: everything lays out inside this height, so registering a patient
  // never means scrolling the page.
  // gap covers the Layout's own bottom padding (pb-8), so the page itself never gains a scrollbar.
  const screenHeight = useFillViewport(screenRef, { gap: 40 });
  const focusName = () => setTimeout(() => nameRef.current?.focus?.(), 50);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  // Tehsil/Union Council this hospital registers patients from (System Config -> Hospital Identity ->
  // Tehsils & Union Councils). Both optional; the dropdown(s) are hidden entirely until configured.
  const serviceDistrictId = settings?.tehsilDistrictId || "";
  const isTehsilHq = settings?.facilityLevel === "tehsil";
  const [serviceTehsils, setServiceTehsils] = useState([]); // [{ _id, name }]
  const [serviceUcs, setServiceUcs] = useState({}); // { [tehsilId]: [{ _id, name }] }

  useEffect(() => {
    if (!serviceDistrictId) { setServiceTehsils([]); setServiceUcs({}); return; }
    (async () => {
      const ts = await getLocationChildren("tehsil", serviceDistrictId);
      setServiceTehsils(ts);
      // Tehsil Headquarters: one flat Union Council dropdown merged across every Tehsil, so preload all.
      if (isTehsilHq) {
        const entries = await Promise.all(ts.map(async (t) => [t._id, await getLocationChildren("uc", t._id)]));
        setServiceUcs(Object.fromEntries(entries));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceDistrictId, isTehsilHq]);

  // District level: fetch a Tehsil's Union Councils only once it is actually picked.
  useEffect(() => {
    if (isTehsilHq || !form.tehsilId || serviceUcs[form.tehsilId]) return;
    (async () => {
      const ucs = await getLocationChildren("uc", form.tehsilId);
      setServiceUcs((p) => ({ ...p, [form.tehsilId]: ucs }));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.tehsilId, isTehsilHq]);

  const pickTehsil = (tehsilId) => {
    const tehsil = serviceTehsils.find((t) => t._id === tehsilId)?.name || "";
    set({ tehsilId: tehsilId || null, tehsil, ucId: null, unionCouncil: "" });
  };
  const pickUc = (ucId, tehsilIdOverride) => {
    const tId = tehsilIdOverride !== undefined ? tehsilIdOverride : form.tehsilId;
    const uc = (serviceUcs[tId] || []).find((u) => u._id === ucId);
    set(tehsilIdOverride !== undefined
      ? { tehsilId: tId, tehsil: serviceTehsils.find((t) => t._id === tId)?.name || "", ucId: ucId || null, unionCouncil: uc?.name || "" }
      : { ucId: ucId || null, unionCouncil: uc?.name || "" });
  };

  useEffect(() => { focusName(); }, []); // start typing the patient name immediately

  useEffect(() => {
    let alive = true;
    (async () => {
      const f = await resolveSlipFormat(settings, desk.code);
      if (alive) setDeskFormat(f);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.printPolicy, desk.code]);

  // F2 still jumps to the scan box — it is the way to type a code by hand, or to check what was read.
  useEffect(() => {
    const onKey = (e) => { if (e.key === "F2") { e.preventDefault(); scanRef.current?.focus?.(); scanRef.current?.select?.(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Keyboard flow: pressing Enter in a typed field jumps to the next field; after the last it lands on
  // the action button. Dropdowns / date pickers / selectors keep their own keys.
  const focusOrder = () => {
    const root = formRef.current;
    if (!root) return [];
    // `[data-navgroup]` covers the hand-rolled option lists (patient type); like a SelectButton, the
    // whole group is ONE stop in the Enter/↓ flow rather than one stop per option.
    const nodes = [...root.querySelectorAll("input:not([type=hidden]):not([disabled]), .p-dropdown:not(.p-disabled), .p-selectbutton .p-button:not(.p-disabled), [data-navgroup] button:not([disabled])")].filter((el) => el.offsetParent !== null);
    const out = []; const seen = new Set();
    for (const el of nodes) {
      const group = el.closest(".p-selectbutton, [data-navgroup]");
      if (group) {
        if (seen.has(group)) continue;
        seen.add(group);
        // Land on the option that is ALREADY chosen, not on the first one. Enter both activates the
        // focused button and advances, so arriving on option 1 would quietly overwrite the category
        // that came from the patient's own record.
        const chosen = group.querySelector('[aria-checked="true"]');
        out.push(chosen && chosen.offsetParent !== null ? chosen : el);
        continue;
      }
      out.push(el);
    }
    return out;
  };
  const move = (dir) => {
    const items = focusOrder();
    const a = document.activeElement;
    let idx = items.indexOf(a);
    if (idx === -1) {
      const c = a?.closest?.(".p-selectbutton, .p-dropdown, [data-navgroup]");
      if (c) idx = items.findIndex((x) => x === c || c.contains(x) || x.closest?.(".p-selectbutton, .p-dropdown, [data-navgroup]") === c);
    }
    if (idx === -1) return false;
    const n = idx + dir;
    if (n >= 0 && n < items.length) { items[n].focus(); return true; }
    if (dir > 0) { submitRef.current?.focus?.(); return true; } // past the last field → the action button
    return false;
  };
  // Enter / ↓ = next field, ↑ = previous. Works from any field (text, selector, dropdown). While a
  // dropdown or date panel is open, keys are left to it (↑↓ move options, Enter selects).
  const handleKey = (e) => {
    if (document.querySelector(".p-dropdown-panel, .p-datepicker-panel, .p-multiselect-panel")) return;
    const inDropdown = !!e.target.closest?.(".p-dropdown, .p-calendar");
    if (e.key === "ArrowDown") { if (move(1)) e.preventDefault(); }
    else if (e.key === "ArrowUp") { if (move(-1)) e.preventDefault(); }
    else if (e.key === "Enter") { if (inDropdown) return; if (move(1)) e.preventDefault(); } // Enter opens a dropdown; else advances
  };

  useEffect(() => { (async () => { const o = await getAllOpds(0, 50, "name", 1, ""); setOpds((o?.opds || []).filter((x) => x.status !== "inactive")); })(); /* eslint-disable-next-line */ }, []);
  useEffect(() => { (async () => { const r = await getAllPatients(0, 50, "patient_id", -1, debounced || ""); setResults(r?.patients || []); })(); /* eslint-disable-next-line */ }, [debounced]);
  // A returning patient keeps the category from their record (set in pickExisting) — it is only
  // defaulted to "Civil" when nobody has one yet: a new registration, or an old record saved before
  // categories existed.
  useEffect(() => {
    if (!form.patientType && patientTypes.length) {
      const def = patientTypes.find((t) => /civil/i.test(t.name)) || patientTypes[0];
      if (def) set({ patientType: def.name });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientTypes, form.patientType]);
  // Unknown / unidentified emergency patient — fills the name so the ticket can still print.
  const toggleUnknown = (on) => {
    if (on) set({ unknown: true, name: form.name.trim() || "Unknown / Unidentified" });
    else set({ unknown: false, name: form.name === "Unknown / Unidentified" ? "" : form.name });
  };

  const generalOpd = opds.find((o) => o.kind === "general") || opds[0];
  const emergencyOpd = opds.find((o) => o.kind === "emergency") || generalOpd;
  const specialistOpd = opds.find((o) => /special/i.test(o.name)) || opds.find((o) => o.kind === "other") || generalOpd;
  const labOpd = opds.find((o) => /lab/i.test(o.name)) || opds.find((o) => o.kind === "laboratory") || generalOpd;
  const deskOpd = isEmergency ? emergencyOpd : isSpecialist ? specialistOpd : isLaboratory ? labOpd : generalOpd;

  const selectedType = patientTypes.find((t) => t.name === form.patientType);
  const needsCard = !!selectedType?.requiresCard;
  // A category any part of whose bill can land on a card scheme. Those are the visits where "is the
  // card active?" changes who pays, so the desk must answer it before it can take the money.
  const billsProgramme = (type) => !!type && SERVICE_KEYS.some((k) => isCardPays(ruleFor(type, k).method));
  const needsCardStatus = !isEmergency && needsCard && billsProgramme(selectedType);
  const selectedSpecialty = specialtyTypes.find((x) => x.name === form.specialtyName);
  // Laboratory: the selected tests (with prices) and their sum.
  // Keep the catalogue entry's id on each picked test: it is what matches a special price, and it
  // survives the test being renamed later.
  // A test priced by attribute is billed from the ticked attributes only (the server prices them again from the laboratory configuration).
  const pickerRows = rowsOrFallback(catalogueRows, labTests);
  const selectedTests = labTests
    .filter((t) => (form.tests || []).includes(t.name))
    .map((t) => {
      const row = pickerRows.find((r) => r.name === t.name);
      if (row && row.pricing === "attributes") {
        // Final price of THIS test = the ticked attributes, or the Administrator's minimum for the test if that is higher (the server re-prices).
        const charge = chargeForRow(row, (form.attrs || {})[t.name] || []);
        return { id: t.id, name: t.name, price: charge.finalPrice, attributeIds: charge.chosen.map((a) => a.id), attributes: charge.chosen, pricing: snapshotOf(charge) };
      }
      return { id: t.id, name: t.name, price: Number(t.price) || 0 };
    });
  const testsTotal = selectedTests.reduce((s, t) => s + t.price, 0);
  // Has this desk been told WHAT it is selling? Nothing can be priced or printed until it has.
  // Declared AFTER selectedTests on purpose: reading it above its own declaration is a temporal-dead-zone
  // crash, and it only fires on the Laboratory desk, which is the one place the value is not constant.
  const hasServiceChoice = isSpecialist ? !!form.specialtyName : isLaboratory ? selectedTests.length > 0 : true;
  const labFiltered = labTests.filter((t) => !testSearch.trim() || (t.name || "").toLowerCase().includes(testSearch.trim().toLowerCase()));
  const toggleTest = (name) => {
    const has = (form.tests || []).includes(name);
    const { [name]: _dropped, ...restAttrs } = form.attrs || {};
    set({ tests: has ? form.tests.filter((x) => x !== name) : [...(form.tests || []), name], attrs: has ? restAttrs : (form.attrs || {}) });
  };
  // Tick / untick the fields (attributes) of a test: the test is part of the order while at least one of its fields is ticked. The picker
  // ticks ALL of them when the test is picked (allAttributeIds), so by default the whole test is billed and fields are unticked as needed.
  const setAttrs = (name, ids) => {
    const has = (form.tests || []).includes(name);
    const tests = ids.length ? (has ? form.tests : [...(form.tests || []), name]) : (form.tests || []).filter((x) => x !== name);
    set({ tests, attrs: { ...(form.attrs || {}), [name]: ids } });
  };
  const specFiltered = specialtyTypes.filter((x) => !specSearch.trim() || (x.name || "").toLowerCase().includes(specSearch.trim().toLowerCase()));
  // Add the one-time registration fee only for a NEW patient at a private hospital.
  const regFee = isPrivate && !existing ? registrationFee : 0;
  const generalBase = isPrivate ? consultationFee : opdFee;
  // The list price of what this desk is selling, BEFORE the patient's category is applied.
  const baseAmount = isEmergency ? 0
    : isSpecialist ? Number(selectedSpecialty?.fee || 0)
      : isLaboratory ? testsTotal
        : (generalBase + regFee);
  // The category's rule for THIS desk (Civil pays in full, Health Card / Government Employee is program-paid, …).
  // Specialist & Laboratory price ITEM BY ITEM: an exempt category can still be charged for a single
  // specialty or test the Super Admin marked as an exception.
  // General OPD answers to the hospital rule (everyone pays the OPD fee), not to the category — the
  // desk must preview exactly what the server will price, or the slip contradicts the screen.
  const ruleAtDesk = (type) => (deskService === "general" ? opdRuleFor(settings, type) : deskService ? ruleFor(type, deskService) : null);
  const serviceRule = ruleAtDesk(selectedType);
  const billingRule = isSpecialist ? ruleForItem(selectedType, "specialist", selectedSpecialty || form.specialtyName) : serviceRule;
  // A card only pays if the scheme will honour it. An inactive card is not a refusal to treat: the
  // patient pays today and the hospital recovers it for them, so the amount moves from the programme
  // column into cash — exactly as the server will price it.
  const cardStatus = form.cardStatus || "unknown";
  // Every desk prices into the same line shape, so one settlement covers all of them. Laboratory is
  // priced test by test — an exempt category can still owe for a single excepted test.
  const testLines = isLaboratory ? priceItems(selectedType, "laboratory", selectedTests, cardStatus) : [];
  const lines = isEmergency ? []
    : isLaboratory ? testLines
      : [{ name: desk.opdName, ...priceLine(baseAmount, billingRule, cardStatus) }];
  // programme = what a card scheme is billed · collected = cash actually taken at this desk.
  const { programme, collected, recovery, total: fee, method: paymentMethod, status: paymentStatus } = settle(lines, form.tender);
  // What the category took off the list price — kept on the transaction for reporting.
  const feeDiscount = Math.max(0, baseAmount - fee);
  const isProgramPaid = programme > 0;
  // ---- Laboratory balance billing: the desk may receive less than the patient's share and collect the rest later.
  // Not for an inactive card (that money is refunded to the patient from the claim, so it must have been paid).
  // The administrator can switch Pay later off (Receipt text screen): then there is no part payment, the full amount is received.
  const mayDefer = isLaboratory && collected > 0 && !(recovery > 0) && settings?.allowPayLater !== false;
  const receivedNow = mayDefer && typeof form.amountPaid === "number" ? Math.min(form.amountPaid, collected) : collected;
  const partPayment = mayDefer && receivedNow < collected;
  const dueAfter = partPayment ? Math.round((collected - receivedNow) * 100) / 100 : 0;
  // A different bill starts again at "paid in full": an amount typed for other tests must never carry over.
  useEffect(() => { setForm((f) => (f.amountPaid === null ? f : { ...f, amountPaid: null })); }, [collected]);
  // True when the selected tender came from this patient's own record rather than the default.
  const tenderFromRecord = !!existing && isTenderMethod(existing.lastPaymentMethod) && existing.lastPaymentMethod === form.tender;
  // Lab bills can be mixed — some tests scheme-billed or waived, others charged by an exception.
  const chargedLines = testLines.filter((l) => l.collected > 0);
  const exemptLines = testLines.filter((l) => l.collected === 0);
  const shownAge = ageMode === "dob" ? ageFromDob(form.dob) : form.age;

  const phoneOk = !form.phone.trim() || isValidPkPhone(form.phone);
  const emailOk = !(form.email || "").trim() || /^[^\s@<>()[\],;:"\\]+@[^\s@<>()[\],;:"\\]+\.[A-Za-z]{2,}$/.test(form.email.trim());
  // What's still missing to submit — also drives the hint under the button so a disabled button is
  // never a mystery. Emergency is FREE and often for an unidentified patient, so it needs only a name
  // (or the Unknown toggle) + a triage level — NOT a patient type or card.
  const missing = [];
  if (searchOnly) {
    if (!existing) missing.push("select the patient");
    // Specialist & Laboratory bill by category too, so the type (and its card #) is required here as
    // well — it arrives pre-filled from the patient's record and can be corrected on the spot.
    else {
      if (!selectedType) missing.push("patient type");
      if (needsCard && !form.cardNumber.trim()) missing.push(`${cardFieldLabel(selectedType)}`);
    }
  } else {
    if (!form.name.trim()) missing.push("patient name");
    // Patient type is recorded on EVERY desk, Emergency included — the register and reports need it.
    // The one exception: an unknown/unidentified emergency patient, who can't be asked anything.
    if (!selectedType && !(isEmergency && form.unknown)) missing.push("patient type");
    if (!isEmergency && needsCard && !form.cardNumber.trim()) missing.push(`${cardFieldLabel(selectedType)}`);
  }
  // Never guessed: whether the card is active decides whether this patient hands over money today.
  if (needsCardStatus && !form.cardStatus) missing.push("whether the card is active");
  if (isSpecialist && !form.specialtyName) missing.push("a specialty");
  if (isLaboratory && selectedTests.length === 0) missing.push("at least one test");
  if (isLaboratory) missing.push(...referralMissing(form));
  if (isLaboratory && selectedTests.some((t) => pickerRows.find((r) => r.name === t.name)?.pricing === "attributes" && !(t.attributeIds || []).length)) missing.push("at least one field for each test billed by field");
  if (isEmergency && !form.level) missing.push("triage level");
  if (!phoneOk) missing.push("a valid phone (or clear it)");
  if (!emailOk) missing.push("a valid email (or clear it)");
  if (mayDefer && form.amountPaid === "") missing.push("the amount received now (0 if nothing)");
  const canSubmit = !patientBusy && !feeBusy && missing.length === 0;
  // Tells the user exactly what's blocking submission when the button is disabled.
  const missingHint = (!canSubmit && !patientBusy && !feeBusy && missing.length) ? (
    <div className="text-xs mt-2 flex items-start gap-1.5" style={{ color: "#b45309" }}>
      <i className="pi pi-info-circle" style={{ marginTop: 2 }} />
      <span>To register, add: {missing.join(", ")}.</span>
    </div>
  ) : null;

  // Pull a returning patient's past visits (once per selection) for the side Patient Record panel.
  const loadHistory = async (p) => {
    if (!p?.patient_id) { setHistory(null); return; }
    setHistoryLoading(true);
    try { const r = await feeCollectionApi.getByPatient(p.patient_id); setHistory(r?.transactions || []); }
    catch { setHistory([]); }
    finally { setHistoryLoading(false); }
  };

  const pickExisting = (p) => {
    if (!p) { setExisting(null); setForm((f) => ({ ...emptyForm, specialtyName: f.specialtyName, doctorName: f.doctorName, level: f.level })); setAgeMode("age"); setHistory(null); setShowRecord(false); return; }
    setExisting(p);
    setForm((f) => ({
      ...f,
      ...EMPTY_REFERRAL,   // a referral belongs to ONE visit: a newly picked patient starts as walk-in / self
      name: p.name || "", father: p.fatherHusbandName || "", cnic: p.cnic || "", gender: p.gender || "",
      age: p.age ?? null, dob: p.dob ? new Date(p.dob) : null, phone: p.phone || "", email: p.email || "",
      district: p.location?.district || "",
      tehsilId: p.location?.tehsilId || null, tehsil: p.location?.tehsil || "",
      ucId: p.location?.ucId || null, unionCouncil: p.location?.unionCouncil || "",
      village: p.location?.village || "",
      // Auto-select the category the patient was last registered under — but only if it is still a
      // configured one (a retired category, e.g. the old "Free", falls back to the default; the retired
      // "Service Card" resolves to "Government Employee", which now carries the service card).
      patientType: resolvePatientTypeName(patientTypes, p.patientType),
      cardNumber: p.cardNumber || "",
      cardHolderName: p.cardHolderName || "", cardHolderRelation: p.cardHolderRelation || "",
      employerDepartment: p.employerDepartment || "", employeeDesignation: p.employeeDesignation || "",
      amountPaid: null,
      // The last answer, offered again — the desk still confirms it against the card in their hand.
      cardStatus: p.cardStatus === "active" || p.cardStatus === "inactive" ? p.cardStatus : "",
      // Open on how this patient last paid — a regular card payer should not have to pick it again.
      tender: isTenderMethod(p.lastPaymentMethod) ? p.lastPaymentMethod : "cash",
      paymentRef: p.lastPaymentRef || "",
    }));
    setAgeMode(p.dob ? "dob" : "age");
    // The only thing left to decide at a Specialist / Laboratory desk is WHAT the patient is here for,
    // so ask it straight away instead of leaving the desk to find the control.
    if ((isSpecialist || isLaboratory) && !(isSpecialist ? form.specialtyName : (form.tests || []).length)) setServicesOpen(true);
    loadHistory(p); // the concise side box + the "Show record" dialog read from this
  };

  // USB QR/barcode scanner types the patient ID (e.g. P-000123) then Enter. Resolve them in ONE indexed
  // hit (by-ref) and load them like a manual pick; a spinner shows the lookup is running.
  const scanPatient = async (raw) => {
    const code = `${raw || ""}`.trim().replace(/\s+/g, "").toUpperCase();
    if (!code) return;
    // A lab slip may carry the patient's report link instead of the patient ID. It is for the patient's phone, not this desk.
    if (/^HTTPS?:\/\/\S+\/R\//.test(code)) {
      setScanCode("");
      showGlobalToast({ severity: "info", summary: "That is the report QR", detail: "It is for the patient's phone. Find the patient by name or patient ID.", life: 4500 });
      return;
    }
    setScanning(true);
    try {
      // Fast path: exact lookup by the printed ID.
      let hit = null;
      try { hit = await patientApi.getByRef(code); } catch { hit = null; }
      // Fallback: fuzzy search (partial code / older ticket).
      if (!hit?._id) {
        const r = await getAllPatients(0, 10, "patient_id", -1, code);
        const list = r?.patients || [];
        hit = list.find((p) => `${p.patient_id || ""}`.toUpperCase() === code) || (list.length === 1 ? list[0] : null);
      }
      setScanCode("");
      if (hit?._id) {
        pickExisting(hit);
        showGlobalToast({ severity: "success", summary: "Patient loaded", detail: `${hit.name} · ${hit.patient_id}`, life: 2000 });
      } else {
        setSearch(code); // let staff verify / pick manually
        showGlobalToast({ severity: "warn", summary: "Not found", detail: `No patient matches “${code}”.`, life: 3500 });
      }
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Lookup failed", detail: e?.response?.data?.message || "Could not look up the patient.", life: 3500 });
    } finally {
      setScanning(false);
      setTimeout(() => scanRef.current?.focus?.(), 30); // keep focus ready for the next scan
    }
  };

  /**
   * Scanning needs no aiming at all: point the scanner and pull the trigger, wherever the cursor
   * happens to be. The hook tells a scanner from a person by the SPEED of the keystrokes, so a code
   * read halfway through typing a patient's name is still picked up — and the name is left intact.
   * (Declared here, after scanPatient: it is a `const`, so referencing it above would be a TDZ error.)
   */
  useScannerCapture(scanPatient, { skipWhenFocused: () => scanRef.current });

  const buildCategory = () => ({
    id: null, code: desk.code, billingType: isLaboratory ? "tests" : "flat",
    name: isSpecialist ? (form.specialtyName || "Specialist OPD") : desk.opdName,
  });

  const buildPatientPayload = () => {
    const age = ageMode === "dob" && form.dob ? ageFromDob(form.dob) : form.age;
    const dob = form.dob ? new Date(form.dob).toISOString().slice(0, 10) : "";
    return {
      patientName: form.name.trim(), patientPhone: form.phone.trim(), email: (form.email || "").trim(), fatherHusbandName: form.father.trim(),
      cnic: form.cnic.trim(),
      gender: form.gender, age, dob,
      location: (form.district || form.tehsilId)
        ? { district: form.district, tehsilId: form.tehsilId || null, tehsil: form.tehsil || "", ucId: form.ucId || null, unionCouncil: form.unionCouncil || "", village: form.village.trim() }
        : (existing?.location || null),
      patientType: form.patientType, cardNumber: needsCard ? form.cardNumber.trim() : "",
      cardHolderName: needsCard ? form.cardHolderName.trim() : "",
      cardHolderRelation: needsCard ? form.cardHolderRelation.trim() : "",
      employerDepartment: needsCard ? form.employerDepartment.trim() : "",
      employeeDesignation: needsCard ? form.employeeDesignation.trim() : "",
      // Only written when the desk actually looked at a card — otherwise the record keeps its answer.
      ...(needsCardStatus && form.cardStatus ? { cardStatus: form.cardStatus } : {}),
      // Remembered so the next visit opens on how they actually pay, instead of asking again.
      ...(collected > 0 ? { lastPaymentMethod: form.tender, lastPaymentRef: form.paymentRef.trim() } : {}),
    };
  };
  const collectFor = async (patientId) => {
    const r = await collectFee({
      patient_id: patientId,
      // Duplicate-charge protection: the server records at most ONE fee per key (see utils/idempotency).
      clientRequestId: requestIdRef.current,
      category: buildCategory(),
      opd: deskOpd ? { id: deskOpd._id, name: deskOpd.name } : null,
      doctor: isSpecialist && form.doctorName.trim() ? { name: form.doctorName.trim() } : null,
      // Laboratory only: who referred the patient. The server re-checks it (an internal doctor must be on this hospital's list).
      ...(isLaboratory ? { referredBy: buildReferralPayload(form) } : {}),
      fee: {
        base: isLaboratory ? 0 : baseAmount,
        tests: isLaboratory ? selectedTests : [],
        discount: feeDiscount,
        total: fee,
      },
      // The tender is the desk's to choose; the server still decides every amount.
      paymentMethod: collected > 0 ? form.tender : paymentMethod,
      paymentRef: collected > 0 && form.tender !== "cash" ? form.paymentRef.trim() : "",
      paymentStatus,
      // Only sent for a part payment; without it the server records the visit as paid in full, as before.
      ...(partPayment ? { amountPaid: receivedNow } : {}),
      // Carry the card whenever the scheme is billed OR the patient fronted the money for an inactive
      // one: both raise a claim, and the second one owes the patient a refund when it is paid.
      healthCard: (isProgramPaid || recovery > 0) && form.cardNumber.trim()
        ? {
          number: form.cardNumber.trim(),
          beneficiary: form.cardHolderName.trim() || form.name.trim(),
          status: form.cardStatus || undefined,
        }
        : null,
      emergencyLevel: isEmergency ? form.level : undefined,
      ...(isEmergency ? {
        arrivalMode: form.arrivalMode || "",
        broughtByName: form.broughtName || "",
        broughtByRelation: form.broughtRelation || "",
        isMLC: !!form.mlc,
        mlcStation: form.mlc ? (form.mlcStation || "") : "",
        mlcRef: form.mlc ? (form.mlcRef || "") : "",
        isUnknown: !!form.unknown,
      } : {}),
    });
    const txn = r?.transaction || null;
    setSaved(txn);
    // The submission is confirmed saved — the NEXT patient gets a fresh idempotency key. (On failure
    // the key is kept, so a retry of this same visit can never charge twice.)
    if (txn) requestIdRef.current = newRequestId();
    // Saved → printed → cleared, in one press. See printAndFinish.
    if (txn) await printAndFinish(txn);
    return txn;
  };
  const createThenCollect = async () => { const id = (await createPatient(buildPatientPayload()))?.patient?._id; await collectFor(id); };
  const toastErr = (error) => {
    const data = error?.response?.data;
    // The server refused because this exact visit was recorded moments ago (second tab, second desk,
    // a click that raced the guard). The money is already taken — surface the EXISTING slip for
    // reprint instead of showing a dead-end error that invites charging the patient again.
    if (data?.code === "DUPLICATE_SUSPECTED" && data?.transaction) {
      setSaved(data.transaction);
      setLastSlip(data.transaction);
      showGlobalToast({
        severity: "warn", summary: "Already recorded",
        detail: `This visit was already saved${data.transaction.receiptNumber ? ` (${data.transaction.receiptNumber})` : ""}. Reprint the slip — do not charge again.`,
        life: 6000,
      });
      return;
    }
    showGlobalToast({ severity: "error", summary: "Error", detail: data?.message || "Could not save the patient.", life: 3500 });
  };

  const handleSubmit = () => withSubmitLock(async () => {
    if (!canSubmit) return;
    try {
      if (existing) {
        // A rejected detail update (e.g. the server's phone-uniqueness rule) must not block the desk —
        // the fee record is what matters. Warn, then still collect.
        try {
          await updatePatient(existing._id, buildPatientPayload());
        } catch (e) {
          showGlobalToast({
            severity: "warn", summary: "Details not updated",
            detail: `${e?.response?.data?.message || "Could not update the patient's details."} The visit was still recorded.`,
            life: 4000,
          });
        }
        await collectFor(existing._id);
        return;
      }
      const phone = form.phone.trim();
      if (phone) {
        const digits = phone.replace(/\D/g, "");
        const r = await feeCollectionApi.findByPhone(phone);
        const matches = (r?.patients || []).filter((p) => (p.phone || "").replace(/\D/g, "") === digits);
        if (matches.length) { setPhoneMatches(matches); return; } // ask before creating a duplicate
      }
      await createThenCollect();
    } catch (error) { toastErr(error); }
  });
  // The phone-match dialog's confirm buttons are submit entry points too — they must carry the same
  // lock, or a double-click on "Use this patient" charges twice (the dialog unmounts a render later).
  const chooseExisting = (p) => withSubmitLock(async () => { setPhoneMatches(null); try { await collectFor(p._id); } catch (e) { toastErr(e); } });
  const createNewSamePhone = () => withSubmitLock(async () => { setPhoneMatches(null); try { await createThenCollect(); } catch (e) { toastErr(e); } });

  const resetAll = () => { setSaved(null); setForm(emptyForm); setExisting(null); setSearch(""); setAgeMode("age"); setHistory(null); setShowRecord(false); requestIdRef.current = newRequestId(); focusName(); };
  /**
   * "Done" CLEARS THE DESK IMMEDIATELY — it does not wait on the server.
   *
   * The visit, the fee and the slip are already saved by the time this button exists; all that is left
   * is the handover stamp (`handedOver` / `handedOverAt` / `handedOverBy`), which records that the
   * printed slip reached the patient. That is bookkeeping — nothing on this screen depends on it and
   * the next patient is already at the counter. Making the receptionist watch a second spinner for it
   * was the desk waiting on an audit field.
   *
   * It is still reported when it fails. `markReceived` swallows its error and returns null, so without
   * this check a missing handover stamp would be invisible — the visit would look complete in the
   * ledger and unhanded in the queue, with nobody told why.
   */
  const handleDone = async () => {
    if (!saved?._id) { resetAll(); return; }
    const id = saved._id;
    const who = saved.patient_name || "The visit";
    const ref = saved.receiptNumber || "";
    resetAll();
    const res = await markReceived(id);
    if (!res) {
      showGlobalToast({
        severity: "warn",
        summary: "Handover not recorded",
        detail: `${who}'s visit and fee are saved${ref ? ` (${ref})` : ""} — only the “slip handed over” mark failed. The queue may still show it as waiting.`,
        life: 6000,
      });
    }
  };

  /**
   * PRINTING IS WHAT COMMITS THE VISIT — and the print module stays open afterwards.
   *
   * Pressing the button writes the record and sends the slip in one go, so nothing is saved by a form
   * that was abandoned half-typed (that is what Cancel is for). But the desk is NOT cleared behind it:
   * the print module stays on screen with the saved slip, because the printer is the least reliable
   * part of this desk. A slip that jams, tears, prints faint, or goes to the wrong tray needs to be
   * reprinted from the same screen, without hunting for the patient again.
   *
   * "Done" is what closes it and clears the desk for the next patient.
   *
   * The print is fired from the SAVED transaction (never the preview): only the saved record carries
   * the receipt number and token that the patient's slip must show.
   */
  const printAndFinish = async (txn) => {
    if (!txn?._id) return;
    setDoneBusy(true);
    try {
      // Laboratory: the report link goes on the slip before it is rendered or printed. Never blocks the print.
      const { transaction: slip, warning } = await attachReportLink(txn, settings);
      if (slip !== txn) setSaved((cur) => (cur && cur._id === slip._id ? slip : cur));
      if (warning) showGlobalToast({ severity: "warn", summary: "No report QR", detail: warning, life: 6000 });

      // This desk's assigned format (System Config -> Printing) vs. the printer this MACHINE is
      // actually set to use — flag it loudly right as the print fires, not only as a small badge in
      // the picker above that's easy to miss mid-registration. Never blocks the print: the patient
      // still needs their slip even if it comes out on the wrong device; the desk fixes the printer
      // in the picker above for next time.
      try {
        const cs = await window.electronAPI?.getClientSettings?.();
        const printerName = cs?.defaultPrinter || "";
        if (printerName) {
          const printers = (await window.electronAPI?.getPrinters?.()) || [];
          const chosen = printers.find((p) => p.name === printerName);
          if (chosen) {
            const wantThermal = deskFormat === "thermal";
            const mismatch = wantThermal ? !looksThermalPrinter(chosen) : looksThermalPrinter(chosen);
            if (mismatch) {
              showGlobalToast({
                severity: "warn", summary: "Printer doesn't match this desk's format",
                detail: `This desk prints ${FORMAT_LABEL[deskFormat]}, but "${chosen.displayName}" looks like a ${wantThermal ? "page" : "receipt"} printer — the slip may come out wrong. Pick a ${wantThermal ? "receipt" : "page"} printer above.`,
                life: 7000,
              });
            }
          }
        }
      } catch { /* non-fatal — the print still goes ahead below */ }

      // Let the offscreen slip render with the saved record before asking the browser to print it.
      await new Promise((r) => setTimeout(r, 50));
      const printed = await printTransactionSlip(slip, settings, {
        htmlEl: printRef.current,
        // The operator's active pick on the preview toolbar (Thermal / A5 / A4) is exactly what
        // prints — the desk sees the format it selected, not only the configured default.
        format: deskFormat,
        onFallbackWarn: () => showGlobalToast({
          severity: "warn", summary: "Thermal print unavailable",
          detail: "Fell back to page printing — the slip may not format correctly.", life: 5000,
        }),
      });
      setLastSlip(slip);   // also reachable later, once this one has been closed with Done
      showGlobalToast({
        severity: printed ? "success" : "warn",
        summary: printed ? "Registered & printed" : "Registered — not printed",
        detail: printed
          ? `${txn.patient_name || "Patient"} · ${txn.receiptNumber || ""}${txn.balance ? ` · due ${pkr(outstandingOf(txn))}` : ""}`
          : "The visit is saved. Use Print in the window to try again.",
        life: printed ? 2500 : 6000,
      });
    } catch (e) {
      // The visit IS saved at this point — say so, and leave the module open on its slip.
      setLastSlip(txn);
      showGlobalToast({
        severity: "warn", summary: "Saved, but not printed",
        detail: `${txn.receiptNumber || "The visit"} was recorded. Use Print in the window to try again.`,
        life: 6000,
      });
    } finally { setDoneBusy(false); }
  };

  /** Clear the desk without writing anything. Confirmed only when there is something to lose. */
  const handleCancel = () => {
    const dirty = !!(form.name.trim() || form.phone.trim() || form.cnic.trim() || existing || (form.tests || []).length || form.specialtyName);
    if (!dirty) { resetAll(); return; }
    confirmDialog({
      header: "Clear this patient?",
      icon: "pi pi-exclamation-triangle",
      message: "Nothing has been saved yet. The form will be cleared and no visit, fee or token will be recorded.",
      acceptLabel: "Clear form", rejectLabel: "Keep editing", acceptClassName: "p-button-danger",
      accept: resetAll,
    });
  };

  const patientOptions = results.map((p) => ({ label: `${p.name}${p.patient_id ? ` — ${p.patient_id}` : ""}${p.phone ? ` — ${p.phone}` : ""}`, value: p._id, _p: p }));

  // The live slip is a whole document (two logos, a QR, dozens of nodes). Rebuilding it on every
  // keystroke is what made typing feel heavy, so it follows the form on a short delay and is memoised
  // — the fields themselves stay instant.
  const pForm = useDebounce(form, 180);
  const previewTxn = useMemo(() => ({
    patient_name: pForm.name, patient_father: pForm.father, patient_cnic: pForm.cnic, patient_gender: pForm.gender,
    patient_age: ageMode === "dob" ? ageFromDob(pForm.dob) : pForm.age,
    patient_district: pForm.district, patient_type: pForm.patientType,
    patient_card: needsCard ? pForm.cardNumber : "",
    patient_card_holder: needsCard ? pForm.cardHolderName : "",
    patient_card_relation: needsCard ? pForm.cardHolderRelation : "",
    patient_ref: existing?.patient_id || "", tokenNumber: null,
    category: buildCategory(), opd: { name: deskOpd?.name || desk.opdName },
    doctor: isSpecialist && pForm.doctorName ? { name: pForm.doctorName } : null,
    ...(isLaboratory ? { referredBy: previewReferral(pForm, refDoctors) } : {}),
    emergencyLevel: isEmergency ? pForm.level : null,
    fee: { base: isLaboratory ? 0 : baseAmount, tests: isLaboratory ? selectedTests : [], discount: feeDiscount, total: fee },
    paymentMethod, paymentStatus,
    ...(isEmergency ? {
      arrivalMode: pForm.arrivalMode, broughtByName: pForm.broughtName, broughtByRelation: pForm.broughtRelation,
      isMLC: pForm.mlc, mlcStation: pForm.mlcStation, mlcRef: pForm.mlcRef,
    } : {}),
    grandTotal: fee, createdAt: new Date().toISOString(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [pForm, ageMode, needsCard, existing, deskOpd, desk, isSpecialist, isEmergency, isLaboratory, fee, baseAmount, feeDiscount, paymentMethod, paymentStatus, testsTotal, refDoctors]);
  const Slip = isEmergency ? PatientHistorySheet : isLaboratory ? LabTicket : OutDoorTicket;
  const submitLabel = (searchOnly ? "Collect & Print " : (existing ? "Update & Print " : "Register & Print "))
    + (isEmergency ? "Sheet" : isLaboratory ? "Lab Receipt" : "Ticket");

  /**
   * ONE ACTION BAR, used wherever the layout puts it — printing is the commit, cancelling costs
   * nothing, and the last slip stays one click away in case the printer ate it.
   */
  const actionBar = (
    <div className="flex items-center gap-2">
      <Button ref={submitRef} label={submitLabel} icon="pi pi-print" size="large" className="flex-1"
        loading={patientBusy || feeBusy || doneBusy} disabled={!canSubmit} onClick={handleSubmit} />
      <Button label="Cancel" icon="pi pi-times" size="large" outlined severity="secondary"
        disabled={patientBusy || feeBusy || doneBusy} onClick={handleCancel} tooltip="Clear without saving"
        tooltipOptions={{ position: "top" }} />
      {lastSlip && (
        <Button icon="pi pi-replay" size="large" outlined severity="secondary" onClick={() => setShowLast(true)}
          tooltip={`Reprint ${lastSlip.receiptNumber || "last slip"}`} tooltipOptions={{ position: "top" }} />
      )}
    </div>
  );

  // Amount-to-collect panel — the list price, what the patient's category does to it, and what the
  // desk actually takes. Shown on every billed desk so an exemption is never a silent surprise.
  const amountValue = isSpecialist && !form.specialtyName ? "Select specialty"
    : isLaboratory && !selectedTests.length ? "Select tests"
      : pkr(collected);
  const amountNode = !isEmergency ? (
    <div className="rounded-lg px-4 py-2.5" style={{ background: "#fff", border: `1px solid ${feeDiscount > 0 || programme > 0 ? "#bbf7d0" : "#bfdbfe"}` }}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-gray-600 flex items-center gap-2"><i className="pi pi-money-bill" style={{ color: "#2563eb" }} /> Amount to collect</span>
        <span className="text-2xl font-extrabold" style={{ color: collected === 0 && baseAmount > 0 ? "#15803d" : "#2563eb" }}>{amountValue}</span>
      </div>
      {/* PAY NOW OR LATER (laboratory). Opens on the full amount; the rest can be collected at any desk later. */}
      {mayDefer && (
        <div className="mt-2 pt-2" style={{ borderTop: "1px dashed #e5e7eb" }}>
          <div className="flex items-center gap-2">
            <label htmlFor="amount-received" className="text-xs font-semibold text-gray-600 shrink-0">Received now</label>
            <InputNumber inputId="amount-received" value={form.amountPaid === null ? collected : form.amountPaid === "" ? null : receivedNow}
              onChange={(e) => set({ amountPaid: e.value === null || e.value === undefined ? "" : e.value >= collected ? null : Math.max(0, e.value) })}
              min={0} max={collected} maxFractionDigits={2} prefix="PKR " className="flex-1" inputClassName="w-full"
              inputStyle={{ padding: "0.3rem 0.55rem", fontSize: "0.85rem" }} />
            <Button type="button" label="Full" size="small" text={partPayment} outlined={!partPayment} onClick={() => set({ amountPaid: null })} />
            <Button type="button" label="Pay later" size="small" severity="warning" text={receivedNow !== 0} outlined={receivedNow === 0} onClick={() => set({ amountPaid: 0 })} />
          </div>
          {partPayment && (
            <div className="text-xs font-semibold mt-1 flex justify-between" style={{ color: "#b45309" }}>
              <span><i className="pi pi-clock mr-1" />{receivedNow > 0 ? "Part payment" : "Payment pending"} — the report link stays locked until paid</span>
              <span>Remaining {pkr(dueAfter)}</span>
            </div>
          )}
        </div>
      )}
      {/* The scheme's share is a receivable, not a discount — it is shown as its own line. */}
      {programme > 0 && (
        <div className="flex items-center justify-between text-xs mt-1">
          <span className="font-medium flex items-center gap-1.5" style={{ color: "#0369a1" }}>
            <i className="pi pi-id-card" /> {form.patientType} pays this — take no cash{form.cardNumber.trim() ? ` · Card ${form.cardNumber.trim()}` : ""}
          </span>
          <span className="font-bold" style={{ color: "#0369a1" }}>{pkr(programme)}</span>
        </div>
      )}
      {/* Cash the patient only fronted because their card was not active — the hospital owes it back
          once the scheme pays, so the desk says so out loud rather than letting them think it is a fee. */}
      {recovery > 0 && (
        <div className="flex items-center justify-between text-xs mt-1">
          <span className="font-medium flex items-center gap-1.5" style={{ color: "#b45309" }}>
            <i className="pi pi-replay" /> Card not active — refundable once the programme pays
          </span>
          <span className="font-bold" style={{ color: "#b45309" }}>{pkr(recovery)}</span>
        </div>
      )}
      {/* How the category changed the price (a real waiver — nobody is billed) */}
      {feeDiscount > 0 && (
        <div className="flex items-center justify-between text-xs mt-1">
          <span className="font-medium" style={{ color: "#15803d" }}>
            {form.patientType} · {isLaboratory ? "discount applied" : describeRule(billingRule)}
          </span>
          <span className="text-gray-500">{pkr(baseAmount)} − {pkr(feeDiscount)}</span>
        </div>
      )}
      {/* Lines the category covers vs lines an exception still charges — the desk must not guess. */}
      {isLaboratory && chargedLines.length > 0 && exemptLines.length > 0 && (
        <div className="text-xs mt-1" style={{ color: "#b45309" }}>
          <i className="pi pi-exclamation-circle mr-1" />
          {exemptLines.length} test{exemptLines.length === 1 ? "" : "s"} covered by the card · take cash only for {chargedLines.map((l) => l.name).join(", ")}
        </div>
      )}
      {isSpecialist && form.specialtyName && fee > 0 && ruleFor(selectedType, "specialist").mode === "free" && (
        <div className="text-xs mt-1" style={{ color: "#b45309" }}>
          <i className="pi pi-exclamation-circle mr-1" />
          {form.patientType} is otherwise free — {form.specialtyName} is a charged exception.
        </div>
      )}
      {isLaboratory && selectedTests.length > 0 && (
        <div className="text-xs text-gray-500 mt-1 text-right">
          {selectedTests.length} test(s) selected · list {pkr(testsTotal)}
        </div>
      )}

      {/* HOW the patient hands it over. Only shown when there is actually cash to take — a visit the
          card covers has nothing to tender. It opens on however this patient last paid. */}
      {receivedNow > 0 && (
        <div className="mt-2 pt-2" style={{ borderTop: "1px dashed #e5e7eb" }}>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-xs font-semibold text-gray-600">Paying by</span>
            {tenderFromRecord && (
              <span className="text-[11px] font-medium flex items-center gap-1" style={{ color: "#0369a1" }}>
                <i className="pi pi-history" /> as last time
              </span>
            )}
          </div>
          <SelectButton value={form.tender} options={TENDER_METHODS} optionLabel="label" optionValue="value"
            onChange={(e) => e.value && set({ tender: e.value, paymentRef: e.value === "cash" ? "" : form.paymentRef })}
            pt={{ root: { className: "grid grid-cols-4 gap-1" }, button: { className: "justify-center text-center py-1.5 text-xs leading-tight" } }} />
          {form.tender !== "cash" && (
            <div className="mt-1.5">
              <InputText value={form.paymentRef} onChange={(e) => set({ paymentRef: e.target.value })}
                placeholder={form.tender === "card" ? "Card slip / approval no. (last 4 digits only)" : "Transfer / transaction reference"}
                className="w-full" style={{ padding: "0.3rem 0.55rem", fontSize: "0.8rem" }} maxLength={40} />
            </div>
          )}
        </div>
      )}
      {!isSpecialist && !isLaboratory && isPrivate && regFee > 0 && (
        <div className="text-xs text-gray-500 mt-1 text-right">Consultation {pkr(consultationFee)} + Registration {pkr(regFee)}</div>
      )}
    </div>
  ) : null;

  const accent = isEmergency ? "#b4413c" : isLaboratory ? "#0891b2" : "#2563eb";
  const label = "text-xs font-semibold text-gray-600";
  // Compact but comfortable — the whole desk has to fit one screen without scrolling.
  const bigInput = { padding: "0.42rem 0.65rem", fontSize: "0.9rem" };

  // The side column opens when the slip preview is toggled on OR a patient's record is loaded. The
  // form grid uses the FULL width either way — 3 columns beside the preview, 4 when it is hidden —
  // so fields spread sideways instead of stacking into a scrolling page.
  const sideOpen = showPreview || !!existing; // the slip receipt, plus the concise patient box when one is loaded
  const gridCls = `grid gap-x-3 gap-y-2.5 mt-3 ${sideOpen ? "grid-cols-3" : "grid-cols-4"} grid-flow-dense`;
  const fFull = sideOpen ? "col-span-3" : "col-span-4"; // whole row (Patient Type, MLC, card number)
  const fWide = "col-span-1";  // one cell — the grid is wide, so a single cell is a comfortable field
  const fPair = "col-span-2";  // two cells, for controls with several side-by-side options

  // Tehsil Headquarters: one flat Union Council list merged across every configured Tehsil — each
  // option carries its own Tehsil id so picking it can set both at once.
  const flatUcOptions = Object.entries(serviceUcs)
    .flatMap(([tId, list]) => list.map((u) => ({ label: u.name, value: u._id, tId })))
    .sort((a, b) => a.label.localeCompare(b.label));

  // ===== Patient category + card details =====
  // Every billed desk needs these — General/Emergency capture them with the rest of the patient's
  // details, Specialist & Laboratory inherit them from the record and may correct them. Card details
  // live on the PATIENT, so a card entered once is pre-filled at every desk, on every later visit.
  // The record's category as it maps onto today's configured list (a legacy "Service Card" record reads
  // as "Government Employee"), so both the badge and the card-details carry-over below still recognise it.
  const recordType = resolvePatientTypeName(patientTypes, existing?.patientType);
  const typeFromRecord = !!recordType && recordType === form.patientType;

  /** Choose a category. Switching clears card details unless the record already holds that card. */
  const pickType = (name) => {
    if (!name) return;
    const next = patientTypes.find((t) => t.name === name);
    const keep = next?.requiresCard && recordType === name;
    set({
      patientType: name,
      cardNumber: keep ? (existing.cardNumber || "") : "",
      cardHolderName: keep ? (existing.cardHolderName || "") : "",
      cardHolderRelation: keep ? (existing.cardHolderRelation || "") : "",
      cardStatus: keep && (existing.cardStatus === "active" || existing.cardStatus === "inactive") ? existing.cardStatus : "",
    });
  };

  /**
   * ← → move between the options, matching what the SelectButton used to do — this desk is worked by
   * keyboard, so losing that would be a step backwards however tidy the list looks.
   */
  const onTypeKeys = (e) => {
    const names = patientTypes.map((t) => t.name);
    if (!names.length) return;
    const group = e.currentTarget;
    const focusOption = (name) => setTimeout(() => group.querySelectorAll("button")[names.indexOf(name)]?.focus?.(), 0);

    // 1-9 picks that option outright — the fastest path once a receptionist knows the order, which is
    // why the number is printed on the tile.
    if (/^[1-9]$/.test(e.key)) {
      const pick = names[Number(e.key) - 1];
      if (!pick) return;
      e.preventDefault();
      e.stopPropagation();
      pickType(pick);
      focusOption(pick);
      return;
    }

    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const at = Math.max(0, names.indexOf(form.patientType));
    const next = names[(at + (e.key === "ArrowRight" ? 1 : names.length - 1)) % names.length];
    pickType(next);
    focusOption(next);
  };
  const cardOnFile = !!existing?.cardNumber && existing.cardNumber === form.cardNumber;
  const identityFields = (
    <>
              {/* Key fields span the full width for an easy top-to-bottom flow */}
              <div className={`flex flex-col gap-1.5 ${fWide}`}>
                <div className="flex items-center justify-between">
                  <label className={label}>Patient Name *</label>
                  {isEmergency && (
                    <label className="flex items-center gap-1.5 text-xs font-medium text-gray-500 cursor-pointer">
                      <InputSwitch checked={form.unknown} onChange={(e) => toggleUnknown(e.value)} /> Unknown / Unidentified
                    </label>
                  )}
                </div>
                <InputText ref={nameRef} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Full name" className="w-full" style={bigInput} disabled={form.unknown} />
              </div>
              <div className={`flex flex-col gap-1.5 ${fWide}`}>
                <label className={label}>Father / Husband Name</label>
                <InputText value={form.father} onChange={(e) => set({ father: e.target.value })} placeholder="Father / husband name" className="w-full" style={bigInput} />
              </div>

              <div className={`flex flex-col gap-1.5 ${fWide}`}>
                <label className={label}>Sex</label>
                <SelectButton value={form.gender} options={SEX_OPTIONS} onChange={(e) => set({ gender: e.value })}
                  pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5" } }} />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className={label}>Phone <span className="text-gray-400 font-normal">(optional)</span></label>
                <InputText value={form.phone} onChange={(e) => set({ phone: formatPkPhone(e.target.value) })} inputMode="numeric" placeholder="03XX-XXXXXXX" className="w-full"
                  style={{ ...bigInput, ...(form.phone.trim() && !isValidPkPhone(form.phone) ? { borderColor: "#ef4444" } : {}) }} />
                {form.phone.trim() && !isValidPkPhone(form.phone) ? <small className="text-red-500">Enter an 11-digit mobile, e.g. 0300-1234567</small> : null}
              </div>

              <div className="flex flex-col gap-1.5">
                <label className={label}>Email <span className="text-gray-400 font-normal">(optional - the report is accessed via the QR code on the printed receipt, not emailed)</span></label>
                <InputText value={form.email || ""} onChange={(e) => set({ email: e.target.value })} type="email" inputMode="email" maxLength={120} placeholder="name@example.com" className="w-full"
                  style={{ ...bigInput, ...(!emailOk ? { borderColor: "#ef4444" } : {}) }} />
                {!emailOk ? <small className="text-red-500">Enter a valid email address, or leave it empty</small> : null}
              </div>

              <div className={`flex flex-col gap-1.5 ${fWide}`}>
                <label className={label}>CNIC <span className="text-gray-400 font-normal">(optional)</span></label>
                <InputText value={form.cnic} onChange={(e) => set({ cnic: e.target.value })} keyfilter={/[\d-]/} placeholder="99999-9999999-9" className="w-full" style={bigInput} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={label}>District</label>
                {/* Editable: pick a listed district, or just type any other place if it isn't in the list. */}
                <Dropdown value={form.district} options={DISTRICTS.map((d) => ({ label: d, value: d }))}
                  onChange={(e) => set({ district: e.value })} editable placeholder="Select or type" showClear className="w-full" pt={{ input: { style: bigInput } }} />
              </div>

              {/* Tehsil / Union Council — optional, hidden until the hospital configures its service area
                  (System Config -> Hospital Identity -> Tehsils & Union Councils). Tehsil Headquarters
                  shows just the Union Council; a District-level hospital picks the Tehsil first. */}
              {serviceTehsils.length > 0 && !isTehsilHq && (
                <div className="flex flex-col gap-1.5">
                  <label className={label}>Tehsil <span className="text-gray-400 font-normal">(optional)</span></label>
                  <Dropdown value={form.tehsilId} options={serviceTehsils.map((t) => ({ label: t.name, value: t._id }))}
                    onChange={(e) => pickTehsil(e.value)} placeholder="Select tehsil" showClear className="w-full" pt={{ input: { style: bigInput } }} />
                </div>
              )}
              {serviceTehsils.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <label className={label}>Union Council <span className="text-gray-400 font-normal">(optional)</span></label>
                  {isTehsilHq ? (
                    <Dropdown value={form.ucId} options={flatUcOptions}
                      onChange={(e) => pickUc(e.value, flatUcOptions.find((o) => o.value === e.value)?.tId || null)}
                      placeholder="Select union council" showClear className="w-full" pt={{ input: { style: bigInput } }} />
                  ) : (
                    <Dropdown value={form.ucId} options={(serviceUcs[form.tehsilId] || []).map((u) => ({ label: u.name, value: u._id }))}
                      onChange={(e) => pickUc(e.value)} placeholder={form.tehsilId ? "Select union council" : "Select a tehsil first"}
                      disabled={!form.tehsilId} showClear className="w-full" pt={{ input: { style: bigInput } }} />
                  )}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label className={label}>Village <span className="text-gray-400 font-normal">(optional)</span></label>
                <InputText value={form.village} onChange={(e) => set({ village: e.target.value })} placeholder="Village name" className="w-full" style={bigInput} />
              </div>

              {/* D.O.B mode needs room for a calendar + the calculated-age badge side by side (fPair); plain
                  Age mode is just one number field, so it keeps the single-cell width every other
                  field uses instead of stretching across two for no reason. */}
              <div className={`flex flex-col gap-1.5 ${ageMode === "dob" ? fPair : fWide}`}>
                <div className="flex items-center justify-between">
                  <label className={label}>Age</label>
                  <SelectButton value={ageMode} options={AGE_MODES} onChange={(e) => e.value && setAgeMode(e.value)} allowEmpty={false} pt={{ button: { className: "py-1 px-3 text-xs" } }} />
                </div>
                {ageMode === "age" ? (
                  <InputNumber value={form.age} onValueChange={(e) => set({ age: e.value ?? null })} min={0} max={150} placeholder="Years" className="w-full" inputClassName="w-full" inputStyle={bigInput} />
                ) : (
                  <div className="flex items-center gap-2">
                    <Calendar value={form.dob} onChange={(e) => set({ dob: e.value })} dateFormat="dd/mm/yy" showIcon maxDate={new Date()} monthNavigator yearNavigator yearRange="1900:2035" placeholder="Birth date" readOnlyInput className="flex-1" inputStyle={bigInput} />
                    {/* Auto-calculated age, shown in digits the moment a date is picked. */}
                    <span className="shrink-0 inline-flex items-center gap-1.5 rounded-md px-3 py-2.5 text-base font-extrabold whitespace-nowrap"
                      style={{ background: shownAge != null ? "#eff6ff" : "#f1f5f9", color: shownAge != null ? "#2563eb" : "#94a3b8" }}>
                      <i className="pi pi-calculator" style={{ fontSize: "0.8rem" }} />
                      {shownAge != null ? `${shownAge} yrs` : "-- yrs"}
                    </span>
                  </div>
                )}
              </div>

              {/* Patient category (+ card details when the category is a card programme) */}
    </>
  );

  const categoryFields = (
    <>
      <div className={`flex flex-col gap-1.5 ${fFull}`}>
        <div className="flex items-center justify-between flex-wrap gap-x-2">
          <label className={label}>
            Patient Type *
            <span className="ml-1.5 font-normal text-gray-400">— press 1-{patientTypes.length} or ←/→</span>
          </label>
          <div className="flex items-center gap-2">
            {typeFromRecord && (
              <span className="text-[11px] font-medium flex items-center gap-1" style={{ color: "#0369a1" }}>
                <i className="pi pi-history" /> from patient record
              </span>
            )}
          </div>
        </div>
        {/* Big, evenly-sized tiles — this is picked on every single registration, so it is worth the
            room: a large hit target, the name at a size that reads across a desk, and what THAT option
            costs at THIS desk underneath it. The number in the corner selects it from the keyboard.
            Still single-select — a patient has exactly one category. */}
        <div
          data-navgroup="patientType"
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(${Math.min(Math.max(patientTypes.length, 1), 4)}, minmax(0, 1fr))` }}
          onKeyDown={onTypeKeys}
        >
          {patientTypes.map((t, i) => {
            const on = form.patientType === t.name;
            // What this option would cost at this desk, so the choice is made with the price in view.
            const optionRule = ruleAtDesk(t);
            const free = optionRule && (optionRule.mode === "free" || optionRule.method === "health_card");
            return (
              <button
                key={t.name}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => pickType(t.name)}
                title={`${t.name}${optionRule ? ` — ${describeRule(optionRule)}` : ""}  (press ${i + 1})`}
                className="relative flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-blue-50"
                style={{
                  border: `2px solid ${on ? accent : "#e2e8f0"}`,
                  background: on ? "#eff6ff" : "#fff",
                  boxShadow: on ? `0 1px 0 ${accent}22` : "none",
                }}
              >
                <span className="flex items-center justify-center rounded-md shrink-0"
                  style={{
                    height: 22, width: 22,
                    border: `2px solid ${on ? accent : "#cbd5e1"}`,
                    background: on ? accent : "#fff",
                  }}>
                  {on && <i className="pi pi-check text-white" style={{ fontSize: "0.75rem" }} />}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="block font-semibold leading-tight truncate" style={{ fontSize: "0.95rem" }}>{t.name}</span>
                    {t.requiresCard && (
                      <i className="pi pi-id-card shrink-0" style={{ fontSize: "0.72rem", color: on ? accent : "#94a3b8" }}
                        title="Needs a card number" />
                    )}
                  </span>
                  {optionRule && (
                    <span className="block text-xs font-medium leading-tight mt-0.5"
                      style={{ color: free ? "#15803d" : "#64748b" }}>
                      {describeRule(optionRule)}
                    </span>
                  )}
                </span>

                {/* Press the number to pick it — no mouse, no tabbing through the row. */}
                <span className="absolute font-bold select-none"
                  style={{ top: 3, right: 6, fontSize: "0.62rem", color: on ? accent : "#cbd5e1" }}>{i + 1}</span>
              </button>
            );
          })}
        </div>
      </div>
      {needsCard && (
        <>
          <div className={`flex flex-col gap-1.5 ${fFull}`}>
            <div className="flex items-center justify-between">
              <label className={label}>{cardFieldLabel(selectedType)} *</label>
              {cardOnFile && <span className="text-[11px] font-medium flex items-center gap-1" style={{ color: "#0369a1" }}><i className="pi pi-check-circle" /> on file</span>}
            </div>
            <InputText value={form.cardNumber} onChange={(e) => set({ cardNumber: e.target.value })} placeholder="Card number" className="w-full" style={bigInput} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className={label}>Holder Name</label>
            <InputText value={form.cardHolderName} onChange={(e) => set({ cardHolderName: e.target.value })} placeholder="Card holder's name" className="w-full" style={bigInput} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className={label}>Patient's relation to card holder</label>
            {/* Editable: the standard options cover the common cases; an unusual relation (or a value
                saved before this was a dropdown) can still be typed in. "Self" = the employee/holder
                themselves; anything else = a relative using the holder's entitlement. */}
            <Dropdown
              value={form.cardHolderRelation}
              options={RELATION_OPTIONS}
              onChange={(e) => set({ cardHolderRelation: e.value ?? "" })}
              editable
              placeholder="Self / Son / Wife…"
              className="w-full"
            />
          </div>
          {/* Government service card: which department employs the holder, and their designation —
              required information for the service-card register, kept on the patient's record. */}
          {/government|employee|service/i.test(selectedType?.name || "") && (
            <>
              <div className="flex flex-col gap-1.5">
                <label className={label}>Employee department</label>
                <InputText value={form.employerDepartment} onChange={(e) => set({ employerDepartment: e.target.value })} placeholder="e.g. Education, Police, Health" className="w-full" style={bigInput} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label className={label}>Employee designation</label>
                <InputText value={form.employeeDesignation} onChange={(e) => set({ employeeDesignation: e.target.value })} placeholder="e.g. Teacher, Constable, Clerk" className="w-full" style={bigInput} />
              </div>
            </>
          )}
          {/* Is the scheme going to honour this card TODAY? It decides who hands over money now, so it
              is asked as a plain question with the consequence printed underneath — never defaulted. */}
          {needsCardStatus && (
            <div className={`flex flex-col gap-1.5 ${fFull}`}>
              <div className="flex items-center justify-between flex-wrap gap-x-2">
                <label className={label}>Is the card active? *</label>
                {form.cardStatus && form.cardStatus === existing?.cardStatus && (
                  <span className="text-[11px] font-medium flex items-center gap-1" style={{ color: "#0369a1" }}>
                    <i className="pi pi-history" /> last visit
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { value: "active", label: "Active", icon: "pi pi-check-circle", tint: "#15803d", hint: `${selectedType?.name || "The card"} pays` },
                  { value: "inactive", label: "Not active", icon: "pi pi-times-circle", tint: "#b45309", hint: "Patient pays now, refunded later" },
                ].map((opt) => {
                  const on = form.cardStatus === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => set({ cardStatus: opt.value })}
                      className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-blue-50"
                      style={{ border: `2px solid ${on ? opt.tint : "#e2e8f0"}`, background: on ? `${opt.tint}0f` : "#fff" }}
                    >
                      <i className={opt.icon} style={{ color: on ? opt.tint : "#94a3b8" }} />
                      <span className="min-w-0">
                        <span className="block font-semibold leading-tight" style={{ fontSize: "0.95rem" }}>{opt.label}</span>
                        <span className="block text-xs leading-tight mt-0.5" style={{ color: on ? opt.tint : "#64748b" }}>{opt.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {recovery > 0 && (
                <div className="text-xs flex items-start gap-1.5 mt-0.5" style={{ color: "#b45309" }}>
                  <i className="pi pi-info-circle" style={{ marginTop: 2 }} />
                  <span>
                    Collect <b>{pkr(recovery)}</b> now. The hospital claims it from the {selectedType?.name || "card"} programme
                    and refunds the patient once it is received — tell them to keep the receipt.
                  </span>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </>
  );

  return (
    <div ref={screenRef} className="w-full flex flex-col" style={{ height: screenHeight }}>
      {/* ===== HEADER — title, scan bar and the preview toggle share ONE row to save vertical space.
          The scanner "types" the patient ID printed on a ticket + Enter; it sits outside the form so
          that Enter isn't hijacked by the field-to-field navigation. ===== */}
      <div className="flex items-center gap-3 shrink-0 mb-2.5">
        <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0" style={{ background: accent, color: "#fff" }}>
          <i className={`pi ${isEmergency ? "pi-bolt" : isSpecialist ? "pi-user-plus" : isLaboratory ? "pi-flask" : "pi-id-card"}`} style={{ fontSize: "1.05rem" }} />
        </span>
        <div className="leading-tight shrink-0">
          <div className="text-lg font-bold whitespace-nowrap">{searchOnly ? "Fee Collection" : "Patient Registration"} — {desk.title}</div>
          <div className="text-[11px] text-gray-500 whitespace-nowrap">{isEmergency ? "Free · Patient History Sheet" : isLaboratory ? "Laboratory Test Slip" : "Out-Door Patient Ticket"} · <b>Enter</b>/<b>↓</b> next, <b>↑</b> back</div>
        </div>

        {/* Fixed, modest width — a scan bar is a short code, not a sentence, and letting it stretch to
            fill the header row (flex-1) left it dwarfing everything else on screen. */}
        <div className="w-full max-w-xs min-w-0 shrink rounded-lg border px-2 py-1 flex items-center gap-2" style={{ borderColor: "#bfdbfe", background: "#f0f9ff" }}>
          <i className={`pi ${scanning ? "pi-spin pi-spinner" : "pi-qrcode"}`} style={{ color: accent, fontSize: "1rem" }} />
          <InputText ref={scanRef} value={scanCode}
            onChange={(e) => setScanCode(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); scanPatient(e.currentTarget.value); } }}
            placeholder={scanning ? "Looking up…" : "Scan ticket · F2"}
            className="flex-1 min-w-0" style={{ padding: "0.3rem 0.55rem", fontSize: "0.85rem" }} />
          {scanning
            ? <span className="text-xs font-medium text-blue-600 flex items-center gap-1.5 pr-1 shrink-0"><i className="pi pi-spin pi-spinner" /> Looking up…</span>
            : scanCode ? <Button label="Find" icon="pi pi-search" size="small" onClick={() => scanPatient(scanCode)} /> : null}
        </div>

        {/* Live preview + printer picker moved up here from their own row below: once the format
            buttons were removed, that row was just these two things with empty space on both sides.
            Up here they fill the gap this row already had between the scan box and the right-side
            buttons, instead of sitting below in a near-empty strip of their own. */}
        {showPreview && (
          <div className="flex items-center gap-2 text-xs text-gray-500 min-w-0">
            <i className="pi pi-eye shrink-0" /> <span className="shrink-0">Live preview</span>
            <DeskPrinterPicker format={deskFormat} />
          </div>
        )}

        <div className="flex items-center gap-2 ml-auto shrink-0">
          {isLaboratory && (
            <Button className="shrink-0" size="small" outlined severity="warning" icon="pi pi-wallet" label="Collect balance"
              tooltip="Receive an unpaid lab fee by its receipt number" tooltipOptions={{ position: "bottom" }}
              onClick={() => setCollecting({ transaction: null })} />
          )}
          <Button className="shrink-0" size="small" outlined
            icon={showPreview ? "pi pi-eye-slash" : "pi pi-eye"}
            label={showPreview ? "Hide preview" : "Show preview"}
            onClick={() => setShowPreview((v) => !v)} />
        </div>
      </div>

      {/* ===== BODY — fills whatever height is left; only this area may scroll, and only if a desk's
          field set genuinely cannot fit. ===== */}
      <div className={`flex-1 min-h-0 grid grid-cols-1 gap-4 items-stretch ${sideOpen ? "xl:grid-cols-[1.5fr_1fr]" : ""}`}>
        {/* ===== LEFT — the form (full width when the preview is hidden) ===== */}
        <div ref={formRef} onKeyDown={handleKey} className="min-h-0 flex flex-col">
          <div className="card p-4 flex-1 min-h-0 overflow-y-auto">
            {/* Specialist & Laboratory: search the registered patient, or switch to registering a
                walk-in / outside referral right here. */}
            {isReferralDesk && (
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-xs text-gray-500">
                  {searchOnly ? "Patients are normally registered at the General OPD first." : "Registering a new patient at this desk."}
                </span>
                <Button size="small" text className="shrink-0"
                  icon={searchOnly ? "pi pi-user-plus" : "pi pi-search"}
                  label={searchOnly ? "Register a new patient" : "Back to patient search"}
                  onClick={() => { pickExisting(null); setSearch(""); setRegisterNew((v) => !v); focusName(); }} />
              </div>
            )}

            {/* Patient search — a fixed scrollable box with a top search bar for the search-only desks;
                a compact dropdown for the register desks (where a new patient is usually being added). */}
            {searchOnly ? (
              <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#cbd5e1" }}>
                <div className="p-2" style={{ borderBottom: searchFocused ? "1px solid #eef2f6" : "none", background: "#f8fafc" }}>
                  <IconField iconPosition="left" className="w-full block">
                    <InputIcon className="pi pi-search" />
                    <InputText value={search} onChange={(e) => setSearch(e.target.value)}
                      onFocus={() => setSearchFocused(true)}
                      // A delay, not an immediate hide: a click on a result below fires AFTER this
                      // blur — hiding the list straight away would unmount that button before its own
                      // click is ever processed, so nothing would ever get picked.
                      onBlur={() => setTimeout(() => setSearchFocused(false), 150)}
                      placeholder="Search patient by ID, name or phone" className="w-full" />
                  </IconField>
                </div>
                {/* Closed by default — open only while the box is actually in use (focused, or holding
                    a search), not left permanently expanded on every visit to this desk. */}
                {(searchFocused || search.trim()) && (
                <div className="overflow-y-auto" style={{ maxHeight: "13rem" }}>
                  {results.length === 0 ? (
                    <div className="p-3 text-sm text-gray-400">{search.trim() ? "No registered patient found." : "Type to find a patient registered at the General OPD."}</div>
                  ) : (
                    results.map((p) => (
                      <button key={p._id} type="button" onClick={() => pickExisting(p)}
                        className="w-full text-left px-3 py-2 flex items-center justify-between hover:bg-blue-50"
                        style={{ borderBottom: "1px solid #f1f5f9", background: existing?._id === p._id ? "#eff6ff" : "#fff" }}>
                        <span className="min-w-0">
                          <span className="font-medium">{p.name}</span>
                          <span className="block text-xs text-gray-500 truncate">{[p.patient_id, p.phone, p.fatherHusbandName].filter(Boolean).join(" · ") || "—"}</span>
                        </span>
                        {existing?._id === p._id && <i className="pi pi-check-circle text-blue-600 shrink-0" />}
                      </button>
                    ))
                  )}
                </div>
                )}
              </div>
            ) : (
              <>
                {/* Once a patient IS chosen the search control has done its job — leaving a combo box
                    holding their name invites a mis-click that swaps the patient mid-registration. It
                    is replaced by a plain statement of who is loaded, plus the way out. */}
                {existing ? (
                  <div className="flex items-center gap-2 rounded-lg border px-3 py-2" style={{ background: "#eff6ff", borderColor: "#bfdbfe" }}>
                    <i className="pi pi-user" style={{ color: "#1e40af" }} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold truncate">{existing.name}</span>
                      <span className="block text-xs" style={{ color: "#1e40af" }}>Editing existing patient · {existing.patient_id}</span>
                    </span>
                    <Button label="New patient" icon="pi pi-user-plus" text size="small" onClick={() => pickExisting(null)} />
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <i className="pi pi-search text-gray-400 text-sm shrink-0" />
                    <Dropdown value={null} options={patientOptions}
                      onChange={(e) => pickExisting(patientOptions.find((o) => o.value === e.value)?._p || null)}
                      filter onFilter={(e) => setSearch(e.filter)}
                      placeholder="Returning patient? Search by ID or name"
                      className="flex-1" showClear />
                  </div>
                )}
              </>
            )}

            <div className={gridCls}>
              {/* Specialist / Laboratory: the patient is already registered at the General OPD — pick them
                  above; there is no new-patient form here. */}
              {searchOnly && (existing ? (
                <div className="col-span-full rounded-lg border p-3 flex flex-wrap items-center gap-x-4 gap-y-1" style={{ background: "#f0f9ff", borderColor: "#bfdbfe" }}>
                  <span className="font-bold text-base">{existing.name}</span>
                  <span className="text-sm text-gray-500">ID {existing.patient_id}</span>
                  {existing.fatherHusbandName ? <span className="text-sm text-gray-500">S/O {existing.fatherHusbandName}</span> : null}
                  {existing.age != null ? <span className="text-sm text-gray-500">{existing.age} yrs</span> : null}
                  {existing.gender ? <span className="text-sm text-gray-500 capitalize">{existing.gender}</span> : null}
                  {existing.patientType ? <span className="text-sm text-gray-500">{existing.patientType}</span> : null}
                  {existing.cnic ? <span className="text-sm text-gray-500">CNIC {existing.cnic}</span> : null}
                  {existing.phone ? <span className="text-sm text-gray-500">{existing.phone}</span> : null}
                  {/* A wrong age or a missing father's name should be fixable HERE. It used to mean
                      sending the patient back to the General OPD desk to have it corrected. */}
                  <Button label="Edit details" icon="pi pi-pencil" size="small" text className="ml-auto"
                    onClick={() => setEditOpen(true)} />
                </div>
              ) : (
                <div className="col-span-full rounded-lg border border-dashed p-4 text-center text-sm text-gray-500">
                  <i className="pi pi-search mr-1" /> Search and select the patient above — they were registered at the General OPD.
                </div>
              ))}

              {/* Register desks (General / Emergency): full patient details */}
              {/* The same fields, in both places: rendered inline on the desks that register a
                  patient, and inside the "Edit details" dialog on the desks that look one up. One
                  definition, so a field added here appears at every desk automatically. */}
              {!searchOnly && (<>{identityFields}{categoryFields}</>)}

              {/* Specialist & Laboratory bill by category too: the type arrives from the patient's
                  record, pre-selected, and the desk can correct it before collecting. */}
              {searchOnly && existing && categoryFields}
              {/* SPECIALIST / LABORATORY — the choice is made in a DIALOG, not down the page.
                  These lists are long (every specialty, the whole test catalogue) and inline they
                  pushed the amount and the action button below the fold: the desk had to scroll to see
                  what it was charging, and scroll back to take the money. The screen now states only
                  WHAT WAS CHOSEN; the dialog does the choosing. */}
              {(isSpecialist || isLaboratory) && (
                <div className={`flex flex-col gap-1.5 ${fFull}`}>
                  <label className={label}>{isSpecialist ? "Specialty *" : "Tests *"}</label>
                  <button type="button" onClick={() => setServicesOpen(true)}
                    className="w-full rounded-lg border text-left px-3 py-2.5 flex items-center gap-3 hover:bg-blue-50 transition-colors"
                    style={{ borderColor: hasServiceChoice ? "#bfdbfe" : "#f59e0b", background: hasServiceChoice ? "#f8fafc" : "#fffbeb" }}>
                    <i className={isSpecialist ? "pi pi-user-plus" : "pi pi-flask"} style={{ color: hasServiceChoice ? "#2563eb" : "#b45309" }} />
                    <span className="min-w-0 flex-1">
                      {hasServiceChoice ? (
                        <>
                          <span className="block font-semibold truncate" style={{ fontSize: "0.95rem" }}>
                            {isSpecialist ? form.specialtyName : `${selectedTests.length} test${selectedTests.length === 1 ? "" : "s"} selected`}
                          </span>
                          <span className="block text-xs text-gray-500 truncate">
                            {isSpecialist
                              ? (form.doctorName.trim() ? `Dr. ${form.doctorName.trim()}` : "No doctor named")
                              : selectedTests.map((x) => x.name).join(", ")}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="block font-semibold" style={{ fontSize: "0.95rem", color: "#b45309" }}>
                            {isSpecialist ? "Choose a specialty" : "Choose the tests"}
                          </span>
                          <span className="block text-xs" style={{ color: "#b45309" }}>Needed before the slip can print</span>
                        </>
                      )}
                    </span>
                    <span className="shrink-0 text-sm font-semibold" style={{ color: "#2563eb" }}>{hasServiceChoice ? "Change" : "Select"}</span>
                  </button>
                </div>
              )}

              {/* LABORATORY — REFERRED BY. Optional: it opens on Walk-in / Self. An Internal referral is one of this
                  hospital's own doctors; an External one is typed by the desk (referral ID, hospital and doctor, each
                  optional; the other hospital needs no account here and nothing is created for it). Saved with the visit
                  and the laboratory order; never affects the bill. */}
              {isLaboratory && (
                <div className={`flex flex-col gap-1.5 ${fFull}`}>
                  <label className={label}>Referred By</label>
                  <SelectButton value={form.refType} options={REFERRAL_TYPES} optionLabel="label" optionValue="value" allowEmpty={false} aria-label="Referral source"
                    onChange={(e) => e.value && set({ refType: e.value })}
                    pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5 px-1 text-sm whitespace-nowrap" } }} />
                  {form.refType === "internal" && (
                    <Dropdown value={form.refDoctorId || null} options={refDoctors} optionValue="_id" optionLabel="name" filter filterPlaceholder="Search doctor"
                      onChange={(e) => set({ refDoctorId: e.value || "" })} placeholder="Select the referring doctor" className="w-full" style={bigInput} aria-label="Referring doctor"
                      emptyMessage="No doctors are set up for this hospital. Use External Hospital or Walk-in / Self."
                      emptyFilterMessage="No doctor matches"
                      itemTemplate={(d) => <span>{d.name}{d.specialization ? <span className="text-gray-500"> — {d.specialization}</span> : null}</span>}
                      valueTemplate={(d, props) => (d ? <span>{d.name}{d.specialization ? <span className="text-gray-500"> — {d.specialization}</span> : null}</span> : <span>{props.placeholder}</span>)} />
                  )}
                  {form.refType === "external" && (
                    // All three are optional and on screen at once. Bottom-aligned so the inputs stay level if a label wraps.
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                      {[
                        { key: "refReferralId", text: "Referral ID", hint: "Referral / slip number", max: 60 },
                        { key: "refHospital", text: "Referring Hospital Name", hint: "Hospital name", max: 150 },
                        { key: "refDoctorName", text: "Referring Doctor Name", hint: "Doctor name", max: 120 },
                      ].map((x, i) => (
                        <div key={x.key} className="flex flex-col gap-1.5 min-w-0">
                          <label className={label} htmlFor={x.key}>{x.text} <span className="text-gray-400 font-normal">(optional)</span></label>
                          <InputText id={x.key} value={form[x.key]} onChange={(e) => set({ [x.key]: e.target.value })} maxLength={x.max} autoFocus={i === 0}
                            placeholder={x.hint} aria-label={x.text} className="w-full" style={bigInput} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {isEmergency && (
                <>
                  {/* Both hold several side-by-side options, so they get two grid cells. */}
                  <div className={`flex flex-col gap-1.5 ${fPair}`}>
                    <label className={label}>Triage Level *</label>
                    <SelectButton value={form.level} options={LEVELS} onChange={(e) => e.value && set({ level: e.value })}
                      pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5 px-1 whitespace-nowrap" } }} />
                  </div>
                  <div className={`flex flex-col gap-1.5 ${fPair}`}>
                    <label className={label}>Mode of Arrival</label>
                    <SelectButton value={form.arrivalMode} options={ARRIVAL_MODES} onChange={(e) => set({ arrivalMode: e.value })}
                      pt={{ root: { className: "flex w-full" }, button: { className: "flex-1 justify-center py-2.5 px-1 text-sm whitespace-nowrap" } }} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Brought By <span className="text-gray-400 font-normal">(optional)</span></label>
                    <InputText value={form.broughtName} onChange={(e) => set({ broughtName: e.target.value })} placeholder="Attendant name" className="w-full" style={bigInput} />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={label}>Relation</label>
                    <InputText value={form.broughtRelation} onChange={(e) => set({ broughtRelation: e.target.value })} placeholder="e.g. Brother, Neighbour" className="w-full" style={bigInput} />
                  </div>
                  <div className={`${fFull} flex items-center justify-between rounded-lg border p-3`} style={{ borderColor: form.mlc ? "#fca5a5" : "#e5e7eb", background: form.mlc ? "#fef2f2" : "#fff" }}>
                    <div>
                      <div className="font-semibold text-sm">Medico-Legal Case (MLC)</div>
                      <div className="text-xs text-gray-500">Police case — capture station &amp; reference #</div>
                    </div>
                    <InputSwitch checked={form.mlc} onChange={(e) => set({ mlc: e.value })} />
                  </div>
                  {form.mlc && (
                    <>
                      <div className="flex flex-col gap-1.5">
                        <label className={label}>Police Station</label>
                        <InputText value={form.mlcStation} onChange={(e) => set({ mlcStation: e.target.value })} placeholder="Police station" className="w-full" style={bigInput} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className={label}>Reference #</label>
                        <InputText value={form.mlcRef} onChange={(e) => set({ mlcRef: e.target.value })} placeholder="MLC / FIR reference" className="w-full" style={bigInput} />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>

          </div>

          {/* When the preview is hidden, the action bar is pinned under the (full-width) form so it is
              always on screen — never something to scroll down to. */}
          {!showPreview && (
            <div className="shrink-0 mt-2.5 flex flex-col sm:flex-row sm:items-center gap-3">
              {amountNode && <div className="sm:flex-1">{amountNode}</div>}
              <div className={amountNode ? "sm:w-auto sm:min-w-[18rem]" : "sm:max-w-md sm:ml-auto w-full"}>
                {actionBar}
                {missingHint}
              </div>
            </div>
          )}
        </div>

        {/* ===== RIGHT — concise "has a record?" box (when a patient is loaded) + the slip receipt ===== */}
        {sideOpen && (
          <div className="min-h-0 flex flex-col gap-2.5">
            {existing && (
              <div className="rounded-xl border bg-white p-3 flex items-center gap-3" style={{ borderColor: "#bfdbfe" }}>
                <span className="flex items-center justify-center h-10 w-10 rounded-full shrink-0" style={{ background: "#dbeafe", color: "#1e40af" }}><i className="pi pi-user" /></span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm truncate">{existing.name} <span className="text-xs font-normal text-gray-400">· {existing.patient_id}</span></div>
                  <div className="text-xs text-gray-500 truncate flex items-center gap-1.5 mt-0.5">
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-medium"
                      style={{ background: (history && history.length ? "#dcfce7" : "#f1f5f9"), color: (history && history.length ? "#15803d" : "#64748b") }}>
                      {historyLoading ? "checking…" : (history && history.length ? "Has record" : "No prior visits")}
                    </span>
                    {history && history.length ? <span>{history.length} visit{history.length === 1 ? "" : "s"}</span> : null}
                  </div>
                </div>
                <Button label="Show record" icon="pi pi-id-card" size="small" onClick={() => setShowRecord(true)} />
              </div>
            )}
            {showPreview && (
              // Column layout: the slip takes the space that is left and scrolls inside its own frame
              // if the sheet is taller than the screen, while the amount + action stay pinned below it.
              <div className="flex-1 min-h-0 flex flex-col">
                {/* Live preview label + printer picker now live in the header row above, next to the
                    scan box — this panel starts straight at the receipt. */}
                {/* The preview follows the OPERATOR'S pick: roll-width sheet for thermal, a
                    true-proportion page for A5/A4 — the desk always sees what will print.
                    No `flex-1` here on purpose: that forced this box to fill ALL space left in the
                    column, stranding a short thermal receipt in a tall grey box with the amount/register
                    button pushed far below it. Without it, the box's height is the receipt's own height
                    (flex-basis: auto) — the Register button sits right under it — and it still SHRINKS
                    and scrolls internally (flex-shrink's default + min-h-0) if a tall A4/A5 sheet
                    genuinely doesn't fit, so that case is no worse than before. */}
                {/* `items-start` (never `items-center`) on the scroll axis: centering vertically here
                    hides the start of anything taller than the box with no way to scroll back to it. */}
                {/* `flex-1` ONLY for A4/A5: that format scales its page to fit this box's MEASURED size
                    (ResizeObserver, below), so the box's own height must come from the surrounding
                    layout, not from its content — otherwise content-size <-> measured-size is a circular
                    dependency (each render's new scale changes the content size, which changes what gets
                    measured, which changes the scale again), and it flickers/"blinks" forever. Thermal
                    isn't measured for scaling, so it keeps hugging its own content (no flex-1) instead —
                    that was the earlier fix for the box leaving empty grey space below a short receipt. */}
                <div ref={previewBoxRef} className={`rounded-xl min-h-0 overflow-y-auto flex items-start justify-center ${deskFormat === "thermal" ? "" : "flex-1"}`} style={{ background: "#eef2f6", padding: "12px" }}>
                  {deskFormat === "thermal" ? (
                    // Deliberately NOT centered (no `m-auto`/`align-items:center`): on a tall A4/A5 sheet
                    // that overflows this scrollable box, centering makes the browser scroll the content
                    // to the MIDDLE by default, clipping the top out of view with no way to scroll up to
                    // it. Left at the top-start default, a short receipt just leaves plain grey below it
                    // (harmless) and a tall one is reachable in full by scrolling down from the top.
                    <div className="doc-sheet" style={{ background: "#fff", boxShadow: "0 8px 30px rgba(15,23,42,0.14)", borderRadius: 6, padding: "14px 12px", width: "100%", maxWidth: 330 }}>
                      <Slip transaction={previewTxn} preview compact />
                    </div>
                  ) : (() => {
                    // The EXACT print geometry (pageLayoutOf: ISO paper mm, safe margins) mapped to
                    // screen by one px-per-mm factor — so an A4 desk visibly gets the bigger sheet
                    // in true proportion, carrying the DEDICATED PageSlip form the printer produces.
                    const layout = pageLayoutOf(deskFormat, pagePrefsOf(settings));
                    // Fit BOTH dimensions to the box's real measured size (padding already subtracted),
                    // not just width — a page that fits sideways but not vertically still had to scroll
                    // before. Falls back to a fixed width guess before the first ResizeObserver tick.
                    const availW = previewBoxSize.w > 0 ? previewBoxSize.w - 24 : 430;
                    const availH = previewBoxSize.h > 0 ? previewBoxSize.h - 24 : 9999;
                    const kw = Math.min(2, availW / layout.pageW);
                    const kh = availH / layout.pageH;
                    // Shrinking to fit the box's height is only worth it down to a size that is still
                    // readable without zooming in. Below that, legibility wins: keep the readable size
                    // and let the (rare, short-window) overflow scroll — that beats everyone squinting
                    // at a postage-stamp preview on every normal-sized screen.
                    const MIN_READABLE_K = 1.5;
                    const k = kh >= MIN_READABLE_K ? Math.min(kw, kh) : kw; // screen px per physical mm
                    return (
                      <div className="doc-sheet" style={{
                        background: "#fff", boxShadow: "0 8px 30px rgba(15,23,42,0.14)", borderRadius: 4,
                        width: Math.round(layout.pageW * k), minWidth: Math.round(layout.pageW * k),
                        height: Math.round(layout.pageH * k), boxSizing: "border-box",
                        overflow: "hidden", display: "flex", justifyContent: "center", alignItems: "flex-start",
                        padding: `${(layout.marginMm * k).toFixed(1)}px`,
                      }}>
                        {/* CSS mm (96dpi) → screen px-per-mm; the content box is the page's, so the
                            preview and the print share one construction. */}
                        <div style={{
                          zoom: (k * 25.4) / 96, width: `${layout.contentW}mm`, height: `${(layout.contentH - 0.6).toFixed(1)}mm`,
                          display: "flex", flexDirection: "column", alignItems: "center", overflow: "hidden",
                        }}>
                          <PageSlip transaction={previewTxn} settings={settings} preview fill format={deskFormat} />
                        </div>
                      </div>
                    );
                  })()}
                </div>
                <div className="shrink-0 mt-2.5">
                  {amountNode}
                  <div className="mt-2">{actionBar}</div>
                  {missingHint}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Same-phone prompt — a family can share a number; pick the existing patient or register a new one. */}
      <Dialog visible={!!phoneMatches} onHide={() => setPhoneMatches(null)} modal draggable={false} style={{ width: "34rem", maxWidth: "94vw" }}
        header={<span className="flex items-center gap-2"><i className="pi pi-phone" style={{ color: "#d97706" }} /> Same phone number found</span>}>
        <p className="text-sm text-gray-600">
          {(phoneMatches || []).length} patient{(phoneMatches || []).length === 1 ? " is" : "s are"} already registered with <b>{form.phone}</b>. Is it the same person?
        </p>
        <div className="space-y-2 mt-3 max-h-[46vh] overflow-auto">
          {(phoneMatches || []).map((p) => (
            <button key={p._id} type="button" onClick={() => chooseExisting(p)}
              className="w-full text-left rounded-lg border p-3 flex items-center justify-between transition-colors hover:bg-blue-50" style={{ borderColor: "#e2e8f0" }}>
              <span className="min-w-0">
                <span className="font-semibold">{p.name}</span> <span className="text-gray-400">· {p.patient_id}</span>
                <span className="block text-xs text-gray-500 truncate">
                  {[p.patientType, p.fatherHusbandName, p.age != null ? `${p.age} yrs` : ""].filter(Boolean).join(" · ") || "—"}
                </span>
              </span>
              <span className="text-blue-600 text-sm font-medium flex items-center gap-1 shrink-0">Select <i className="pi pi-arrow-right" /></span>
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between mt-4 pt-3 border-t">
          <span className="text-sm text-gray-500">Different person?</span>
          <Button label="Register new on this phone" icon="pi pi-user-plus" onClick={createNewSamePhone} loading={patientBusy || feeBusy} />
        </div>
      </Dialog>

      {/* Patient record — opens automatically when a returning patient is loaded; closable + reopenable. */}
      {/* The full record. Wider than the side strip on purpose: it carries a paginated visit table and
          the totals behind it, which a 34rem column could only show four columns of. */}
      <Dialog visible={showRecord && !!existing} onHide={() => setShowRecord(false)} modal dismissableMask draggable={false}
        style={{ width: "64rem", maxWidth: "96vw" }} contentStyle={{ maxHeight: "80vh" }}
        header={
          <span className="flex items-center gap-2">
            <i className="pi pi-id-card" style={{ color: "#2563eb" }} /> Patient record
            {existing ? <span className="text-sm font-normal text-gray-500">· {existing.name} ({existing.patient_id})</span> : null}
          </span>
        }>
        <PatientRecordPanel patient={existing} history={history} loading={historyLoading} expanded
          onCollect={(v) => { setShowRecord(false); setCollecting({ transaction: v }); }} />
      </Dialog>


      {/*
        THE SERVICE PICKER. Opens by itself the moment a patient is selected or scanned at the
        Specialist / Laboratory desk, because that is the only thing left to decide there — and closes
        onto a screen where the amount and the print button are both already in view.
      */}
      <Dialog visible={servicesOpen} onHide={() => setServicesOpen(false)} modal draggable={false}
        style={{ width: "44rem", maxWidth: "96vw" }} contentStyle={{ paddingTop: "0.5rem" }}
        header={
          <span className="flex items-center gap-2">
            <i className={isSpecialist ? "pi pi-user-plus" : "pi pi-flask"} />
            {isSpecialist ? "Specialty & doctor" : "Laboratory tests"}
            {existing ? <span className="text-sm font-normal text-gray-500">· {existing.name} ({existing.patient_id})</span> : null}
          </span>
        }
        footer={
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold mr-auto">
              {isLaboratory ? `${selectedTests.length} selected` : (form.specialtyName || "Nothing chosen")}
              {fee > 0 ? <span className="ml-2" style={{ color: "#2563eb" }}>{pkr(collected)}</span> : null}
            </span>
            <Button label="Done" icon="pi pi-check" onClick={() => setServicesOpen(false)} disabled={!hasServiceChoice} />
          </div>
        }>
        <div className="grid grid-cols-1 gap-3">
              {isSpecialist && (
                <>
                  <div className={`flex flex-col gap-1.5 ${fPair}`}>
                    <label className={label}>Specialty *</label>
                    {/* Fixed scrollable box: top search + a selectable list of specialties (with fees). */}
                    <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#cbd5e1" }}>
                      <div className="p-2" style={{ borderBottom: "1px solid #eef2f6", background: "#f8fafc" }}>
                        <IconField iconPosition="left" className="w-full block">
                          <InputIcon className="pi pi-search" />
                          <InputText value={specSearch} onChange={(e) => setSpecSearch(e.target.value)} placeholder="Search specialty…" className="w-full" />
                        </IconField>
                      </div>
                      <div className="overflow-y-auto" style={{ maxHeight: "13rem" }}>
                        {specialtyTypes.length === 0 ? (
                          <div className="p-3 text-sm text-gray-400">No specialties configured — the Super Admin adds them in Hospital Setup.</div>
                        ) : specFiltered.length === 0 ? (
                          <div className="p-3 text-sm text-gray-400">No specialty matches “{specSearch}”.</div>
                        ) : (
                          specFiltered.map((sp) => {
                            const on = form.specialtyName === sp.name;
                            // The category's rule for this specialty — an exception can charge it even
                            // when the category is otherwise exempt.
                            const spFee = Number(sp.fee) || 0;
                            const spLine = priceLine(spFee, ruleForItem(selectedType, "specialist", sp));
                            return (
                              <button key={sp.name} type="button" onClick={() => set({ specialtyName: sp.name })}
                                className="w-full text-left px-3 py-2 flex items-center gap-2.5 hover:bg-blue-50"
                                style={{ borderBottom: "1px solid #f1f5f9", background: on ? "#eff6ff" : "#fff" }}>
                                <span className="flex items-center justify-center h-5 w-5 rounded-full shrink-0"
                                  style={{ border: `1.5px solid ${on ? "#2563eb" : "#cbd5e1"}` }}>
                                  {on && <span className="h-2.5 w-2.5 rounded-full" style={{ background: "#2563eb" }} />}
                                </span>
                                <span className="flex-1 min-w-0 truncate">{sp.name}</span>
                                {spLine.collected !== spFee && <span className="text-xs text-gray-400 line-through shrink-0">{pkr(spFee)}</span>}
                                <span className="font-semibold shrink-0" style={{ color: spLine.programme > 0 ? "#0369a1" : spLine.collected === 0 ? "#15803d" : spLine.collected !== spFee ? "#b45309" : undefined }}>
                                  {spLine.programme > 0 ? "Card pays" : spLine.collected === 0 ? "Free" : pkr(spLine.collected)}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>
                  <div className={`flex flex-col gap-1.5 ${fWide}`}>
                    <label className={label}>Doctor Name</label>
                    <InputText value={form.doctorName} onChange={(e) => set({ doctorName: e.target.value })} placeholder="Available doctor's name" className="w-full" style={bigInput} />
                  </div>
                </>
              )}
              {isLaboratory && (
                <div className={`flex flex-col gap-1.5 ${fFull}`}>
                  <label className={label}>Tests * <span className="text-gray-400 font-normal">— prices set by the Super Admin</span></label>
                  <LabTestPicker rows={pickerRows} selected={form.tests || []} onToggle={toggleTest} maxHeight="22rem" selectedAttrs={form.attrs || {}} onSetAttrs={setAttrs}
                    priceCell={(row, amount) => {
                      const tst = labTests.find((x) => x.name === row.name) || row;
                      const price = amount !== undefined ? amount : Number(tst.price) || 0;
                      const ln = priceLine(price, ruleForItem(selectedType, "laboratory", tst));
                      return (<span className="flex items-center gap-2">
                        {ln.collected !== price && <span className="text-xs text-gray-400 line-through">{pkr(price)}</span>}
                        <span className="font-semibold" style={{ color: ln.programme > 0 ? "#0369a1" : ln.collected === 0 ? "#15803d" : ln.collected !== price ? "#b45309" : undefined }}>
                          {ln.programme > 0 ? "Card pays" : ln.collected === 0 ? "Free" : pkr(ln.collected)}
                        </span></span>);
                    }} />
                  {selectedTests.length > 0 && (
                    <div className="rounded-lg border overflow-hidden mt-2" style={{ borderColor: "#cbd5e1" }}>
                      <table className="w-full text-sm">
                        <thead><tr className="text-left text-xs text-gray-500" style={{ background: "#f8fafc" }}><th className="px-3 py-1">Selected test / field</th><th>Group</th><th>Subgroup</th><th className="text-right">Price</th><th /></tr></thead>
                        <tbody>
                          {selectedTests.map((x) => {
                            const meta = pickerRows.find((r) => r.name === x.name) || {};
                            return (<React.Fragment key={x.name}><tr style={{ borderTop: "1px solid #f1f5f9" }}>
                              <td className="px-3 py-1">{x.name}</td><td>{meta.group || ""}</td><td>{meta.subgroup || ""}</td>
                              <td className="text-right">{pkr(x.price)}</td>
                              <td className="text-right pr-2"><button type="button" title="Remove test" aria-label={`Remove ${x.name}`} onClick={() => toggleTest(x.name)}><i className="pi pi-times text-red-600" /></button></td>
                            </tr>
                            {(x.attributes || []).map((a) => (
                              <tr key={a.id} style={{ background: "#fafcff" }}>
                                <td className="pl-8 py-0.5 text-xs text-gray-600" colSpan={3}>↳ {a.name}</td>
                                <td className="text-right text-xs text-gray-600">{pkr(a.price)}</td>
                                <td className="text-right pr-2"><button type="button" title="Untick this field" aria-label={`Remove ${a.name} from ${x.name}`} onClick={() => setAttrs(x.name, x.attributeIds.filter((id) => id !== a.id))}><i className="pi pi-times text-xs text-gray-400" /></button></td>
                              </tr>))}
                            {x.pricing && (
                              <tr style={{ background: "#fafcff" }}><td colSpan={5} className="px-3 pb-2"><AttributeChargeSummary charge={chargeOfLine(x)} showAttributes={false} /></td></tr>
                            )}
                            </React.Fragment>);
                          })}
                        </tbody>
                      </table>
                      <div className="flex items-center justify-between px-3 py-2 text-sm font-bold" style={{ borderTop: "1px solid #eef2f6", background: "#f9fafb" }}>
                        <span>Total Test Charges ({selectedTests.length})</span>
                        <span className="flex items-center gap-2">
                          {collected !== testsTotal && <span className="text-xs font-normal text-gray-400 line-through">{pkr(testsTotal)}</span>}
                          <span>{pkr(collected)}</span>
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
        </div>
      </Dialog>


      {/*
        EDIT PATIENT — the same fields the registration desks use, on the desks that look a patient up.
        Nothing extra is saved here: the desk already writes the patient's details back when the visit
        is recorded, so this only makes those fields reachable. "Done" just closes the sheet.
      */}
      <Dialog visible={editOpen} onHide={() => setEditOpen(false)} modal draggable={false}
        style={{ width: "52rem", maxWidth: "96vw" }}
        header={
          <span className="flex items-center gap-2">
            <i className="pi pi-pencil" /> Edit patient
            {existing ? <span className="text-sm font-normal text-gray-500">· {existing.name} ({existing.patient_id})</span> : null}
          </span>
        }
        footer={
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500 mr-auto">Saved with the visit when you print the slip.</span>
            <Button label="Done" icon="pi pi-check" onClick={() => setEditOpen(false)} />
          </div>
        }>
        <div className="grid gap-x-3 gap-y-2.5 grid-cols-2">{identityFields}</div>
      </Dialog>

      <ConfirmDialog />

      <CollectBalanceDialog visible={!!collecting} transaction={collecting?.transaction || null}
        onClose={(collectedNow) => { setCollecting(null); if (collectedNow && existing) loadHistory(existing); }} />

      {/*
        THE PRINT MODULE. It opens by itself on a saved visit — the slip has already been sent to the
        printer, and this is where it is reprinted when the paper jams, tears or comes out faint.
        "Done" marks the visit received and clears the desk for the next patient.

        The same window serves the ↺ button, which reopens the LAST slip after the desk has moved on.
      */}
      <ReceiptModal
        visible={!!saved || showLast}
        transaction={saved || lastSlip}
        title={saved ? (existing ? "Updated — slip printed" : "Registered — slip printed") : "Reprint slip"}
        onClose={() => (saved ? handleDone() : setShowLast(false))}
        onDone={saved ? handleDone : () => setShowLast(false)}
        onNew={saved ? resetAll : undefined}
        doneBusy={doneBusy} />

      {/* Rendered offscreen only while a saved visit is in hand: the HTML fallback needs a real element
          to print, and it must carry the SAVED receipt number, not the preview's placeholders. */}
      <div style={{ position: "fixed", left: -10000, top: 0 }} aria-hidden="true">
        <div ref={printRef}>{(saved || lastSlip) ? <Slip transaction={saved || lastSlip} /> : null}</div>
      </div>
    </div>
  );
};
