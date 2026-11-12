import { LabOrders } from "@/features/lms/components/LabOrders";
import { useLmsAccess } from "@/features/lms/hooks/useLmsAccess";

/** Laboratory orders. The Super Admin additionally gets the "Sync from HMS" button; the technician's flags decide the sample actions. */
const LabOrdersPage = () => {
  const { can } = useLmsAccess();
  return <LabOrders canSync={can.sync} can={can} />;
};

export default LabOrdersPage;
