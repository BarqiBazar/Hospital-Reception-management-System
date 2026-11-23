import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";

import { DeleteProcedureDialog } from "./DeleteProcedureDialog";
import { EditProcedureDialog } from "./EditProcedureDialog";
import { useProcedure } from "../hooks/useProcedure";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useNavigate } from "react-router-dom";
import { ListToolbar } from "@/components/ListToolbar";

export const ProcedureDataTable = ({ userPermissions, userRole, isAdmin }) => {
  const [procedures, setProcedures] = useState([]);
  const [totalProcedures, setTotalProcedures] = useState(0);
  const [editingProcedure, setEditingProcedure] = useState(null);
  const [procedureToDelete, setProcedureToDelete] = useState(null);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("name");
  const [sortOrder, setSortOrder] = useState(1);
  const [filter, setFilter] = useState("");
  const { getAllProcedures, deleteProcedure, isLoading } = useProcedure();
  const navigate = useNavigate();
  const canEdit = isAdmin || userPermissions.procedures?.edit;
  const canDelete = isAdmin || userPermissions.procedures?.delete;
  const canCreate = isAdmin || userPermissions.procedures?.create;

  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    setFirst(0);
    loadProcedures(0, rows, sortField, sortOrder, filter);
  }, [rows, sortField, sortOrder, filter]);

  const loadProcedures = async (page, rowsPerPage, sortField, sortOrder, filter = "") => {
    try {
      const response = await getAllProcedures(page, rowsPerPage, sortField, sortOrder, filter);
      setProcedures(response?.procedures);
      setTotalProcedures(response?.totalProcedures || 0);
    } catch (error) {
      setProcedures([]);
      setTotalProcedures(0);
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load procedures",
      });
    }
  };

  const onPageChange = (event) => {
    const pageIndex = event.first / event.rows;
    setFirst(event.first);
    setRows(event.rows);
    loadProcedures(pageIndex, event.rows, sortField, sortOrder, filter);
  };

  const onSort = (event) => {
    setSortField(event.sortField);
    setSortOrder(event.sortOrder);
    loadProcedures(first / rows, rows, event.sortField, event.sortOrder, filter);
  };


  const handleEdit = (procedure) => setEditingProcedure(procedure);
  const openDeleteModal = (procedure) => setProcedureToDelete(procedure);

  const handleDelete = async () => {
    try {
      const response = await deleteProcedure(procedureToDelete._id);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });
      await loadProcedures(first, rows, sortField, sortOrder, filter);
      setProcedureToDelete(null);
    } catch (error) {
      showGlobalToast({
        severity: "warn",
        summary: "Warning",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
      setProcedureToDelete(null);
    }
  };

  const header = (
    <ListToolbar
      title="Procedures"
      count={totalProcedures}
      countLabel="Procedures"
      onSearch={setFilter}
      searchPlaceholder="Search by procedure name"
      canCreate={canCreate}
      onNew={() => navigate("/procedure/create")}
      newLabel="New Procedure"
    />
  );

  const actionBodyTemplate = (rowData) => (
    <div className="flex items-center gap-4">
      {canEdit && (
        <Button
          icon="pi pi-pencil"
          severity="info"
          outlined
          rounded
          tooltip="Edit"
          tooltipOptions={{ position: "bottom" }}
          onClick={() => handleEdit(rowData)}
        />
      )}
      {canDelete && (
        <Button
          icon="pi pi-trash"
          severity="danger"
          outlined
          rounded
          tooltip="Delete"
          tooltipOptions={{ position: "bottom" }}
          onClick={() => openDeleteModal(rowData)}
        />
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <DataTable
          value={procedures}
          lazy
          paginator
          rows={rows}
          totalRecords={totalProcedures}
          first={first}
          showGridlines
          rowsPerPageOptions={[10, 25, 50]}
          loading={isLoading}
          globalFilterFields={["name"]}
          header={header}
          emptyMessage="No procedures yet — click New Procedure to add one."
          onPage={onPageChange}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column body={(rowData, options) => options.rowIndex + 1} header="S. No" />
          <Column field="name" header="Procedure Name" sortable />
          <Column
            field="category"
            header="Category"
            body={(row) => row?.category || "—"}
          />
          <Column
            field="price"
            header="Price"
            sortable
            body={(row) =>
              new Intl.NumberFormat("en-PK", {
                style: "currency",
                currency: "PKR",
              }).format(Number(row?.price) || 0)
            }
          />
          <Column
            field="status"
            header="Status"
            body={(row) => (
              <Tag
                value={(row?.status || "active").toUpperCase()}
                severity={row?.status === "inactive" ? "danger" : "success"}
              />
            )}
          />
          {canEdit && <Column header="Actions" body={actionBodyTemplate} />}
        </DataTable>
      </div>

      <EditProcedureDialog
        visible={!!editingProcedure}
        procedure={editingProcedure}
        onHide={() => setEditingProcedure(null)}
        onSuccess={() =>
          loadProcedures(first / rows, rows, sortField, sortOrder, filter)
        }
      />

      <DeleteProcedureDialog
        visible={!!procedureToDelete}
        procedure={procedureToDelete}
        onHide={() => setProcedureToDelete(null)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
