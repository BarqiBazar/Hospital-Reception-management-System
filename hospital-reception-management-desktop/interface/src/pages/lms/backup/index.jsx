import { LabBackupStatus } from "@/features/lms/components/LabBackupStatus";

/** Laboratory backup status. Super Admin only: the route has no staff permission, so the guard refuses staff. */
const LabBackupPage = () => (
  <div className="p-4 space-y-4">
    <div>
      <h2 className="text-xl font-semibold flex items-center gap-2"><i className="pi pi-shield" style={{ color: "#2563eb" }} />Laboratory Backup</h2>
      <p className="text-sm text-gray-500">Laboratory data stays on this computer and is not synchronised anywhere else, so this backup is its only copy. Point the HMS backup folder at a USB drive or network share.</p>
    </div>
    <LabBackupStatus />
  </div>
);

export default LabBackupPage;
