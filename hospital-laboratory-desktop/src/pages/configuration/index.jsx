import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Message } from "primereact/message";
import { useAuth } from "@/hooks/useAuth";
import { OpdDataTable } from "@/features/opds/components/OpdDataTable";
import { ProcedureDataTable } from "@/features/procedures/components/ProcedureDataTable";
import { LocationDataTable } from "@/features/locations/components/LocationDataTable";
import { DoctorScheduleView } from "@/features/doctors/components/DoctorScheduleView";
import { PrintSettingsEditor } from "@/features/settings/components/PrintSettingsEditor";
import { PrinterSelector } from "@/features/system/components/PrinterSelector";
import { LabConfiguration } from "@/features/lm/components/LabConfiguration";

/**
 * ONE "Hospital Configuration" screen — the same sidebar-and-content layout as System Config, so the
 * two admin screens navigate identically: sections on the left with an icon chip + hint, the selected
 * one carrying the solid accent bar, and a single white content card on the right whose header repeats
 * the selected chip. (Replaces the old top TabView, which looked nothing like System Config and hid
 * later tabs off the row edge on small screens.)
 *
 * `perm` gates each section the way the old tabs were gated: a module's `view` permission (Super Admin
 * sees everything). Sections a user cannot view simply do not appear in their sidebar.
 */
const SECTIONS = [
  { key: "opds", label: "OPDs", icon: "pi pi-building", hint: "Departments & consultation fees", perm: "opds" },
  { key: "procedures", label: "Procedures", icon: "pi pi-briefcase", hint: "Chargeable procedures", perm: "procedures" },
  { key: "locations", label: "Locations", icon: "pi pi-map-marker", hint: "District → Tehsil → UC → Village", perm: "locations" },
  { key: "doctors", label: "Doctors", icon: "pi pi-user-plus", hint: "Consultants, weekly/monthly schedule & roster PDF", perm: "doctors" },
  { key: "printing", label: "Printing", icon: "pi pi-print", hint: "Desk doc types & printers", perm: "opds" },
  { key: "receipt", label: "Receipt Text", icon: "pi pi-pencil", hint: "Header & footer lines", perm: "opds" },
  // Laboratory setup (tests, templates, sample types, report layout...). Super Admin only: the server refuses everyone else.
  { key: "laboratory", label: "Laboratory", icon: "pi pi-flask", hint: "Tests, templates, sample types, reports", superAdminOnly: true },
];

const ConfigurationPage = () => {
  const { isAdmin, userRole, userPermissions } = useAuth();
  const perms = isAdmin ? {} : userPermissions;
  const can = (m) => isAdmin || userPermissions?.[m]?.view;
  const tableProps = { userPermissions: perms, userRole, isAdmin };

  const visible = SECTIONS.filter((s) => (s.superAdminOnly ? userRole === "admin" : can(s.perm)));
  const [params] = useSearchParams();                    // /configuration?section=laboratory opens that section (the old Laboratory > Configuration address redirects here)
  const wanted = params.get("section");
  // Decided on every render, not frozen in the first one: the account (and so the list of sections) may not be loaded yet when the page first draws.
  const [picked, setPicked] = useState(null);           // the section the user clicked, if any
  const activeSection = visible.find((s) => s.key === (picked ?? wanted)) || visible[0];
  if (!activeSection) return null;

  return (
    <div className={activeSection.key === "laboratory" ? "w-full" : "max-w-7xl mx-auto"}>      {/* the laboratory tables are wide: use the whole page for them */}
      <div className="text-2xl font-bold mb-3">Hospital Configuration</div>
      {/* The reception desks read their lab prices, specialty fees and patient categories from Hospital
          Setup — never from here. The old "Categories" and "Lab Tests" tabs edited separate collections
          nothing charges against, so a price changed there simply never reached a desk. */}
      <Message className="w-full justify-start mb-3" severity="info"
        text="Laboratory tests and their prices (including what each patient category pays) are set in the Laboratory section below. Specialty fees and patient categories are set in Hospital Setup. Reception charges against both." />

      <div className="w-full flex flex-col lg:flex-row gap-4 items-start">
        {/* ===== Side nav — the SystemAdmin pattern verbatim: solid accent bar + tint on the selected
             row, hover on the rest (kept free of inline backgrounds so the hover class can win). ===== */}
        <div className="w-full lg:w-60 shrink-0">
          <div className="card p-2 lg:sticky lg:top-24">
            <div className="px-2 pt-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-gray-400">Configuration</div>
            {visible.map((s) => {
              const on = activeSection.key === s.key;
              return (
                <button key={s.key} type="button" onClick={() => setPicked(s.key)}
                  aria-current={on ? "page" : undefined}
                  title={`${s.label} — ${s.hint}`}
                  className={`w-full flex items-center gap-3 pl-3.5 pr-3 py-2.5 rounded-lg text-left mb-1 transition-colors
                    ${on ? "bg-blue-100" : "hover:bg-slate-100 focus-visible:bg-slate-100"}`}
                  style={on ? { boxShadow: "inset 3px 0 0 #2563eb" } : undefined}>
                  <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0 transition-colors"
                    style={on
                      ? { background: "#2563eb", color: "#fff", boxShadow: "0 1px 3px rgba(37,99,235,0.45)" }
                      : { background: "#f1f5f9", color: "#64748b" }}>
                    <i className={s.icon} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm truncate" style={{ fontWeight: on ? 800 : 600, color: on ? "#1e3a8a" : "#334155" }}>
                      {s.label}
                    </span>
                    <span className="block text-[11px] truncate" style={{ color: on ? "#1d4ed8" : "#94a3b8" }}>{s.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ===== Content — one consistent white box, header chip mirroring the selected row ===== */}
        <div className="flex-1 min-w-0 w-full">
          <div className="card p-5 w-full" style={{ minHeight: "72vh" }}>
            <div className="flex items-center gap-3 mb-4 pb-3 border-b">
              <span className="flex items-center justify-center h-10 w-10 rounded-xl shrink-0"
                style={{ background: "#2563eb", color: "#fff", boxShadow: "0 1px 3px rgba(37,99,235,0.45)" }}>
                <i className={activeSection.icon} style={{ fontSize: "1.05rem" }} />
              </span>
              <div className="min-w-0">
                <div className="font-bold text-lg leading-tight truncate">{activeSection.label}</div>
                <div className="text-xs text-gray-400 truncate">{activeSection.hint}</div>
              </div>
              <span className="ml-auto text-[11px] font-semibold rounded-full px-2.5 py-1 shrink-0 hidden sm:block"
                style={{ background: "#eff6ff", color: "#1d4ed8" }}>
                {visible.findIndex((s) => s.key === activeSection.key) + 1} of {visible.length}
              </span>
            </div>

            {activeSection.key === "opds" && <OpdDataTable {...tableProps} />}
            {activeSection.key === "procedures" && <ProcedureDataTable {...tableProps} />}
            {activeSection.key === "locations" && <LocationDataTable {...tableProps} />}
            {activeSection.key === "doctors" && <DoctorScheduleView embedded />}
            {activeSection.key === "printing" && <PrinterSelector />}
            {activeSection.key === "receipt" && <PrintSettingsEditor />}
            {activeSection.key === "laboratory" && <LabConfiguration embedded />}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ConfigurationPage;
