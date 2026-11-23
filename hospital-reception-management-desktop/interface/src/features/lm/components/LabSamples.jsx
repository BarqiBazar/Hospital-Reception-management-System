import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "primereact/button";
import { SearchInput } from "./SearchInput";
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
import { fmtDateTime } from "../utils/labFormat";
import { IconAction, LabTableHeader, RefreshButton, TABLE_PROPS, withSerial } from "./LabPage";

const STATUS_OPTIONS = [{ label: "All samples", value: "all" }, ...Object.entries(SAMPLE_STATUS).map(([value, s]) => ({ label: s.label, value }))];

/**
 * Samples: scan a barcode (a USB scanner types the sample ID and presses Enter) or type a Sample ID or order number, and the
 * order opens. No scanner is needed. The list shows the latest samples with their status.
 */
export const LabSamples = ({ can }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [samples, setSamples] = useState([]);
  const [params] = useSearchParams();                    // the dashboard opens this page filtered (?status=collected)
  const [status, setStatus] = useState(SAMPLE_STATUS[params.get("status")] ? params.get("status") : "all");
  const [loading, setLoading] = useState(false);
  const [scan, setScan] = useState("");
  const [openTx, setOpenTx] = useState(null);
  const inputRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setSamples(await lmApi.listSamples({ status: SAMPLE_STATUS[status] ? status : undefined, limit: 100 })); } catch (e) { setSamples([]); showGlobalToast({ severity: "error", summary: "Samples", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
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

  const rows = useMemo(() => withSerial(samples), [samples]);
  const header = (
    <LabTableHeader title="Laboratory Samples" subtitle="Scan a barcode, or type a Sample ID or order number and press Enter. A barcode is optional." count={samples.length} countLabel="Samples"
      actions={<>
        <RefreshButton onClick={load} loading={loading} />
        <SearchInput ref={inputRef} value={scan} onChange={setScan} onKeyDown={(e) => { if (e.key === "Enter") lookup(); }} placeholder="Scan barcode, or type Sample ID / order number" width="24rem" className="font-mono" autoComplete="off" />
        <Button label="Open" icon="pi pi-arrow-right" size="small" onClick={lookup} disabled={!scan.trim()} />
      </>}
      filters={<Dropdown value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.value ?? "")} placeholder="All samples" aria-label="Filter by status" style={{ minWidth: "12rem" }} />} />
  );

  return (
    <div className="card">
      <DataTable value={rows} header={header} loading={loading} emptyMessage="No samples yet." dataKey="sampleId" selectionMode="single" onRowClick={(e) => setOpenTx(e.data.hmsTransactionId)} {...TABLE_PROPS}>
        <Column field="_sn" header="S. No" />
        <Column header="Sample" body={(s) => <span className="font-mono font-semibold">{s.sampleId}</span>} />
        <Column header="Order No." body={(s) => <span className="font-mono whitespace-nowrap">{s.hmsOrderNumber}</span>} />
        <Column header="Patient" style={{ minWidth: "11rem" }} body={(s) => <div><div className="font-medium">{s.patient?.name}</div><div className="text-xs text-gray-500">{s.patient?.patientRef}</div></div>} />
        <Column header="Type" body={(s) => s.sampleTypeName} />
        <Column header="Tests" body={(s) => s.lines.map((l) => l.testCode).join(", ")} />
        <Column header="Collected" body={(s) => <span className="whitespace-nowrap">{fmtDateTime(s.collectedAt)}</span>} />
        <Column header="Status" body={(s) => <Tag value={SAMPLE_STATUS[s.status].label} severity={SAMPLE_STATUS[s.status].severity} />} />
        <Column header="Actions" body={(s) => <IconAction icon="pi-eye" tip="Open order" onClick={() => setOpenTx(s.hmsTransactionId)} />} />
      </DataTable>
      <OrderDetailDialog txId={openTx} onHide={() => { setOpenTx(null); load(); inputRef.current?.focus(); }} can={can} onChanged={load} />
    </div>
  );
};
