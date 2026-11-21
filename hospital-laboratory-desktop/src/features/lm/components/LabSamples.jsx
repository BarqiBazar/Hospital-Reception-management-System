import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { lmApi, errorText } from "../api/lmApi";
import { classifyScan } from "../utils/sampleHelpers";
import { SAMPLE_STATUS } from "../utils/templateHelpers";
import { OrderDetailDialog } from "./OrderDetailDialog";

const STATUS_OPTIONS = [{ label: "All samples", value: "" }, ...Object.entries(SAMPLE_STATUS).map(([value, s]) => ({ label: s.label, value }))];
const fmt = (iso) => { if (!iso) return "-"; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString(); };

/**
 * Samples: scan a barcode (a USB scanner types the sample ID and presses Enter) or type a Sample ID or order number, and the
 * order opens. No scanner is needed. The list shows the latest samples with their status.
 */
export const LabSamples = ({ can }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [samples, setSamples] = useState([]);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [scan, setScan] = useState("");
  const [openTx, setOpenTx] = useState(null);
  const inputRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setSamples(await lmApi.listSamples({ status: status || undefined, limit: 100 })); } catch (e) { setSamples([]); showGlobalToast({ severity: "error", summary: "Samples", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [status, showGlobalToast]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh("lm-reports", load);
  useEffect(() => { inputRef.current?.focus(); }, []);

  const lookup = async () => {
    const { kind, value } = classifyScan(scan);
    if (kind === "empty") return;
    try {
      if (kind === "sample") { const s = await lmApi.sampleByBarcode(value); setOpenTx(s.hmsTransactionId); }
      else {
        const found = await lmApi.listOrders({ orderNumber: value, limit: 1 });
        if (!found.length) throw new Error(`No order ${value}.`);
        setOpenTx(found[0].hmsTransactionId);
      }
      setScan("");
    } catch (e) { showGlobalToast({ severity: "warn", summary: "Not found", detail: errorText(e), life: 4000 }); setScan(""); inputRef.current?.focus(); }
  };

  return (
    <div className="p-4 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-qrcode" style={{ color: "#2563eb" }} />Samples</h2>
          <p className="text-sm text-gray-500">Scan a barcode, or type a Sample ID or order number and press Enter. A barcode is optional.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="p-input-icon-left">
            <i className="pi pi-search" />
            <InputText ref={inputRef} value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") lookup(); }} placeholder="Scan barcode, or type Sample ID / order number" className="w-80 font-mono" autoComplete="off" />
          </span>
          <Button label="Open" icon="pi pi-arrow-right" onClick={lookup} disabled={!scan.trim()} />
          <Dropdown value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.value)} className="w-48" />
          <Button icon="pi pi-refresh" outlined onClick={load} loading={loading} tooltip="Refresh" />
        </div>
      </div>

      <DataTable value={samples} size="small" stripedRows loading={loading} emptyMessage="No samples yet." dataKey="sampleId" selectionMode="single" onRowClick={(e) => setOpenTx(e.data.hmsTransactionId)}>
        <Column header="Sample" style={{ width: "11rem" }} body={(s) => <span className="font-mono font-semibold">{s.sampleId}</span>} />
        <Column header="Order" style={{ width: "8rem" }} body={(s) => s.hmsOrderNumber} />
        <Column header="Patient" body={(s) => <div><div>{s.patient?.name}</div><div className="text-xs text-gray-500">{s.patient?.patientRef}</div></div>} />
        <Column header="Type" body={(s) => s.sampleTypeName} />
        <Column header="Tests" body={(s) => s.lines.map((l) => l.testCode).join(", ")} />
        <Column header="Collected" style={{ width: "12rem" }} body={(s) => fmt(s.collectedAt)} />
        <Column header="Status" style={{ width: "9rem" }} body={(s) => <Tag value={SAMPLE_STATUS[s.status].label} severity={SAMPLE_STATUS[s.status].severity} />} />
      </DataTable>

      <OrderDetailDialog txId={openTx} onHide={() => { setOpenTx(null); load(); inputRef.current?.focus(); }} can={can} onChanged={load} />
    </div>
  );
};
