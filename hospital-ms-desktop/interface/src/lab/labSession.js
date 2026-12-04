import { clearAuthCache } from "@/utils/auth/authStore";

/**
 * The stored sign-in belongs to an account the Laboratory app does not accept (a Super Admin or receptionist session left over
 * from before, or typed in another app on this PC). End it BEFORE showing the sign-in screen: the shared route guard sends any
 * stored session that is on the sign-in screen straight back to "/", which would send it to sign-in again, over and over.
 */
export const endForeignSession = async () => {
  try { clearAuthCache(); } catch (e) { /* ignore */ }
  try { await window.electronAPI?.deleteUserData?.(); } catch (e) { /* ignore */ }
};
