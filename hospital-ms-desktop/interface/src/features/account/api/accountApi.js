import { apiClient } from '@/utils/api/apiClient';
import { getAuthData } from '@/utils/auth/authStore';

/**
 * Self-service account API — used by any logged-in user to change their own password, and by the
 * Super Admin to update their own account (name / email / password).
 * The change-password endpoint is chosen automatically from the logged-in role.
 */
export const accountApi = {
  changePassword: async ({ currentPassword, newPassword }) => {
    const user = await getAuthData();
    const isAdmin = user?.role === 'admin';
    const path = isAdmin ? 'admin/change-password' : 'staff/change-password';
    const res = await apiClient.post(path, { currentPassword, newPassword });
    return res.data;
  },
  updateAdminAccount: async ({ name, email, password }) => {
    const res = await apiClient.put('admin/account', { name, email, password });
    return res.data;
  },
};
