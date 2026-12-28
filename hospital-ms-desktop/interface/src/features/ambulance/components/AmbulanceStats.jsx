import { useEffect, useState, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useAmbulance } from "../hooks/useAmbulance";

const StatCard = ({ label, value, color }) => (
  <div className="card p-4 flex-1 min-w-[160px]">
    <div className="text-xs text-gray-500 uppercase tracking-wider">{label}</div>
    <div className="text-2xl font-extrabold" style={{ color }}>{value}</div>
  </div>
);

/** Per-vehicle / per-driver totals (completed trips only) — the "how much did our fleet run" report. */
export const AmbulanceStats = ({ refreshKey }) => {
  const [stats, setStats] = useState(null);
  const { getStats, isLoading } = useAmbulance();
  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    (async () => {
      try {
        setStats(await getStats());
      } catch (error) {
        showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load ambulance report" });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const totals = stats?.totals || { trips: 0, totalKm: 0, totalCharges: 0 };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <StatCard label="Completed Trips" value={totals.trips} color="#2563eb" />
        <StatCard label="Total Kilometers" value={`${totals.totalKm} km`} color="#059669" />
        <StatCard label="Total Charges Collected" value={`PKR ${totals.totalCharges.toLocaleString("en-PK")}`} color="#b45309" />
      </div>

      <div className="card">
        <div className="font-semibold mb-2 px-2 pt-2">By Ambulance</div>
        <DataTable value={stats?.vehicles || []} loading={isLoading} showGridlines emptyMessage="No completed trips yet.">
          <Column field="vehicleNumber" header="Vehicle" />
          <Column field="trips" header="Trips" />
          <Column header="Total Km" body={(r) => `${r.totalKm} km`} />
          <Column header="Charges" body={(r) => `PKR ${Number(r.totalCharges).toLocaleString("en-PK")}`} />
        </DataTable>
      </div>

      <div className="card">
        <div className="font-semibold mb-2 px-2 pt-2">By Driver</div>
        <DataTable value={stats?.drivers || []} loading={isLoading} showGridlines emptyMessage="No completed trips yet.">
          <Column field="name" header="Driver" />
          <Column field="trips" header="Trips" />
          <Column header="Total Km" body={(r) => `${r.totalKm} km`} />
          <Column header="Charges" body={(r) => `PKR ${Number(r.totalCharges).toLocaleString("en-PK")}`} />
        </DataTable>
      </div>

      <div className="card">
        <div className="font-semibold mb-2 px-2 pt-2">By Union Council</div>
        <DataTable value={stats?.unionCouncils || []} loading={isLoading} showGridlines emptyMessage="No completed trips yet.">
          <Column field="unionCouncil" header="Union Council" />
          <Column field="trips" header="Trips" />
          <Column header="Total Km" body={(r) => `${r.totalKm} km`} />
          <Column header="Charges" body={(r) => `PKR ${Number(r.totalCharges).toLocaleString("en-PK")}`} />
        </DataTable>
      </div>
    </div>
  );
};
