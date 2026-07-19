import { useState, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { Password } from "primereact/password";
import { Button } from "primereact/button";
import { Message } from "primereact/message";
import { accountApi } from "../api/accountApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Self-service "Change Password" — available to every logged-in role. Verifies the current password
 * server-side, checks the new/confirm match, then updates. No re-login needed (the token stays valid).
 */
export const ChangePasswordDialog = ({ visible, onHide }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);

  const reset = () => { setCurrent(""); setNext(""); setConfirm(""); };
  const close = () => { reset(); onHide(); };

  const mismatch = confirm.length > 0 && next !== confirm;
  const tooShort = next.length > 0 && next.length < 6;
  const canSubmit = current && next && confirm && !mismatch && !tooShort && !loading;

  const submit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setLoading(true);
    try {
      const res = await accountApi.changePassword({ currentPassword: current, newPassword: next });
      showGlobalToast({ severity: "success", summary: "Password changed", detail: res?.message || "Done", life: 3000 });
      close();
    } catch (err) {
      showGlobalToast({
        severity: "error",
        summary: "Could not change password",
        detail: err?.response?.data?.message || "Please try again.",
        life: 3500,
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog visible={visible} onHide={close} header="Change Password" modal draggable={false}
      style={{ width: "26rem", maxWidth: "94vw" }}>
      <form onSubmit={submit} className="p-fluid flex flex-col gap-3">
        <div>
          <label className="block text-sm font-medium mb-1">Current password</label>
          <Password value={current} onChange={(e) => setCurrent(e.target.value)} feedback={false} toggleMask autoFocus />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">New password</label>
          <Password value={next} onChange={(e) => setNext(e.target.value)} toggleMask />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Confirm new password</label>
          <Password value={confirm} onChange={(e) => setConfirm(e.target.value)} feedback={false} toggleMask />
        </div>
        {tooShort ? <Message severity="warn" text="Use at least 6 characters." /> : null}
        {mismatch ? <Message severity="error" text="New and confirm passwords do not match." /> : null}
        <div className="flex justify-end gap-2 mt-2">
          <Button type="button" label="Cancel" severity="secondary" outlined onClick={close} />
          <Button type="submit" label="Update Password" icon="pi pi-check" loading={loading} disabled={!canSubmit} />
        </div>
      </form>
    </Dialog>
  );
};
