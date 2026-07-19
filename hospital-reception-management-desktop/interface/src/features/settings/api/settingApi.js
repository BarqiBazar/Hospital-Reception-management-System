import { apiClient } from '../../../utils/api/apiClient';

/**
 * Settings API service
 */
export const settingsApi = {
  create: async (settings) => {
    const {
      clinicName,
      clinicLocation,
      clinicContactNumber,
      clinicSecondContactNumber,
      logo,
      appointmentGap,
      appointmentStartTime,
      appointmentEndTime,
      hospitalFee,
      receiptFooter,
    } = settings;
    const response = await apiClient.post('settings', {
      clinicName,
      clinicLocation,
      clinicContactNumber,
      clinicSecondContactNumber,
      logo,
      appointmentGap,
      appointmentStartTime,
      appointmentEndTime,
      hospitalFee,
      receiptFooter,
    });
    return response.data;
  },

  getAll: async () => {
    const response = await apiClient.get('settings');
    return response.data;
  },

  // Set hospital niche (government/private) + private extras — Super Admin only.
  updateNiche: async (payload) => {
    const response = await apiClient.post('settings/niche', payload);
    return response.data;
  },

  // Update receipt / prescription print text — Super Admin + MS.
  updatePrint: async (payload) => {
    const response = await apiClient.post('settings/print', payload);
    return response.data;
  },
};