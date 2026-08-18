import { useState, useEffect, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { SelectButton } from "primereact/selectbutton";
import { Button } from "primereact/button";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { printPage, downloadPdf } from "@/utils/printReceipt";

const PAPER_OPTS = [
  { label: "A5", value: "A5" },
  { label: "A4", value: "A4" },
  { label: "Legal (A4 Big)", value: "Legal" },
];

/**
 * Printer + paper-size picker for full-page government forms (e.g. the Emergency "Daily Progress
 * Report"). Every other slip/receipt in the app prints silently to the machine's saved default
 * printer on the 80mm thermal roll — this document is different: it's a real A5/A4/Legal sheet, so the
 * printer AND the paper size are chosen explicitly here, every time, rather than reusing that default.
 */
export const PagePrintDialog = ({ visible, onHide, html, filename = "report.pdf", title = "Print / Download", defaultPageSize = "A5" }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [printers, setPrinters] = useState(null);
  const [device, setDevice] = useState("");
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [printing, setPrinting] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reset to this report's own default every time it opens — a previous report's leftover choice
  // (e.g. A5 from the Emergency form) should never carry over into a longer, denser report.
  useEffect(() => { if (visible) setPageSize(defaultPageSize); }, [visible, defaultPageSize]);

  useEffect(() => {
    if (!visible) return;
    (async () => {
      const list = (await window.electronAPI?.getPrinters?.()) || [];
      setPrinters(list);
      setDevice((d) => d || list.find((p) => p.isDefault)?.name || list[0]?.name || "");
    })();
  }, [visible]);

  const doPrint = async () => {
    if (!device) return;
    setPrinting(true);
    try {
      const r = await printPage(html, { deviceName: device, pageSize });
      if (r?.success) {
        showGlobalToast({ severity: "success", summary: "Printed", detail: `Sent to "${device}" (${pageSize}).`, life: 3000 });
        onHide?.();
      } else {
        showGlobalToast({ severity: "error", summary: "Print failed", detail: r?.reason || "Please try again.", life: 4000 });
      }
    } finally { setPrinting(false); }
  };

  const doDownload = async () => {
    setSaving(true);
    try {
      const r = await downloadPdf(html, { pageSize, filename });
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
    <Dialog header={title} visible={visible} modal dismissableMask style={{ width: "26rem" }}
      appendTo={typeof document !== "undefined" ? document.body : undefined}
      onHide={() => !busy && onHide?.()}
      footer={
        <div className="flex justify-end gap-2">
          <Button label="Cancel" text size="small" onClick={onHide} disabled={busy} />
          <Button label="Download PDF" icon="pi pi-download" outlined size="small" loading={saving} disabled={printing} onClick={doDownload} />
          <Button label="Print" icon="pi pi-print" size="small" loading={printing} disabled={saving || !device} onClick={doPrint} />
        </div>
      }>
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Printer</label>
          <Dropdown value={device} onChange={(e) => setDevice(e.value)}
            options={list.map((p) => ({ label: p.displayName + (p.isDefault ? " (system default)" : ""), value: p.name }))}
            placeholder={printers === null ? "Checking for printers…" : "No printers found"}
            className="w-full" disabled={busy} />
          <div className="text-[11px] text-gray-400 mt-1">Only used for Print — Download PDF works without a printer.</div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">Paper size</label>
          <SelectButton value={pageSize} onChange={(e) => e.value && setPageSize(e.value)} options={PAPER_OPTS} disabled={busy}
            pt={{ root: { className: "grid grid-cols-3 gap-1" }, button: { className: "justify-center py-1.5" } }} />
        </div>
      </div>
    </Dialog>
  );
};
