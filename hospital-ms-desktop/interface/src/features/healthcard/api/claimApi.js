import { apiClient } from '../../../utils/api/apiClient';

/**
 * Card-scheme claims — money a Health Card programme owes the hospital, and refunds owed to patients
 * who paid because their card was not active.
 *
 * There is no `create`: claims are raised by the server when a visit is recorded. Everything here
 * moves an existing claim along its lifecycle.
 */
export const claimApi = {
  /** @param params { status, from, to, search, skip, limit } — status also takes "open" / "all". */
  list: async (params = {}) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")
    ).toString();
    const response = await apiClient.get(`claims${qs ? `?${qs}` : ""}`);
    return response.data; // { claims, total, totalAmount }
  },

  /** One day's activity for the day-end closing — chiefly the cash that left the drawer as refunds. */
  day: async (date) => {
    const response = await apiClient.get(`claims/day?date=${encodeURIComponent(date)}`);
    return response.data; // { refundsPaid, refundCount, refunds[], raisedAmount, patientFundedAmount }
  },

  summary: async () => {
    const response = await apiClient.get("claims/summary");
    return response.data; // { byStatus, countByStatus, outstanding, awaiting, refundsDue }
  },

  /** Send a batch to the scheme. `batchRef` is how its reply is matched back, so it is required. */
  submit: async (ids, batchRef, submittedAt) => {
    const response = await apiClient.post("claims/submit", { ids, batchRef, submittedAt });
    return response.data; // { message, updated, refused, missed }
  },

  /**
   * Record what the scheme actually paid. `amounts` is an optional { [claimId]: amount } map — a claim
   * left out of it is treated as paid in full.
   */
  receive: async (ids, { paymentRef = "", receivedAt = "", amounts = {} } = {}) => {
    const response = await apiClient.post("claims/receive", { ids, paymentRef, receivedAt, amounts });
    return response.data;
  },

  reject: async (ids, reason) => {
    const response = await apiClient.post("claims/reject", { ids, reason });
    return response.data;
  },

  writeOff: async (ids, reason) => {
    const response = await apiClient.post("claims/write-off", { ids, reason });
    return response.data;
  },

  /**
   * Hand a patient back what they fronted. `receiptNumber` is the number off the patient's slip and
   * the server refuses the refund unless it matches this claim — it is the proof the right visit is
   * being paid back. `refundInFull` absorbs a scheme shortfall on purpose.
   */
  refund: async (id, { receiptNumber = "", slipRef = "", refundInFull = false } = {}) => {
    const response = await apiClient.post(`claims/${id}/refund`, { receiptNumber, slipRef, refundInFull });
    return response.data; // { message, claim }
  },

  forPatient: async (patientRef) => {
    const response = await apiClient.get(`claims/patient/${encodeURIComponent(patientRef)}`);
    return response.data; // { claims, refundDue }
  },
};
