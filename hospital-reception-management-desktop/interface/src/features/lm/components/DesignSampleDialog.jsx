import { useContext, useEffect, useRef, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { errorText } from "../api/lmApi";
import { downloadBlob, openBlob } from "../utils/reportHelpers";
import { designName } from "../utils/reportDesignHelpers";

/** Full-page DEMO preview of one design (invented data, watermarked; nothing is stored). `fetchSample(id)` returns the PDF Blob. */
export const DesignSampleDialog = ({ designId, designs, fetchSample, onHide }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(true);
  const urlRef = useRef("");
  useEffect(() => {
    let live = true; setBusy(true);
    (async () => {
      try {
        const blob = await fetchSample(designId); if (!live) return;
        const u = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = u; setUrl(`${u}#toolbar=0&navpanes=0`);
      } catch (e) { if (live) showGlobalToast({ severity: "error", summary: "Could not preview", detail: errorText(e), life: 6000 }); }
      finally { if (live) setBusy(false); }
    })();
    return () => { live = false; };
  }, [designId]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);
  const name = `demo-${designId}.pdf`;
  return (
    <Dialog header={`${designName(designs, designId)} - DEMO preview`} visible onHide={onHide} style={{ width: "min(96vw, 60rem)" }} maximizable
      footer={<div className="flex justify-end gap-2"><Button label="Open / Print" icon="pi pi-print" outlined disabled={busy} onClick={async () => { try { openBlob(await fetchSample(designId), name); } catch (e) { showGlobalToast({ severity: "error", summary: "Could not open", detail: errorText(e), life: 6000 }); } }} /><Button label="Close" onClick={onHide} /></div>}>
      <p className="text-xs text-gray-500 mb-2">DEMO / SAMPLE REPORT with invented data. No patient, order or result is created or read. {busy && <i className="pi pi-spin pi-spinner" />}</p>
      <iframe title="Demo report preview" src={url || "about:blank"} style={{ width: "100%", height: "72vh", border: "1px solid #d5dbe8", background: "#f4f6fa" }} />
    </Dialog>
  );
};
