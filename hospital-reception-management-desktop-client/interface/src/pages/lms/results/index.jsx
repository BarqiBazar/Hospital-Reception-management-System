import { ResultsSearch } from "@/features/lms/components/ResultsSearch";
import { useLmsAccess } from "@/features/lms/hooks/useLmsAccess";

/** Result entry: search by order number, patient ID or token, then enter the result. Technician (laborders.view) and Super Admin. */
const LabResultsPage = () => {
  const { can } = useLmsAccess();
  return <ResultsSearch can={can} />;
};

export default LabResultsPage;