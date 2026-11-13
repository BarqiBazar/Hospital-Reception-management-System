import { ReceptionReports } from "@/features/lms/components/ReceptionReports";
import { useLmsAccess } from "@/features/lms/hooks/useLmsAccess";

/** Reception: published laboratory reports (view, print, download, confirm receipt). Needs labreports.view. */
const ReceptionLabReportsPage = () => {
  const { can } = useLmsAccess();
  return <ReceptionReports can={can} />;
};

export default ReceptionLabReportsPage;
