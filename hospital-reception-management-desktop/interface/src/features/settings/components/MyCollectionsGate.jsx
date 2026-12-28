import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";

/**
 * Gates the shared /transactions route for receptionists only, behind the Super Admin/MS toggle in
 * System Config (My Collections Visibility Panel). Catches direct navigation, not just the navbar
 * link. Never affects the Super Admin or MS's own "Transactions" view — the route is shared, so the
 * block applies only to the receptionist ("My Collections") audience the setting describes.
 */
export const MyCollectionsGate = ({ children }) => {
  const { staffRole } = useAuth();
  const { settings } = useSettings();
  const isReception = staffRole === "receptionist";

  if (isReception && settings?.showMyCollectionsPanel === false) {
    return (
      <div className="w-full flex items-center justify-center" style={{ minHeight: "50vh" }}>
        <div className="flex flex-col items-center gap-2 text-gray-400">
          <i className="pi pi-eye-slash" style={{ fontSize: "1.5rem" }} />
          <div className="text-sm">This page has been turned off by the hospital administrator.</div>
        </div>
      </div>
    );
  }
  return children;
};
