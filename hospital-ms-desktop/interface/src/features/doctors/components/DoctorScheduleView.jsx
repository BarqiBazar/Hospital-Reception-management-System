import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { useDoctor } from "../hooks/useDoctor";
import { useAuth } from "@/hooks/useAuth";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { EditDoctorDialog } from "./EditDoctorDialog";
import { ScheduleDownloadDialog } from "./ScheduleDownloadDialog";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const toMin = (t) => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const initials = (name) => (name || "?").replace(/^dr\.?\s*/i, "").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/**
 * Weekly doctor schedule — an at-a-glance roster (doctors × days) with each day's working window and
 * live availability. Visible to every role (read-only); the MS / Super Admin can add or edit a doctor's
 * details, specialisation and day-wise timings inline.
 */
export const DoctorScheduleView = ({ embedded = false }) => {
  const navigate = useNavigate();
  const { getAllDoctors } = useDoctor();
  const { isAdmin, userPermissions } = useAuth();
  const canEdit = isAdmin || userPermissions?.doctors?.edit;
  const canCreate = isAdmin || userPermissions?.doctors?.create;

  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [spec, setSpec] = useState(null);
  const [editing, setEditing] = useState(null);
  const [downloading, setDownloading] = useState(false);

  const now = new Date();
  const todayName = DAY_NAMES[now.getDay()];
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const load = async () => {
    setLoading(true);
    const r = await getAllDoctors(0, 500, "name", 1, "");
    setDoctors((r?.doctors || []).filter((x) => x.status !== "inactive"));
    setLoading(false);
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const specOptions = useMemo(() => {
    const set = [...new Set(doctors.map((d) => d.specialization).filter(Boolean))].sort();
    return [{ label: "All specializations", value: null }, ...set.map((s) => ({ label: s, value: s }))];
  }, [doctors]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return doctors
      .filter((d) => (spec ? d.specialization === spec : true))
      .filter((d) => (s ? `${d.name} ${d.specialization || ""} ${d.opd?.name || ""}`.toLowerCase().includes(s) : true));
  }, [doctors, q, spec]);

  const availableToday = (d) => {
    const today = (d.schedule || []).filter((x) => x.day === todayName);
    if (!today.length) return null;
    return today.some((s) => nowMin >= toMin(s.startTime) && nowMin <= toMin(s.endTime));
  };

  const nameBody = (d) => {
    const avail = availableToday(d);
    return (
      <div className="flex items-center gap-2">
        <span className="flex items-center justify-center h-8 w-8 rounded-full text-white text-xs font-bold shrink-0" style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)" }}>{initials(d.name)}</span>
        <div className="min-w-0">
          <div className="font-medium truncate">{d.name}</div>
          {avail ? <div className="text-[11px]" style={{ color: "#16a34a" }}><i className="pi pi-circle-fill mr-1" style={{ fontSize: "0.5rem" }} />Available now</div> : null}
        </div>
      </div>
    );
  };

  const dayBody = (d, day) => {
    const shifts = (d.schedule || [])
      .filter((x) => x.day === day)
      .sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
    if (!shifts.length) return <span className="text-gray-300">—</span>;
    const isToday = day === todayName;
    return (
      <div className="flex flex-col items-center gap-0.5">
        {shifts.map((s, i) => (
          <span key={i} className="text-sm" style={{ fontWeight: isToday ? 700 : 500, color: isToday ? "#1e40af" : "#334155", whiteSpace: "nowrap" }}>
            {s.label ? `${s.label}: ` : ""}{s.startTime}–{s.endTime}
          </span>
        ))}
      </div>
    );
  };
  const dayHeader = (day) => (
    <span style={{ color: day === todayName ? "#2563eb" : undefined, fontWeight: day === todayName ? 700 : 600 }}>
      {day.slice(0, 3)}{day === todayName ? " •" : ""}
    </span>
  );

  const editBody = (d) => (
    <Button icon="pi pi-pencil" size="small" outlined rounded severity="info" tooltip="Edit doctor & schedule" tooltipOptions={{ position: "left" }} onClick={() => setEditing(d)} />
  );

  return (
    <div className="w-full">
      <div className={`flex flex-wrap items-center gap-2 mb-4 ${embedded ? "justify-end" : "justify-between"}`}>
        {!embedded && (
          <div>
            <div className="flex items-center gap-2">
              <i className="pi pi-calendar-clock" style={{ color: "#2563eb", fontSize: "1.3rem" }} />
              <span className="text-2xl font-bold">Doctor Schedule</span>
            </div>
            <div className="text-sm text-gray-500 mt-1">Weekly roster — each doctor's working days &amp; hours. Today ({todayName}) is highlighted.</div>
          </div>
        )}
        <div className="flex gap-2">
          <Button label="Download Schedule" icon="pi pi-file-pdf" outlined onClick={() => setDownloading(true)} />
          {canCreate && <Button label="Add Doctor" icon="pi pi-plus" onClick={() => navigate("/doctor/create")} />}
          {(canCreate || canEdit) && <Button label="Manage Doctors" icon="pi pi-cog" outlined onClick={() => navigate("/doctors")} />}
        </div>
      </div>

      <div className="card p-3">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <DebouncedSearch onSearch={setQ} placeholder="Search doctor by name or OPD" delay={250} />
          <Dropdown value={spec} options={specOptions} onChange={(e) => setSpec(e.value)} placeholder="Specialization" showClear style={{ minWidth: "16rem" }} />
          <span className="text-xs text-gray-400 ml-auto">{list.length} doctor(s)</span>
        </div>

        <DataTable value={list} loading={loading} size="small" stripedRows showGridlines scrollable scrollHeight="62vh"
          emptyMessage="No doctors found. Ask the Medical Superintendent to add doctors." paginator={list.length > 20} rows={20}>
          <Column header="Doctor" body={nameBody} frozen style={{ minWidth: "13rem" }} />
          <Column header="Specialization" body={(d) => d.specialization || "General"} style={{ minWidth: "9rem" }} />
          <Column header="OPD" body={(d) => d.opd?.name || "—"} style={{ minWidth: "8rem" }} />
          {DAYS.map((day) => (
            <Column key={day} header={dayHeader(day)} body={(d) => dayBody(d, day)} align="center" style={{ minWidth: "6.5rem" }} />
          ))}
          <Column header="Fee" body={(d) => (Number(d.doctorFee) > 0 ? pkr(d.doctorFee) : "—")} style={{ minWidth: "6rem" }} />
          {canEdit && <Column header="" body={editBody} frozen alignFrozen="right" style={{ width: "5rem" }} />}
        </DataTable>

        <div className="flex flex-wrap items-center gap-4 mt-3 text-xs text-gray-500">
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "#16a34a" }} /> Available now</span>
          <span>Blue day = today</span>
          <span>"—" = not working that day</span>
        </div>
      </div>

      {canEdit && (
        <EditDoctorDialog visible={!!editing} doctor={editing} onHide={() => setEditing(null)} onSuccess={load} />
      )}

      <ScheduleDownloadDialog visible={downloading} onHide={() => setDownloading(false)} doctors={doctors} />
    </div>
  );
};
