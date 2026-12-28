import { LabOrders } from "@/features/lm/components/LabOrders";
import { useLmAccess } from "@/features/lm/hooks/useLmAccess";

/** Laboratory orders. The Super Admin additionally gets the "Sync from HMS" button; the technician's flags decide the sample actions. */
const LabOrdersPage = () => {
  const { can } = useLmAccess();
  return <LabOrders canSync={can.sync} can={can} />;
};

export default LabOrdersPage;
