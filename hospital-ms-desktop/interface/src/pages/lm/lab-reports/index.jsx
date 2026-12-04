import { ReceptionReports } from "@/features/lm/components/ReceptionReports";
import { useLmAccess } from "@/features/lm/hooks/useLmAccess";

/** Reception: published laboratory reports (view, print, download, confirm receipt). Needs labreports.view. */
const ReceptionLabReportsPage = () => {
  const { can } = useLmAccess();
  return <ReceptionReports can={can} />;
};

export default ReceptionLabReportsPage;
