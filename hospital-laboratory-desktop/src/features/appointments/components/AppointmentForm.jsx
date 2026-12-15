import { useRef, useState, useEffect, useContext, useMemo } from "react";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { Dialog } from "primereact/dialog";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { FilterMatchMode } from "primereact/api";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputTextarea } from "primereact/inputtextarea";

import { PatientForm } from "@/features/patients/components/PatientForm";
import { usePatient } from "@/features/patients/hooks/usePatient";
import { useAppointment } from "../hooks/useAppointment";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useSettings } from "@/hooks/useSettings";
import { useDoctor } from "../../doctors/hooks/useDoctor";
import { DoctorPickerModal } from "@/features/feecollection/components/DoctorPickerModal";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n) => String(n).padStart(2, "0");
const toMin = (t) => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const initials = (name) => (name || "?").replace(/^dr\.?\s*/i, "").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
// Parse a "YYYY-MM-DD" string as a LOCAL date (avoids UTC weekday drift).
const localDate = (s) => { const [y, m, d] = String(s).split("T")[0].split("-").map(Number); return new Date(y, (m || 1) - 1, d || 1); };

/**
 * AppointmentForm — book/edit an appointment. Enhanced to mirror the collection desk: the doctor is
 * chosen from the rich DoctorPickerModal (searchable table + specialisation filter + live
 * availability), and the time slots are generated from THAT doctor's weekly schedule for the chosen
 * date — not a single global window.
 */
export const AppointmentForm = ({ initialData, onSuccess, onCancel, mode = "create" }) => {
  const [formData, setFormData] = useState({
    patientId: initialData?.patient?._id || null,
    appointmentDate: (initialData?.appointmentDate || new Date().toISOString()).split("T")[0],
    appointmentTime: initialData?.appointmentTime || "",
    appointmentReason: initialData?.appointmentReason || "",
    referedDoctor: initialData?.referedDoctor?._id || null,
  });

  const [disabledSlots, setDisabledSlots] = useState(new Set());
  const [dialogVisible, setDialogVisible] = useState(false);
  const [showDoctorPicker, setShowDoctorPicker] = useState(false);

  const [availablePatients, setAvailablePatients] = useState([]);
  const patientToOpt = (p) => ({ label: `${p?.patient_id} · ${p?.name} · ${p?.phone || "—"}`, value: p._id });
  const [selectedPatientOpt, setSelectedPatientOpt] = useState(
    initialData?.patient ? patientToOpt(initialData.patient) : null
  );
  const [appointments, setAppointments] = useState([]);
  const [globalFilterValue, setGlobalFilterValue] = useState("");
  const [filters, setFilters] = useState({ global: { value: null, matchMode: FilterMatchMode.CONTAINS } });

  const debounceTimeoutRef = useRef(null);
  const [patientFilter, setPatientFilter] = useState("");

  const { settings } = useSettings();
  const { getAllPatients } = usePatient();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { isLoading, createAppointment, updateAppointment, getAppointmentsByDate } = useAppointment();
  const { getAllDoctors } = useDoctor();

  const [doctors, setDoctors] = useState([]);
  const selectedDoctor = useMemo(() => doctors.find((d) => d._id === formData.referedDoctor) || null, [doctors, formData.referedDoctor]);

  /* -------------------------------- loaders -------------------------------- */
  useEffect(() => {
    (async () => {
      try {
        const response = await getAllDoctors();
        setDoctors(Array.isArray(response?.doctors) ? response.doctors : []);
      } catch { showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load doctors" }); }
    })();
    loadPatients();
    // eslint-disable-next-line
  }, []);

  useEffect(() => { loadAppointments(); /* eslint-disable-next-line */ }, [formData.appointmentDate]);

  // Seed the dropdown with the first patients so they show immediately (no need to type first).
  const loadPatients = async (filterValue = "") => {
    try {
      const response = await getAllPatients(0, 30, "patient_id", 1, filterValue);
      setAvailablePatients((response?.patients || []).map(patientToOpt));
      setPatientFilter(filterValue);
    } catch { showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load patients" }); }
  };

  // Server-side search as the user types (debounced); empty query restores the initial list.
  const loadPatientsLazy = (e) => {
    const filterValue = e.filter || "";
    if (debounceTimeoutRef.current) clearTimeout(debounceTimeoutRef.current);
    debounceTimeoutRef.current = setTimeout(() => loadPatients(filterValue), 350);
  };

  // Always include the currently-selected patient so its label renders even when filtered out.
  const patientOptions = useMemo(() => {
    const seen = new Set();
    return [selectedPatientOpt, ...availablePatients].filter(Boolean).filter((o) => {
      if (seen.has(o.value)) return false; seen.add(o.value); return true;
    });
  }, [selectedPatientOpt, availablePatients]);

  const loadAppointments = async () => {
    try {
      setAppointments([]);
      const response = await getAppointmentsByDate(formData?.appointmentDate);
      if (response && response.length > 0) {
        setDisabledSlots(new Set(response.map((apt) => apt?.appointmentTime)));
        setAppointments(response);
      } else { setDisabledSlots(new Set()); setAppointments([]); }
    } catch { showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load appointments" }); setAppointments([]); }
  };

  /* --------------------- doctor-schedule-driven time slots --------------------- */
  // A day can hold several shifts (e.g. a morning shift and a separate evening shift) — every
  // shift for the chosen day contributes its own run of slots, not just the first match.
  const dayName = DAY_NAMES[localDate(formData.appointmentDate).getDay()];
  const daySchedules = useMemo(() => {
    const sched = Array.isArray(selectedDoctor?.schedule) ? selectedDoctor.schedule : [];
    return sched.filter((s) => s.day === dayName).sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
  }, [selectedDoctor, dayName]);

  const timeSlots = useMemo(() => {
    if (!selectedDoctor || !daySchedules.length) return [];
    const sel = localDate(formData.appointmentDate);
    const now = new Date();
    const isToday = sel.toDateString() === now.toDateString();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const slots = [];
    for (const shift of daySchedules) {
      const gap = shift.slotLength || settings?.appointmentGap || 15;
      const endMin = toMin(shift.endTime);
      for (let cur = toMin(shift.startTime); cur < endMin; cur += gap) {
        if (isToday && cur < nowMin) continue; // skip past slots today
        slots.push(`${pad(Math.floor(cur / 60))}:${pad(cur % 60)}`);
      }
    }
    return slots;
  }, [selectedDoctor, daySchedules, formData.appointmentDate, settings]);

  const isFormValid = !!(formData.referedDoctor && formData.patientId && formData.appointmentDate && formData.appointmentTime && formData.appointmentReason.trim());

  /* --------------------------------- helpers -------------------------------- */
  const formatDateDisplay = (dateString) => {
    if (!dateString) return "";
    const [year, month, day] = dateString.split("T")[0].split("-");
    return `${day}-${month}-${year}`;
  };
  const onGlobalFilterChange = (e) => {
    const value = e.target.value;
    setFilters({ global: { value, matchMode: FilterMatchMode.CONTAINS } });
    setGlobalFilterValue(value);
  };
  const formatDate = (rowData) => new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric" }).format(new Date(rowData?.appointmentDate));
  const statusBodyTemplate = (rowData) => <Tag value={rowData?.appointmentStatus?.toUpperCase()} severity={rowData?.appointmentStatus === "booked" ? "primary" : "success"} />;

  /* -------------------------------- handlers -------------------------------- */
  const handleChange = (e) => setFormData({ ...formData, [e.target.name]: e.target.value.trimStart() });
  const handleDateChange = (e) => {
    const d = e.value;
    setFormData({ ...formData, appointmentDate: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, appointmentTime: "" });
  };
  const pickDoctor = (doc) => { setFormData((p) => ({ ...p, referedDoctor: doc?._id || null, appointmentTime: "" })); setShowDoctorPicker(false); };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.appointmentTime) { showGlobalToast({ severity: "error", summary: "Error", detail: "Please select an appointment time." }); return; }
    const payload = { ...formData, referedDoctor: selectedDoctor || null };
    try {
      const response = mode === "edit" && initialData?._id
        ? await updateAppointment(initialData._id, payload)
        : await createAppointment(payload);
      showGlobalToast({ severity: "success", summary: "Success", detail: `${response?.message}`, life: 3000 });
      setFormData({ patientId: "", appointmentDate: new Date().toISOString().split("T")[0], appointmentReason: "", referedDoctor: null, appointmentTime: "" });
      onSuccess?.();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: `${error?.response?.data?.message || "Could not save the appointment."}` });
    }
  };

  /* ------------------------------ doctor summary ----------------------------- */
  const availabilityToday = useMemo(() => {
    if (!selectedDoctor) return null;
    const sched = Array.isArray(selectedDoctor.schedule) ? selectedDoctor.schedule : [];
    if (!daySchedules.length) return { tone: "warning", label: `Off on ${dayName}` };
    return { tone: "success", label: daySchedules.map((s) => `${s.startTime}–${s.endTime}`).join(", ") };
  }, [selectedDoctor, daySchedules, dayName]);

  /* ---------------------------------- view ---------------------------------- */
  const header = (
    <div className="flex flex-wrap gap-2 justify-between items-center">
      <p className="!m-0 text-xl font-semibold">Appointments on {formatDateDisplay(formData?.appointmentDate)}</p>
      <IconField iconPosition="left">
        <InputIcon className="pi pi-search" />
        <InputText value={globalFilterValue} onChange={onGlobalFilterChange} placeholder="Search by Name, Phone or ID" />
      </IconField>
    </div>
  );

  return (
    <div className="w-full">
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        {/* Booking form */}
        <form onSubmit={handleSubmit} className="card p-4 space-y-4 xl:col-span-1">
          {/* Doctor — rich picker module */}
          <div>
            <label className="block text-sm font-medium mb-1">Doctor</label>
            {!selectedDoctor ? (
              <Button type="button" label="Select Doctor" icon="pi pi-user-plus" className="w-full" outlined onClick={() => setShowDoctorPicker(true)} />
            ) : (
              <div className="rounded-lg border p-3" style={{ borderColor: "#dbeafe", background: "#f8fafc" }}>
                <div className="flex items-center gap-3">
                  <span className="flex items-center justify-center h-10 w-10 rounded-full text-white text-sm font-bold shrink-0" style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)" }}>{initials(selectedDoctor.name)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{selectedDoctor.name}</div>
                    <div className="text-xs text-gray-500 truncate">{selectedDoctor.specialization || "General"}{selectedDoctor.opd?.name ? ` · ${selectedDoctor.opd.name}` : ""}</div>
                  </div>
                  <Button type="button" label="Change" size="small" text onClick={() => setShowDoctorPicker(true)} />
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  {availabilityToday && <Tag severity={availabilityToday.tone} value={availabilityToday.label} icon="pi pi-clock" />}
                  {Number(selectedDoctor.doctorFee) > 0 && <Tag severity="info" value={pkr(selectedDoctor.doctorFee)} icon="pi pi-wallet" />}
                  <span className="text-xs text-gray-400">
                    Days: {(selectedDoctor.schedule || []).map((s) => s.day.slice(0, 3)).join(", ") || "—"}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Patient */}
          <div>
            <label className="block text-sm font-medium mb-1">Patient</label>
            <div className="p-inputgroup">
              <Dropdown value={formData.patientId} options={patientOptions} filter filterBy="label" filterValue={patientFilter}
                onFilter={loadPatientsLazy} showClear
                onChange={(e) => { setFormData({ ...formData, patientId: e.value }); setSelectedPatientOpt(patientOptions.find((o) => o.value === e.value) || null); }}
                placeholder="Search or select a patient" emptyMessage="No patients found" emptyFilterMessage="No match — keep typing" className="w-full" />
              <Button type="button" icon="pi pi-plus" onClick={() => setDialogVisible(true)} tooltip="Add Patient" />
            </div>
          </div>

          {/* Date */}
          <div>
            <label className="block text-sm font-medium mb-1">Appointment Date</label>
            <Calendar className="w-full" value={localDate(formData.appointmentDate)} onChange={handleDateChange} dateFormat="yy-mm-dd" showIcon minDate={new Date()} />
          </div>

          {/* Time slots (from the doctor's schedule) */}
          <div>
            <label className="block text-sm font-medium mb-1">Appointment Time</label>
            {!selectedDoctor ? (
              <div className="text-sm text-gray-400 p-3 rounded-md bg-gray-50 text-center">Select a doctor to see available times.</div>
            ) : !daySchedules.length ? (
              <div className="text-sm p-3 rounded-md text-center" style={{ background: "#fff7ed", color: "#b45309" }}>
                {selectedDoctor.name} is not available on {dayName}.
                <div className="text-xs mt-1">Available: {[...new Set((selectedDoctor.schedule || []).map((s) => s.day))].join(", ") || "no schedule set"}</div>
              </div>
            ) : timeSlots.length === 0 ? (
              <div className="text-sm text-gray-500 p-3 rounded-md bg-gray-50 text-center">No remaining slots for this date ({daySchedules.map((s) => `${s.startTime}–${s.endTime}`).join(", ")}).</div>
            ) : (
              <div className="grid grid-cols-3 gap-2 max-h-[220px] overflow-auto p-1">
                {timeSlots.map((time) => {
                  const taken = disabledSlots.has(time);
                  const active = formData.appointmentTime === time;
                  return (
                    <button key={time} type="button" disabled={taken}
                      onClick={() => !taken && setFormData({ ...formData, appointmentTime: time })}
                      className={`px-2 py-2 text-sm text-center rounded-md border transition-colors
                        ${active ? "bg-blue-600 text-white border-blue-700" : "bg-white text-gray-700 border-gray-200 hover:border-blue-400"}
                        ${taken ? "opacity-40 cursor-not-allowed line-through" : ""}`}>
                      {time}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Reason */}
          <div>
            <label className="block text-sm font-medium mb-1">Reason</label>
            <InputTextarea autoResize className="w-full" name="appointmentReason" value={formData.appointmentReason} onChange={handleChange} placeholder="Reason for the appointment" rows={3} />
          </div>

          <div className="flex gap-2 justify-end pt-1">
            {onCancel && <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={onCancel} />}
            <Button type="submit" label={mode === "edit" ? "Save Changes" : "Book Appointment"} icon={mode === "edit" ? "pi pi-check" : "pi pi-calendar-plus"}
              loading={isLoading} disabled={!isFormValid || isLoading} size="small" />
          </div>
        </form>

        {/* Appointments for the selected date */}
        <section className="card p-4 xl:col-span-2">
          <DataTable value={appointments} showGridlines paginator rows={10} header={header} rowsPerPageOptions={[10, 25, 50]} className="w-full"
            emptyMessage="No appointments booked for the selected date." filters={filters}
            globalFilterFields={["patient_ref", "patient_name", "patient_phone"]} sortField="appointmentTime" sortOrder={1}>
            <Column field="patient_ref" header="Patient ID" />
            <Column field="patient_name" header="Patient Name" />
            <Column field="patient_phone" header="Phone No." />
            <Column field="appointmentTime" header="Time" sortable />
            <Column field="appointmentStatus" body={statusBodyTemplate} header="Status" />
          </DataTable>
        </section>
      </div>

      {/* Rich doctor picker (shared with the collection desk) */}
      <DoctorPickerModal
        visible={showDoctorPicker}
        onHide={() => setShowDoctorPicker(false)}
        doctors={doctors}
        selectedId={formData.referedDoctor}
        onSelect={pickDoctor}
      />

      <Dialog header="Add New Patient" visible={dialogVisible} style={{ width: "30rem" }} onHide={() => setDialogVisible(false)}>
        <PatientForm onSuccess={(response) => {
          setDialogVisible(false);
          if (response?.patient) {
            const opt = patientToOpt(response.patient);
            setAvailablePatients((prev) => [opt, ...prev]);
            setSelectedPatientOpt(opt);
            setFormData((prev) => ({ ...prev, patientId: response?.patient?._id }));
          }
        }} />
      </Dialog>
    </div>
  );
};
