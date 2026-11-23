import { useContext, useEffect, useRef, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../api/lmApi";
import { downloadBlob, openBlob } from "../utils/reportHelpers";
import { designName, designPdfName } from "../utils/reportDesignHelpers";
import { ReportDesignThumb } from "./ReportDesignThumb";

/**
 * "Choose Report Design" for one report. Lists the active outer designs with a thumbnail, previews the selected one on
 * the real report (rendered on the server from the stored result; nothing is written), and lets the technician open it
 * for printing or download it as PDF. The chosen design is also used when the PDF is generated. Switching designs never
 * touches the results: only the outer layout changes.
 */
export const ReportDesignDialog = ({ row, designs, selected, onSelect, onHide }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const current = selected || designs.defaultDesign;
  const urlRef = useRef("");

  useEffect(() => {
    let live = true;
    setBusy(true);
    (async () => {
      try {
        const blob = await lmApi.reports.preview(row.transactionId, row.lineNo, current);
        if (!live) return;
        const u = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = u; setUrl(`${u}#toolbar=0&navpanes=0`);
      } catch (e) { if (live) { setUrl(""); showGlobalToast({ severity: "error", summary: "Could not preview the report", detail: errorText(e), life: 6000 }); } }
      finally { if (live) setBusy(false); }
    })();
    return () => { live = false; };
  }, [row.transactionId, row.lineNo, current]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const fetchBlob = () => lmApi.reports.preview(row.transactionId, row.lineNo, current);
  const open = async () => { try { openBlob(await fetchBlob(), designPdfName(row, current)); } catch (e) { showGlobalToast({ severity: "error", summary: "Could not open", detail: errorText(e), life: 6000 }); } };
  const save = async () => { try { downloadBlob(await fetchBlob(), designPdfName(row, current)); } catch (e) { showGlobalToast({ severity: "error", summary: "Could not download", detail: errorText(e), life: 6000 }); } };

  return (
    <Dialog header={`Choose Report Design - ${row.testName} (order ${row.orderNumber})`} visible onHide={onHide} style={{ width: "min(96vw, 70rem)" }} maximizable
      footer={<div className="flex flex-wrap justify-end gap-2"><Button label="Open / Print" icon="pi pi-print" onClick={open} disabled={busy} /><Button label="Download PDF" icon="pi pi-download" outlined onClick={save} disabled={busy} /><Button label="Close" text onClick={onHide} /></div>}>
      <div className="flex flex-col md:flex-row gap-4">
        <div className="md:w-64 shrink-0">
          <div className="grid grid-cols-3 md:grid-cols-2 gap-3" role="radiogroup" aria-label="Report design">
            {designs.designs.map((d) => {
              const on = d.id === current;
              return (
                <button key={d.id} type="button" role="radio" aria-checked={on} onClick={() => onSelect(d.id)} title={d.summary}
                  className="text-left rounded p-2 bg-white" style={{ border: on ? "2px solid #1a52a0" : "1px solid #d5dbe8", boxShadow: on ? "0 0 0 2px #cfe0fa" : "none" }}>
                  <div className="flex justify-center"><ReportDesignThumb id={d.id} width={84} /></div>
                  <div className="text-xs font-semibold mt-1 flex items-center gap-1">{on && <i className="pi pi-check-circle" style={{ color: "#1a52a0" }} />}{d.name}</div>
                  {d.id === designs.defaultDesign && <div className="text-[10px] text-gray-500">Hospital default</div>}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-gray-500 mt-3">Only the outer layout changes. Results, units, reference ranges and flags stay exactly as recorded. A report that was already generated keeps the design it was generated with; the choice here is used for new PDFs and for the preview and print copy.</p>
        </div>
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium mb-1">{designName(designs.designs, current)} {busy && <i className="pi pi-spin pi-spinner text-gray-400" />}</div>
          {row.approval ? null : <div className="text-xs text-amber-700 mb-1">Manual approval is not recorded yet: this preview is marked NOT APPROVED on every page.</div>}
          <iframe title="Report preview" src={url || "about:blank"} style={{ width: "100%", height: "68vh", border: "1px solid #d5dbe8", background: "#f4f6fa" }} />
          <p className="text-xs text-gray-500 mt-1">If the preview does not display here, use <em>Open / Print</em>.</p>
        </div>
      </div>
    </Dialog>
  );
};
