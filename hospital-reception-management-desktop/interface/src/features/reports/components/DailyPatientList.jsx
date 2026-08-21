import { useState, useEffect, useMemo, useRef } from "react";
import { SelectButton } from "primereact/selectbutton";
import { Calendar } from "primereact/calendar";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";

import { ReportShell, FilterField } from "../shared/ReportShell";
import { ReportSheet, sheetStyles } from "../shared/ReportSheet";
import { PagePrintDialog } from "../shared/PagePrintDialog";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";

const ymd = (d) => { const p = (x) => `${x}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const num = (n) => new Intl.NumberFormat("en-PK").format(Number(n) || 0);
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-PK", { hour: "numeric", minute: "2-digit", hour12: true }) : "");

const MODES = [{ label: "Today", value: "today" }, { label: "Date", value: "date" }, { label: "Range", value: "range" }];
const DESKS = [
  { label: "All departments", value: "" },
  { label: "General OPD", value: "general" },
  { label: "Emergency", value: "emergency" },
  { label: "Specialist", value: "specialist" },
  { label: "Laboratory", value: "laboratory" },
];
const DESK_LABEL = { general: "General OPD", emergency: "Emergency", specialist: "Specialist", laboratory: "Laboratory" };

/**
 * DAILY PATIENT LIST — the day's register of everyone who came through reception, straight from the
 * visit ledger (token, patient, desk, category, fee, time, handover state). Today / any date / a
 * range, per department or all, printed on the official A4 frame or saved as PDF.
 *
 * Deliberately shows registration data only — no CNIC or card numbers on the printed list; the
 * patient's own record carries those.
 */
export const DailyPatientList = () => {
  const printRef = useRef(null);
  const [printOpen, setPrintOpen] = useState(false);

  const [mode, setMode] = useState("today");
  const [date, setDate] = useState(new Date());
  const [range, setRange] = useState([new Date(), new Date()]);
  const [desk, setDesk] = useState("");

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  useLiveRefresh(["transactions"], () => setTick((t) => t + 1));

  const win = useMemo(() => {
    const f = (d) => d.toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" });
    if (mode === "range") {
      const s = range?.[0] || new Date(), e = range?.[1] || s;
      return { start: ymd(s), end: ymd(e), label: `${f(s)} – ${f(e)}` };
    }
    const d = mode === "date" ? date : new Date();
    return { start: ymd(d), end: ymd(d), label: f(d) };
  }, [mode, date, range]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const r = await feeCollectionApi.getByRange(win.start, win.end, desk || "");
        if (!alive) return;
        const list = (r?.transactions || [])
          .filter((t) => t.status !== "void" && t.status !== "delete" && t.status !== "pending")
          .sort((a, b) => `${a.createdAt}`.localeCompare(`${b.createdAt}`));
        setRows(list);
      } catch { if (alive) setRows([]); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [win.start, win.end, desk, tick]);

  const uniquePatients = useMemo(() => new Set(rows.map((t) => t.patient_ref).filter(Boolean)).size, [rows]);
  const totalFees = useMemo(() => rows.reduce((s, t) => s + (Number(t.paidAmount) || 0), 0), [rows]);

  const doc = (compact) => {
    const st = sheetStyles(compact);
    return (
      <ReportSheet
        compact={compact}
        title="DAILY PATIENT LIST"
        badge={desk ? DESK_LABEL[desk] : "All Departments"}
        meta={[
          { label: "Period", value: win.label },
          { label: "Visits", value: num(rows.length) },
          { label: "Patients", value: num(uniquePatients) },
          { label: "Fees collected", value: pkr(totalFees) },
        ]}
      >
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>{["#", "Token", "Time", "Patient ID", "Name", "Age/Sex", "Department", "Category", "Fee", "Slip"].map((h) => (
              <th key={h} style={st.th}>{h}</th>
            ))}</tr>
          </thead>
          <tbody>
            {rows.map((t, i) => (
              <tr key={t._id || i}>
                <td style={st.td}>{i + 1}</td>
                <td style={st.td}>{t.tokenNumber ?? ""}</td>
                <td style={st.td}>{timeOf(t.createdAt)}</td>
                <td style={st.td}>{t.patient_ref || ""}</td>
                <td style={st.td}>{t.patient_name || "Walk-in"}</td>
                <td style={st.td}>{[t.patient_age != null ? t.patient_age : "", t.patient_gender ? t.patient_gender[0].toUpperCase() : ""].filter((x) => x !== "").join("/")}</td>
                <td style={st.td}>{t.opd?.name || DESK_LABEL[t.category?.code] || t.category?.name || ""}</td>
                <td style={st.td}>{t.patient_type || ""}</td>
                <td style={st.numTd}>{Number(t.paidAmount) ? pkr(t.paidAmount) : "—"}</td>
                <td style={st.td}>{t.handedOver ? "Handed" : "Pending"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ReportSheet>
    );
  };

  const filters = (
    <>
      <FilterField label="Period">
        <SelectButton value={mode} onChange={(e) => e.value && setMode(e.value)} options={MODES} allowEmpty={false} />
      </FilterField>
      {mode === "date" && (
        <FilterField label="Date"><Calendar value={date} onChange={(e) => e.value && setDate(e.value)} dateFormat="dd M yy" readOnlyInput className="w-full" /></FilterField>
      )}
      {mode === "range" && (
        <FilterField label="Date range"><Calendar value={range} onChange={(e) => setRange(e.value)} selectionMode="range" readOnlyInput dateFormat="dd M yy" className="w-full" /></FilterField>
      )}
      <FilterField label="Department">
        <Dropdown value={desk} options={DESKS} onChange={(e) => setDesk(e.value ?? "")} className="w-full" />
      </FilterField>
    </>
  );

  return (
    <>
      <ReportShell
        icon="pi pi-list" accent="#7c3aed"
        title="Daily Patient List" subtitle={`Reception register · ${win.label}`}
        filters={filters}
        actions={<Button label="Print / PDF" icon="pi pi-print" size="small" outlined onClick={() => setPrintOpen(true)} disabled={loading || !rows.length} />}
        report={doc(true)} reportLabel="printable list"
      >
        <DataTable value={rows} loading={loading} size="small" stripedRows rowHover
          emptyMessage="No registrations in this period." paginator={rows.length > 25} rows={25}>
          <Column header="#" body={(_, o) => o.rowIndex + 1} style={{ width: "3rem" }} />
          <Column header="Token" body={(t) => t.tokenNumber ?? "—"} />
          <Column header="Time" body={(t) => timeOf(t.createdAt)} />
          <Column header="Patient ID" body={(t) => t.patient_ref || "—"} />
          <Column header="Name" body={(t) => <span className="font-medium">{t.patient_name || "Walk-in"}</span>} />
          <Column header="Age/Sex" body={(t) => [t.patient_age != null ? t.patient_age : "", t.patient_gender ? t.patient_gender[0].toUpperCase() : ""].filter((x) => x !== "").join("/") || "—"} />
          <Column header="Department" body={(t) => t.opd?.name || DESK_LABEL[t.category?.code] || t.category?.name || "—"} />
          <Column header="Category" body={(t) => t.patient_type || "—"} />
          <Column header="Fee" body={(t) => Number(t.paidAmount) ? pkr(t.paidAmount) : <span className="text-gray-300">—</span>} />
          <Column header="Slip" body={(t) => t.handedOver
            ? <Tag severity="success" value="Handed" />
            : <Tag severity="warning" value="Pending" />} />
        </DataTable>
      </ReportShell>

      <div style={{ position: "absolute", left: "-99999px", top: 0 }} aria-hidden="true">
        <div ref={printRef}>{doc(false)}</div>
      </div>
      <PagePrintDialog
        visible={printOpen} onHide={() => setPrintOpen(false)}
        html={printRef.current?.innerHTML} defaultPageSize="A4"
        title="Daily Patient List" filename={`Patient-List-${win.start}${win.end !== win.start ? `_${win.end}` : ""}.pdf`}
      />
    </>
  );
};

export default DailyPatientList;
