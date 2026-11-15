import { LabConfiguration } from "@/features/lm/components/LabConfiguration";

/** Laboratory configuration. Super Admin only: the route has no staff permission, so the guard refuses staff. */
const LabConfigPage = () => <LabConfiguration />;

export default LabConfigPage;
