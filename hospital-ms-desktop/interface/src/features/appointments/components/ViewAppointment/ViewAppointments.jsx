import React, { useEffect, useContext, useState, useCallback } from 'react';
import { useAuth } from '../../../../hooks/useAuth';
import { GlobalToastContext } from '../../../../providers/GlobalToastProvider';

// Import hooks
import { useAppointmentFilters } from '../../hooks/ViewAppointmenthooks/useAppointmentFilters';
import { useAppointmentData } from '../../hooks/ViewAppointmenthooks/useAppointmentData';
import { useAppointmentActions } from '../../hooks/ViewAppointmenthooks/useAppointmentActions';
import { useStaffData } from '../../hooks/useStaffData';
import { useDialogState } from '../../hooks/Performancehooks/useDialogState';

// Import components
import { AppointmentTable } from './AppointmentTable/AppointmentTable';
import ViewAppointmentDialog from './ViewAppointmentDialog';
import { EditAppointmentDialog } from '../EditAppointmentDialog';
import { DeleteAppointmentDialog } from '../DeleteAppointmentDialog';

// import { usePerformanceOptimizations } from '../hooks/usePerformanceOptimizations';
const ViewAppointments = () => {
  const { userPermissions, isAdmin } = useAuth();
  const { showGlobalToast } = useContext(GlobalToastContext);

  // Initialize hooks
  const filters = useAppointmentFilters();
  const appointmentData = useAppointmentData(showGlobalToast);
  const staffData = useStaffData(isAdmin);
  const dialogs = useDialogState();

  // Appointment actions with refresh callback
  const appointmentActions = useAppointmentActions(
    showGlobalToast,
    () => appointmentData.loadAppointments(
      filters.filters.first / filters.filters.rows,
      filters.filters.rows,
      filters.filters.sortField,
      filters.filters.sortOrder,
      filters.debouncedFilterValue,
      filters.filters.sortStatus,
      filters.filters.doctorFilter
    )
  );

  // Permissions object
  const permissions = {
    isAdmin,
    canEdit: isAdmin || userPermissions?.appointments?.edit,
    canDelete: isAdmin || userPermissions?.appointments?.delete
  };

  // Load appointments when filters change
  useEffect(() => {
    appointmentData.loadAppointments(
      0,
      filters.filters.rows,
      filters.filters.sortField,
      filters.filters.sortOrder,
      filters.debouncedFilterValue,
      filters.filters.sortStatus,
      filters.filters.doctorFilter
    );
  }, [
    filters.filters.rows,
    filters.filters.sortField,
    filters.filters.sortOrder,
    filters.debouncedFilterValue,
    filters.filters.sortStatus,
    filters.filters.doctorFilter
  ]);

  // Event Handlers
  const handlePageChange = useCallback((event) => {
    const pageIndex = event.first / event.rows;
    filters.updatePagination(event.first, event.rows);
    appointmentData.loadAppointments(
      pageIndex,
      event.rows,
      filters.filters.sortField,
      filters.filters.sortOrder,
      filters.debouncedFilterValue,
      filters.filters.sortStatus,
      filters.filters.doctorFilter
    );
  }, [filters, appointmentData]);

  const handleSort = useCallback((event) => {
    const { sortField: sf, sortOrder: so } = event;

    // Special handling for status column:
    if (sf === 'appointmentStatus') {
      // toggle status pref
      const newSortStatus = filters.filters.sortStatus === 'bookedFirst'
        ? 'completedFirst'
        : 'bookedFirst';

      // update only status preference; do NOT set sortField/sortOrder to avoid explicit field sort
      filters.updateFilter('sortStatus', newSortStatus);

      // Clear any sortField/sortOrder so server uses group-sort logic (not explicit sort)
      filters.updateSort(null, null);

      // Reload with grouping (no explicit sortField/order)
      appointmentData.loadAppointments(
        filters.filters.first / filters.filters.rows,
        filters.filters.rows,
        null,      // sortField null -> use grouped logic on server
        null,      // sortOrder null
        filters.debouncedFilterValue,
        newSortStatus,
        filters.filters.doctorFilter
      );
      return;
    }

    // default flow for other columns: set explicit sort field/order
    filters.updateSort(sf, so);
    appointmentData.loadAppointments(
      filters.filters.first / filters.filters.rows,
      filters.filters.rows,
      sf,
      so,
      filters.debouncedFilterValue,
      filters.filters.sortStatus,
      filters.filters.doctorFilter
    );
  }, [filters, appointmentData]);


  const handleAppointmentAction = useCallback(async (action, data) => {
    switch (action) {
      case 'view':
        appointmentActions.setSelectedAppointment(data);
        dialogs.openDialog('view');
        break;

      case 'edit':
        appointmentActions.setSelectedAppointment(data);
        dialogs.openDialog('edit');
        break;

      case 'delete':
        appointmentActions.setAppointmentToDelete(data);
        dialogs.openDialog('delete');
        break;

      default:
        console.warn(`Unknown action: ${action}`);
    }
  }, [appointmentActions, dialogs]);

  const handleEditComplete = useCallback(async (updatedAppointment) => {
    try {
      await appointmentActions.handleUpdate(
        appointmentActions.selectedAppointment?._id,
        updatedAppointment
      );
      dialogs.closeDialog('edit');
      appointmentActions.setSelectedAppointment(null);
    } catch (error) {
      console.error('Edit failed:', error);
    }
  }, [appointmentActions, dialogs]);

  const handleDeleteConfirm = useCallback(async () => {
    try {
      await appointmentActions.handleDelete(appointmentActions.appointmentToDelete);
      dialogs.closeDialog('delete');
    } catch (error) {
      console.error('Delete failed:', error);
    }
  }, [appointmentActions, dialogs]);



  return (
    <>
      <AppointmentTable
        appointments={appointmentData.appointments}
        appointmentsCount={appointmentData.appointmentsCount}
        loading={appointmentData.loading}
        filters={filters.filters}
        staffMap={staffData.staffMap}
        staffOptions={staffData.staffOptions}
        permissions={permissions}
        onPageChange={handlePageChange}
        onSort={handleSort}
        onFilterChange={filters.updateFilter}
        onAppointmentAction={handleAppointmentAction}
      />

      {/* View Dialog */}
      <ViewAppointmentDialog
        visible={dialogs.dialogs.view}
        onHide={() => {
          dialogs.closeDialog('view');
          appointmentActions.setSelectedAppointment(null);
        }}
        selectedAppointment={appointmentActions.selectedAppointment}
        header={`${appointmentActions.selectedAppointment?.patient_ref || ''} - ${appointmentActions.selectedAppointment?.patient_name || 'Patient Details'}`}
        draggable={false}
        setViewAppointmentDialogVisible={() => {
          dialogs.closeDialog('view');
          appointmentActions.setSelectedAppointment(null);
        }}
      />

      {/* Edit Dialog */}
      <EditAppointmentDialog
        visible={dialogs.dialogs.edit}
        appointment={appointmentActions.selectedAppointment}
        onHide={() => {
          dialogs.closeDialog('edit');
          appointmentActions.setSelectedAppointment(null);
        }}
        onSave={handleEditComplete}
      />

      {/* Delete Dialog */}
      <DeleteAppointmentDialog
        visible={!!appointmentActions.appointmentToDelete}
        onHide={() => {
          appointmentActions.setAppointmentToDelete(null);
          dialogs.closeDialog('delete');
        }}
        onDelete={handleDeleteConfirm}
        isLoading={appointmentData.loading}
      />
    </>
  );
};

export default ViewAppointments;
