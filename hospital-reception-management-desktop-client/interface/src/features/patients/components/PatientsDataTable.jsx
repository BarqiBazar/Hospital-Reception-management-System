import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { ConfirmDialog } from "primereact/confirmdialog";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";
import { DebouncedSearch } from "@/components/DebouncedSearch";

import { usePatient } from "../hooks/usePatient";
import { ViewAppointmentsDialog } from "./ViewAppointmentsDialog";
import { useAuth } from "@/hooks/useAuth";
import { hasPermission } from "@/utils/permissions";
import { EditPatientDialog } from "./EditPatientDialog";
import { DeletePatientDialog } from "./DeletePatientDialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from '@/hooks/useDebounce'; 

export const PatientsDataTable = () => {
  const [patients, setPatients] = useState([]);
  const [patientsCount, setPatientsCount] = useState([]);
  const {showGlobalToast} = useContext(GlobalToastContext)
  const { isLoading, getAllPatients, deletePatient } = usePatient();
  const [viewAppointments, setViewAppointments] = useState(null);

  const [first, setFirst] = useState(0); // Track current page index
  const [rows, setRows] = useState(10); // Rows per page
  const [sortField, setSortField] = useState("patient_id"); // Default sort field
  const [sortOrder, setSortOrder] = useState(1); // 1 for ascending, -1 for descending
  const [filter, setFilter] = useState(""); // Current search input
  const [editingPatient, setEditingPatient] = useState(null);
  const [patientToDelete, setPatientToDelete] = useState(null);
  const [deleteDialogVisible, setDeleteDialogVisible] = useState(false);

  const { isAdmin, userPermissions } = useAuth();
  const canEdit = isAdmin || hasPermission(userPermissions, "patients", "edit");
  const canDelete = isAdmin || hasPermission(userPermissions, "patients", "delete");


  useEffect(() => {
    loadPatients(0, rows, sortField, sortOrder, filter);
  }, [rows, sortField, sortOrder, filter]);

  /**
   * Load patients
   */
  const loadPatients = async (
    page,
    rowsPerPage,
    sortField,
    sortOrder,
    filter = ""
  ) => {
    try {
      const response = await getAllPatients(
        page,
        rowsPerPage,
        sortField,
        sortOrder,
        filter
      );
      setPatients(response?.patients);
      setPatientsCount(response?.patientsCount);
    } catch (error) {
      console.log(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load patients",
      });
    }
  };

  /**
  * Delete Patient
  */
  const handleDelete = async () => {
    try {
      let response = await deletePatient(patientToDelete._id);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: response?.message,
      });
      await loadPatients(first, rows, sortField, sortOrder, filter)
      setDeleteDialogVisible(false);
    } catch (error) {
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: error?.response?.data?.message,
      });
    }
  };

  const actionBodyTemplate = (rowData) => (
    <div className="flex items-center gap-4">
      <Button
        icon="pi pi-eye"
        severity="info"
        outlined
        rounded
        tooltip="Visits & Appointments"
        tooltipOptions={{ position: "bottom" }}
        onClick={() => handleViewAppointmentsDialog(rowData)}
      />
      {canEdit && (
        <Button
          icon="pi pi-pencil"
          severity="warning"
          outlined
          rounded
          size="small"
          tooltip="Edit"
          tooltipOptions={{ position: "bottom" }}
          onClick={() => handleEdit(rowData)}
        />
      )}
      {canDelete && (
        <Button
          icon="pi pi-trash"
          tooltip="Delete"
          severity="danger"
          outlined
          rounded
          size="small"
          tooltipOptions={{ position: "bottom" }}
          onClick={() => {
            setPatientToDelete(rowData);
            setDeleteDialogVisible(true);
          }}
        />
      )}
    </div>
  );
  /**
 * Open edit patient modal
 * @param {*} patient
 */
  const handleEdit = (patient) => {
    setEditingPatient(patient);
  };

  /**
   * Handle Pagination
   */
  const onPageChange = (event) => {
    const pageIndex = event.first / event.rows;
    setFirst(event.first);
    setRows(event.rows);
    loadPatients(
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
    loadPatients(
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

  const renderHeader = () => {
    return (
      <div>
        <div className="flex justify-between items-center">
          <span className="m-0 text-xl font-semibold">Patients</span>
          <DebouncedSearch
            onSearch={(v) => { setFirst(0); setFilter(v); }}
            placeholder="Search patients by name, phone or ID"
          />
        </div>
        <div className="">
          <span className="m-0 text-lg font-semibold">
            Patient's Count: {patientsCount}
          </span>
        </div>
      </div>
    );
  };
  const header = renderHeader();

  const handleViewAppointmentsDialog = (patient) => {
    setViewAppointments(patient);
  };

  return (
    <>
      <div className="card">
        <ConfirmDialog />
        <DataTable
          value={patients}
          loading={isLoading}
          lazy
          showGridlines
          totalRecords={patientsCount}
          paginator
          first={first}
          rows={rows}
          rowsPerPageOptions={[10, 25, 50]}
          header={header}
          onPage={onPageChange}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
        >
          <Column
            body={(rowData, options) => options?.rowIndex + 1}
            header="S. No"
          />
          <Column field="patient_id" sortable header="Patient ID" />
          <Column field="name" header="Patient Name" />
          <Column field="phone" header="Patient Phone Number" />
          <Column header="Actions" body={actionBodyTemplate} />
        </DataTable>
      </div>

      <ViewAppointmentsDialog
        visible={!!viewAppointments}
        patient={viewAppointments}
        onHide={() => setViewAppointments(null)}
        onSuccess={loadPatients}
      />
      <EditPatientDialog
        visible={!!editingPatient}
        patient={editingPatient}
        onHide={() => setEditingPatient(null)}
        onSuccess={loadPatients}
        // onUpdate={handleUpdate}
      />

      <DeletePatientDialog
        visible={deleteDialogVisible}
        patient={patientToDelete}
        onHide={() => setDeleteDialogVisible(false)}
        onDelete={handleDelete}
        isLoading={isLoading}
      />
    </>
  );
};
