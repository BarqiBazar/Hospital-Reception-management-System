import React from 'react';
import { DataTable } from 'primereact/datatable';
import { AppointmentTableHeader } from './AppointmentTableHeader';
import { AppointmentTableColumns } from './AppointmentTableColumns';

export const AppointmentTable = ({
  appointments,
  appointmentsCount,
  loading,
  filters,
  staffMap,
  staffOptions,
  permissions,
  onPageChange,
  onSort,
  onFilterChange,
  onAppointmentAction
}) => {
  const header = (
    <AppointmentTableHeader
      doctorFilter={filters.doctorFilter}
      staffOptions={staffOptions}
      staffMap={staffMap}
      globalFilterValue={filters.globalFilterValue}
      onDoctorFilterChange={(e) => {
        onFilterChange('doctorFilter', e.value);
        onFilterChange('first', 0);
      }}
      onGlobalFilterChange={(e) => {
        onFilterChange('globalFilterValue', e.target.value);
        onFilterChange('first', 0);
      }}
    />
  );

  const columns = AppointmentTableColumns({
    staffMap,
    isAdmin: permissions.isAdmin,
    canDelete: permissions.canDelete,
    onView: (appointment) => onAppointmentAction('view', appointment),
    onDelete: (appointmentId) => onAppointmentAction('delete', appointmentId)
  });

  return (
    <div className="card">
      <DataTable
        value={appointments}
        lazy
        loading={loading}
        paginator
        rows={filters.rows}
        first={filters.first}
        totalRecords={appointmentsCount}
        rowsPerPageOptions={[10, 25, 50]}
        stripedRows
        onPage={onPageChange}
        onSort={onSort}
        sortField={filters.sortField || undefined}
        sortOrder={filters.sortOrder ?? undefined}
        showGridlines
        emptyMessage="No appointments found."
        header={header}
      >
        {columns}
      </DataTable>
    </div>
  );
};