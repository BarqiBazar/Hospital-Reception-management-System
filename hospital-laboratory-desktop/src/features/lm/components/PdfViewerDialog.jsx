import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";

/**
 * In-app viewer for a laboratory report PDF (a Blob fetched with the session token).
 *
 * Why this exists: the desktop window refuses `window.open` (new windows are denied) and its Content-Security-Policy refuses to fetch a
 * `blob:` URL, so the old "open in a new tab" and print-js paths could not work inside the app: "View" fell back to a file download and
 * "Print" did nothing. The PDF is shown here in a frame instead (the policy allows `blob:` frames only), and printing prints that frame.
 *
 * props: blob (PDF Blob), filename, title, autoPrint (print as soon as the PDF has loaded), onDownload(), onHide()
 */
export const PdfViewerDialog = ({ blob, filename, title = "Laboratory report", autoPrint = false, onDownload, onHide }) => {
  const url = useMemo(() => (blob ? URL.createObjectURL(new Blob([blob], { type: "application/pdf" })) : null), [blob]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const frame = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const [note, setNote] = useState("");

  const print = () => {
    setNote("");
    try {
      const w = frame.current && frame.current.contentWindow;
      if (!w) throw new Error("The report is not ready yet.");
      w.focus(); w.print();
    } catch (e) { setNote("Printing could not be started from here. Use the printer icon in the viewer toolbar, or download the report and print it."); }
  };
  // The PDF viewer finishes drawing a moment after the frame reports "load": wait briefly so the print is not blank.
  useEffect(() => {
    if (!loaded || !autoPrint) return undefined;
    const t = setTimeout(print, 700);
    return () => clearTimeout(t);
  }, [loaded, autoPrint]);   // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog header={title} visible={!!blob} onHide={onHide} style={{ width: "min(1100px, 96vw)" }} dismissableMask data-testid="pdf-viewer"
      footer={(
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-gray-500" role="status">{note}</span>
          <div className="flex gap-2">
            <Button label="Print" icon="pi pi-print" onClick={print} disabled={!loaded} />
            {onDownload && <Button label="Download PDF" icon="pi pi-download" outlined onClick={onDownload} />}
            <Button label="Close" text onClick={onHide} />
          </div>
        </div>
      )}>
      {url && <iframe ref={frame} title={filename || "Laboratory report"} src={url} onLoad={() => setLoaded(true)} data-testid="pdf-frame" style={{ width: "100%", height: "72vh", border: "1px solid #e2e8f0", borderRadius: 6, background: "#f8fafc" }} />}
    </Dialog>
  );
};
