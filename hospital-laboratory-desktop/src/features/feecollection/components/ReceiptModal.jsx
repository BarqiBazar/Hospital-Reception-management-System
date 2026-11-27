import { useRef, useContext, useState, useEffect, useMemo } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { SelectButton } from "primereact/selectbutton";
import { printTransactionSlip, slipDocLabel, slipPrintLabel, resolveSlipFormat, pagePrefsOf, pageLayoutOf, SLIP_FORMATS, PAGE_MM } from "../printSlip";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { OutDoorTicket } from "./OutDoorTicket";
import { PatientHistorySheet } from "./PatientHistorySheet";
import { LabTicket } from "./LabTicket";
import { PageSlip } from "./PageSlip";
import { DeskPrinterPicker } from "./DeskPrinterPicker";
import { lmApi } from "@/features/lm/api/lmApi";
import { attachReportLink } from "@/utils/reportLink";
import { labQrMode } from "@/utils/labReceiptQr";

/**
 * Print module — CONFIGURATION-DRIVEN preview & print.
 *
 * The preview opens in the format the Super Admin configured for this desk (thermal 80mm, A5 or A4)
 * and renders it at true page proportions, so what is on screen is what comes out of the printer.
 * The operator may temporarily switch the preview/print to another format for THIS print only —
 * clearly marked, never persisted, never overriding the configured default.
 */
const FORMAT_LABEL = { thermal: "Thermal roll", a5: "A5", a4: "A4" };

export const ReceiptModal = ({ visible, transaction, title = "Recorded", onClose, onNew, onDone, doneBusy }) => {
  const viewRef = useRef(null);
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext) || {};

  const code = transaction?.category?.code;
  const isEmergency = code === "emergency";
  const isLaboratory = code === "laboratory";
  const Slip = isEmergency ? PatientHistorySheet : isLaboratory ? LabTicket : OutDoorTicket;
  const docLabel = slipDocLabel(transaction);

  // Laboratory token: the live sample-submission state (real sample workflow; independent of payment). Absent = "Not submitted".
  const [submission, setSubmission] = useState(null);
  useEffect(() => {
    setSubmission(null);
    if (!visible || !isLaboratory || !transaction?._id) return undefined;
    let alive = true;
    lmApi.tokenStatus(transaction._id).then((s) => { if (alive && s && Array.isArray(s.lines) && s.lines.length) setSubmission(s); }).catch(() => {});
    return () => { alive = false; };
  }, [visible, isLaboratory, transaction?._id]);

  // Laboratory: the patient's report link, fetched before the slip is shown or printed (see utils/reportLink).
  const [linked, setLinked] = useState(null);          // { id, url, warning }
  const linkJob = useRef(Promise.resolve());
  useEffect(() => {
    setLinked(null);
    if (!visible || !transaction?._id) { linkJob.current = Promise.resolve(); return undefined; }
    let alive = true;
    linkJob.current = attachReportLink(transaction, settings).then(({ transaction: t, warning }) => { if (alive) setLinked({ id: t?._id, url: t?._reportUrl || null, warning }); });
    return () => { alive = false; };
  }, [visible, transaction?._id, labQrMode(settings)]);

  const slipTx = useMemo(() => {
    if (!transaction) return transaction;
    const url = linked && linked.id === transaction._id ? linked.url : null;
    if (!submission && !url) return transaction;
    return { ...transaction, ...(submission ? { _submission: submission } : {}), ...(url ? { _reportUrl: url } : {}) };
  }, [transaction, submission, linked]);
  const slipRef = useRef(slipTx);
  slipRef.current = slipTx;

  // The CONFIGURED format for this visit's desk (policy + allowed local override), and the
  // TEMPORARY preview format — reset to configured whenever the visit or the policy changes.
  const [configured, setConfigured] = useState("thermal");
  const [previewFormat, setPreviewFormat] = useState("thermal");
  useEffect(() => {
    let alive = true;
    (async () => {
      const f = await resolveSlipFormat(settings, code || "general");
      if (!alive) return;
      setConfigured(f);
      setPreviewFormat(f);
    })();
    return () => { alive = false; };
  }, [transaction?._id, code, settings?.printPolicy]);

  const isTemp = previewFormat !== configured;
  const prefs = pagePrefsOf(settings);

  const printSlip = async () => {
    await linkJob.current;                                   // never print ahead of the report link
    await new Promise((r) => setTimeout(r, 50));             // ...nor ahead of the preview drawing it
    return printTransactionSlip(slipRef.current, settings, {
      htmlEl: viewRef.current,
      // Explicit format: the previewed format is exactly what prints. A temporary pick applies to
      // this print only; the configured default is untouched.
      format: previewFormat,
      onFallbackWarn: () => showGlobalToast?.({
        severity: "warn", summary: "Configured format unavailable",
        detail: "Could not print on the configured paper — fell back to the thermal pipeline.", life: 5000,
      }),
    });
  };

  if (!transaction) return null;

  // ---- Preview geometry. Thermal: the roll-width sheet. A5/A4: the EXACT print layout scaled to
  // screen — pageLayoutOf gives the physical mm geometry (paper, margins, content box) and one
  // px-per-mm factor `k` maps it to pixels, so proportions, margins and the form on the sheet are
  // all faithful to what comes out of the printer.
  const isPage = previewFormat !== "thermal";
  let sheetOuter = { background: "#fff", boxShadow: "0 4px 18px rgba(15,23,42,0.12)", borderRadius: 6, padding: "16px 14px", width: "100%", maxWidth: 340 };
  let innerStyle;
  let pageLayout = null;
  if (isPage) {
    pageLayout = pageLayoutOf(previewFormat, prefs);
    const k = Math.min(2.7, 760 / pageLayout.pageW); // screen px per physical mm
    sheetOuter = {
      background: "#fff", boxShadow: "0 4px 18px rgba(15,23,42,0.12)", borderRadius: 4,
      width: Math.round(pageLayout.pageW * k), minWidth: Math.round(pageLayout.pageW * k),
      height: Math.round(pageLayout.pageH * k),
      padding: `${(pageLayout.marginMm * k).toFixed(1)}px`, boxSizing: "border-box",
      overflow: "hidden", display: "flex", justifyContent: "center", alignItems: "flex-start",
    };
    // Same construction as the print path's content box: stated in physical mm, zoomed from CSS mm
    // (96dpi) to screen px-per-mm — the form on screen is the form on paper, in proportion.
    innerStyle = {
      zoom: (k * 25.4) / 96,
      width: `${pageLayout.contentW}mm`,
      height: `${(pageLayout.contentH - 0.6).toFixed(1)}mm`,
      display: "flex", flexDirection: "column", alignItems: "center", overflow: "hidden",
    };
  }

  return (
    <Dialog
      visible={visible}
      onHide={onClose}
      modal
      maximizable
      draggable={false}
      style={{ width: "56rem", maxWidth: "96vw" }}
      breakpoints={{ "1100px": "94vw" }}
      contentStyle={{ padding: "0.6rem 0.9rem 0.9rem" }}
      header={<span className="flex items-center gap-2 text-base" style={{ color: "#16a34a" }}><i className="pi pi-check-circle" /> {title}</span>}
    >
      {/* Action row */}
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <Button label={slipPrintLabel(transaction)} icon="pi pi-print" size="small" onClick={printSlip} autoFocus />
        {onDone && <Button label="Done" icon="pi pi-check" size="small" severity="success" loading={doneBusy} onClick={onDone} />}
        {onNew && <Button label="New" icon="pi pi-plus" size="small" severity="secondary" text onClick={onNew} />}
        <span className="ml-auto text-xs text-gray-400 truncate">{docLabel} · {transaction.receiptNumber || transaction.orderNumber}</span>
      </div>

      {/* Format row — the configured default is marked; any other pick is TEMPORARY for this print. */}
      <div className="flex items-center gap-2 mb-2.5 flex-wrap">
        <SelectButton
          value={previewFormat}
          onChange={(e) => e.value && setPreviewFormat(e.value)}
          allowEmpty={false}
          options={SLIP_FORMATS.map((f) => ({ label: `${FORMAT_LABEL[f]}${f === configured ? " ✓" : ""}`, value: f }))}
        />
        {isTemp ? (
          <Tag severity="warning" icon="pi pi-clock"
            value={`Temporary — this print only · configured: ${FORMAT_LABEL[configured]}`} />
        ) : (
          <Tag severity="info" icon="pi pi-verified" value="Configured format" />
        )}
        {/* The printer the reprint goes to — visible and switchable here too. */}
        <span className="ml-auto"><DeskPrinterPicker format={previewFormat} /></span>
        {isPage && pageLayout && (
          <span className="text-xs text-gray-400">
            {previewFormat.toUpperCase()} · {(PAGE_MM[previewFormat] || PAGE_MM.a4).join(" × ")} mm · {prefs.landscape ? "landscape" : "portrait"}
            {prefs.copies > 1 ? ` · ${prefs.copies} copies` : ""} · {pageLayout.marginMm}mm margins
          </span>
        )}
      </div>

      {linked?.warning ? (
        <div className="text-xs rounded p-2 mb-2" style={{ background: "#fffbeb", color: "#b45309" }}>
          <i className="pi pi-exclamation-triangle mr-1" />{linked.warning}
        </div>
      ) : null}

      {/* Preview — true paper proportions; the ref wraps ONLY the slip so print uses the same HTML. */}
      <div className="print-backdrop rounded-lg" style={{ background: "#eef2f6", padding: 14, maxHeight: "70vh", overflow: "auto" }}>
        <div id="recipt-content" className="flex justify-center">
          <div className="doc-sheet" style={sheetOuter}>
            <div style={innerStyle}>
              {/* viewRef wraps ONLY the slip (the thermal fallback prints its innerHTML); height
                  100% carries the fill chain. A5/A4 preview the DEDICATED PageSlip form — the
                  exact document the page pipeline composes and prints for that selection. */}
              <div ref={viewRef} style={{ height: "100%", width: "100%" }}>
                {isPage
                  ? <PageSlip transaction={slipTx} settings={settings} format={previewFormat} fill />
                  : <Slip transaction={slipTx} />}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
