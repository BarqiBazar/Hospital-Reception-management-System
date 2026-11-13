import { ReportsWorklist } from "@/features/lms/components/ReportsWorklist";
import { useLmsAccess } from "@/features/lms/hooks/useLmsAccess";

/** Laboratory reports worklist: manual approval record, PDF generation, publishing. Technician (laborders.view) and Super Admin. */
const LabReportsPage = () => {
  const { can } = useLmsAccess();
  return <ReportsWorklist can={can} />;
};

export default LabReportsPage;
