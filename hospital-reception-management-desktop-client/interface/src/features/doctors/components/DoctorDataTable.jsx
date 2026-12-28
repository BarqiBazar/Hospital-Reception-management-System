import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";

import { hasPermission } from "@/utils/permissions";
import { DeleteDoctorDialog } from "./DeleteDoctorDialog";
import { EditDoctorDialog } from "./EditDoctorDialog";
import { useDoctor } from "../hooks/useDoctor";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useNavigate } from "react-router-dom";
import { ListToolbar } from "@/components/ListToolbar";

export const DoctorDataTable = ({ userPermissions, userRole, isAdmin }) => {
  const [doctors, setDoctors] = useState([]);



  const [totalDoctors, setTotalDoctors] = useState(0);
  const [editingDoctor, setEditingDoctor] = useState(null);
  const [doctorToDelete, setDoctorToDelete] = useState(null);
  const [first, setFirst] = useState(0); // Track current page index
  const [rows, setRows] = useState(10); // Rows per page
  const [sortField, setSortField] = useState("name"); // Default sort field
  const [sortOrder, setSortOrder] = useState(1); // 1 for ascending, -1 for descending
  const [filter, setFilter] = useState(""); // Current search input
  const { getAllDoctors, deleteDoctor, isLoading } = useDoctor();
  const navigate = useNavigate();
  const canEdit = isAdmin || userPermissions.doctors?.edit;
  const canDelete = isAdmin || userPermissions.doctors?.delete;
  const canCreate = isAdmin || userPermissions.doctors?.create;

  const { showGlobalToast } = useContext(GlobalToastContext);

  // Fetch doctors whenever debounced filter value changes
  useEffect(() => {
    setFirst(0);
    loadDoctors(0, rows, sortField, sortOrder, filter);
  }, [rows, sortField, sortOrder, filter]);

  /**
   * Load Doctors with Pagination
   */
  const loadDoctors = async (
    page,
    rowsPerPage,
    sortField,
    sortOrder,
    filter = ""
  ) => {
    try {
      const response = await getAllDoctors(
        page,
        rowsPerPage,
        sortField,
        sortOrder,
        filter
      );
      setDoctors(response?.doctors);

      setTotalDoctors(response?.totalDoctors || 0);
    } catch (error) {
      setDoctors([]);
      setTotalDoctors(0);
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load doctors",
      });
    }
  };

  /**
   * Handle Pagination
   */
  const onPageChange = (event) => {
    const pageIndex = event.first / event.rows;
    setFirst(event.first);
    setRows(event.rows);
    loadDoctors(
      pageIndex,
      event.rows,
      sortField,
      sortOrder,
      filter
    );
  };

  /**
   * Handle Sorting
   */
  const onSort = (event) => {
    setSortField(event.sortField);
    setSortOrder(event.sortOrder);
    loadDoctors(
      first / rows,
      rows,
      event.sortField,
      event.sortOrder,
      filter
    );
  };

  /**
   * Handle Global Filter Change
   */

  /**
   * Open edit doctor modal
   * @param {*} doctor
   */
  const handleEdit = (doctor) => {
    setEditingDoctor(doctor);
  };

  /**
 * Open delete doctor modal
 * @param {*} doctor
 */
  const openDeleteDoctorModal = (doctor) => {
    setDoctorToDelete(doctor);
  };

  /**
   * Delete Doctor
   */
  const handleDelete = async () => {
    try {
      let response = await deleteDoctor(doctorToDelete._id);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });
      await loadDoctors(first, rows, sortField, sortOrder, filter);
      setDoctorToDelete(null);
    } catch (error) {
      showGlobalToast({
        severity: "warn",
        summary: "Warning",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
      setDoctorToDelete(null);
    }
  };

  /**
   * Render Header
   */
  const header = (
    <ListToolbar
      title="Doctors"
      count={totalDoctors}
      countLabel="Doctors"
      onSearch={setFilter}
      searchPlaceholder="Search by doctor name"
      canCreate={canCreate}
      onNew={() => navigate("/doctor/create")}
      newLabel="New Doctor"
    />
  );

  /**
   * Render Action Column
   */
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
          onClick={() => openDeleteDoctorModal(rowData)}
        />
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <DataTable
          value={doctors}
          lazy
          paginator
          rows={rows}
          totalRecords={totalDoctors}
          first={first}
          showGridlines
          rowsPerPageOptions={[10, 25, 50]}
          loading={isLoading}
          globalFilterFields={["name"]}
          header={header}
          emptyMessage="No doctors yet — click New Doctor to add one."
          onPage={onPageChange}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column
            body={(rowData, options) => options.rowIndex + 1}
            header="S. No"
          />
          <Column field="name" header="Doctor Name" sortable />
          <Column field="specialization" header="Specialty" />
          <Column header="OPD" body={(row) => row?.opd?.name || "—"} />
          <Column
            field="doctorFee"
            header="Fee"
            sortable
            body={(row) =>
              new Intl.NumberFormat("en-PK", {
                style: "currency",
                currency: "PKR",
              }).format(Number(row?.doctorFee) || 0)
            }
          />
          <Column
            header="Days"
            body={(row) => {
              const parts = [];
              if (row?.schedule?.length) parts.push(`${row.schedule.length} day(s)`);
              if (row?.monthlySchedule?.length) parts.push(`${row.monthlySchedule.length} dated`);
              return parts.length ? parts.join(" · ") : "—";
            }}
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

      <EditDoctorDialog
        visible={!!editingDoctor}
        doctor={editingDoctor}
        onHide={() => setEditingDoctor(null)}
        onSuccess={() =>
          loadDoctors(first / rows, rows, sortField, sortOrder, filter)
        }
      />

      <DeleteDoctorDialog
        visible={!!doctorToDelete}
        doctor={doctorToDelete}
        onHide={() => setDoctorToDelete(null)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
