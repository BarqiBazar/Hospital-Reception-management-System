import { useNavigate } from "react-router-dom";
import ProcedureForm from "../../features/procedures/components/ProcedureForm";

const CreateProcedurePage = () => {
  const navigate = useNavigate();
  return (
    <div className="card p-4 shadow-2 border-round mx-auto max-w-4xl">
      <div className="flex items-center justify-between mb-4">
        <div className="text-900 text-2xl font-bold">Add Procedure</div>
        <button type="button" className="text-sm font-medium" style={{ color: "#2563eb" }} onClick={() => navigate("/procedures")}>
          <i className="pi pi-arrow-left mr-1" /> Back to list
        </button>
      </div>
      <hr className="mb-4" />
      <ProcedureForm onSuccess={() => navigate("/procedures")} />
    </div>
  );
};

export default CreateProcedurePage;
