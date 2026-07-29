import { apiClient } from '../../../utils/api/apiClient';

/**
 * Per-employee cash ledger API. Outstanding balances (what each receptionist still owes the hospital),
 * their entry history, and manual settlements/adjustments recorded by the accountant.
 */
export const ledgerApi = {
  // Full-hospital per-staff balances.
  getSummary: async () => {
    const res = await apiClient.get('reports/ledger/summary');
    return res.data; // { summary: [...], totalOutstanding }
  },
  // Entries for a staff member (or all), optional date range. A receptionist only ever gets their own.
  getLedger: async ({ staff = '', startDate = '', endDate = '' } = {}) => {
    const q = new URLSearchParams();
    if (staff) q.set('staff', staff);
    if (startDate) q.set('startDate', startDate);
    if (endDate) q.set('endDate', endDate);
    const res = await apiClient.get(`reports/ledger${q.toString() ? `?${q}` : ''}`);
    return res.data; // { entries, summary, balance, staffId }
  },
  // Cash statement for a period: collected vs handed-over vs outstanding, per staff (or self).
  getStatement: async ({ staff = '', startDate = '', endDate = '' } = {}) => {
    const q = new URLSearchParams();
    if (staff) q.set('staff', staff);
    if (startDate) q.set('startDate', startDate);
    if (endDate) q.set('endDate', endDate);
    const res = await apiClient.get(`reports/ledger/statement${q.toString() ? `?${q}` : ''}`);
    return res.data; // { window, rows, totals, staffId }
  },
  // Passbook-style daily flow for one employee (running carried-forward balance).
  getDaybook: async ({ staff = '', startDate = '', endDate = '' } = {}) => {
    const q = new URLSearchParams();
    if (staff) q.set('staff', staff);
    if (startDate) q.set('startDate', startDate);
    if (endDate) q.set('endDate', endDate);
    const res = await apiClient.get(`reports/ledger/daybook${q.toString() ? `?${q}` : ''}`);
    return res.data; // { staffId, staffName, window, opening, closing, rows }
  },
  // Cash handed in directly (outside a closing) on one day, per staff — the daily closing subtracts it.
  getHandovers: async (date) => {
    const res = await apiClient.get('reports/ledger/handovers', { params: { date } });
    return res.data?.byStaff || {}; // { [staffId]: { amount, lastAt } }
  },
  // Record a settlement (employee paid back) or an adjustment (manual correction).
  postEntry: async (payload) => {
    const res = await apiClient.post('reports/ledger/entry', payload);
    return res.data; // { message, entry }
  },
  deleteEntry: async (id) => {
    const res = await apiClient.delete(`reports/ledger/entry/${encodeURIComponent(id)}`);
    return res.data;
  },
};
