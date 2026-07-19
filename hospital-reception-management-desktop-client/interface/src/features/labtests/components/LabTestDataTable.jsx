import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";

import { DeleteLabTestDialog } from "./DeleteLabTestDialog";
import { EditLabTestDialog } from "./EditLabTestDialog";
import { useLabTest } from "../hooks/useLabTest";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useNavigate } from "react-router-dom";
import { ListToolbar } from "@/components/ListToolbar";

export const LabTestDataTable = ({ userPermissions, userRole, isAdmin }) => {
  const [labTests, setLabTests] = useState([]);
  const [totalLabTests, setTotalLabTests] = useState(0);
  const [editingLabTest, setEditingLabTest] = useState(null);
  const [labTestToDelete, setLabTestToDelete] = useState(null);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("name");
  const [sortOrder, setSortOrder] = useState(1);
  const [filter, setFilter] = useState("");
  const { getAllLabTests, deleteLabTest, isLoading } = useLabTest();
  const navigate = useNavigate();
  const canEdit = isAdmin || userPermissions.labtests?.edit;
  const canDelete = isAdmin || userPermissions.labtests?.delete;
  const canCreate = isAdmin || userPermissions.labtests?.create;

  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    setFirst(0);
    loadLabTests(0, rows, sortField, sortOrder, filter);
  }, [rows, sortField, sortOrder, filter]);

  const loadLabTests = async (page, rowsPerPage, sortField, sortOrder, filter = "") => {
    try {
      const response = await getAllLabTests(page, rowsPerPage, sortField, sortOrder, filter);
      setLabTests(response?.labTests);
      setTotalLabTests(response?.totalLabTests || 0);
    } catch (error) {
      setLabTests([]);
      setTotalLabTests(0);
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load lab tests",
      });
    }
  };

  const onPageChange = (event) => {
    const pageIndex = event.first / event.rows;
    setFirst(event.first);
    setRows(event.rows);
    loadLabTests(pageIndex, event.rows, sortField, sortOrder, filter);
  };

  const onSort = (event) => {
    setSortField(event.sortField);
    setSortOrder(event.sortOrder);
    loadLabTests(first / rows, rows, event.sortField, event.sortOrder, filter);
  };


  const handleEdit = (labTest) => setEditingLabTest(labTest);
  const openDeleteModal = (labTest) => setLabTestToDelete(labTest);

  const handleDelete = async () => {
    try {
      const response = await deleteLabTest(labTestToDelete._id);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });
      await loadLabTests(first, rows, sortField, sortOrder, filter);
      setLabTestToDelete(null);
    } catch (error) {
      showGlobalToast({
        severity: "warn",
        summary: "Warning",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
      setLabTestToDelete(null);
    }
  };

  const header = (
    <ListToolbar
      title="Laboratory Tests"
      count={totalLabTests}
      countLabel="Tests"
      onSearch={setFilter}
      searchPlaceholder="Search by test name"
      canCreate={canCreate}
      onNew={() => navigate("/labtest/create")}
      newLabel="New Test"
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
          value={labTests}
          lazy
          paginator
          rows={rows}
          totalRecords={totalLabTests}
          first={first}
          showGridlines
          rowsPerPageOptions={[10, 25, 50]}
          loading={isLoading}
          globalFilterFields={["name"]}
          header={header}
          emptyMessage="No lab tests yet — click New Test to add one."
          onPage={onPageChange}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column body={(rowData, options) => options.rowIndex + 1} header="S. No" />
          <Column field="name" header="Test Name" sortable />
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

      <EditLabTestDialog
        visible={!!editingLabTest}
        labTest={editingLabTest}
        onHide={() => setEditingLabTest(null)}
        onSuccess={() =>
          loadLabTests(first / rows, rows, sortField, sortOrder, filter)
        }
      />

      <DeleteLabTestDialog
        visible={!!labTestToDelete}
        labTest={labTestToDelete}
        onHide={() => setLabTestToDelete(null)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
