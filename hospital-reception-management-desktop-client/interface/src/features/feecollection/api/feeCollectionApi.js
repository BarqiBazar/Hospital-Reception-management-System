import { apiClient } from '../../../utils/api/apiClient';

/**
 * Fee collection API (government-hospital model, Phase 6).
 * Records a fee-only transaction (no stock) and lists them for reprint.
 */
export const feeCollectionApi = {
  // payload: { patient_id, category, opd, doctor, fee:{base,tests[],discount,total}, paymentMethod, paymentStatus }
  create: async (payload) => {
    const response = await apiClient.post('transactions', payload);
    return response.data;
  },
  // Record money received against a laboratory visit's outstanding balance. { amount, method, paymentRef, clientRequestId }
  collect: async (id, payload) => {
    const response = await apiClient.post(`transactions/${id}/collect`, payload);
    return response.data;
  },
  // A laboratory visit by the receipt number on the slip, whichever account billed it.
  findByReceipt: async (receipt) => {
    const response = await apiClient.get(`transactions/outstanding?receipt=${encodeURIComponent(receipt)}`);
    return response.data;
  },
  // Reuse the transactions list for reprint / recent fees.
  getAll: async (page = 0, rows = 10, sortField = 'createdAt', sortOrder = -1, filter = '') => {
    const response = await apiClient.get(
      `transactions?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
    );
    return response.data;
  },
  // All visits for one patient (full history — every desk, any receptionist).
  getByPatient: async (patientId) => {
    const response = await apiClient.get(`transactions?patientId=${encodeURIComponent(patientId)}&rows=500&sortField=createdAt&sortOrder=-1`);
    return response.data;
  },
  // Patients registered under the same phone number (for the "same phone?" dialog at registration).
  // Uses the indexed by-phone lookup — the old text-search route scanned every patient (~13s at 30k),
  // which is what made "Register / Update & Print" sit on its spinner.
  findByPhone: async (phone) => {
    const response = await apiClient.get(`patients/by-phone/${encodeURIComponent(phone)}`);
    return response.data;
  },
  // Mark the collection as received / handed over (after the receipt is printed and Done is clicked).
  markReceived: async (id) => {
    const response = await apiClient.post(`transactions/${id}/received`, {});
    return response.data;
  },
  // All transactions for one calendar day (for daily reports).
  // Emergency-only for a single day — reads just the emergency key-range (byCategoryDate index), not
  // every category, and never the whole history. `rows` is generous so a busy day fits in one page.
  getByDate: async (date, category = "emergency") => {
    const c = category ? `&category=${encodeURIComponent(category)}` : "";
    const response = await apiClient.get(`transactions?date=${encodeURIComponent(date)}&rows=2000&sortField=createdAt&sortOrder=-1${c}`);
    return response.data;
  },
  // Emergency-only for an inclusive YYYY-MM-DD range (ranged / monthly reports) — category-scoped DB-side.
  getByRange: async (startDate, endDate, category = "emergency") => {
    const c = category ? `&category=${encodeURIComponent(category)}` : "";
    const response = await apiClient.get(`transactions?startDate=${encodeURIComponent(startDate)}&endDate=${encodeURIComponent(endDate)}&rows=100000&sortField=createdAt&sortOrder=-1${c}`);
    return response.data;
  },
  // Record an Emergency patient's outcome (sent_home | admitted | referred | expired | "").
  setOutcome: async (id, outcome) => {
    const response = await apiClient.post(`transactions/${id}/outcome`, { outcome });
    return response.data;
  },
  // Set / correct an Emergency patient's triage level (P1..P5 | "").
  setLevel: async (id, level) => {
    const response = await apiClient.post(`transactions/${id}/level`, { level });
    return response.data;
  },
};
