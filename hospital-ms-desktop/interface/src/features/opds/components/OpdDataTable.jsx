import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";

import { DeleteOpdDialog } from "./DeleteOpdDialog";
import { EditOpdDialog } from "./EditOpdDialog";
import { useOpd } from "../hooks/useOpd";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useNavigate } from "react-router-dom";
import { ListToolbar } from "@/components/ListToolbar";

const KIND_LABELS = {
  general: "General OPD",
  emergency: "Emergency OPD",
  laboratory: "Laboratory",
  other: "Other",
};

export const OpdDataTable = ({ userPermissions, userRole, isAdmin }) => {
  const [opds, setOpds] = useState([]);
  const [totalOpds, setTotalOpds] = useState(0);
  const [editingOpd, setEditingOpd] = useState(null);
  const [opdToDelete, setOpdToDelete] = useState(null);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("name");
  const [sortOrder, setSortOrder] = useState(1);
  const [filter, setFilter] = useState("");
  const { getAllOpds, deleteOpd, isLoading } = useOpd();
  const navigate = useNavigate();
  const canEdit = isAdmin || userPermissions.opds?.edit;
  const canDelete = isAdmin || userPermissions.opds?.delete;
  const canCreate = isAdmin || userPermissions.opds?.create;

  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    setFirst(0);
    loadOpds(0, rows, sortField, sortOrder, filter);
  }, [rows, sortField, sortOrder, filter]);

  const loadOpds = async (page, rowsPerPage, sortField, sortOrder, filter = "") => {
    try {
      const response = await getAllOpds(page, rowsPerPage, sortField, sortOrder, filter);
      setOpds(response?.opds);
      setTotalOpds(response?.totalOpds || 0);
    } catch (error) {
      setOpds([]);
      setTotalOpds(0);
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load OPDs",
      });
    }
  };

  const onPageChange = (event) => {
    const pageIndex = event.first / event.rows;
    setFirst(event.first);
    setRows(event.rows);
    loadOpds(pageIndex, event.rows, sortField, sortOrder, filter);
  };

  const onSort = (event) => {
    setSortField(event.sortField);
    setSortOrder(event.sortOrder);
    loadOpds(first / rows, rows, event.sortField, event.sortOrder, filter);
  };

  const handleEdit = (opd) => setEditingOpd(opd);
  const openDeleteOpdModal = (opd) => setOpdToDelete(opd);

  const handleDelete = async () => {
    try {
      const response = await deleteOpd(opdToDelete._id);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });
      await loadOpds(first, rows, sortField, sortOrder, filter);
      setOpdToDelete(null);
    } catch (error) {
      showGlobalToast({
        severity: "warn",
        summary: "Warning",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
      setOpdToDelete(null);
    }
  };

  const header = (
    <ListToolbar
      title="OPDs / Departments"
      count={totalOpds}
      countLabel="OPDs"
      onSearch={setFilter}
      searchPlaceholder="Search by OPD name"
      onRefresh={() => loadOpds(0, rows, sortField, sortOrder, filter)}
      canCreate={canCreate}
      onNew={() => navigate("/opd/create")}
      newLabel="New OPD"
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
          onClick={() => openDeleteOpdModal(rowData)}
        />
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <DataTable
          value={opds}
          lazy
          paginator
          rows={rows}
          totalRecords={totalOpds}
          first={first}
          showGridlines
          rowHover
          removableSort
          stripedRows
          rowsPerPageOptions={[10, 25, 50]}
          paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink CurrentPageReport RowsPerPageDropdown"
          currentPageReportTemplate="{first}–{last} of {totalRecords}"
          loading={isLoading}
          header={header}
          emptyMessage="No OPDs found. Try a different search, or click New OPD to add one."
          onPage={onPageChange}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column body={(rowData, options) => options.rowIndex + 1} header="S. No" />
          <Column field="name" header="OPD Name" sortable />
          <Column
            field="kind"
            header="Type"
            body={(row) => KIND_LABELS[row?.kind] || row?.kind || "—"}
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

      <EditOpdDialog
        visible={!!editingOpd}
        opd={editingOpd}
        onHide={() => setEditingOpd(null)}
        onSuccess={() =>
          loadOpds(first / rows, rows, sortField, sortOrder, filter)
        }
      />

      <DeleteOpdDialog
        visible={!!opdToDelete}
        opd={opdToDelete}
        onHide={() => setOpdToDelete(null)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
