import { LabConfiguration } from "@/features/lms/components/LabConfiguration";

/** Laboratory configuration. Super Admin only: the route has no staff permission, so the guard refuses staff. */
const LabConfigPage = () => <LabConfiguration />;

export default LabConfigPage;
