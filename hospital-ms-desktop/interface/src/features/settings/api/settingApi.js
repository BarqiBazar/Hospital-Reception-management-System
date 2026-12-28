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

  // Override whether the pharmacy charges (auto/paid/free), independent of hospitalType — Super Admin only.
  updatePharmacyBillingMode: async (pharmacyBillingMode) => {
    const response = await apiClient.post('settings/pharmacy-billing', { pharmacyBillingMode });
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

  // Show/hide the money tiles on Hospital Overview + Revenue Dashboard, for every user — Super Admin + MS.
  updateFinancialVisibility: async (showFinancialFigures) => {
    const response = await apiClient.post('settings/financial-visibility', { showFinancialFigures });
    return response.data;
  },

  // Show/hide the "My Day" panel on the Reception app, for every receptionist — Super Admin + MS.
  updateMyDayVisibility: async (showMyDayPanel) => {
    const response = await apiClient.post('settings/myday-visibility', { showMyDayPanel });
    return response.data;
  },

  // Show/hide the "My Collections" (Transactions) tab on the Reception app — Super Admin + MS.
  updateMyCollectionsVisibility: async (showMyCollectionsPanel) => {
    const response = await apiClient.post('settings/mycollections-visibility', { showMyCollectionsPanel });
    return response.data;
  },

  // Service area (Tehsils/Union Councils this hospital registers patients from) — Super Admin + MS.
  updateServiceArea: async (payload) => {
    const response = await apiClient.post('settings/service-area', payload);
    return response.data;
  },

  // Set/reset the Reports password lock — Super Admin only. payload: { enabled, password? }.
  updateReportsLock: async (payload) => {
    const response = await apiClient.post('settings/reports-lock', payload);
    return response.data;
  },

  // Check a password attempt against the Reports lock — any authenticated user. payload: { password }.
  verifyReportsLock: async (payload) => {
    const response = await apiClient.post('settings/reports-lock/verify', payload);
    return response.data;
  },
};