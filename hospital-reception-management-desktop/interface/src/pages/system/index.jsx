import { SystemAdmin } from "../../features/system/components/SystemAdmin";

const SystemPage = () => {
  return (
    <div className="w-full">
      <div className="flex items-center gap-2">
        <i className="pi pi-cog" style={{ color: "#2563eb", fontSize: "1.3rem" }} />
        <span className="text-2xl font-bold">System Configuration</span>
      </div>
      <p className="text-gray-500 text-sm mt-1 mb-4">Hospital identity, data backup, and server/access — Super Admin only.</p>
      <SystemAdmin />
    </div>
  );
};

export default SystemPage;
