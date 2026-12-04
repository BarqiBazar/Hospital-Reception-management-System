import { useState, useEffect, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { SelectButton } from "primereact/selectbutton";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { printPage, downloadPdf, printHTML } from "@/utils/printReceipt";
import { withPrintTheme, getRollWidthMm } from "@/utils/printEngine";
import { useSettings } from "@/hooks/useSettings";
import { resolveSlipFormat, pagePrefsOf } from "@/features/feecollection/printSlip";

const PAPER_OPTS = [
  { label: "Thermal", value: "Thermal" },
  { label: "A5", value: "A5" },
  { label: "A4", value: "A4" },
  { label: "Legal", value: "Legal" },
];
// Real paper dimensions, shown under the picker so A5 vs A4 is a size decision, not two lookalikes.
const PAPER_SIZE_HINT = {
  Thermal: "roll — this machine's receipt printer",
  A5: "148 × 210 mm — half of A4",
  A4: "210 × 297 mm — full sheet",
  Legal: "216 × 356 mm — long sheet",
};
const ORIENT_OPTS = [{ label: "Portrait", value: "portrait" }, { label: "Landscape", value: "landscape" }];
const MARGIN_OPTS = [{ label: "None", value: 0 }, { label: "Small", value: 5 }, { label: "Normal", value: 10 }];

/**
 * Printer + doc-type picker for full-page reports (Daily Patient List, Department Reports, Lab
 * Details, the Emergency "Daily Progress Report"…).
 *
 * The dialog opens on the DOC TYPE this machine is configured for (the Super Admin's print policy —
 * the same resolution the desks' slips use), with the policy's page preferences (orientation /
 * margins / copies) pre-loaded. Every choice here is FOR THIS PRINT ONLY — the policy itself is
 * managed in Configuration → Printing. Thermal sends the report down the 80mm roll pipeline to the
 * machine's saved receipt printer; A5/A4/Legal print at the real ISO sheet size through the page
 * pipeline (exact mm geometry, natural multi-page flow).
 */
export const PagePrintDialog = ({ visible, onHide, html, filename = "report.pdf", title = "Print / Download", defaultPageSize = "A4" }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { settings } = useSettings();
  const [printers, setPrinters] = useState(null);
  const [device, setDevice] = useState("");
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [configured, setConfigured] = useState(defaultPageSize);
  const [orientation, setOrientation] = useState("portrait");
  const [marginMm, setMarginMm] = useState(10);
  const [copies, setCopies] = useState(1);
  const [printing, setPrinting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rollW, setRollW] = useState(80);

  // This machine's roll stock, so "Thermal" says which roll it really is (58 or 80 mm).
  useEffect(() => {
    if (visible) getRollWidthMm().then(setRollW).catch(() => {});
  }, [visible]);

  // Every open starts from the CONFIGURED format and page preferences (never a previous report's
  // leftover choice). Thermal-configured desks open on Thermal; a desk assigned A5 opens on A5.
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    (async () => {
      let deskCode = "general";
      try { deskCode = (await window.electronAPI?.getUserData?.())?.opdType || "general"; } catch { /* default */ }
      const fmt = await resolveSlipFormat(settings, deskCode);
      if (!alive) return;
      const mapped = fmt === "a5" ? "A5" : fmt === "a4" ? "A4" : fmt === "thermal" ? "Thermal" : defaultPageSize;
      setConfigured(mapped);
      setPageSize(mapped);
      const prefs = pagePrefsOf(settings);
      setOrientation(prefs.landscape ? "landscape" : "portrait");
      setMarginMm(prefs.marginMm);
      setCopies(prefs.copies);
    })();
    return () => { alive = false; };
  }, [visible, defaultPageSize, settings?.printPolicy]);

  useEffect(() => {
    if (!visible) return;
    (async () => {
      const list = (await window.electronAPI?.getPrinters?.()) || [];
      setPrinters(list);
      setDevice((d) => d || list.find((p) => p.isDefault)?.name || list[0]?.name || "");
    })();
  }, [visible]);

  const isThermal = pageSize === "Thermal";

  const doPrint = async () => {
    setPrinting(true);
    try {
      if (isThermal) {
        // The roll pipeline: silent to this machine's saved receipt printer, OS dialog otherwise.
        // The thermal theme re-lays the report for the narrow column (dense type, hairline padding).
        await printHTML(withPrintTheme(html, "thermal"), title);
        showGlobalToast({ severity: "success", summary: "Printed", detail: `Sent to the receipt printer (${rollW}mm roll).`, life: 3000 });
        onHide?.();
        return;
      }
      if (!device) return;
      // The format theme sizes the SAME report for the picked sheet — A5 prints a genuinely
      // compact form, not the A4 layout shrunk in the driver.
      const r = await printPage(withPrintTheme(html, pageSize), { deviceName: device, pageSize, landscape: orientation === "landscape", marginMm, copies });
      if (r?.success) {
        showGlobalToast({
          severity: "success", summary: "Printed",
          detail: `Sent to "${device}" — ${pageSize} ${orientation}${copies > 1 ? ` × ${copies}` : ""}.`, life: 3000,
        });
        onHide?.();
      } else {
        showGlobalToast({ severity: "error", summary: "Print failed", detail: r?.reason || "Please try again.", life: 4000 });
      }
    } finally { setPrinting(false); }
  };

  const doDownload = async () => {
    setSaving(true);
    try {
      // A thermal pick still downloads a readable PDF — the roll has no PDF form, A5 is its closest sheet.
      const size = isThermal ? "A5" : pageSize;
      const r = await downloadPdf(withPrintTheme(html, size), { pageSize: size, filename, landscape: !isThermal && orientation === "landscape", marginMm });
      if (r?.success) {
        showGlobalToast({ severity: "success", summary: "Saved", detail: r.path || "PDF saved.", life: 3500 });
        onHide?.();
      } else if (r?.reason !== "cancelled") {
        showGlobalToast({ severity: "error", summary: "Could not save PDF", detail: r?.reason || "Please try again.", life: 4000 });
      }
    } finally { setSaving(false); }
  };

  const list = printers || [];
  const busy = printing || saving;

  return (
    <Dialog header={title} visible={visible} modal dismissableMask style={{ width: "28rem" }}
      appendTo={typeof document !== "undefined" ? document.body : undefined}
      onHide={() => !busy && onHide?.()}
      footer={
        <div className="flex justify-end gap-2">
          <Button label="Cancel" text size="small" onClick={onHide} disabled={busy} />
          <Button label="Download PDF" icon="pi pi-download" outlined size="small" loading={saving} disabled={printing} onClick={doDownload} />
          <Button label="Print" icon="pi pi-print" size="small" loading={printing} disabled={saving || (!isThermal && !device)} onClick={doPrint} />
        </div>
      }>
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Doc type</label>
          <SelectButton value={pageSize} onChange={(e) => e.value && setPageSize(e.value)} options={PAPER_OPTS} disabled={busy}
            pt={{ root: { className: "grid grid-cols-4 gap-1" }, button: { className: "justify-center py-1.5" } }} />
          <div className="flex items-center gap-2 mt-1.5 flex-wrap">
            <span className="text-[11px] text-gray-400">{pageSize === "Thermal" ? `${rollW} mm ${PAPER_SIZE_HINT.Thermal}` : PAPER_SIZE_HINT[pageSize]}</span>
            {pageSize === configured
              ? <Tag severity="info" icon="pi pi-verified" value="Configured doc type" />
              : <Tag severity="warning" icon="pi pi-clock" value={`This print only · configured: ${configured}`} />}
          </div>
        </div>

        {isThermal ? (
          <div className="text-[11px] text-gray-400">
            Prints down the {rollW}mm roll on this machine's receipt printer (chosen on the Printer screen);
            without one the OS print dialog opens.
          </div>
        ) : (
          <>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Printer</label>
              <Dropdown value={device} onChange={(e) => setDevice(e.value)}
                options={list.map((p) => ({ label: p.displayName + (p.isDefault ? " (system default)" : ""), value: p.name }))}
                placeholder={printers === null ? "Checking for printers…" : "No printers found"}
                className="w-full" disabled={busy} />
              <div className="text-[11px] text-gray-400 mt-1">Only used for Print — Download PDF works without a printer.</div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Orientation</label>
                <SelectButton value={orientation} onChange={(e) => e.value && setOrientation(e.value)} options={ORIENT_OPTS} disabled={busy}
                  pt={{ root: { className: "grid grid-cols-2 gap-1" }, button: { className: "justify-center py-1.5" } }} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Margins</label>
                <SelectButton value={marginMm} onChange={(e) => e.value != null && setMarginMm(e.value)} options={MARGIN_OPTS} disabled={busy}
                  pt={{ root: { className: "grid grid-cols-3 gap-1" }, button: { className: "justify-center py-1.5" } }} />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Copies</label>
              <SelectButton value={copies} onChange={(e) => e.value != null && setCopies(e.value)}
                options={[1, 2, 3, 4, 5].map((n) => ({ label: `${n}`, value: n }))} disabled={busy}
                pt={{ root: { className: "grid grid-cols-5 gap-1" }, button: { className: "justify-center py-1.5" } }} />
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
};
