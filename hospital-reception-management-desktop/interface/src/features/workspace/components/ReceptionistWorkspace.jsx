import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { Chart } from "primereact/chart";

import { useAuth } from "@/hooks/useAuth";
import { useFeeReport } from "@/features/reports/hooks/useFeeReport";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { BrandedLoader } from "@/components";
import { pkr, toISODate, Tile, SectionHeader, QuickActions, barDataH, barOptsH } from "./dashboardKit";

const isToday = (iso) => { const d = new Date(iso); const n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate(); };

const QUICK = [
  { label: "OPD Fee", sub: "General / Emergency", icon: "pi pi-money-bill", tone: "#2563eb", path: "/feecollection" },
  { label: "Lab Collection", sub: "Select tests", icon: "pi pi-list", tone: "#0891b2", path: "/labcollection" },
  { label: "Health Card", sub: "Non-cash visit", icon: "pi pi-id-card", tone: "#f59e0b", path: "/healthcard" },
  { label: "Register Patient", sub: "New patient", icon: "pi pi-user-plus", tone: "#16a34a", path: "/patient/create" },
];

export const ReceptionistWorkspace = () => {
  const navigate = useNavigate();
  const { userId } = useAuth();
  const { getFeeReport } = useFeeReport();
  const [rows, setRows] = useState([]);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    const today = toISODate(new Date());
    const [txResp, rep] = await Promise.all([
      feeCollectionApi.getAll(0, 200, "createdAt", -1, ""),
      userId ? getFeeReport(today, today, { receptionist: userId }) : getFeeReport(today, today),
    ]);
    const mine = (txResp?.transactions || []).filter(
      (t) => t.createdAt && isToday(t.createdAt) && (!userId || (t.createdByUser?._id || t.createdBy) === userId)
    );
    setRows(mine);
    setReport(rep);
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, [userId]);

  // Keyboard shortcut: press "N" (when not typing) to start a new collection.
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;
      if (e.key === "n" || e.key === "N") { e.preventDefault(); navigate("/feecollection"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  const t = report?.totals || { cash: 0, digital: 0, program: 0, visits: 0, revenue: 0 };
  const byCat = report?.byCategory || [];

  const header = (
    <div className="flex justify-between items-center">
      <span className="font-semibold">Today's Collections ({rows.length})</span>
      <div className="flex items-center gap-2">
        <span className="text-xs text-gray-400">Press <b>N</b></span>
        <Button label="New Collection" icon="pi pi-plus" size="small" onClick={() => navigate("/feecollection")} />
      </div>
    </div>
  );

  return (
    <div className="w-full space-y-4">
      <QuickActions actions={QUICK} />

      {!report ? (
        <div className="card p-6"><BrandedLoader label="Loading today's collections…" /></div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Tile label="Today's Visits" value={t.visits} tone="#a855f7" icon="pi pi-ticket" />
            <Tile label="Cash Collected" value={pkr(t.cash)} tone="#2563eb" icon="pi pi-money-bill" />
            <Tile label="Digital / Bank" value={pkr(t.digital)} tone="#06b6d4" icon="pi pi-credit-card" />
            <Tile label="Health Card" value={pkr(t.program)} tone="#f59e0b" icon="pi pi-id-card" />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card xl:col-span-2 flex flex-col">
              <DataTable value={rows} loading={loading} header={header} size="small" stripedRows rowHover paginator rows={8} emptyMessage="No collections yet today">
                <Column field="tokenNumber" header="Token" style={{ width: "5rem" }} />
                <Column field="patient_name" header="Patient" body={(r) => r.patient_name || "Walk-in"} />
                <Column header="Category" body={(r) => r.category?.name || "—"} />
                <Column header="Amount" body={(r) => pkr(r.grandTotal)} />
                <Column header="Method" body={(r) => <Tag value={(r.paymentMethod || "cash").replace("_", " ")} />} />
                <Column header="Time" body={(r) => (r.createdAt ? new Date(r.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "")} />
              </DataTable>
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-chart-bar" title="Today by Category" />
              <div className="flex-1 flex items-center" style={{ minHeight: 220 }}>
                {byCat.length
                  ? <div style={{ height: Math.max(200, byCat.length * 46), width: "100%" }}><Chart type="bar" data={barDataH(byCat)} options={barOptsH} style={{ height: "100%" }} /></div>
                  : <div className="w-full text-center text-gray-400 text-sm">No collections yet today.</div>}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
