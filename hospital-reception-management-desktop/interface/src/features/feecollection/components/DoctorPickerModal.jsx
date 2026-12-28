import { useState, useMemo } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { Dropdown } from "primereact/dropdown";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { DebouncedSearch } from "@/components/DebouncedSearch";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const toMin = (t) => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const initials = (name) => (name || "?").replace(/^dr\.?\s*/i, "").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

/**
 * Doctor picker for the reception desk — a searchable/filterable TABLE overview: specialisation, OPD,
 * live availability (from schedule), today's patient load and the next queue number ("your number").
 * Filter by specialisation, search by name, and select a doctor. Large module.
 */
export const DoctorPickerModal = ({ visible, onHide, doctors = [], loadMap = {}, selectedId, onSelect }) => {
  const [q, setQ] = useState("");
  const [spec, setSpec] = useState(null);

  const now = new Date();
  const todayName = DAY_NAMES[now.getDay()];
  const nowMin = now.getHours() * 60 + now.getMinutes();

  // A day can hold several shifts (e.g. a morning shift and a separate evening shift) — check every
  // one of today's shifts, not just the first. Reception only ever sees doctors "available" right
  // now (see `list` below), so the other branches here just shape the (unused-for-filtering) tag.
  const availability = (d) => {
    const sched = Array.isArray(d.schedule) ? d.schedule : [];
    const today = sched.filter((s) => s.day === todayName).sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
    if (!sched.length) return { tone: "info", label: "No schedule", window: "—", available: false };
    if (!today.length) return { tone: "warning", label: "Off today", window: "—", available: false };
    const current = today.find((s) => nowMin >= toMin(s.startTime) && nowMin <= toMin(s.endTime));
    if (current) return { tone: "success", label: "Available", window: `${current.startTime}–${current.endTime}`, available: true };
    const next = today.find((s) => nowMin < toMin(s.startTime));
    const window = today.map((s) => `${s.startTime}–${s.endTime}`).join(", ");
    return { tone: "warning", label: next ? `Opens ${next.startTime}` : "Closed", window, available: false };
  };

  const specOptions = useMemo(() => {
    const set = [...new Set(doctors.map((d) => d.specialization).filter(Boolean))].sort();
    return [{ label: "All specializations", value: null }, ...set.map((s) => ({ label: s, value: s }))];
  }, [doctors]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return doctors
      .filter((d) => d.status !== "inactive")
      // Only doctors with a shift covering RIGHT NOW are pickable here — the weekly roster drives
      // who shows up at registration, not just an informational badge.
      .filter((d) => availability(d).available)
      .filter((d) => (spec ? d.specialization === spec : true))
      .filter((d) => (s ? `${d.name} ${d.specialization || ""} ${d.opd?.name || ""}`.toLowerCase().includes(s) : true))
      .sort((a, b) => (loadMap[a._id] || 0) - (loadMap[b._id] || 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctors, q, spec, loadMap, todayName, nowMin]);

  const nameBody = (d) => (
    <div className="flex items-center gap-2">
      <span className="flex items-center justify-center h-8 w-8 rounded-full text-white text-xs font-bold shrink-0" style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)" }}>{initials(d.name)}</span>
      <span className="font-medium">{d.name}</span>
    </div>
  );
  const availBody = (d) => { const a = availability(d); return <Tag value={a.label} severity={a.tone} />; };
  const hoursBody = (d) => <span className="text-sm text-gray-500">{availability(d).window}</span>;
  const todayBody = (d) => <span className="font-semibold">{loadMap[d._id] || 0}</span>;
  const yourNoBody = (d) => <span className="font-bold" style={{ color: "#2563eb" }}>#{(loadMap[d._id] || 0) + 1}</span>;
  const feeBody = (d) => (Number(d.doctorFee) > 0 ? pkr(d.doctorFee) : "—");
  const actionBody = (d) => {
    const active = selectedId === d._id;
    return (
      <Button label={active ? "Selected" : "Select"} icon={active ? "pi pi-check" : "pi pi-arrow-right"}
        size="small" severity={active ? "success" : undefined} outlined={!active}
        onClick={() => { onSelect(d); onHide(); }} />
    );
  };

  return (
    <Dialog
      visible={visible}
      onHide={onHide}
      modal
      draggable={false}
      style={{ width: "88rem", maxWidth: "97vw" }}
      header={<span className="flex items-center gap-2"><i className="pi pi-user" style={{ color: "#2563eb" }} /> Select a Doctor</span>}
    >
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <DebouncedSearch onSearch={setQ} placeholder="Search by name or OPD" delay={250} />
        <Dropdown value={spec} options={specOptions} onChange={(e) => setSpec(e.value)} placeholder="Specialization" showClear style={{ minWidth: "16rem" }} />
        <span className="text-xs text-gray-400 ml-auto">{list.length} doctor(s)</span>
      </div>

      <DataTable
        value={list}
        size="small"
        stripedRows
        rowHover
        scrollable
        scrollHeight="58vh"
        paginator={list.length > 12}
        rows={12}
        emptyMessage="No doctor has a shift covering right now (or none match the filters)."
        rowClassName={(d) => (selectedId === d._id ? "bg-blue-50" : "")}
      >
        <Column header="Doctor" body={nameBody} style={{ minWidth: "14rem" }} sortable sortField="name" />
        <Column field="specialization" header="Specialization" body={(d) => d.specialization || "General"} sortable />
        <Column header="OPD" body={(d) => d.opd?.name || "—"} />
        <Column header="Availability" body={availBody} />
        <Column header="Hours (today)" body={hoursBody} />
        <Column header="Today" body={todayBody} sortable sortField="_id" style={{ width: "6rem" }} />
        <Column header="Your No." body={yourNoBody} style={{ width: "6rem" }} />
        <Column header="Fee" body={feeBody} style={{ width: "7rem" }} />
        <Column header="" body={actionBody} style={{ width: "9rem" }} />
      </DataTable>

      <div className="flex justify-between items-center mt-3 pt-3 border-t">
        <span className="text-xs text-gray-400">"Your No." is the patient's position in the doctor's queue today.</span>
        <Button label="No doctor" icon="pi pi-times" text severity="secondary" onClick={() => { onSelect(null); onHide(); }} />
      </div>
    </Dialog>
  );
};
