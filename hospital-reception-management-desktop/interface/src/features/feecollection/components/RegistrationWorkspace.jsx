import { useState } from "react";
import { SelectButton } from "primereact/selectbutton";
import { useAuth } from "@/hooks/useAuth";
import { homeDesk, registrationDesks } from "@/utils/receptionDesks";
import { ReceptionRegistration } from "./ReceptionRegistration";

const DESK_LABELS = { general: "General OPD", emergency: "Emergency", specialist: "Specialist OPD", laboratory: "Laboratory" };

/**
 * Registration workspace. The desk buttons are the desks the admin ticked for the account in User Management. It starts
 * on the account's own desk (`opdType`) when that is one of them, and the form resets to the chosen desk. A laboratory
 * test is ordered with the Laboratory button; the order records the account's own desk.
 */
export const RegistrationWorkspace = () => {
  const { opdType, allowedOpds, isAdmin, staffRole } = useAuth();
  const [chosen, setChosen] = useState(null);
  const desks = registrationDesks({ allowedOpds, opdType, supervisor: isAdmin || staffRole === "admin" });
  const own = homeDesk({ allowedOpds, opdType });
  const active = [chosen, own].find((d) => desks.includes(d)) || desks[0];

  return (
    <div className="w-full">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-gray-500">Working desk:</span>
        <SelectButton
          value={active}
          options={desks.map((d) => ({ label: DESK_LABELS[d], value: d }))}
          onChange={(e) => e.value && setChosen(e.value)}
          allowEmpty={false}
          pt={{ button: { className: "px-4" } }}
        />
      </div>
      {/* key forces a fresh form when the desk changes */}
      <ReceptionRegistration key={active} deskType={active} />
    </div>
  );
};
