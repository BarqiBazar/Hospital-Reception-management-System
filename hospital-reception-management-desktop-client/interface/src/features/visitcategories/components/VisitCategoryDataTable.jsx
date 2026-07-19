import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";

import { DeleteVisitCategoryDialog } from "./DeleteVisitCategoryDialog";
import { EditVisitCategoryDialog } from "./EditVisitCategoryDialog";
import { useVisitCategory } from "../hooks/useVisitCategory";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useNavigate } from "react-router-dom";
import { ListToolbar } from "@/components/ListToolbar";

const CODE_LABELS = {
  general: "General OPD",
  emergency: "Emergency OPD",
  laboratory: "Laboratory",
  health_card: "Health Card",
};

const formatFee = (row) => {
  if (row?.billingType === "lab") return "Sum of tests";
  if (row?.billingType === "program") return "Non-cash";
  return new Intl.NumberFormat("en-PK", {
    style: "currency",
    currency: "PKR",
  }).format(Number(row?.fee) || 0);
};

export const VisitCategoryDataTable = ({ userPermissions, userRole, isAdmin }) => {
  const [categories, setCategories] = useState([]);
  const [totalCategories, setTotalCategories] = useState(0);
  const [editingCategory, setEditingCategory] = useState(null);
  const [categoryToDelete, setCategoryToDelete] = useState(null);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("name");
  const [sortOrder, setSortOrder] = useState(1);
  const [filter, setFilter] = useState("");
  const { getAllVisitCategories, deleteVisitCategory, isLoading } = useVisitCategory();
  const navigate = useNavigate();
  const canEdit = isAdmin || userPermissions.visitcategories?.edit;
  const canDelete = isAdmin || userPermissions.visitcategories?.delete;
  const canCreate = isAdmin || userPermissions.visitcategories?.create;

  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    setFirst(0);
    loadCategories(0, rows, sortField, sortOrder, filter);
  }, [rows, sortField, sortOrder, filter]);

  const loadCategories = async (page, rowsPerPage, sortField, sortOrder, filter = "") => {
    try {
      const response = await getAllVisitCategories(page, rowsPerPage, sortField, sortOrder, filter);
      setCategories(response?.visitCategories);
      setTotalCategories(response?.totalVisitCategories || 0);
    } catch (error) {
      setCategories([]);
      setTotalCategories(0);
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load visit categories",
      });
    }
  };

  const onPageChange = (event) => {
    const pageIndex = event.first / event.rows;
    setFirst(event.first);
    setRows(event.rows);
    loadCategories(pageIndex, event.rows, sortField, sortOrder, filter);
  };

  const onSort = (event) => {
    setSortField(event.sortField);
    setSortOrder(event.sortOrder);
    loadCategories(first / rows, rows, event.sortField, event.sortOrder, filter);
  };


  const handleEdit = (category) => setEditingCategory(category);
  const openDeleteModal = (category) => setCategoryToDelete(category);

  const handleDelete = async () => {
    try {
      const response = await deleteVisitCategory(categoryToDelete._id);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });
      await loadCategories(first, rows, sortField, sortOrder, filter);
      setCategoryToDelete(null);
    } catch (error) {
      showGlobalToast({
        severity: "warn",
        summary: "Warning",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
      setCategoryToDelete(null);
    }
  };

  const header = (
    <ListToolbar
      title="Visit Categories"
      count={totalCategories}
      countLabel="Categories"
      onSearch={setFilter}
      searchPlaceholder="Search by category name"
      canCreate={canCreate}
      onNew={() => navigate("/visitcategory/create")}
      newLabel="New Category"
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
          value={categories}
          lazy
          paginator
          rows={rows}
          totalRecords={totalCategories}
          first={first}
          showGridlines
          rowsPerPageOptions={[10, 25, 50]}
          loading={isLoading}
          globalFilterFields={["name"]}
          header={header}
          emptyMessage="No categories yet — click New Category to add one."
          onPage={onPageChange}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column body={(rowData, options) => options.rowIndex + 1} header="S. No" />
          <Column field="name" header="Category Name" sortable />
          <Column
            field="code"
            header="Billing Type"
            body={(row) => CODE_LABELS[row?.code] || row?.code || "—"}
          />
          <Column header="Fee" body={formatFee} />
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

      <EditVisitCategoryDialog
        visible={!!editingCategory}
        visitCategory={editingCategory}
        onHide={() => setEditingCategory(null)}
        onSuccess={() =>
          loadCategories(first / rows, rows, sortField, sortOrder, filter)
        }
      />

      <DeleteVisitCategoryDialog
        visible={!!categoryToDelete}
        visitCategory={categoryToDelete}
        onHide={() => setCategoryToDelete(null)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
