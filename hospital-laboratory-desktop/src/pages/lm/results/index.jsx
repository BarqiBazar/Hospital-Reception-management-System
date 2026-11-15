import { ResultsSearch } from "@/features/lm/components/ResultsSearch";
import { useLmAccess } from "@/features/lm/hooks/useLmAccess";

/** Result entry: search by order number, patient ID or token, then enter the result. Technician (laborders.view) and Super Admin. */
const LabResultsPage = () => {
  const { can } = useLmAccess();
  return <ResultsSearch can={can} />;
};

export default LabResultsPage;