import { useState, useEffect, useContext, useRef, useMemo } from "react";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { InputSwitch } from "primereact/inputswitch";
import { SelectButton } from "primereact/selectbutton";
import { Dropdown } from "primereact/dropdown";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useAuth } from "@/hooks/useAuth";
import { settingsApi } from "@/features/settings/api/settingApi";
import { useSettings } from "@/hooks/useSettings";
import { printTransactionSlip, pagePrefsOf, pageLayoutOf, composePageSlipHtml } from "@/features/feecollection/printSlip";
import { looksThermalPrinter, escposLayout } from "@/utils/printReceipt";
import { normalizeRollWidth } from "@/utils/printEngine";
import { printPageDoc } from "@/utils/printDocument";
import { escposForTransaction } from "@/features/feecollection/escposSlips";
import { OutDoorTicket } from "@/features/feecollection/components/OutDoorTicket";
import { PatientHistorySheet } from "@/features/feecollection/components/PatientHistorySheet";
import { LabTicket } from "@/features/feecollection/components/LabTicket";

/**
 * PRINTING — the ONE printing screen for every role, draft-and-SAVE.
 *
 * Interactive rows are plain markup on purpose: they were previously PrimeReact DataTable body
 * templates, and DataTable can skip re-rendering its body when its own props are unchanged — a
 * selected format then LOOKED like it snapped back to Thermal because the stale body was still on
 * screen. Plain rows re-render with the component, always.
 *
 * ROLES: Super Admin / MS edit the hospital configuration (per-desk doc types + page preferences +
 * override permission); desks see the same configuration read-only, pick THIS machine's printer,
 * and can TEST any detected printer with one click.
 */
const FORMAT_LABEL = { thermal: "Thermal roll", a5: "A5 page", a4: "A4 page" };
// Real paper dimensions — shown wherever a format is picked, so "A5 vs A4" is a size decision,
// not two lookalike buttons (A5 is exactly half an A4 sheet).
const FORMAT_SIZE = { thermal: "58 / 80 mm roll — width set per machine below", a5: "148 × 210 mm — half of A4", a4: "210 × 297 mm — full sheet" };
const looksThermal = looksThermalPrinter; // shared with printEscpos's garbage guard
const fitsFormat = (pr, fmt) => (fmt === "thermal" ? looksThermal(pr) : !looksThermal(pr));
// Trust the main process's platform-normalised `ready` flag; fall back to accepting BOTH status
// conventions (Windows idle 0, CUPS idle/processing 3/4) so a connected Linux printer is never
// mislabelled "Check". See main.js printerReady for why a raw `status === 0` test was wrong.
const isReady = (p) => {
  if (typeof p?.ready === "boolean") return p.ready;
  const s = Number(p?.status);
  if (!Number.isFinite(s)) return true;
  return s === 0 || s === 3 || s === 4;
};

const FORMAT_CHOICES = [
  { label: "Thermal roll", value: "thermal" },
  { label: "A5", value: "a5" },
  { label: "A4", value: "a4" },
];
const DESK_CONFIG_ROWS = [
  { key: "general", desk: "General OPD", form: "Out-Door Patient Ticket" },
  { key: "emergency", desk: "Emergency OPD", form: "Patient History Sheet" },
  { key: "specialist", desk: "Specialist OPD", form: "Out-Door Patient Ticket" },
  { key: "laboratory", desk: "Laboratory", form: "Laboratory Receipt" },
];
const OVERRIDE_OPTS = [
  { label: "Assigned", value: "" },
  { label: "Thermal", value: "thermal" },
  { label: "A5", value: "a5" },
  { label: "A4", value: "a4" },
];
const DEFAULT_DESKS = { general: "thermal", emergency: "thermal", specialist: "thermal", laboratory: "thermal" };
const DEFAULT_PAGE = { orientation: "portrait", margin: "normal", copies: 1 };

// A representative visit for test printing — through the real pipeline, so what comes out is
// exactly what a live registration prints.
const TEST_TXN = {
  receiptNumber: "T-0000-TEST", orderNumber: "T-0000-TEST", tokenNumber: 99,
  patient_name: "TEST SLIP — NOT A PATIENT", patient_ref: "P-000000", patient_gender: "male", patient_age: 30,
  patient_type: "Civil", patient_district: "Bagh",
  category: { name: "General OPD", code: "general", billingType: "flat" },
  opd: { name: "General OPD" },
  fee: { base: 20, tests: [], discount: 0, total: 20 }, grandTotal: 20, paidAmount: 20,
  paymentMethod: "cash", paymentStatus: "paid",
  createdByUser: { name: "Printer Test" }, createdAt: new Date().toISOString(),
};

const SectionTitle = ({ icon, children, right }) => (
  <div className="flex items-center gap-2 mb-2">
    <span className="flex items-center justify-center h-7 w-7 rounded-lg shrink-0" style={{ background: "#eff6ff", color: "#2563eb" }}>
      <i className={icon} style={{ fontSize: "0.85rem" }} />
    </span>
    <span className="font-semibold text-sm">{children}</span>
    {right ? <span className="ml-auto">{right}</span> : null}
  </div>
);

const machineDraftOf = (cs) => {
  const roll = normalizeRollWidth(cs?.rollWidthMm);
  return {
    printer: cs?.defaultPrinter || "",
    rawMode: cs?.thermalRaw !== false,
    qrBeside: cs?.qrBeside !== false,
    roll,
    cols: cs?.paperCols || (roll === 58 ? 32 : 42),
    writing: cs?.writingInches ?? 8,
    formatOverride: ["thermal", "a5", "a4"].includes(cs?.slipFormat) ? cs.slipFormat : "",
  };
};
const policyDraftOf = (settings) => ({
  desks: { ...DEFAULT_DESKS, ...(settings?.printPolicy?.desks || {}) },
  allowDeskOverride: !!settings?.printPolicy?.allowDeskOverride,
  page: { ...DEFAULT_PAGE, ...(settings?.printPolicy?.page || {}) },
  // Once everything is set the way the hospital wants it, lock this section against accidental
  // changes (a stray click reassigning a desk's format mid-shift). A server-side flag, not local to
  // one computer — it should read the same "locked" on every machine, same as the policy it guards.
  locked: !!settings?.printPolicy?.locked,
});

export const PrinterSelector = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { settings, setSettings } = useSettings();
  const { isAdmin, staffRole } = useAuth();
  const canEditPolicy = isAdmin || staffRole === "admin";

  const [printers, setPrinters] = useState(null);
  const [deskType, setDeskType] = useState("");
  const [busy, setBusy] = useState(false);
  const [testingPrinter, setTestingPrinter] = useState("");
  const [onlyMatching, setOnlyMatching] = useState(false);
  const testSlipRef = useRef(null);

  // DRAFT vs SAVED — every control edits the draft; Save persists; Discard restores saved.
  const [machineSaved, setMachineSaved] = useState(machineDraftOf(null));
  const [machine, setMachine] = useState(machineDraftOf(null));
  const [policySaved, setPolicySaved] = useState(policyDraftOf(null));
  const [policyDraft, setPolicyDraft] = useState(policyDraftOf(null));

  const load = async () => {
    setPrinters((await window.electronAPI?.getPrinters?.()) || []);
    try {
      const cs = await window.electronAPI?.getClientSettings?.();
      const d = machineDraftOf(cs);
      setMachineSaved(d); setMachine(d);
    } catch { /* keep defaults */ }
    try {
      const u = await window.electronAPI?.getUserData?.();
      setDeskType(u?.opdType || "");
    } catch { /* ignore */ }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  // Central policy arrives (and refreshes live). The guard reads a REF (always current) and the
  // sync is keyed on the policy VALUE, so a refetch returning the same policy under a new object
  // identity never touches an in-progress draft.
  const policyDirty = JSON.stringify(policyDraft) !== JSON.stringify(policySaved);
  const policyDirtyRef = useRef(false);
  policyDirtyRef.current = policyDirty;
  const policyJson = JSON.stringify(settings?.printPolicy || null);
  useEffect(() => {
    const fresh = policyDraftOf(settings);
    setPolicySaved(fresh);
    if (!policyDirtyRef.current) setPolicyDraft(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [policyJson]);

  const machineDirty = JSON.stringify(machine) !== JSON.stringify(machineSaved);
  const dirty = machineDirty || (canEditPolicy && policyDirty);
  const setM = (patch) => setMachine((m) => ({ ...m, ...patch }));
  const setDesk = (key, v) => setPolicyDraft((p) => ({ ...p, desks: { ...p.desks, [key]: v } }));
  const setPage = (patch) => setPolicyDraft((p) => ({ ...p, page: { ...p.page, ...patch } }));

  // ---- THE single save ----
  const saveAll = async () => {
    setBusy(true);
    try {
      if (machineDirty) {
        const cs = (await window.electronAPI?.getClientSettings?.()) || {};
        const next = {
          ...cs,
          defaultPrinter: machine.printer,
          thermalRaw: machine.rawMode,
          qrBeside: machine.qrBeside,
          rollWidthMm: machine.roll,
          paperCols: machine.cols,
          writingInches: machine.writing,
        };
        if (machine.formatOverride) next.slipFormat = machine.formatOverride; else delete next.slipFormat;
        await window.electronAPI?.saveClientSettings?.(next);
        setMachineSaved(machine);
      }
      if (canEditPolicy && policyDirty) {
        const res = await settingsApi.updatePrint({ printPolicy: policyDraft });
        setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
        setPolicySaved(policyDraft);
      }
      showGlobalToast({
        severity: "success", summary: "Print settings saved",
        detail: canEditPolicy && policyDirty ? "Applied to every desk immediately." : "Saved for this machine.",
        life: 2500,
      });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Not saved", detail: e?.response?.data?.message || "Could not save the print settings.", life: 3500 });
    } finally { setBusy(false); }
  };
  const discardAll = () => { setMachine(machineSaved); setPolicyDraft(policySaved); };

  // ---- Lock / unlock the hospital print configuration — takes effect immediately (not part of the
  // draft/Save flow above): locking must freeze the section right away, and unlocking must open it
  // back up right away, neither waiting on nor bundled with an unrelated pending edit.
  const toggleLock = async (next) => {
    setBusy(true);
    try {
      const nextPolicy = { ...policyDraft, locked: next };
      const res = await settingsApi.updatePrint({ printPolicy: nextPolicy });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      setPolicyDraft(nextPolicy);
      setPolicySaved(nextPolicy);
      showGlobalToast({
        severity: "success", summary: next ? "Locked" : "Unlocked",
        detail: next ? "Print configuration is locked — unlock it to make the next change." : "Print configuration unlocked — make your change, then lock it again when done.",
        life: 2800,
      });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not change the lock.", life: 3500 });
    } finally { setBusy(false); }
  };

  // ---- Test THIS desk's full pipeline (assigned format + chosen printer) ----
  const printTestSlip = async () => {
    setBusy(true);
    try {
      const testTxn = { ...TEST_TXN, category: { ...TEST_TXN.category, code: deskType || "general" } };
      const ok = await printTransactionSlip(testTxn, settings, {
        htmlEl: testSlipRef.current,
        onFallbackWarn: () => showGlobalToast({ severity: "warn", summary: "Fell back", detail: "The assigned format could not print — sent to the thermal pipeline instead.", life: 4000 }),
      });
      showGlobalToast({
        severity: ok ? "success" : "warn",
        summary: ok ? "Test slip sent" : "Nothing printed",
        detail: ok ? "Check the printer — the slip shows exactly what a live registration prints." : "No printer accepted the job. Pick a printer, Save, and try again.",
        life: 3500,
      });
    } catch {
      showGlobalToast({ severity: "error", summary: "Test print failed", detail: "Could not send the test slip.", life: 3500 });
    } finally { setBusy(false); }
  };

  // ---- Test ONE SPECIFIC printer (any row, any role) — proves the connection before choosing it.
  // Receipt printers get a raw ESC/POS test ticket; page printers get the test slip as an A5 page.
  const testPrinter = async (p) => {
    setTestingPrinter(p.name);
    try {
      let ok = false;
      if (looksThermal(p)) {
        const bytes = escposForTransaction(TEST_TXN, settings, await escposLayout());
        const r = await window.electronAPI?.printRaw?.({ data: Array.from(bytes), deviceName: p.name });
        ok = !!r?.success;
      } else {
        // Page printers get the test slip through the REAL page pipeline (exact A5 mm geometry,
        // safe margins, the dedicated A5 form) — the test proves the same layout a live print uses.
        const layout = pageLayoutOf("a5", { ...pagePrefsOf(settings), landscape: false });
        const r = await printPageDoc({
          innerHTML: composePageSlipHtml(TEST_TXN, settings, "a5", layout, { writingInches: machine.writing }),
          pageSize: "A5", deviceName: p.name, marginMm: layout.marginMm,
        });
        ok = !!r?.success;
      }
      showGlobalToast({
        severity: ok ? "success" : "warn",
        summary: ok ? "Test sent" : "Printer did not accept",
        detail: ok ? `Check "${p.displayName}" — a test ${looksThermal(p) ? "ticket" : "page"} is printing.` : `"${p.displayName}" rejected the job — check its connection/driver.`,
        life: 3500,
      });
    } catch {
      showGlobalToast({ severity: "error", summary: "Test failed", detail: `Could not reach "${p.displayName}".`, life: 3500 });
    } finally { setTestingPrinter(""); }
  };

  // ---- derived (from the DRAFT, so the screen previews exactly what Save will apply) ----
  const assignedFormat = policyDraft.desks?.[deskType] || "thermal";
  const overrideAllowed = !!policyDraft.allowDeskOverride;
  const effectiveFormat = overrideAllowed && machine.formatOverride ? machine.formatOverride : assignedFormat;

  const allPrinters = printers || [];
  const sorted = useMemo(
    () => [...allPrinters].sort((a, b) => Number(fitsFormat(b, effectiveFormat)) - Number(fitsFormat(a, effectiveFormat))),
    [allPrinters, effectiveFormat]
  );
  const list = onlyMatching ? sorted.filter((p) => fitsFormat(p, effectiveFormat)) : sorted;
  const hasPrinter = allPrinters.length > 0;
  const def = allPrinters.find((p) => p.isDefault);
  const chosenPrinter = allPrinters.find((p) => p.name === machine.printer) || null;
  const chosenMismatch = !!chosenPrinter && !fitsFormat(chosenPrinter, effectiveFormat);
  const deskRow = DESK_CONFIG_ROWS.find((r) => r.key === deskType);

  return (
    <div className="space-y-4">
      {/* ===== Header: status + THE Save bar ===== */}
      <div className="rounded-xl p-4 flex items-center gap-3 flex-wrap"
        style={{ background: hasPrinter ? "#ecfdf5" : "#fff7ed", border: `1px solid ${hasPrinter ? "#a7f3d0" : "#fed7aa"}` }}>
        <span className="flex items-center justify-center h-11 w-11 rounded-full text-white shrink-0" style={{ background: hasPrinter ? "#16a34a" : "#f59e0b" }}>
          <i className="pi pi-print" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-semibold flex items-center gap-2 flex-wrap">
            {printers === null ? "Checking for printers…" : hasPrinter ? "Printer connected" : "No printer detected"}
            {dirty && <Tag severity="warning" icon="pi pi-pencil" value="Unsaved changes" />}
          </div>
          <div className="text-sm text-gray-500 truncate">
            {machine.printer
              ? <>Printing to <b>{machine.printer}</b> · slips as <b>{FORMAT_LABEL[effectiveFormat]}</b>{deskRow ? <> · {deskRow.desk}</> : null}</>
              : hasPrinter
                ? `No printer selected — the OS dialog will ask each time${def ? ` (system default: ${def.displayName})` : ""}.`
                : "Connect a printer (or install its driver), then Refresh."}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button label="Refresh" icon="pi pi-refresh" text size="small" onClick={load} disabled={busy} />
          <Button label="Print test slip" icon="pi pi-print" size="small" outlined onClick={printTestSlip}
            disabled={busy || dirty} loading={busy && !testingPrinter}
            tooltip={dirty ? "Save your changes first — the test prints the SAVED setup" : "Prints this desk's own form through the exact live pipeline"}
            tooltipOptions={{ position: "bottom" }} />
          {dirty && <Button label="Discard" icon="pi pi-undo" text severity="secondary" size="small" onClick={discardAll} disabled={busy} />}
          <Button label="Save" icon="pi pi-check" size="small" onClick={saveAll} loading={busy && !testingPrinter} disabled={!dirty} />
        </div>
      </div>

      {chosenMismatch && (
        <div className="text-xs rounded-lg px-3 py-2" style={{ background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a" }}>
          <i className="pi pi-exclamation-triangle mr-1" />
          This desk prints <b>{FORMAT_LABEL[effectiveFormat]}</b>, but "{chosenPrinter.displayName}" looks like
          {effectiveFormat === "thermal" ? " a page printer" : " a receipt printer"} — the slip may come out wrong.
          Pick a {effectiveFormat === "thermal" ? "receipt" : "page"} printer below, then Save and test.
        </div>
      )}

      {/* ===== Hospital print configuration — one table for every role; only admin/MS edit ===== */}
      <div className="rounded-xl border p-4" style={{ borderColor: canEditPolicy ? "#bfdbfe" : "#e5e7eb", background: canEditPolicy ? "#f8fafc" : "#fff" }}>
        <SectionTitle icon="pi pi-shield"
          right={canEditPolicy
            ? (
              <div className="flex items-center gap-2">
                {policyDraft.locked
                  ? <Tag value="Locked" severity="warning" icon="pi pi-lock" />
                  : <Tag value="Super Admin" severity="info" icon="pi pi-lock-open" />}
                <Button label={policyDraft.locked ? "Unlock" : "Lock"}
                  icon={policyDraft.locked ? "pi pi-lock-open" : "pi pi-lock"}
                  size="small" outlined={!policyDraft.locked} severity={policyDraft.locked ? "warning" : undefined}
                  onClick={() => toggleLock(!policyDraft.locked)}
                  disabled={busy || (!policyDraft.locked && dirty)}
                  tooltip={!policyDraft.locked && dirty ? "Save your changes first, then lock." : (policyDraft.locked ? "Unlock to make the next change" : "Lock once everything is set, to prevent an accidental change")}
                  tooltipOptions={{ position: "bottom" }} />
              </div>
            )
            : <Tag value="Assigned by the administrator" severity="secondary" icon="pi pi-lock" />}>
          Hospital print configuration
        </SectionTitle>
        <div className="text-xs text-gray-500 mb-3">
          {canEditPolicy
            ? (policyDraft.locked
              ? "Locked — unlock it above to reassign a desk's doc type or change the page settings below."
              : "Assign each desk the DOC TYPE its form prints on — one click per desk, then Save. Applied to every desk immediately.")
            : "Which form each desk prints, and on which doc type — set centrally by the Super Admin. Your desk follows the highlighted row automatically."}
        </div>

        {/* Plain rows on purpose — always re-render with state (see file docstring). */}
        <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#e5e7eb" }}>
          {DESK_CONFIG_ROWS.map((r, i) => {
            const mine = r.key === deskType;
            const val = policyDraft.desks[r.key] || "thermal";
            return (
              <div key={r.key}
                className="flex items-center gap-3 px-3 py-2.5 flex-wrap"
                style={{ background: mine ? "#eff6ff" : i % 2 ? "#fafafa" : "#fff", borderTop: i ? "1px solid #f1f5f9" : "none" }}>
                <div className="min-w-0" style={{ width: "11rem" }}>
                  <span className="font-medium text-sm">{r.desk}</span>
                  {mine && <Tag value="this desk" severity="info" className="ml-2" />}
                </div>
                <div className="text-xs text-gray-500 flex-1 min-w-0">{r.form}</div>
                {canEditPolicy ? (
                  <SelectButton
                    value={val}
                    options={FORMAT_CHOICES}
                    onChange={(e) => e.value && setDesk(r.key, e.value)}
                    allowEmpty={false}
                    disabled={policyDraft.locked}
                  />
                ) : (
                  <Tag value={`${FORMAT_LABEL[val]} · ${val === "thermal" ? "80 mm" : val === "a5" ? "148×210 mm" : "210×297 mm"}`}
                    severity={val === "thermal" ? "info" : "warning"} />
                )}
              </div>
            );
          })}
        </div>
        <div className="text-[11px] text-gray-400 pt-1.5">
          <i className="pi pi-arrows-alt mr-1" />
          Doc sizes: Thermal = 58 / 80 mm roll (width set per machine) · A5 = 148 × 210 mm (half of A4) · A4 = 210 × 297 mm — previews and printing scale to the real sheet.
        </div>

        {canEditPolicy && (
          <>
            <div className="flex items-center gap-2 pt-3">
              <InputSwitch checked={policyDraft.allowDeskOverride} disabled={policyDraft.locked}
                onChange={(e) => setPolicyDraft((p) => ({ ...p, allowDeskOverride: !!e.value }))} />
              <span className="text-sm">Allow a desk to pick a different format on its own Printer screen</span>
            </div>
            <div className="mt-3 pt-3 border-t">
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Page printing (A5 / A4 desks)</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <div className="text-xs font-medium mb-1">Orientation</div>
                  <SelectButton value={policyDraft.page.orientation} allowEmpty={false} disabled={policyDraft.locked}
                    onChange={(e) => e.value && setPage({ orientation: e.value })}
                    options={[{ label: "Portrait", value: "portrait" }, { label: "Landscape", value: "landscape" }]} />
                </div>
                <div>
                  <div className="text-xs font-medium mb-1">Margins</div>
                  <SelectButton value={policyDraft.page.margin} allowEmpty={false} disabled={policyDraft.locked}
                    onChange={(e) => e.value && setPage({ margin: e.value })}
                    options={[{ label: "None", value: "none" }, { label: "Small", value: "small" }, { label: "Normal", value: "normal" }]} />
                </div>
                <div>
                  <div className="text-xs font-medium mb-1">Copies per print</div>
                  <Dropdown value={policyDraft.page.copies} disabled={policyDraft.locked}
                    onChange={(e) => setPage({ copies: e.value ?? 1 })}
                    options={[1, 2, 3, 4, 5].map((n) => ({ label: `${n}`, value: n }))} className="w-full" />
                </div>
              </div>
            </div>
          </>
        )}
        {!canEditPolicy && (assignedFormat === "a5" || assignedFormat === "a4") && (
          <div className="text-xs text-gray-500 pt-2">
            Page printing: {policyDraft.page.orientation}, {policyDraft.page.margin} margins
            {policyDraft.page.copies > 1 ? `, ${policyDraft.page.copies} copies` : ""} — set by the administrator.
          </div>
        )}
      </div>

      {/* ===== This desk + this machine's printer ===== */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-start">
        <div className="rounded-xl border p-4 lg:col-span-2" style={{ borderColor: "#e5e7eb", background: "#fff" }}>
          <SectionTitle icon="pi pi-file">This desk{deskRow ? ` — ${deskRow.desk}` : ""}</SectionTitle>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-2xl font-bold" style={{ color: "#2563eb" }}>{FORMAT_LABEL[effectiveFormat]}</span>
            {overrideAllowed && machine.formatOverride
              ? <span className="text-xs text-gray-400">local choice · assigned: {FORMAT_LABEL[assignedFormat]}</span>
              : <span className="text-xs text-gray-400">assigned by the administrator</span>}
          </div>
          <div className="text-xs font-medium" style={{ color: "#64748b" }}>{FORMAT_SIZE[effectiveFormat]}</div>
          <div className="text-xs text-gray-500 mt-1 mb-3">
            Prints the <b>{deskRow?.form || "Out-Door Patient Ticket"}</b>.{" "}
            {overrideAllowed
              ? "The administrator allows this desk to pick a different available format:"
              : "The format is managed centrally — this desk cannot change it."}
          </div>
          {overrideAllowed && (
            <SelectButton value={machine.formatOverride} options={OVERRIDE_OPTS} allowEmpty={false}
              onChange={(e) => setM({ formatOverride: e.value ?? "" })} disabled={busy} />
          )}
        </div>

        <div className="rounded-xl border p-4 lg:col-span-3" style={{ borderColor: "#e5e7eb", background: "#fff" }}>
          <SectionTitle icon="pi pi-desktop"
            right={hasPrinter ? (
              <label className="flex items-center gap-2 text-xs text-gray-500 cursor-pointer">
                <InputSwitch checked={onlyMatching} onChange={(e) => setOnlyMatching(!!e.value)} />
                Only matching ({FORMAT_LABEL[effectiveFormat]})
              </label>
            ) : null}>
            This machine&apos;s printer
          </SectionTitle>
          {hasPrinter ? (
            <>
              {/* Plain rows — see docstring. Each printer can be TESTED before it is chosen. */}
              <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#e5e7eb" }}>
                {list.length === 0 && (
                  <div className="px-3 py-3 text-sm text-gray-400">
                    No {effectiveFormat === "thermal" ? "receipt" : "page"} printers detected — turn the filter off to see all.
                  </div>
                )}
                {list.map((p, i) => {
                  const inUse = machine.printer === p.name;
                  const fits = fitsFormat(p, effectiveFormat);
                  return (
                    <div key={p.name}
                      className="flex items-center gap-3 px-3 py-2.5 flex-wrap"
                      style={{ background: inUse ? "#f0fdf4" : i % 2 ? "#fafafa" : "#fff", borderTop: i ? "1px solid #f1f5f9" : "none" }}>
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-sm truncate">{p.displayName}{p.isDefault ? <span className="text-xs text-gray-400 font-normal"> · system default</span> : null}</div>
                        {p.description ? <div className="text-xs text-gray-400 truncate">{p.description}</div> : null}
                      </div>
                      {fits
                        ? <Tag icon="pi pi-check" severity="success" value={looksThermal(p) ? "Receipt — matches" : "Page — matches"} />
                        : <Tag icon="pi pi-info-circle" severity="warning" value={looksThermal(p) ? "Receipt printer" : "Page printer"} />}
                      <Tag value={isReady(p) ? "Ready" : "Check"} severity={isReady(p) ? "success" : "warning"} />
                      <Button label="Test" icon="pi pi-bolt" size="small" text
                        onClick={() => testPrinter(p)} loading={testingPrinter === p.name} disabled={busy && !testingPrinter}
                        tooltip="Send a test print to THIS printer now (nothing is saved)" tooltipOptions={{ position: "left" }} />
                      {inUse
                        ? <Tag value="Chosen" severity="success" icon="pi pi-check" />
                        : <Button label="Use this" icon="pi pi-check" size="small" outlined onClick={() => setM({ printer: p.name })} disabled={busy} />}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between flex-wrap gap-2 pt-2">
                <span className="text-xs text-gray-400">A chosen printer prints silently after Save; otherwise the OS dialog asks each time.</span>
                {machine.printer ? <Button label="Ask every time (OS dialog)" icon="pi pi-times" text size="small" onClick={() => setM({ printer: "" })} disabled={busy} /> : null}
              </div>
            </>
          ) : (
            <div className="text-sm text-gray-500">No printers detected on this machine — connect one (or install its driver) and press Refresh.</div>
          )}
        </div>
      </div>

      {/* ===== Thermal layout — one compact panel, thermal desks only ===== */}
      {effectiveFormat === "thermal" ? (
        <div className="rounded-xl border p-4" style={{ borderColor: "#e5e7eb", background: "#fff" }}>
          <SectionTitle icon="pi pi-cog">Thermal layout</SectionTitle>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
            <div className="flex items-start gap-3">
              <InputSwitch checked={machine.rawMode} onChange={(e) => setM({ rawMode: !!e.value })} disabled={busy} />
              <div className="min-w-0">
                <div className="font-medium text-sm">Raw ESC/POS mode</div>
                <div className="text-xs text-gray-500">
                  {machine.rawMode
                    ? "Printer commands — the printer draws the QR and cuts. For 80mm receipt printers on the Generic/Text-Only driver."
                    : "Slips print as a page via the printer's own driver. Needs a full graphical driver."}
                </div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <InputSwitch checked={machine.qrBeside} onChange={(e) => setM({ qrBeside: !!e.value })} disabled={busy || !machine.rawMode} />
              <div className="min-w-0">
                <div className="font-medium text-sm">QR beside the details</div>
                <div className="text-xs text-gray-500">
                  {machine.qrBeside
                    ? "Details left, QR right, sent as one image. If that block prints blank, this printer can't print images — turn off."
                    : "QR prints centred below the details, drawn by the printer itself. Works everywhere, uses more paper."}
                </div>
              </div>
            </div>
            <div className="min-w-0">
              <div className="font-medium text-sm mb-1">Roll width</div>
              <SelectButton value={machine.roll}
                onChange={(e) => e.value && setM({ roll: e.value, cols: e.value === 58 ? 32 : 42 })} disabled={busy}
                options={[{ label: "80 mm", value: 80 }, { label: "58 mm", value: 58 }]} />
              <div className="text-xs text-gray-500 mt-1">The paper stock loaded in this receipt printer — slips re-lay themselves to the narrower roll.</div>
            </div>
            <div className="min-w-0">
              <div className="font-medium text-sm mb-1">Print columns</div>
              <SelectButton value={machine.cols} onChange={(e) => e.value && setM({ cols: e.value })} disabled={busy || !machine.rawMode}
                options={machine.roll === 58
                  ? [{ label: "32 columns", value: 32 }]
                  : [{ label: "42 columns", value: 42 }, { label: "48 columns", value: 48 }]} />
              <div className="text-xs text-gray-500 mt-1">If long rows wrap mid-word, pick the smaller one.</div>
            </div>
            <div className="min-w-0">
              <div className="font-medium text-sm mb-1">Doctor&apos;s writing area</div>
              <SelectButton value={machine.writing} onChange={(e) => e.value != null && setM({ writing: e.value })} disabled={busy || !machine.rawMode}
                options={[{ label: "None", value: 0 }, { label: "4\"", value: 4 }, { label: "6\"", value: 6 }, { label: "8\"", value: 8 }]} />
              <div className="text-xs text-gray-500 mt-1">Blank space on the OPD ticket / emergency sheet for clinical notes.</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border p-3 text-xs text-gray-500" style={{ borderColor: "#e5e7eb", background: "#fafafa" }}>
          <i className="pi pi-info-circle mr-1" /> This desk prints slips as <b>{FORMAT_LABEL[effectiveFormat]}</b> —
          the thermal layout settings (raw mode, paper width, QR position, writing area) don&apos;t apply and are hidden.
        </div>
      )}

      {/* Off-screen sample slip — the desk's OWN form; used by both test paths. */}
      <div style={{ position: "absolute", left: "-99999px", top: 0 }} aria-hidden="true">
        {/* fill on page formats: the writing area flexes to the sheet in the page pipeline, exactly
            as a live registration's print does. */}
        <div ref={testSlipRef} style={{ height: "100%" }}>
          {deskType === "emergency"
            ? <PatientHistorySheet transaction={{ ...TEST_TXN, category: { name: "Emergency OPD", code: "emergency" }, emergencyLevel: "P3" }} fill={effectiveFormat !== "thermal"} />
            : deskType === "laboratory"
              ? <LabTicket transaction={{ ...TEST_TXN, category: { name: "Laboratory", code: "laboratory" }, fee: { ...TEST_TXN.fee, tests: [{ name: "CBC (Test)", price: 400 }] } }} fill={effectiveFormat !== "thermal"} />
              : <OutDoorTicket transaction={TEST_TXN} fill={effectiveFormat !== "thermal"} />}
        </div>
      </div>
    </div>
  );
};
