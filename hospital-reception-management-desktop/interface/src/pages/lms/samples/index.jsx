import { LabSamples } from "@/features/lms/components/LabSamples";
import { useLmsAccess } from "@/features/lms/hooks/useLmsAccess";

/** Samples: scan and track. Technician (laborders.view) and Super Admin. */
const LabSamplesPage = () => {
  const { can } = useLmsAccess();
  return <LabSamples can={can} />;
};

export default LabSamplesPage;
