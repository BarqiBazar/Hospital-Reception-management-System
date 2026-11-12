import { useEffect, useState } from "react";
import { LabOrders } from "@/features/lms/components/LabOrders";

/** Laboratory orders. The Super Admin additionally gets the "Sync from HMS" button. */
const LabOrdersPage = () => {
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  useEffect(() => {
    (async () => {
      try { const u = await window.electronAPI.getUserData(); setIsSuperAdmin(u?.role === "admin"); } catch { /* not signed in yet */ }
    })();
  }, []);
  return <LabOrders canSync={isSuperAdmin} />;
};

export default LabOrdersPage;
