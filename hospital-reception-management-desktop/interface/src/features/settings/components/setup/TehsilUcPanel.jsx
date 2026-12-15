import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { SelectButton } from "primereact/selectbutton";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { useLocation } from "@/features/locations/hooks/useLocation";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const byName = (a, b) => (a.name || "").localeCompare(b.name || "");

/**
 * TEHSILS & UNION COUNCILS this hospital registers patients from — both optional, nested (every UC
 * belongs to one Tehsil). Reused on top of the existing District->Tehsil->UC->Village `locations`
 * hierarchy (Configuration -> Locations): every Tehsil/UC added here is a real node in that same
 * collection, parented under ONE hidden district node private to this hospital (created the first
 * time a Tehsil is added here, never shown — the admin only ever sees Tehsil/UC names).
 *
 * `facilityLevel` only changes what Reception sees, not the data: "tehsil" (Tehsil Headquarters) shows
 * just a Union Council dropdown; "district" shows a Tehsil dropdown first, then its Union Councils.
 */
export const TehsilUcPanel = () => {
  const { settings, setSettings } = useSettings();
  const { createLocation, updateLocation, deleteLocation, getChildren } = useLocation();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [facilityLevel, setFacilityLevel] = useState("district");
  const [tehsils, setTehsils] = useState([]); // [{ _id, name, ucs: [{ _id, name }] }]
  const [loadingList, setLoadingList] = useState(true);
  const [newTehsilName, setNewTehsilName] = useState("");
  const [newUcNames, setNewUcNames] = useState({}); // { [tehsilId]: string }
  const [addingTehsil, setAddingTehsil] = useState(false);
  const [busyIds, setBusyIds] = useState({}); // row-level spinners, keyed by location _id

  const setBusy = (id, v) => setBusyIds((p) => ({ ...p, [id]: v }));

  const loadTehsils = async (districtId) => {
    if (!districtId) { setTehsils([]); setLoadingList(false); return; }
    setLoadingList(true);
    try {
      const ts = await getChildren("tehsil", districtId);
      const withUcs = await Promise.all(
        ts.map(async (t) => ({ ...t, ucs: (await getChildren("uc", t._id)).sort(byName) }))
      );
      setTehsils(withUcs.sort(byName));
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    setFacilityLevel(settings?.facilityLevel === "tehsil" ? "tehsil" : "district");
    loadTehsils(settings?.tehsilDistrictId || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings?.tehsilDistrictId]);

  const saveFacilityLevel = async (value) => {
    const prev = facilityLevel;
    setFacilityLevel(value); // optimistic — a single low-stakes display setting, not worth a dirty/Save round trip
    try {
      const res = await settingsApi.updateServiceArea({ facilityLevel: value });
      setSettings?.((p) => ({ ...(p || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: "Hospital level updated.", life: 2500 });
    } catch (e) {
      setFacilityLevel(prev);
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    }
  };

  // Lazily creates the single hidden district that privately holds this hospital's Tehsils, the first
  // time one is added, and remembers it on settings. Never surfaced in the UI.
  const ensureDistrict = async () => {
    if (settings?.tehsilDistrictId) return settings.tehsilDistrictId;
    const created = await createLocation({ name: "Service area", type: "district" });
    const districtId = created?.location?._id;
    const res = await settingsApi.updateServiceArea({ tehsilDistrictId: districtId });
    setSettings?.((p) => ({ ...(p || {}), ...(res?.settings || {}) }));
    return districtId;
  };

  const addTehsil = async () => {
    const name = newTehsilName.trim();
    if (!name) return;
    setAddingTehsil(true);
    try {
      const districtId = await ensureDistrict();
      const created = await createLocation({ name, type: "tehsil", parentId: districtId });
      setTehsils((prev) => [...prev, { ...created.location, ucs: [] }].sort(byName));
      setNewTehsilName("");
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not add the Tehsil.", life: 3500 });
    } finally {
      setAddingTehsil(false);
    }
  };

  const removeTehsil = async (tehsil) => {
    setBusy(tehsil._id, true);
    try {
      await deleteLocation(tehsil._id);
      setTehsils((prev) => prev.filter((t) => t._id !== tehsil._id));
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not remove the Tehsil.", life: 4000 });
    } finally {
      setBusy(tehsil._id, false);
    }
  };

  const renameTehsil = async (tehsil, name) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === tehsil.name) return;
    try { await updateLocation(tehsil._id, { name: trimmed }); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Error", detail: "Could not rename the Tehsil.", life: 3500 }); }
  };

  const addUc = async (tehsilId) => {
    const name = (newUcNames[tehsilId] || "").trim();
    if (!name) return;
    setBusy(`new-uc-${tehsilId}`, true);
    try {
      const created = await createLocation({ name, type: "uc", parentId: tehsilId });
      setTehsils((prev) => prev.map((t) => (
        t._id === tehsilId ? { ...t, ucs: [...t.ucs, created.location].sort(byName) } : t
      )));
      setNewUcNames((p) => ({ ...p, [tehsilId]: "" }));
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not add the Union Council.", life: 3500 });
    } finally {
      setBusy(`new-uc-${tehsilId}`, false);
    }
  };

  const removeUc = async (tehsilId, uc) => {
    setBusy(uc._id, true);
    try {
      await deleteLocation(uc._id);
      setTehsils((prev) => prev.map((t) => (
        t._id === tehsilId ? { ...t, ucs: t.ucs.filter((u) => u._id !== uc._id) } : t
      )));
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not remove the Union Council.", life: 4000 });
    } finally {
      setBusy(uc._id, false);
    }
  };

  const renameUc = async (tehsilId, uc, name) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === uc.name) return;
    try { await updateLocation(uc._id, { name: trimmed }); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Error", detail: "Could not rename the Union Council.", life: 3500 }); }
  };

  // Local-only edits (typing), committed on blur — keeps every keystroke from round-tripping to the server.
  const setTehsilName = (id, name) => setTehsils((prev) => prev.map((t) => (t._id === id ? { ...t, name } : t)));
  const setUcName = (tehsilId, ucId, name) => setTehsils((prev) => prev.map((t) => (
    t._id === tehsilId ? { ...t, ucs: t.ucs.map((u) => (u._id === ucId ? { ...u, name } : u)) } : t
  )));

  return (
    <div className="max-w-2xl space-y-5 mt-6 pt-5 border-t">
      <div>
        <h3 className="font-semibold text-base mb-1">Tehsils &amp; Union Councils</h3>
        <p className="text-xs text-gray-500">
          Optional. List the Tehsils — and, under each, the Union Councils — this hospital registers
          patients from. Once added, Reception can link a patient to the Union Council they come from.
        </p>
      </div>

      <div>
        <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-1.5">Hospital level</label>
        <SelectButton value={facilityLevel} allowEmpty={false}
          onChange={(e) => e.value && saveFacilityLevel(e.value)}
          options={[{ label: "District", value: "district" }, { label: "Tehsil Headquarters", value: "tehsil" }]}
          pt={{ button: { className: "py-1.5 px-4 text-sm" } }} />
        <div className="text-xs text-gray-500 mt-1.5">
          {facilityLevel === "tehsil"
            ? "Tehsil Headquarters: Reception registration shows only a Union Council dropdown."
            : "District: Reception registration shows a Tehsil dropdown, then that Tehsil's Union Councils."}
        </div>
      </div>

      {loadingList ? (
        <div className="text-sm text-gray-400">Loading…</div>
      ) : (
        <div className="space-y-3">
          {tehsils.map((t) => (
            <div key={t._id} className="rounded-lg border p-3" style={{ borderColor: "#e2e8f0" }}>
              <div className="flex items-center gap-2">
                <i className="pi pi-sitemap text-gray-400" style={{ fontSize: "0.8rem" }} />
                <InputText value={t.name} onChange={(e) => setTehsilName(t._id, e.target.value)}
                  onBlur={(e) => renameTehsil(t, e.target.value)}
                  className="flex-1 font-semibold" pt={{ root: { className: "py-1.5" } }} />
                <Button icon="pi pi-trash" severity="danger" text size="small"
                  loading={!!busyIds[t._id]} onClick={() => removeTehsil(t)} />
              </div>
              <div className="mt-2 ml-5 pl-3 space-y-1.5" style={{ borderLeft: "2px solid #e2e8f0" }}>
                {t.ucs.map((u) => (
                  <div key={u._id} className="flex items-center gap-2">
                    <i className="pi pi-map-marker text-gray-400" style={{ fontSize: "0.7rem" }} />
                    <InputText value={u.name} onChange={(e) => setUcName(t._id, u._id, e.target.value)}
                      onBlur={(e) => renameUc(t._id, u, e.target.value)}
                      className="flex-1 text-sm" pt={{ root: { className: "py-1" } }} />
                    <Button icon="pi pi-times" severity="danger" text size="small"
                      loading={!!busyIds[u._id]} onClick={() => removeUc(t._id, u)} />
                  </div>
                ))}
                <div className="flex items-center gap-2 mt-1">
                  <i className="pi pi-plus text-gray-300" style={{ fontSize: "0.7rem" }} />
                  <InputText value={newUcNames[t._id] || ""} placeholder="Add a Union Council"
                    onChange={(e) => setNewUcNames((p) => ({ ...p, [t._id]: e.target.value }))}
                    onKeyDown={(e) => e.key === "Enter" && addUc(t._id)}
                    className="flex-1 text-sm" pt={{ root: { className: "py-1" } }} />
                  <Button icon="pi pi-plus" text size="small" loading={!!busyIds[`new-uc-${t._id}`]}
                    disabled={!(newUcNames[t._id] || "").trim()} onClick={() => addUc(t._id)} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <InputText value={newTehsilName} placeholder="Add a Tehsil" className="flex-1"
          onChange={(e) => setNewTehsilName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addTehsil()} />
        <Button label="Add Tehsil" icon="pi pi-plus" onClick={addTehsil} loading={addingTehsil}
          disabled={!newTehsilName.trim()} />
      </div>
    </div>
  );
};
