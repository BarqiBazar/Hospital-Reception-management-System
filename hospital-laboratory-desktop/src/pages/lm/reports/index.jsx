import { ReportsWorklist } from "@/features/lm/components/ReportsWorklist";
import { useLmAccess } from "@/features/lm/hooks/useLmAccess";

/** Laboratory reports worklist: manual approval record, PDF generation, publishing. Technician (laborders.view) and Super Admin. */
const LabReportsPage = () => {
  const { can } = useLmAccess();
  return <ReportsWorklist can={can} />;
};

export default LabReportsPage;
