import { useState, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Password } from "primereact/password";
import { Button } from "primereact/button";
import { Message } from "primereact/message";
import { accountApi } from "../api/accountApi";
import { clearAuthCache } from "@/utils/auth/authStore";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Super Admin edits their OWN account — name, login email, and (optionally) password. Changing the email
 * invalidates the current session token, so we log out and send them to login to sign in with the new email.
 */
export const MyAccountDialog = ({ visible, onHide }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const close = () => { setName(""); setEmail(""); setPassword(""); onHide(); };

  const submit = async (e) => {
    e.preventDefault();
    const payload = {};
    if (name.trim()) payload.name = name.trim();
    if (email.trim()) payload.email = email.trim();
    if (password) payload.password = password;
    if (!Object.keys(payload).length) {
      showGlobalToast({ severity: "info", summary: "Nothing to update", detail: "Enter a new name, email or password.", life: 2500 });
      return;
    }
    setLoading(true);
    try {
      const res = await accountApi.updateAdminAccount(payload);
      if (res?.emailChanged) {
        showGlobalToast({ severity: "success", summary: "Email updated", detail: "Please sign in again with your new email.", life: 4000 });
        clearAuthCache();
        try { await window.electronAPI?.deleteUserData?.(); } catch { /* ignore */ }
        window.location.hash = "#/admin/login";
        return;
      }
      showGlobalToast({ severity: "success", summary: "Account updated", detail: res?.message || "Saved", life: 3000 });
      close();
    } catch (err) {
      showGlobalToast({
        severity: "error",
        summary: "Update failed",
        detail: err?.response?.data?.message || "Please try again.",
        life: 3500,
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog visible={visible} onHide={close} header="My Account" modal draggable={false}
      style={{ width: "28rem", maxWidth: "94vw" }}>
      <form onSubmit={submit} className="p-fluid flex flex-col gap-3">
        <Message severity="info" text="Leave a field blank to keep it unchanged." className="justify-start" />
        <div>
          <label className="block text-sm font-medium mb-1">Name</label>
          <InputText value={name} onChange={(e) => setName(e.target.value)} placeholder="New display name" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Login email</label>
          <InputText value={email} onChange={(e) => setEmail(e.target.value)} placeholder="New login email" type="email" />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">New password</label>
          <Password value={password} onChange={(e) => setPassword(e.target.value)} toggleMask placeholder="Min 8 characters" />
        </div>
        <div className="flex justify-end gap-2 mt-2">
          <Button type="button" label="Cancel" severity="secondary" outlined onClick={close} />
          <Button type="submit" label="Save Changes" icon="pi pi-check" loading={loading} />
        </div>
      </form>
    </Dialog>
  );
};
