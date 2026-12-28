import { useState, useContext, useMemo, useEffect } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { useDoctor } from "../hooks/useDoctor";
import { useOpd } from "@/features/opds/hooks/useOpd";
import { ScheduleEditor } from "./ScheduleEditor";
import { MonthlyScheduleEditor } from "./MonthlyScheduleEditor";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const STATUS_OPTIONS = [
  { label: "Active", value: "active" },
  { label: "Inactive", value: "inactive" },
];

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMinutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

const DoctorForm = ({
  initialData,
  onSuccess,
  onCancel,
  mode = "create", // 'create' or 'edit'
}) => {
  const [doctorName, setDoctorName] = useState(initialData?.name || "");
  const [specialization, setSpecialization] = useState(
    initialData?.specialization || ""
  );
  const [doctorFee, setDoctorFee] = useState(initialData?.doctorFee ?? 0);
  const [status, setStatus] = useState(initialData?.status || "active");
  const [schedule, setSchedule] = useState(
    Array.isArray(initialData?.schedule) ? initialData.schedule : []
  );
  const [monthlySchedule, setMonthlySchedule] = useState(
    Array.isArray(initialData?.monthlySchedule) ? initialData.monthlySchedule : []
  );
  const [opdId, setOpdId] = useState(initialData?.opd?.id || null);
  const [opds, setOpds] = useState([]);

  const { createDoctor, updateDoctor, isLoading } = useDoctor();
  const { getAllOpds } = useOpd();
  const { showGlobalToast } = useContext(GlobalToastContext);

  // Load OPDs so the doctor can be assigned to a department (government-hospital model).
  useEffect(() => {
    (async () => {
      const response = await getAllOpds(0, 100, "name", 1, "");
      setOpds(response?.opds || []);
    })();
  }, []);

  const opdOptions = useMemo(
    () => [
      { label: "— Unassigned —", value: null },
      ...opds
        .filter((o) => o.status !== "inactive")
        .map((o) => ({ label: o.name, value: o._id })),
    ],
    [opds]
  );

  // A shift is invalid if its window is malformed or start >= end; a day is invalid if two of its
  // own (otherwise-valid) shifts overlap — mirrors the server's own rule (doctor.controller.js).
  const scheduleValid = useMemo(() => {
    const windowsOk = schedule.every(
      (s) =>
        TIME_REGEX.test(s.startTime) &&
        TIME_REGEX.test(s.endTime) &&
        toMinutes(s.startTime) < toMinutes(s.endTime) &&
        Number(s.slotLength) > 0
    );
    if (!windowsOk) return false;
    const byDay = {};
    schedule.forEach((s) => { (byDay[s.day] ||= []).push(s); });
    return Object.values(byDay).every((shifts) => {
      const sorted = [...shifts].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
      return sorted.every((s, i) => i === 0 || toMinutes(s.startTime) >= toMinutes(sorted[i - 1].endTime));
    });
  }, [schedule]);

  // Same rule as scheduleValid, keyed by exact date instead of weekday — mirrors the server's own
  // findMonthlyScheduleOverlap (doctor.controller.js).
  const monthlyScheduleValid = useMemo(() => {
    const windowsOk = monthlySchedule.every(
      (s) =>
        TIME_REGEX.test(s.startTime) &&
        TIME_REGEX.test(s.endTime) &&
        toMinutes(s.startTime) < toMinutes(s.endTime) &&
        Number(s.slotLength) > 0
    );
    if (!windowsOk) return false;
    const byDate = {};
    monthlySchedule.forEach((s) => { (byDate[s.date] ||= []).push(s); });
    return Object.values(byDate).every((shifts) => {
      const sorted = [...shifts].sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
      return sorted.every((s, i) => i === 0 || toMinutes(s.startTime) >= toMinutes(sorted[i - 1].endTime));
    });
  }, [monthlySchedule]);

  const isFormValid =
    doctorName.trim() &&
    specialization.trim() &&
    Number(doctorFee) >= 0 &&
    scheduleValid &&
    monthlyScheduleValid;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;

    const selectedOpd = opds.find((o) => o._id === opdId);
    const payload = {
      doctorName: doctorName.trim(),
      specialization: specialization.trim(),
      doctorFee: Number(doctorFee) || 0,
      status,
      schedule,
      monthlySchedule,
      opd: selectedOpd ? { id: selectedOpd._id, name: selectedOpd.name } : null,
    };

    try {
      const response =
        mode === "edit" && initialData?._id
          ? await updateDoctor(initialData._id, payload)
          : await createDoctor(payload);

      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });

      if (mode !== "edit") {
        setDoctorName("");
        setSpecialization("");
        setDoctorFee(0);
        setStatus("active");
        setSchedule([]);
        setMonthlySchedule([]);
        setOpdId(null);
      }
      onSuccess?.();
    } catch (error) {
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message || "Failed to save doctor"}`,
        life: 3000,
      });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="name">Doctor Name</label>
          <InputText
            id="name"
            placeholder="Name"
            value={doctorName}
            onChange={(e) => setDoctorName(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="specialization">Specialty</label>
          <InputText
            id="specialization"
            placeholder="e.g. Cardiologist"
            value={specialization}
            onChange={(e) => setSpecialization(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="doctorFee">Doctor Fee (PKR)</label>
          <InputNumber
            id="doctorFee"
            value={doctorFee}
            onValueChange={(e) => setDoctorFee(e.value ?? 0)}
            mode="currency"
            currency="PKR"
            currencyDisplay="code"
            locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
            min={0}
            placeholder="0"
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="opd">OPD / Department</label>
          <Dropdown
            id="opd"
            value={opdId}
            options={opdOptions}
            onChange={(e) => setOpdId(e.value)}
            placeholder="Assign to an OPD"
            showClear
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="status">Status</label>
          <Dropdown
            id="status"
            value={status}
            options={STATUS_OPTIONS}
            onChange={(e) => setStatus(e.value)}
            placeholder="Select status"
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <label className="font-semibold">Weekly Schedule</label>
        <small className="text-gray-500 -mt-1">
          Add one or more shifts per day (e.g. a morning shift and a separate evening shift) with
          their time window &amp; slot length.
        </small>
        <ScheduleEditor value={schedule} onChange={setSchedule} />
      </div>

      <div className="flex flex-col gap-2">
        <label className="font-semibold">Monthly Schedule (optional)</label>
        <small className="text-gray-500 -mt-1">
          For dates that don't follow the weekly pattern above — pick specific calendar dates and
          give each its own shift(s). Works alongside the Weekly Schedule, or on its own.
        </small>
        <MonthlyScheduleEditor value={monthlySchedule} onChange={setMonthlySchedule} />
      </div>

      <div className="flex gap-2 justify-end">
        {onCancel && (
          <Button
            type="button"
            label="Cancel"
            severity="secondary"
            outlined
            size="small"
            icon="pi pi-times"
            onClick={onCancel}
          />
        )}
        <Button
          type="submit"
          label={mode === "edit" ? "Save Changes" : "Create Doctor"}
          icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
          loading={isLoading}
          disabled={!isFormValid || isLoading}
          size="small"
        />
      </div>
    </form>
  );
};

export default DoctorForm;
