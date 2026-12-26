import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { TripsTable } from "@/features/ambulance/components/TripsTable";
import { VehiclesTable } from "@/features/ambulance/components/VehiclesTable";
import { DriversTable } from "@/features/ambulance/components/DriversTable";
import { AmbulanceStats } from "@/features/ambulance/components/AmbulanceStats";

const SECTIONS = [
  { key: "trips", label: "Trips", icon: "pi pi-car" },
  { key: "fleet", label: "Fleet", icon: "pi pi-truck" },
  { key: "drivers", label: "Drivers", icon: "pi pi-id-card" },
  { key: "report", label: "Report", icon: "pi pi-chart-bar" },
];

/**
 * Ambulance module — one screen with four sections: Trips (issue/close the dispatch token), the
 * Fleet (vehicles), Drivers, and a mileage/usage Report. The section switcher is a row of icon +
 * label buttons (radio-style: exactly one active at a time) rather than plain tab text, so Fleet
 * (vehicles) and Trips (the dispatch log) read as distinct controls at a glance, not just words.
 */
const AmbulancePage = () => {
  const { isAdmin, userPermissions } = useAuth();
  const [section, setSection] = useState("trips");

  const can = (action) => isAdmin || userPermissions?.ambulance?.[action];

  return (
    <div className="max-w-7xl mx-auto">
      <div className="text-2xl font-bold mb-3">Ambulance</div>

      <div role="radiogroup" aria-label="Ambulance section" className="flex flex-wrap gap-2 mb-4">
        {SECTIONS.map((s) => {
          const active = section === s.key;
          return (
            <button
              key={s.key}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setSection(s.key)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 font-semibold text-sm transition-colors ${
                active
                  ? "bg-blue-50 border-blue-600 text-blue-800"
                  : "bg-white border-gray-200 text-gray-600 hover:bg-gray-50 hover:border-gray-300"
              }`}
            >
              <i className={`${s.icon} text-lg ${active ? "text-blue-600" : "text-gray-400"}`} />
              {s.label}
            </button>
          );
        })}
      </div>

      {section === "trips" && <TripsTable canIssue={can("create")} canClose={can("create") || can("edit")} />}
      {section === "fleet" && (
        <VehiclesTable canCreate={can("create")} canEdit={can("edit") || can("create")} canDelete={can("delete")} />
      )}
      {section === "drivers" && (
        <DriversTable canCreate={can("create")} canEdit={can("edit") || can("create")} canDelete={can("delete")} />
      )}
      {section === "report" && <AmbulanceStats refreshKey={section} />}
    </div>
  );
};

export default AmbulancePage;
