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

  // The web address the report QR code on laboratory receipts uses right now — Super Admin + MS.
  getReportAddress: async () => {
    const response = await apiClient.get('settings/report-address');
    return response.data;
  },

  // Does that address really reach this server (QR codes on receipts and reports open)? — Super Admin + MS.
  checkReportAddress: async () => {
    const response = await apiClient.get('settings/report-address/check', { timeout: 30000 });
    return response.data;
  },

  // Fixed OPD fee + specialty types + patient types — Super Admin only.
  updateFeeConfig: async (payload) => {
    const response = await apiClient.post('settings/feeconfig', payload);
    return response.data;
  },

  // Official day-end closing time (HH:mm) — Super Admin + MS.
  updateClosing: async (payload) => {
    const response = await apiClient.post('settings/closing', payload);
    return response.data;
  },
};