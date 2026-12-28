import { useState, useRef, useEffect } from "react";
import { Password } from "primereact/password";
import { Button } from "primereact/button";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";

const UNLOCK_KEY = "reportsUnlocked";

/**
 * Gates a Reports page behind the shared password set in System Config -> Reports Lock, ON TOP OF
 * (never instead of) the normal `financialreports.view` permission check that already wraps every
 * route this is used in. Unlocking is remembered for the rest of this browser session (sessionStorage),
 * not forever — a fresh app start always asks again.
 */
export const ReportsLockGate = ({ children }) => {
  const { settings } = useSettings();
  const locked = !!settings?.reportsLock?.enabled;
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem(UNLOCK_KEY) === "1");
  const [password, setPassword] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  // If the lock just turned ON (it was off a moment ago, e.g. the Super Admin enabled it in another
  // tab/desk), a stale "unlocked" from before must not carry over — the new password hasn't been
  // entered yet.
  const wasLocked = useRef(locked);
  useEffect(() => {
    if (locked && !wasLocked.current) {
      sessionStorage.removeItem(UNLOCK_KEY);
      setUnlocked(false);
    }
    wasLocked.current = locked;
  }, [locked]);

  if (!locked || unlocked) return children;

  const submit = async (e) => {
    e?.preventDefault();
    if (!password || checking) return;
    setChecking(true);
    setError("");
    try {
      const res = await settingsApi.verifyReportsLock({ password });
      if (res?.ok) {
        sessionStorage.setItem(UNLOCK_KEY, "1");
        setUnlocked(true);
      } else {
        setError("Wrong password.");
      }
    } catch (err) {
      setError(err?.response?.data?.message || "Could not check the password.");
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="w-full flex items-center justify-center" style={{ minHeight: "50vh" }}>
      <form onSubmit={submit} className="w-full card p-6 space-y-4" style={{ maxWidth: "24rem" }}>
        <div className="flex items-center gap-3">
          <span className="flex items-center justify-center h-11 w-11 rounded-full shrink-0" style={{ background: "#fffbeb", color: "#b45309" }}>
            <i className="pi pi-lock" />
          </span>
          <div>
            <div className="font-semibold">Reports are password-protected</div>
            <div className="text-xs text-gray-500">Enter the shared password to continue.</div>
          </div>
        </div>
        <Password value={password}
          onChange={(e) => { setPassword(e.target.value); setError(""); }}
          toggleMask feedback={false}
          placeholder="Password" className="w-full" inputClassName="w-full" autoFocus
          inputStyle={error ? { borderColor: "#ef4444" } : undefined} />
        {error && <div className="text-xs text-red-500">{error}</div>}
        <Button type="submit" label="Unlock" icon="pi pi-unlock" className="w-full" loading={checking} disabled={!password} />
      </form>
    </div>
  );
};
