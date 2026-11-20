import { useState, useEffect, useContext, useRef } from "react";
import { InputText } from "primereact/inputtext";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";
import { InputSwitch } from "primereact/inputswitch";
import { Calendar } from "primereact/calendar";
import { Message } from "primereact/message";
import { TabView, TabPanel } from "primereact/tabview";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { useFillViewport } from "@/hooks/useFillViewport";
import { settingsApi } from "@/features/settings/api/settingApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import {
  SERVICES, SERVICE_KEYS, normalizePatientTypes, normalizePatientType, ruleFor, ruleForItem, itemKey,
  describeRule,
} from "@/features/settings/utils/patientBilling";
import { Box, Num, BoxFooter, RowSave } from "@/features/settings/components/setup/Box";
import { CategoryPricing, categoryModeOf } from "@/features/settings/components/setup/CategoryPricing";
import { LabCatalogueTree } from "@/features/lm/components/LabCatalogueTree";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

// "HH:mm" <-> Date helpers for the time picker.
const timeToDate = (hm) => { const [h, m] = (hm || "18:00").split(":").map(Number); const d = new Date(); d.setHours(h || 0, m || 0, 0, 0); return d; };
const dateToTime = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())}`; };
const to12h = (hm) => { const [h, m] = `${hm || "18:00"}`.split(":").map(Number); const H = ((h || 0) % 12) || 12; return `${H}:${`${m || 0}`.padStart(2, "0")} ${(h || 0) < 12 ? "AM" : "PM"}`; };

// A rule at a glance, for the read-only view: green = exempt, grey = full price, amber = reduced.
const ruleTone = (rule) => rule.mode === "free"
  ? { background: "#dcfce7", color: "#15803d" }
  : rule.mode === "charge" ? { background: "#f1f5f9", color: "#475569" }
    : { background: "#fef3c7", color: "#b45309" };

/**
 * A catalogue item needs a STABLE id from the moment it is added, not from the moment it is saved.
 * Ids are what a category's own price points at; if a new row had no id until the server assigned one,
 * pricing it and then renaming it in the same session would silently detach the price.
 */
const newId = () => `i-new-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Hospital Setup — ONE screen, the tabs are the fee categories, and every tab is the same four boxes.
 *
 *   Civil / …     one tab per category — the four boxes holding what THAT category pays
 *   +             adds another category (the one dialog here: a stray click must not create one)
 *   Base Prices   General OPD · Emergency · Specialist list · Laboratory list, pushed to the far
 *                 RIGHT because it is the hospital's reference price list, not the daily job
 *
 * Apart from adding a category, nothing opens a dialog. Names and prices are typed where they are
 * shown, rows are added and removed in place, and ONE Save at the top writes the lot — so a
 * half-finished edit can be abandoned by leaving, and nothing reaches a desk until it is saved.
 *
 * What is NOT here: whether the hospital is government or private (System Config → Hospital Type, set
 * once at commissioning) and anything about whether a patient's card is active (a per-visit question,
 * answered at the registration desk).
 */
export const HospitalSetup = () => {
  const { isAdmin, staffRole } = useAuth();
  const { settings, setSettings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const canEditClosing = isAdmin || staffRole === "admin"; // Super Admin or MS

  const [opdFee, setOpdFee] = useState(0);
  const [specialtyTypes, setSpecialtyTypes] = useState([]);
  const [labTests, setLabTests] = useState([]);
  const [patientTypes, setPatientTypes] = useState([]);
  const [closingTime, setClosingTime] = useState("18:00");
  const [opdUniversal, setOpdUniversal] = useState(true);
  const [hospitalType, setHospitalType] = useState("government");
  const [consultationFee, setConsultationFee] = useState(0);
  const [baseline, setBaseline] = useState("");
  // The last-saved state as an object — a per-item save applies its one change on top of THIS,
  // never on top of the screen, so it cannot smuggle in a half-finished edit from another row.
  const [savedState, setSavedState] = useState(null);
  const [savingKey, setSavingKey] = useState(null);   // which single item is being saved
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState(0);
  // The add-category dialog: { name, mode, error } while open, null when closed.
  const [catDraft, setCatDraft] = useState(null);
  const isPrivate = hospitalType === "private";

  // The screen fills the viewport: the lists scroll inside their own boxes, the page never does.
  const screenRef = useRef(null);
  const screenHeight = useFillViewport(screenRef, { gap: 40 });

  // Everything the Save button writes, as one comparable value — the dirty check and the payload.
  const snapshot = (o) => JSON.stringify({
    opdFee: Number(o.opdFee) || 0,
    opdUniversal: !!o.opdUniversal,
    closingTime: o.closingTime,
    specialtyTypes: o.specialtyTypes,
    labTests: o.labTests,
    patientTypes: o.patientTypes,
  });

  /*
   * A REFRESH MUST NEVER SWALLOW WORK IN PROGRESS.
   *
   * `settings` changes for several reasons: this screen saved, ANOTHER desk saved (the server pushes a
   * "settings" event), or the window regained focus. Rebuilding the whole screen from it — which is
   * what this effect used to do — throws away whatever the admin is part-way through typing. Saving one
   * row made that obvious: the save pushed an event, the event refetched, and a half-finished price in
   * a different row silently reverted.
   *
   * So each field is merged rather than replaced: a field the admin has NOT touched since the last save
   * takes the incoming value, and a field they HAVE touched is left exactly as they left it.
   */
  const savedRef = useRef(null);   // the last-saved snapshot, to tell "untouched" from "edited"

  useEffect(() => {
    const incoming = {
      opdFee: Number(settings?.opdFee ?? settings?.hospitalFee ?? 0),
      opdUniversal: settings?.opdFeeUniversal !== false,
      closingTime: /^([01]\d|2[0-3]):([0-5]\d)$/.test(settings?.closingTime || "") ? settings.closingTime : "18:00",
      specialtyTypes: Array.isArray(settings?.specialtyTypes) ? settings.specialtyTypes.map((s) => ({ ...s })) : [],
      labTests: Array.isArray(settings?.labTests) ? settings.labTests.map((t) => ({ ...t })) : [],
      // Normalizing back-fills the per-service billing on categories saved before it existed, and
      // folds a legacy "Service Card" into "Government Employee".
      patientTypes: normalizePatientTypes(settings?.patientTypes),
    };
    const prev = savedRef.current;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    // Keep the local value when it has drifted from the last save — that drift IS the user's edit.
    const merge = (local, prevSaved, next) => (prev && !same(local, prevSaved) ? local : next);

    setOpdFee((cur) => merge(cur, prev?.opdFee, incoming.opdFee));
    setOpdUniversal((cur) => merge(cur, prev?.opdUniversal, incoming.opdUniversal));
    setClosingTime((cur) => merge(cur, prev?.closingTime, incoming.closingTime));
    setSpecialtyTypes((cur) => merge(cur, prev?.specialtyTypes, incoming.specialtyTypes));
    setLabTests((cur) => merge(cur, prev?.labTests, incoming.labTests));
    setPatientTypes((cur) => merge(cur, prev?.patientTypes, incoming.patientTypes));

    savedRef.current = incoming;
    setSavedState(incoming);
    setBaseline(snapshot(incoming));
    setHospitalType(settings?.hospitalType === "private" ? "private" : "government");
    setConsultationFee(Number(settings?.consultationFee ?? 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const current = snapshot({ opdFee, opdUniversal, closingTime, specialtyTypes, labTests, patientTypes });
  const dirty = !!baseline && current !== baseline;

  // Deleting the last category, or a reload returning fewer, must never leave the view on a tab index
  // that no longer exists — TabView would render an empty panel with no way back.
  useEffect(() => {
    // Tabs are: categories (0…N-1) · "+" (N) · Base Prices (N+1).
    if (tab > patientTypes.length + 2) setTab(Math.max(0, patientTypes.length + 2));
  }, [patientTypes.length, tab]);

  // Leaving with unsaved work is the one way this screen can lose an edit, so the browser asks.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = async () => {
    setSaving(true);
    try {
      if (closingTime !== (settings?.closingTime || "18:00")) {
        await settingsApi.updateClosing({ closingTime });
      }
      const res = await settingsApi.updateFeeConfig({
        opdFee: Number(opdFee) || 0,
        opdFeeUniversal: !!opdUniversal,
        specialtyTypes: specialtyTypes.filter((s) => (s.name || "").trim()),
        labTests: labTests.filter((t) => (t.name || "").trim()),
        patientTypes: patientTypes.filter((p) => (p.name || "").trim()),
      });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: "The reception desks now charge these prices.", life: 2800 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Could not save", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally { setSaving(false); }
  };

  /**
   * SAVE ONE THING.
   *
   * Every row on this screen also carries its own save, because "change one price and commit it" is the
   * commonest job here and making it wait behind a whole-screen Save is what made the old screen feel
   * heavy. The change is applied to the LAST SAVED state, not to the screen — so saving one row can
   * never quietly push a half-typed edit from a different row out to the reception desks.
   *
   * @param {string} key    identifies the row, so only its own button spins
   * @param {string} label  what to tell the user was saved
   * @param {(draft: object) => void} mutate  applies just this row's change to a copy of the saved state
   */
  const saveOne = async (key, label, mutate) => {
    if (!savedState) return;
    const draft = JSON.parse(JSON.stringify(savedState));
    mutate(draft);
    setSavingKey(key);
    try {
      const res = await settingsApi.updateFeeConfig({
        opdFee: Number(draft.opdFee) || 0,
        opdFeeUniversal: !!draft.opdUniversal,
        specialtyTypes: (draft.specialtyTypes || []).filter((x) => (x.name || "").trim()),
        labTests: (draft.labTests || []).filter((x) => (x.name || "").trim()),
        patientTypes: (draft.patientTypes || []).filter((x) => (x.name || "").trim()),
      });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      setSavedState(draft);
      setBaseline(snapshot(draft));
      showGlobalToast({ severity: "success", summary: "Saved", detail: `${label} saved.`, life: 2000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Could not save", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally { setSavingKey(null); }
  };

  /** The saved copy of one catalogue item, matched by its stable id (falling back to name). */
  const savedItem = (kind, item) => {
    const list = (kind === "spec" ? savedState?.specialtyTypes : savedState?.labTests) || [];
    return list.find((x) => (item.id && x.id === item.id) || (!item.id && x.name === item.name)) || null;
  };

  /** Has this catalogue row been edited since it was last saved? */
  const itemDirty = (kind, item, priceKey) => {
    const was = savedItem(kind, item);
    if (!was) return true;                                   // a brand-new row
    return `${was.name || ""}` !== `${item.name || ""}` || Number(was[priceKey]) !== Number(item[priceKey]);
  };

  /** Commit one catalogue row — its name and its price, nothing else. */
  const saveItemRow = (kind, item, priceKey) => saveOne(
    `${kind}:${item.id || item.name}`,
    `“${(item.name || "").trim() || "Item"}”`,
    (draft) => {
      const list = kind === "spec" ? (draft.specialtyTypes ||= []) : (draft.labTests ||= []);
      const at = list.findIndex((x) => (item.id && x.id === item.id) || (!item.id && x.name === item.name));
      const row = { ...(at >= 0 ? list[at] : {}), id: item.id, name: item.name, [priceKey]: Number(item[priceKey]) || 0 };
      if (at >= 0) list[at] = row; else list.push(row);
    },
  );

  /* ---- One category's own prices --------------------------------------------------------------
     A category row is dirty when what THIS category pays for that service differs from the saved copy.
     Comparing the effective rule (not the raw override) is what makes "I set it back to standard" count
     as a change rather than as nothing. */
  const savedCategory = (name) => (savedState?.patientTypes || []).find(
    (p) => `${p.name}`.trim().toLowerCase() === `${name}`.trim().toLowerCase()) || null;

  const ruleSig = (r) => `${r?.mode}:${Number(r?.value) || 0}:${r?.method}`;

  const categoryRuleDirty = (type, service, item) => {
    const was = savedCategory(type.name);
    if (!was) return true;                                   // category not saved yet
    const a = item ? ruleForItem(type, service, item) : ruleFor(type, service);
    const b = item ? ruleForItem(was, service, item) : ruleFor(was, service);
    return ruleSig(a) !== ruleSig(b);
  };

  /** Commit ONE service's price for ONE category. */
  const saveCategoryRule = (type, service, item, label) => saveOne(
    `cat:${type.name}:${service}:${item ? itemKey(item) : "-"}`,
    label,
    (draft) => {
      draft.patientTypes ||= [];
      let at = draft.patientTypes.findIndex((p) => `${p.name}`.trim().toLowerCase() === `${type.name}`.trim().toLowerCase());
      if (at < 0) { draft.patientTypes.push({ name: type.name, requiresCard: type.requiresCard, cardLabel: type.cardLabel, billing: {} }); at = draft.patientTypes.length - 1; }
      const target = draft.patientTypes[at];
      target.billing ||= {};
      const live = ruleFor(type, service);
      if (!item) {
        target.billing[service] = { mode: live.mode, value: live.value, method: live.method, items: target.billing[service]?.items || {} };
        return;
      }
      const svc = target.billing[service] || {};
      svc.items ||= {};
      const key = itemKey(item);
      const overrides = ruleFor(type, service).items || {};
      const own = overrides[key] || overrides[item.name];
      // No override on screen means "follow the standard price" — so the saved one must go.
      if (!own) { delete svc.items[key]; delete svc.items[item.name]; }
      else svc.items[key] = { mode: own.mode, value: own.value, method: own.method };
      target.billing[service] = { mode: svc.mode ?? live.mode, value: svc.value ?? 0, method: svc.method ?? live.method, items: svc.items };
    },
  );

  // Non-admins get the same information, read-only — they still need to know what the desks charge.
  if (!isAdmin) {
    const types = normalizePatientTypes(settings?.patientTypes);
    return (
      <div className="w-full max-w-4xl mx-auto space-y-3">
        <div className="text-2xl font-bold flex items-center gap-2"><i className="pi pi-building" style={{ color: "#2563eb" }} /> Hospital Setup</div>
        <Message severity="info" text="Fees and patient categories are managed by the Super Admin." className="justify-start" />
        <div className="card p-5 space-y-3 text-sm">
          <div>General OPD fee: <b>{pkr(settings?.opdFee)}</b> · Emergency: <b>Free</b></div>
          <div>Specialist types: <b>{(settings?.specialtyTypes || []).map((s) => `${s.name} (${pkr(s.fee)})`).join(", ") || "—"}</b></div>
          <div className="pt-1 font-semibold">Patient categories</div>
          {types.map((p) => (
            <div key={p.name} className="flex flex-wrap items-center gap-1.5">
              <b className="min-w-[9rem]">{p.name}</b>
              {SERVICES.map((sv) => {
                const rule = ruleFor(p, sv.key);
                return (
                  <span key={sv.key} className="text-[11px] rounded-full px-2 py-0.5" style={ruleTone(rule)}>
                    {sv.label}: {describeRule(rule)}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
        <div className="card p-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1">Day-end closing time</label>
            <Calendar value={timeToDate(closingTime)} onChange={(e) => e.value && setClosingTime(dateToTime(e.value))}
              timeOnly hourFormat="12" showIcon icon="pi pi-clock" className="w-40" disabled />
          </div>
          <div className="text-xs text-gray-500 ml-auto">Current: <b>{to12h(closingTime)}</b></div>
        </div>
      </div>
    );
  }

  // ---- Catalogue editing — every field in place, nothing in a dialog ----------------------------
  const setItem = (kind, i, patch) => {
    const set = kind === "spec" ? setSpecialtyTypes : setLabTests;
    set((list) => list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  };
  const addItem = (kind) => {
    const set = kind === "spec" ? setSpecialtyTypes : setLabTests;
    const blank = kind === "spec" ? { id: newId(), name: "", fee: 0 } : { id: newId(), name: "", price: 0 };
    set((list) => [...list, blank]);
  };
  /**
   * Removing a catalogue item takes every category's price for it along. An orphaned price can never
   * apply again, and leaving it behind would make a future item of the same name inherit a rule nobody
   * remembers setting.
   */
  const removeItem = (kind, i) => {
    const serviceKey = kind === "spec" ? "specialist" : "laboratory";
    const list = kind === "spec" ? specialtyTypes : labTests;
    const gone = list[i];
    (kind === "spec" ? setSpecialtyTypes : setLabTests)((l) => l.filter((_, j) => j !== i));
    if (!gone) return;
    setPatientTypes((types) => types.map((p) => {
      const rule = ruleFor(p, serviceKey);
      const items = { ...(rule.items || {}) };
      if (!items[gone.id] && !items[gone.name]) return p;
      delete items[gone.id];
      delete items[gone.name];
      return { ...p, billing: { ...(p.billing || {}), [serviceKey]: { ...rule, items } } };
    }));
  };

  // ---- Categories ------------------------------------------------------------------------------
  const patchCategory = (index, updater) =>
    setPatientTypes((list) => list.map((p, j) => (j === index ? normalizePatientType(updater(p)) : p)));
  // The name is typed straight into the header, so it is NOT normalized on every keystroke — that
  // would re-derive the card requirement from a half-typed word.
  const renameCategory = (index, name) =>
    setPatientTypes((list) => list.map((p, j) => (j === index ? { ...p, name } : p)));
  /**
   * ADDING A CATEGORY ASKS FIRST.
   *
   * The "+" used to create "Category 4" on the spot. One stray click plus a Save and a meaningless
   * category is live at the reception desk — which is exactly what happened once during testing. It now
   * opens a dialog, so nothing exists until a name has been typed and confirmed.
   */
  const addCategory = (name, startMode) => {
    const clean = `${name || ""}`.trim();
    if (!clean) return { error: "Enter a name for the category." };
    if (/^free$/i.test(clean)) {
      return { error: "“Free” is how a category is billed, not a category. Add it under its real name and set it to Completely free." };
    }
    if (patientTypes.some((p) => p.name.trim().toLowerCase() === clean.toLowerCase())) {
      return { error: `“${clean}” is already a patient category.` };
    }
    const rule = startMode === "free"
      ? { mode: "free", value: 0, method: "cash" }
      : { mode: "charge", value: 0, method: "cash" };
    const next = normalizePatientType({
      name: clean,
      billing: SERVICE_KEYS.reduce((a, k) => ({ ...a, [k]: { ...rule } }), {}),
    });
    setPatientTypes((list) => {
      const out = [...list, next];
      setTab(out.length - 1);   // land on it — pricing it is the next job
      return out;
    });
    return { ok: true };
  };
  /** Dialog confirm — adds only if the name is usable, otherwise shows why inside the dialog. */
  const confirmAddCategory = () => {
    const res = addCategory(catDraft?.name, catDraft?.mode);
    if (res?.error) { setCatDraft((d) => ({ ...d, error: res.error })); return; }
    setCatDraft(null);
  };

  const removeCategory = (index) => {
    setPatientTypes((list) => {
      const next = list.filter((_, j) => j !== index);
      setTab((t) => Math.max(0, Math.min(t, next.length + 1)));
      return next;
    });
  };

  const generalBase = isPrivate ? Number(consultationFee) || 0 : Number(opdFee) || 0;
  const generalLabel = isPrivate ? "Consultation" : "General OPD";
  const specTotal = specialtyTypes.reduce((s, x) => s + (Number(x.fee) || 0), 0);
  const labTotal = labTests.reduce((s, x) => s + (Number(x.price) || 0), 0);

  /** One editable catalogue row: number, name, price, remove. */
  const catalogueRow = (kind, x, i, priceKey) => {
    const key = `${kind}:${x.id || x.name}`;
    return (
      <div key={x.id || i} className="flex items-center gap-2 px-3 py-1.5" style={{ borderBottom: "1px solid #f8fafc" }}>
        <Num n={i + 1} />
        <InputText value={x.name || ""} onChange={(e) => setItem(kind, i, { name: e.target.value })}
          placeholder={kind === "spec" ? "Specialty name" : "Test name"}
          className="flex-1 min-w-0" style={{ fontSize: "0.85rem", padding: "0.3rem 0.5rem" }} />
        <InputNumber value={Number(x[priceKey]) || 0} onValueChange={(e) => setItem(kind, i, { [priceKey]: e.value ?? 0 })}
          min={0} mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK"
          minFractionDigits={0} maxFractionDigits={0}
          inputClassName="w-full text-right font-semibold" style={{ width: "8.5rem" }} />
        {/* Save just this specialty/test — name and price — without touching anything else. */}
        <RowSave dirty={itemDirty(kind, x, priceKey) && !!(x.name || "").trim()}
          busy={savingKey === key} onSave={() => saveItemRow(kind, x, priceKey)}
          title={`Save “${(x.name || "").trim() || "this row"}” now`} />
        <Button icon="pi pi-trash" rounded text severity="danger" style={{ width: "1.9rem", height: "1.9rem" }}
          tooltip="Remove" tooltipOptions={{ position: "left" }} onClick={() => removeItem(kind, i)} />
      </div>
    );
  };

  /*
   * TAB ORDER: the categories first, then "+", then Base Prices pushed to the far right.
   *
   * Base Prices used to lead, which put the thing you rarely touch in front of the thing you came for.
   * The categories are the everyday work; the hospital's own price list is reference, so it sits apart
   * at the right-hand end (see `.hms-tab-right`).
   */
  const addTabIndex = patientTypes.length;
  const onTabChange = (e) => {
    // The "+" is a button shaped like a tab: it opens the dialog instead of selecting an empty panel.
    if (e.index === addTabIndex) { setCatDraft({ name: "", mode: "standard", error: "" }); return; }
    setTab(e.index);
  };

  return (
    <div ref={screenRef} className="w-full flex flex-col" style={{ height: screenHeight }}>
      {/* ===== HEADER — identity and the ONE Save button for the whole screen ===== */}
      <div className="flex items-center gap-3 shrink-0 mb-3">
        <span className="flex items-center justify-center h-10 w-10 rounded-xl shrink-0" style={{ background: "#2563eb", color: "#fff" }}>
          <i className="pi pi-building" style={{ fontSize: "1.15rem" }} />
        </span>
        <div className="min-w-0">
          <div className="text-xl font-bold leading-tight">Hospital Setup</div>
          <div className="text-xs text-gray-500 truncate">
            Each tab is a patient category and what it pays. Base Prices, on the right, is the hospital's own price list.
          </div>
        </div>
        {dirty && (
          <span className="ml-auto text-[11px] font-semibold rounded-full px-2.5 py-1 shrink-0 flex items-center gap-1.5"
            style={{ background: "#fef3c7", color: "#b45309" }}>
            <i className="pi pi-exclamation-circle" style={{ fontSize: "0.65rem" }} /> Unsaved changes
          </span>
        )}
        <Button label={saving ? "Saving…" : "Save"} icon="pi pi-check" onClick={save} loading={saving}
          disabled={!dirty} className={dirty ? "shrink-0" : "ml-auto shrink-0"} />
      </div>

      <TabView activeIndex={tab} onTabChange={onTabChange} className="flex-1 min-h-0 hms-fill-tabs hms-tabs-nogrow hms-setup-tabs">

        {/* ===== ONE TAB PER CATEGORY — the same four boxes ===== */}
        {patientTypes.map((p, i) => (
          <TabPanel key={i} header={p.name || "Untitled"}
            leftIcon={`${categoryModeOf(p, opdUniversal) === "free" ? "pi pi-verified" : p.requiresCard ? "pi pi-id-card" : "pi pi-user"} mr-2`}>
            <CategoryPricing
              type={p}
              generalBase={generalBase}
              generalLabel={generalLabel}
              opdUniversal={opdUniversal}
              onUnlockOpd={() => setOpdUniversal(false)}
              specialtyTypes={specialtyTypes}
              labTests={labTests}
              onPatch={(updater) => patchCategory(i, updater)}
              onRename={(name) => renameCategory(i, name)}
              onDelete={() => removeCategory(i)}
              isRowDirty={(service, item) => categoryRuleDirty(p, service, item)}
              onSaveRow={(service, item, label) => saveCategoryRule(p, service, item, label)}
              savingKey={savingKey}
              canDelete={patientTypes.length > 1}
            />
          </TabPanel>
        ))}

        <TabPanel header="Add category" leftIcon="pi pi-plus mr-2" />

        {/* ===== BASE PRICES — the same four boxes, holding the hospital's own prices ===== */}
        <TabPanel header="Base Prices" leftIcon="pi pi-tags mr-2" headerClassName="hms-tab-right">
          <div className="h-full flex flex-col gap-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 shrink-0 auto-rows-fr">
              <Box icon="pi pi-money-bill" title={isPrivate ? "Consultation Fee" : "General OPD Fee"}
                sub={isPrivate ? "Set in System Config → Hospital Type" : "Charged once at the reception desk"}
                style={{ minHeight: "4.75rem" }}
                right={isPrivate
                  ? <span className="text-lg font-extrabold shrink-0" style={{ color: "#2563eb" }}>{pkr(consultationFee)}</span>
                  : (
                    <InputNumber value={opdFee} onValueChange={(e) => setOpdFee(e.value ?? 0)} min={0}
                      mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK"
                      minFractionDigits={0} maxFractionDigits={0}
                      inputClassName="w-full text-right font-bold" style={{ width: "8.5rem" }} />
                  )}>
                <label className="flex items-center gap-2 px-3 py-2 text-[11px] text-gray-600">
                  <InputSwitch checked={opdUniversal} onChange={(e) => setOpdUniversal(e.value)} />
                  <span>
                    <b>Everyone pays it.</b> Off: each category sets its own {isPrivate ? "consultation" : "General OPD"} price.
                  </span>
                </label>
              </Box>

              <Box icon="pi pi-bolt" tint="#fdf2f2" ink="#b4413c" title="Emergency OPD"
                sub="Every service and test is free" style={{ minHeight: "4.75rem" }}
                right={<span className="text-lg font-extrabold shrink-0" style={{ color: "#b4413c" }}>FREE</span>}>
                <div className="px-3 py-2 text-[11px] text-gray-500">
                  Free by hospital rule, for every patient category. It is never billed and never priced.
                </div>
              </Box>

              <Box icon="pi pi-clock" tint="#eef2ff" ink="#4f46e5" title="Day-End Closing"
                sub="Closing before this needs a reason" style={{ minHeight: "4.75rem" }}
                right={(
                  <Calendar value={timeToDate(closingTime)} onChange={(e) => e.value && setClosingTime(dateToTime(e.value))}
                    timeOnly hourFormat="12" showIcon icon="pi pi-clock" disabled={!canEditClosing}
                    inputStyle={{ width: "6rem" }} className="shrink-0" />
                )}>
                <div className="px-3 py-2 text-[11px] text-gray-500">Currently <b>{to12h(closingTime)}</b>.</div>
              </Box>
            </div>

            <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-2 xl:grid-rows-1 gap-3">
              <Box icon="pi pi-user-plus" title="Specialist OPD Fees" count={specialtyTypes.length}
                sub="Each specialty's standard fee"
                right={<Button icon="pi pi-plus" label="Add" size="small" outlined className="shrink-0" onClick={() => addItem("spec")} />}
                footer={<BoxFooter><span className="text-gray-500">{specialtyTypes.length} specialties</span><span className="text-gray-700">Total {pkr(specTotal)}</span></BoxFooter>}>
                {specialtyTypes.length === 0
                  ? <div className="p-4 text-sm text-gray-400">No specialties yet — press <b>Add</b> and type the name and fee.</div>
                  : specialtyTypes.map((x, i) => catalogueRow("spec", x, i, "fee"))}
              </Box>

              <Box icon="pi pi-flask" title="Laboratory Prices" count={labTests.length}
                sub="Each test's standard price"
                right={<Button icon="pi pi-plus" label="Add" size="small" outlined className="shrink-0" onClick={() => addItem("lab")} />}
                footer={<BoxFooter><span className="text-gray-500">{labTests.length} tests</span><span className="text-gray-700">Total {pkr(labTotal)}</span></BoxFooter>}>
                {labTests.length === 0
                  ? <div className="p-4 text-sm text-gray-400">No tests yet — press <b>Add</b> and type the name and price.</div>
                  : labTests.map((x, i) => catalogueRow("lab", x, i, "price"))}
              </Box>
            </div>
          </div>
        </TabPanel>

        {/* ===== LABORATORY CATALOGUE — read-only hierarchy: group > subgroup > test > attributes ===== */}
        <TabPanel header="Lab catalogue" leftIcon="pi pi-sitemap mr-2" headerClassName="hms-tab-right">
          <div className="h-full overflow-auto p-1"><LabCatalogueTree /></div>
        </TabPanel>
      </TabView>

      {/* ===== Add a fee category — the ONE dialog on this screen =====
             Everything else here is edited in place, but creating a category is different: an
             accidental click used to put a live "Category 4" in front of the reception desk. Nothing
             is created until this is confirmed. ===== */}
      <Dialog visible={!!catDraft} onHide={() => setCatDraft(null)} modal draggable={false}
        style={{ width: "27rem", maxWidth: "95vw" }}
        header={<span className="flex items-center gap-2"><i className="pi pi-id-card" /> Add a fee category</span>}>
        {catDraft && (
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Category name</label>
              <InputText value={catDraft.name} autoFocus className="w-full"
                placeholder="e.g. Zakat Case"
                onChange={(e) => setCatDraft((d) => ({ ...d, name: e.target.value, error: "" }))}
                onKeyDown={(e) => { if (e.key === "Enter") confirmAddCategory(); }} />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1.5">How it is billed to start with</label>
              <div className="flex flex-col gap-1.5">
                {[
                  { value: "standard", label: "Pays full price", icon: "pi pi-wallet", ink: "#334155", hint: "The standard price for every service." },
                  { value: "free", label: "Completely free", icon: "pi pi-verified", ink: "#15803d", hint: "Nothing is charged at any desk." },
                ].map((m) => {
                  const on = catDraft.mode === m.value;
                  return (
                    <button key={m.value} type="button" onClick={() => setCatDraft((d) => ({ ...d, mode: m.value }))}
                      className="flex items-start gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-blue-50"
                      style={{ border: `1.5px solid ${on ? m.ink : "#e2e8f0"}`, background: on ? `${m.ink}0f` : "#fff" }}>
                      <i className={m.icon} style={{ color: on ? m.ink : "#94a3b8", marginTop: 3, fontSize: "0.8rem" }} />
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold" style={{ color: on ? m.ink : "#334155" }}>{m.label}</span>
                        <span className="block text-[11px] text-gray-500">{m.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="text-[11px] text-gray-400 mt-1">You can change this, and price each service, in the category&apos;s own tab.</div>
            </div>

            {catDraft.error && (
              <div className="text-[11px] font-semibold rounded-lg px-2.5 py-2 flex items-start gap-1.5"
                style={{ background: "#fef2f2", color: "#b91c1c" }}>
                <i className="pi pi-exclamation-circle" style={{ fontSize: "0.7rem", marginTop: 1 }} />{catDraft.error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button label="Cancel" severity="secondary" outlined onClick={() => setCatDraft(null)} />
              <Button label="Add category" icon="pi pi-check" onClick={confirmAddCategory} disabled={!catDraft.name.trim()} />
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
