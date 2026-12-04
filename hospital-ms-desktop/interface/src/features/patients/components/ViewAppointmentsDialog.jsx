import { Dialog } from "primereact/dialog";
import { useState, useEffect, useMemo } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { InputText } from "primereact/inputtext";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { SelectButton } from "primereact/selectbutton";
import { Button } from "primereact/button";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { ReceiptModal } from "@/features/feecollection/components/ReceiptModal";
import { outstandingOf } from "@/utils/balance";

const DESK_LABEL = { general: "General OPD", emergency: "Emergency", specialist: "Specialist OPD" };
const DESK_TONE = { general: "info", emergency: "danger", specialist: "warning" };
const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
const DESK_FILTERS = [
  { label: "All", value: "all" }, { label: "General", value: "general" },
  { label: "Specialist", value: "specialist" }, { label: "Emergency", value: "emergency" },
];

const Stat = ({ label, value, tone }) => (
  <div className="rounded-lg px-3 py-2 flex-1 min-w-[8rem]" style={{ background: `${tone}12`, border: `1px solid ${tone}33` }}>
    <div className="text-lg font-bold" style={{ color: tone }}>{value}</div>
    <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</div>
  </div>
);

/**
 * Patient activity — every visit / appointment (General, Emergency, Specialist), with search, a desk
 * filter, running totals, and one-click reprint of any slip.
 */
export const ViewAppointmentsDialog = ({ visible, patient, onHide }) => {
  const [visits, setVisits] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [deskFilter, setDeskFilter] = useState("all");
  const [reprint, setReprint] = useState(null);

  useEffect(() => {
    if (!visible || !patient?.patient_id) return;
    setSearch(""); setDeskFilter("all");
    (async () => {
      setLoading(true);
      try {
        const r = await feeCollectionApi.getByPatient(patient.patient_id);
        setVisits(r?.transactions || []);
      } catch (e) { console.error("Failed to fetch patient visits:", e); setVisits([]); }
      finally { setLoading(false); }
    })();
  }, [visible, patient]);

  const filtered = useMemo(() => {
    let list = visits;
    if (deskFilter !== "all") list = list.filter((v) => (v.category?.code || "general") === deskFilter);
    const q = search.trim().toLowerCase();
    if (q) list = list.filter((v) =>
      [v.receiptNumber, v.orderNumber, v.category?.name, v.doctor?.name, v.createdByUser?.name, v.tokenNumber, v.emergencyLevel]
        .filter((x) => x != null).some((x) => `${x}`.toLowerCase().includes(q)));
    return list;
  }, [visits, deskFilter, search]);

  const totalPaid = visits.reduce((s, v) => s + (Number(v.grandTotal) || 0) - outstandingOf(v), 0);   // an unpaid balance is not "paid"
  const specialistCount = visits.filter((v) => v.category?.code === "specialist").length;
  const emergencyCount = visits.filter((v) => v.category?.code === "emergency").length;

  const dateBody = (r) => (r?.createdAt ? new Intl.DateTimeFormat("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(r.createdAt)) : "—");
  const deskBody = (r) => <Tag value={DESK_LABEL[r.category?.code] || r.category?.name || "—"} severity={DESK_TONE[r.category?.code] || "info"} />;
  const detailBody = (r) => {
    if (r.category?.code === "specialist") return <span>{r.category?.name || "Specialist"}{r.doctor?.name ? ` · Dr. ${r.doctor.name}` : ""}</span>;
    if (r.category?.code === "emergency") return <span>Level {r.emergencyLevel || "—"}</span>;
    return <span className="text-gray-400">General Consultant</span>;
  };
  const actionBody = (r) => (
    <Button icon="pi pi-print" rounded text severity="success" tooltip="Reprint token" tooltipOptions={{ position: "left" }} onClick={() => setReprint(r)} />
  );

  return (
    <>
      <Dialog
        visible={visible}
        style={{ width: "66rem", maxWidth: "96vw" }}
        header={<span className="flex items-center gap-2"><i className="pi pi-history" /> Visits &amp; Appointments · {patient?.patient_id} — {patient?.name}</span>}
        modal position="top" onHide={onHide} draggable={false}
      >
        {/* Summary */}
        <div className="flex flex-wrap gap-2 mb-3">
          <Stat label="Total Visits" value={visits.length} tone="#2563eb" />
          <Stat label="Amount Paid" value={pkr(totalPaid)} tone="#16a34a" />
          <Stat label="Specialist" value={specialistCount} tone="#a855f7" />
          <Stat label="Emergency" value={emergencyCount} tone="#b4413c" />
        </div>

        {/* Toolbar: search + desk filter */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <SelectButton value={deskFilter} options={DESK_FILTERS} onChange={(e) => e.value && setDeskFilter(e.value)} allowEmpty={false} />
          <IconField iconPosition="left">
            <InputIcon className="pi pi-search" />
            <InputText value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ref, doctor, staff…" className="w-64" />
          </IconField>
        </div>

        <DataTable value={filtered} loading={loading} showGridlines paginator rows={8} size="small" stripedRows rowHover
          emptyMessage={visits.length ? "No visits match your filter." : "No visits or appointments yet for this patient."}>
          <Column header="Date" body={dateBody} />
          <Column header="Desk" body={deskBody} />
          <Column header="Specialty / Doctor" body={detailBody} />
          <Column header="Serial" body={(r) => r.tokenNumber ?? "—"} style={{ width: "5rem" }} />
          <Column header="Ref" body={(r) => r.receiptNumber || r.orderNumber || "—"} />
          <Column header="Amount" body={(r) => (Number(r.grandTotal) > 0 ? pkr(r.grandTotal) : "Free")} />
          <Column header="By" body={(r) => r.createdByUser?.name || "—"} />
          <Column header="" body={actionBody} style={{ width: "3.5rem" }} />
        </DataTable>
      </Dialog>

      {/* Reprint any past slip/token */}
      <ReceiptModal
        visible={!!reprint}
        transaction={reprint}
        title={`Reprint · ${reprint?.patient_ref || reprint?.orderNumber || ""}`}
        onClose={() => setReprint(null)}
      />
    </>
  );
};
