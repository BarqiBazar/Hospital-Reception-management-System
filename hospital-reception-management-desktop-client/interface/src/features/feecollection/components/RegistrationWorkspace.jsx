import { useState } from "react";
import { SelectButton } from "primereact/selectbutton";
import { useAuth } from "@/hooks/useAuth";
import { ReceptionRegistration } from "./ReceptionRegistration";

const DESK_LABELS = { general: "General OPD", emergency: "Emergency", specialist: "Specialist OPD", laboratory: "Laboratory OPD" };
const VALID = ["general", "emergency", "specialist", "laboratory"];

/**
 * Registration workspace. A user may be assigned one OR several OPD desks (multi-OPD). When more than
 * one is allowed, a desk switcher lets them pick which desk they are registering for; the form resets
 * to that desk. Falls back to the legacy single `opdType`, then General.
 */
export const RegistrationWorkspace = () => {
  const { opdType, allowedOpds, isAdmin, staffRole } = useAuth();
  const isSupervisor = isAdmin || staffRole === "admin"; // Super Admin / Medical Superintendent
  const assigned = (Array.isArray(allowedOpds) && allowedOpds.length ? allowedOpds : (opdType ? [opdType] : []))
    .filter((d) => VALID.includes(d));
  // A supervisor with no specific desk assigned can work any desk; others default to General.
  const desks = assigned.length ? assigned : (isSupervisor ? VALID : ["general"]);
  const list = desks.length ? desks : ["general"];
  const [desk, setDesk] = useState(list[0]);
  const active = list.includes(desk) ? desk : list[0];

  return (
    <div className="w-full">
      {list.length > 1 && (
        <div className="max-w-[94rem] mx-auto mb-3 flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-gray-500">Working desk:</span>
          <SelectButton
            value={active}
            options={list.map((d) => ({ label: DESK_LABELS[d] || d, value: d }))}
            onChange={(e) => e.value && setDesk(e.value)}
            allowEmpty={false}
            pt={{ button: { className: "px-4" } }}
          />
        </div>
      )}
      {/* key forces a fresh form when the desk changes */}
      <ReceptionRegistration key={active} deskType={active} />
    </div>
  );
};
