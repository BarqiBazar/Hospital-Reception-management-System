import { AdminLabReports } from "@/features/lm/components/AdminLabReports";

/**
 * Administrator: Laboratory Reports (every report, results with units and reference ranges, view / print / download).
 * Super Admin only: no staff permission maps to this path, and the server refuses the API to everyone else.
 */
const AdminLabReportsPage = () => <AdminLabReports />;

export default AdminLabReportsPage;
