
import { appointmentApi } from '../api/appointmentApi';

export class AppointmentService {
  constructor(errorHandler, successHandler) {
    this.errorHandler = errorHandler;
    this.successHandler = successHandler;
  }

  async getAllAppointments(params) {
    try {
      const result = await appointmentApi.getAll(
        params.page,
        params.rows,
        params.sortField,
        params.sortOrder,
        params.filter,
        params.sortStatus,
        params.doctorId
      );
      
      this.successHandler?.('Appointments loaded successfully');
      return result;
    } catch (error) {
      this.errorHandler?.('Failed to load appointments', error);
      throw error;
    }
  }

  async createAppointment(appointmentData) {
    try {
      const result = await appointmentApi.create(appointmentData);
      this.successHandler?.('Appointment created successfully');
      return result;
    } catch (error) {
      this.errorHandler?.('Failed to create appointment', error);
      throw error;
    }
  }

  async updateAppointment(id, data) {
    try {
      const result = await appointmentApi.update(id, data);
      this.successHandler?.('Appointment updated successfully');
      return result;
    } catch (error) {
      this.errorHandler?.('Failed to update appointment', error);
      throw error;
    }
  }

  async deleteAppointment(id) {
    try {
      const result = await appointmentApi.delete(id);
      this.successHandler?.('Appointment deleted successfully');
      return result;
    } catch (error) {
      this.errorHandler?.('Failed to delete appointment', error);
      throw error;
    }
  }

  async getAppointmentById(id) {
    try {
      const result = await appointmentApi.getById(id);
      return result;
    } catch (error) {
      this.errorHandler?.('Failed to load appointment details', error);
      throw error;
    }
  }

  async getAppointmentsByPatientId(patientId) {
    try {
      const result = await appointmentApi.getByPatientId(patientId);
      return result;
    } catch (error) {
      this.errorHandler?.('Failed to load patient appointments', error);
      throw error;
    }
  }

  async getAppointmentsByDate(date) {
    try {
      // Ensure date is in correct format
      const formattedDate = date.split('T')[0];
      const result = await appointmentApi.getByDate(formattedDate);
      return result;
    } catch (error) {
      this.errorHandler?.('Failed to load appointments by date', error);
      throw error;
    }
  }

  // Batch operations
  async batchUpdateAppointments(updates) {
    const results = [];
    const errors = [];

    for (const update of updates) {
      try {
        const result = await this.updateAppointment(update.id, update.data);
        results.push(result);
      } catch (error) {
        errors.push({ id: update.id, error });
      }
    }

    if (errors.length > 0) {
      this.errorHandler?.(`Failed to update ${errors.length} appointments`, errors);
    }

    if (results.length > 0) {
      this.successHandler?.(`Successfully updated ${results.length} appointments`);
    }

    return { results, errors };
  }

  async batchDeleteAppointments(ids) {
    const results = [];
    const errors = [];

    for (const id of ids) {
      try {
        const result = await this.deleteAppointment(id);
        results.push(result);
      } catch (error) {
        errors.push({ id, error });
      }
    }

    if (errors.length > 0) {
      this.errorHandler?.(`Failed to delete ${errors.length} appointments`, errors);
    }

    if (results.length > 0) {
      this.successHandler?.(`Successfully deleted ${results.length} appointments`);
    }

    return { results, errors };
  }

  // Search and filter methods
  async searchAppointments(searchTerm, filters = {}) {
    try {
      const params = {
        page: 0,
        rows: 1000, // Large number for search
        filter: searchTerm,
        ...filters
      };
      
      return await this.getAllAppointments(params);
    } catch (error) {
      this.errorHandler?.('Failed to search appointments', error);
      throw error;
    }
  }

  // Statistics methods
  async getAppointmentStatistics(dateRange) {
    try {
      const { startDate, endDate } = dateRange;
      
      // This would typically be a separate API endpoint
      // For now, we'll fetch and calculate client-side
      const appointments = await this.getAllAppointments({
        page: 0,
        rows: 10000, // Large number to get all
        filter: '',
        sortField: 'appointmentDate',
        sortOrder: 1
      });

      // Filter by date range and calculate statistics
      const filtered = appointments.appointments.filter(apt => {
        const date = new Date(apt.appointmentDate);
        return date >= new Date(startDate) && date <= new Date(endDate);
      });

      const stats = {
        total: filtered.length,
        completed: filtered.filter(a => a.appointmentStatus === 'completed').length,
        booked: filtered.filter(a => a.appointmentStatus === 'booked').length,
        cancelled: filtered.filter(a => a.appointmentStatus === 'cancelled').length,
        byDoctor: {},
        byDate: {}
      };

      // Group by doctor
      filtered.forEach(apt => {
        const doctorName = apt.referedDoctor?.name || 'Unknown';
        stats.byDoctor[doctorName] = (stats.byDoctor[doctorName] || 0) + 1;
      });

      // Group by date
      filtered.forEach(apt => {
        const date = apt.appointmentDate.split('T')[0];
        stats.byDate[date] = (stats.byDate[date] || 0) + 1;
      });

      return stats;
    } catch (error) {
      this.errorHandler?.('Failed to calculate appointment statistics', error);
      throw error;
    }
  }

  // Utility methods
  validateAppointmentData(data) {
    const errors = [];
    
    if (!data.patientId) errors.push('Patient ID is required');
    if (!data.appointmentDate) errors.push('Appointment date is required');
    if (!data.appointmentTime) errors.push('Appointment time is required');
    if (!data.appointmentReason) errors.push('Appointment reason is required');
    
    // Validate date is not in the past
    const appointmentDateTime = new Date(`${data.appointmentDate}T${data.appointmentTime}`);
    if (appointmentDateTime < new Date()) {
      errors.push('Appointment cannot be scheduled in the past');
    }
    
    return {
      isValid: errors.length === 0,
      errors
    };
  }

  // Conflict checking
  async checkAppointmentConflicts(appointmentData, excludeId = null) {
    try {
      const sameDay = await this.getAppointmentsByDate(appointmentData.appointmentDate);
      
      const conflicts = sameDay.filter(apt => {
        if (excludeId && apt._id === excludeId) return false;
        
        return (
          apt.appointmentTime === appointmentData.appointmentTime &&
          apt.referedDoctor?._id === appointmentData.referedDoctor?._id &&
          apt.appointmentStatus !== 'cancelled'
        );
      });

      return {
        hasConflicts: conflicts.length > 0,
        conflicts
      };
    } catch (error) {
      this.errorHandler?.('Failed to check appointment conflicts', error);
      throw error;
    }
  }
}

// Factory function for creating service instance
export const createAppointmentService = (showToast) => {
  const errorHandler = (message, error) => {
    console.error(message, error);
    showToast?.({
      severity: 'error',
      summary: 'Error',
      detail: message,
      life: 5000
    });
  };

  const successHandler = (message) => {
    showToast?.({
      severity: 'success',
      summary: 'Success',
      detail: message,
      life: 3000
    });
  };

  return new AppointmentService(errorHandler, successHandler);
};
