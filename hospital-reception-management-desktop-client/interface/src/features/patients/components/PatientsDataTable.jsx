import { useState, useEffect, useContext, useMemo, useRef } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { ConfirmDialog } from "primereact/confirmdialog";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { Message } from "primereact/message";
import { DebouncedSearch } from "@/components/DebouncedSearch";

import { usePatient } from "../hooks/usePatient";
import { ViewAppointmentsDialog } from "./ViewAppointmentsDialog";
import { useAuth } from "@/hooks/useAuth";
import { hasPermission } from "@/utils/permissions";
import { EditPatientDialog } from "./EditPatientDialog";
import { DeletePatientDialog } from "./DeletePatientDialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useSettings } from "@/hooks/useSettings";
import { normalizePatientTypes } from "@/features/settings/utils/patientBilling";
import { ReportSheet, sheetStyles } from "@/features/reports/shared/ReportSheet";
import { PagePrintDialog } from "@/features/reports/shared/PagePrintDialog";

const ymd = (d) => { const p = (x) => `${x}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const daysAgo = (n) => { const x = dayStart(new Date()); x.setDate(x.getDate() - n); return x; };

// The registration windows the desk actually asks for. "All time" = no date narrowing.
const DATE_PRESETS = [
  { label: "All time", value: "all" },
  { label: "Today", value: "today" },
  { label: "Yesterday", value: "yesterday" },
  { label: "This week", value: "week" },
  { label: "This month", value: "month" },
  { label: "Custom range", value: "custom" },
];

export const PatientsDataTable = () => {
  const [patients, setPatients] = useState([]);
  const [patientsCount, setPatientsCount] = useState(0);
  const [countCapped, setCountCapped] = useState(false);
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { isLoading, getAllPatients, deletePatient } = usePatient();
  const { settings } = useSettings();
  const [viewAppointments, setViewAppointments] = useState(null);

  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("patient_id");
  const [sortOrder, setSortOrder] = useState(-1); // newest registrations first
  const [filter, setFilter] = useState("");
  // Structured filters — resolved server-side (see patient.controller getAllPatients).
  // "all"/"any" sentinels, never "": PrimeReact's Dropdown treats an empty-string value as "no
  // selection" and renders a blank white box. The sentinel keeps the label visible; it is mapped
  // back to "" (= no server filter) when the query is built.
  const [typeFilter, setTypeFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("any");
  const [datePreset, setDatePreset] = useState("all");
  const [customRange, setCustomRange] = useState(null);

  const [editingPatient, setEditingPatient] = useState(null);
  const [patientToDelete, setPatientToDelete] = useState(null);
  const [deleteDialogVisible, setDeleteDialogVisible] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);
  const [printRows, setPrintRows] = useState([]);
  const printRef = useRef(null);
  // Monotonic request id: only the LATEST load may write state. A slow filtered query that resolves
  // after a newer one is discarded instead of overwriting the screen with stale (or empty) results.
  const loadSeqRef = useRef(0);

  const { isAdmin, userPermissions } = useAuth();
  const canEdit = isAdmin || hasPermission(userPermissions, "patients", "edit");
  const canDelete = isAdmin || hasPermission(userPermissions, "patients", "delete");

  const typeOptions = useMemo(() => [
    { label: "All categories", value: "all" },
    ...normalizePatientTypes(settings?.patientTypes).map((t) => ({ label: t.name, value: t.name })),
  ], [settings?.patientTypes]);
  const genderOptions = [
    { label: "Any gender", value: "any" },
    { label: "Male", value: "male" }, { label: "Female", value: "female" }, { label: "Other", value: "other" },
  ];

  const dateWindow = useMemo(() => {
    if (datePreset === "today") return { startDate: ymd(new Date()), endDate: ymd(new Date()) };
    if (datePreset === "yesterday") return { startDate: ymd(daysAgo(1)), endDate: ymd(daysAgo(1)) };
    if (datePreset === "week") return { startDate: ymd(daysAgo(6)), endDate: ymd(new Date()) };
    if (datePreset === "month") { const n = new Date(); return { startDate: ymd(new Date(n.getFullYear(), n.getMonth(), 1)), endDate: ymd(n) }; }
    if (datePreset === "custom" && customRange?.[0]) {
      return { startDate: ymd(customRange[0]), endDate: ymd(customRange[1] || customRange[0]) };
    }
    return {};
  }, [datePreset, customRange]);

  const extra = useMemo(() => ({
    patientType: typeFilter === "all" ? "" : typeFilter,
    gender: genderFilter === "any" ? "" : genderFilter,
    ...dateWindow,
  }), [typeFilter, genderFilter, dateWindow]);

  useEffect(() => {
    setFirst(0);
    loadPatients(0, rows, sortField, sortOrder, filter, extra);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sortField, sortOrder, filter, extra]);

  const loadPatients = async (page, rowsPerPage, sf, so, f = "", ex = {}) => {
    const seq = ++loadSeqRef.current;
    try {
      const response = await getAllPatients(page, rowsPerPage, sf, so, f, ex);
      if (seq !== loadSeqRef.current) return; // a newer load superseded this one — drop it
      setPatients(response?.patients || []);
      setPatientsCount(Number(response?.patientsCount) || 0);
      setCountCapped(!!response?.patientsCountIsCapped);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      console.log(error);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load patients" });
    }
  };

  const handleDelete = async () => {
    try {
      let response = await deletePatient(patientToDelete._id);
      showGlobalToast({ severity: "success", summary: "Success", detail: response?.message });
      await loadPatients(first / rows, rows, sortField, sortOrder, filter, extra);
      setDeleteDialogVisible(false);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message });
    }
  };

  // Print / PDF the CURRENT filter's result set — fetched fresh from the server (up to 1000 rows),
  // never just the visible page.
  const openPrint = async () => {
    try {
      const r = await getAllPatients(0, 1000, sortField, sortOrder, filter, extra);
      setPrintRows(r?.patients || []);
      setTimeout(() => setPrintOpen(true), 60); // let the hidden document render first
    } catch {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not prepare the list for printing." });
    }
  };

  const filterLabel = [
    typeFilter === "all" ? "" : typeFilter,
    genderFilter === "any" ? "" : genderFilter,
    dateWindow.startDate ? `${dateWindow.startDate}${dateWindow.endDate !== dateWindow.startDate ? ` – ${dateWindow.endDate}` : ""}` : "",
    filter ? `“${filter}”` : "",
  ].filter(Boolean).join(" · ") || "All patients";

  const printableDoc = (
    <ReportSheet
      title="PATIENT LIST"
      badge={`${printRows.length} patients`}
      meta={[
        { label: "Filter", value: filterLabel },
        { label: "Generated", value: new Date().toLocaleString("en-PK") },
      ]}
    >
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>{["#", "Patient ID", "Name", "Father/Husband", "Age/Sex", "Category", "District", "Tehsil / UC", "Phone", "Registered"].map((h) => {
            const st = sheetStyles(false);
            return <th key={h} style={st.th}>{h}</th>;
          })}</tr>
        </thead>
        <tbody>
          {printRows.map((p, i) => {
            const st = sheetStyles(false);
            return (
              <tr key={p._id || i}>
                <td style={st.td}>{i + 1}</td>
                <td style={st.td}>{p.patient_id || ""}</td>
                <td style={st.td}>{p.name || ""}</td>
                <td style={st.td}>{p.fatherHusbandName || ""}</td>
                <td style={st.td}>{[p.age != null ? p.age : "", p.gender ? p.gender[0].toUpperCase() : ""].filter((x) => x !== "").join(" / ")}</td>
                <td style={st.td}>{p.patientType || ""}</td>
                <td style={st.td}>{p.location?.district || ""}</td>
                <td style={st.td}>{[p.location?.tehsil, p.location?.unionCouncil].filter(Boolean).join(" / ")}</td>
                <td style={st.td}>{p.phone || ""}</td>
                <td style={st.td}>{p.createdAt ? new Date(p.createdAt).toLocaleDateString("en-PK") : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </ReportSheet>
  );

  const header = (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between items-center flex-wrap gap-2">
        <span className="m-0 text-xl font-semibold">Patients</span>
        <div className="flex items-center gap-2">
          <Button label="Print / PDF" icon="pi pi-print" size="small" outlined onClick={openPrint} disabled={isLoading} />
          <DebouncedSearch
            onSearch={(v) => { setFirst(0); setFilter(v); }}
            placeholder="Search by name or patient ID"
          />
        </div>
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <Dropdown value={typeFilter} options={typeOptions} onChange={(e) => setTypeFilter(e.value ?? "all")}
          placeholder="Select category" className="w-14rem" style={{ minWidth: "12rem" }} />
        <Dropdown value={genderFilter} options={genderOptions} onChange={(e) => setGenderFilter(e.value ?? "any")}
          placeholder="Gender" style={{ minWidth: "9rem" }} />
        <Dropdown value={datePreset} options={DATE_PRESETS} onChange={(e) => setDatePreset(e.value ?? "all")} style={{ minWidth: "10rem" }} />
        {datePreset === "custom" && (
          <Calendar value={customRange} onChange={(e) => setCustomRange(e.value)} selectionMode="range" readOnlyInput dateFormat="dd M yy" placeholder="Pick a range" />
        )}
        <span className="m-0 text-sm text-gray-500 ml-auto">
          Patients: <strong>{patientsCount}{countCapped ? "+" : ""}</strong>
        </span>
      </div>
      {countCapped && (
        <Message severity="info" text="More matches exist than can be listed at once — narrow the search or add a date range to see the rest." />
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <ConfirmDialog />
        <DataTable
          value={patients}
          loading={isLoading}
          lazy
          showGridlines
          totalRecords={patientsCount}
          paginator
          first={first}
          rows={rows}
          rowsPerPageOptions={[10, 25, 50]}
          header={header}
          onPage={(e) => { setFirst(e.first); setRows(e.rows); loadPatients(e.first / e.rows, e.rows, sortField, sortOrder, filter, extra); }}
          onSort={(e) => { setSortField(e.sortField); setSortOrder(e.sortOrder); loadPatients(first / rows, rows, e.sortField, e.sortOrder, filter, extra); }}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column body={(rowData, options) => first + options?.rowIndex + 1} header="S. No" />
          <Column field="patient_id" sortable header="Patient ID" />
          <Column field="name" header="Name" />
          <Column header="Age / Sex" body={(p) => [p.age != null ? p.age : "", p.gender ? p.gender[0].toUpperCase() : ""].filter((x) => x !== "").join(" / ") || "—"} />
          <Column field="patientType" header="Category" body={(p) => p.patientType || "—"} />
          <Column header="District" body={(p) => p.location?.district || "—"} />
          <Column header="Tehsil / UC" body={(p) => [p.location?.tehsil, p.location?.unionCouncil].filter(Boolean).join(" / ") || "—"} />
          <Column field="phone" header="Phone" body={(p) => p.phone || "—"} />
          <Column header="Registered" body={(p) => p.createdAt ? new Date(p.createdAt).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—"} />
          <Column header="Actions" body={(rowData) => (
            <div className="flex items-center gap-4">
              <Button icon="pi pi-eye" severity="info" outlined rounded tooltip="Visits & Appointments" tooltipOptions={{ position: "bottom" }} onClick={() => setViewAppointments(rowData)} />
              {canEdit && (
                <Button icon="pi pi-pencil" severity="warning" outlined rounded size="small" tooltip="Edit" tooltipOptions={{ position: "bottom" }} onClick={() => setEditingPatient(rowData)} />
              )}
              {canDelete && (
                <Button icon="pi pi-trash" tooltip="Delete" severity="danger" outlined rounded size="small" tooltipOptions={{ position: "bottom" }}
                  onClick={() => { setPatientToDelete(rowData); setDeleteDialogVisible(true); }} />
              )}
            </div>
          )} />
        </DataTable>
      </div>

      {/* Hidden full-size printable copy + shared print/PDF dialog (A4). */}
      <div style={{ position: "absolute", left: "-99999px", top: 0 }} aria-hidden="true">
        <div ref={printRef}>{printableDoc}</div>
      </div>
      <PagePrintDialog
        visible={printOpen} onHide={() => setPrintOpen(false)}
        html={printRef.current?.innerHTML} defaultPageSize="A4"
        title="Patient List" filename={`Patient-List-${ymd(new Date())}.pdf`}
      />

      <ViewAppointmentsDialog
        visible={!!viewAppointments}
        patient={viewAppointments}
        onHide={() => setViewAppointments(null)}
        onSuccess={() => loadPatients(first / rows, rows, sortField, sortOrder, filter, extra)}
      />
      <EditPatientDialog
        visible={!!editingPatient}
        patient={editingPatient}
        onHide={() => setEditingPatient(null)}
        onSuccess={() => loadPatients(first / rows, rows, sortField, sortOrder, filter, extra)}
      />
      <DeletePatientDialog
        visible={deleteDialogVisible}
        patient={patientToDelete}
        onHide={() => setDeleteDialogVisible(false)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
