import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Dropdown } from "primereact/dropdown";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { lmApi, errorText } from "../api/lmApi";
import { SAMPLE_STATUS } from "../utils/templateHelpers";
import { OrderDetailDialog } from "./OrderDetailDialog";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { classifyQuery, knownTotal } from "../utils/lmSearch";
import { fmtDateTime } from "../utils/labFormat";
import { IconAction, LabTableHeader, RefreshButton, TABLE_PROPS } from "./LabPage";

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
  const [total, setTotal] = useState(undefined);        // all samples (only known for the unfiltered list)
  const [first, setFirst] = useState(0);                 // paging as in Patients: the server returns only the rows of the page on screen
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [find, setFind] = useState(null);                // { kind: "order" | "patient", value } - the list is filtered by it
  const [openTx, setOpenTx] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await lmApi.listSamples({ status: SAMPLE_STATUS[status] ? status : undefined, limit: rowsPerPage, skip: first, ...(find ? { [find.kind === "patient" ? "patientRef" : "orderNumber"]: find.value } : {}) });
      setSamples(rows); setTotal(rows.total);
    } catch (e) { setSamples([]); showGlobalToast({ severity: "error", summary: "Samples", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [status, first, rowsPerPage, find, showGlobalToast]);
  useEffect(() => { load(); }, [load]);
  useLiveRefresh("lm-reports", load);

  const rows = useMemo(() => samples.map((s, i) => ({ ...s, _sn: first + i + 1 })), [samples, first]);
  const header = (
    <LabTableHeader title="Laboratory Samples" subtitle="Search by order number or patient ID." count={total ?? (first + samples.length)} countLabel="Samples"
      actions={<>
        <RefreshButton onClick={load} loading={loading} />
        <DebouncedSearch onSearch={(v) => { setFirst(0); setFind(classifyQuery(v)); }} placeholder="Search by order number or patient ID" minWidth="19rem" />
      </>}
      filters={<Dropdown value={status} options={STATUS_OPTIONS} onChange={(e) => { setFirst(0); setStatus(e.value ?? ""); }} placeholder="All samples" aria-label="Filter by status" style={{ minWidth: "12rem" }} />} />
  );

  return (
    <div className="card">      <DataTable value={rows} header={header} loading={loading} emptyMessage="No samples found." dataKey="sampleId" selectionMode="single" onRowClick={(e) => setOpenTx(e.data.hmsTransactionId)} {...TABLE_PROPS}
        lazy first={first} rows={rowsPerPage} totalRecords={knownTotal(total, first, samples.length, rowsPerPage)} onPage={(e) => { setFirst(e.first); setRowsPerPage(e.rows); }}>
        <Column field="_sn" header="S. No" />
        <Column header="Sample" body={(s) => <span><span className="font-mono font-semibold">{s.sampleId}</span>{s.labelNumber && <span className="block text-xs text-gray-500 font-mono">Label {s.labelNumber}</span>}</span>} />
        <Column header="Order No." body={(s) => <span className="font-mono whitespace-nowrap">{s.hmsOrderNumber}</span>} />
        <Column header="Patient" style={{ minWidth: "10rem" }} body={(s) => <span className="font-medium">{s.patient?.name || "Walk-in"}</span>} />
        <Column header="Patient ID" body={(s) => <span className="font-mono whitespace-nowrap">{s.patient?.patientRef || "-"}</span>} />
        <Column header="Type" body={(s) => s.sampleTypeName} />
        <Column header="Tests" body={(s) => s.lines.map((l) => l.testCode).join(", ")} />
        <Column header="Collected" body={(s) => <span className="whitespace-nowrap">{fmtDateTime(s.collectedAt)}</span>} />
        <Column header="Status" body={(s) => <Tag value={SAMPLE_STATUS[s.status].label} severity={SAMPLE_STATUS[s.status].severity} />} />
        <Column header="Actions" body={(s) => <IconAction icon="pi-eye" tip="Open order" onClick={() => setOpenTx(s.hmsTransactionId)} />} />
      </DataTable>
      <OrderDetailDialog txId={openTx} onHide={() => { setOpenTx(null); load(); }} can={can} onChanged={load} />
    </div>
  );
};
