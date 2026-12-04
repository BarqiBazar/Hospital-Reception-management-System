import { LabSamples } from "@/features/lm/components/LabSamples";
import { useLmAccess } from "@/features/lm/hooks/useLmAccess";

/** Samples: scan and track. Technician (laborders.view) and Super Admin. */
const LabSamplesPage = () => {
  const { can } = useLmAccess();
  return <LabSamples can={can} />;
};

export default LabSamplesPage;
