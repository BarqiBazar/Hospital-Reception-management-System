import { useEffect, useState } from "react";
import { Dropdown } from "primereact/dropdown";
import { useLocation } from "../hooks/useLocation";

/**
 * Cascading District -> Tehsil -> Union Council -> Village selector.
 *
 * Emits an onChange with a denormalized snapshot that also carries ids for re-hydration:
 *   { districtId, district, tehsilId, tehsil, ucId, unionCouncil, villageId, village }
 *
 * Each level loads the children of the level above; changing a level clears the ones below it.
 */
export const LocationCascade = ({ value, onChange }) => {
  const { getChildren } = useLocation();

  const [districts, setDistricts] = useState([]);
  const [tehsils, setTehsils] = useState([]);
  const [ucs, setUcs] = useState([]);
  const [villages, setVillages] = useState([]);

  const [districtId, setDistrictId] = useState(value?.districtId || null);
  const [tehsilId, setTehsilId] = useState(value?.tehsilId || null);
  const [ucId, setUcId] = useState(value?.ucId || null);
  const [villageId, setVillageId] = useState(value?.villageId || null);

  const toOptions = (arr) => arr.map((l) => ({ label: l.name, value: l._id, name: l.name }));
  const nameOf = (arr, id) => arr.find((o) => o.value === id)?.name || "";

  // Load districts once; hydrate the chain from an existing value (edit mode).
  useEffect(() => {
    (async () => {
      const d = await getChildren("district", "");
      setDistricts(d);
      if (value?.districtId) {
        const t = await getChildren("tehsil", value.districtId);
        setTehsils(t);
        if (value?.tehsilId) {
          const u = await getChildren("uc", value.tehsilId);
          setUcs(u);
          if (value?.ucId) {
            const v = await getChildren("village", value.ucId);
            setVillages(v);
          }
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const emit = (next) => {
    const d = { districtId, tehsilId, ucId, villageId, ...next };
    onChange?.({
      districtId: d.districtId || null,
      district: nameOf(toOptions(districts), d.districtId),
      tehsilId: d.tehsilId || null,
      tehsil: nameOf(toOptions(tehsils), d.tehsilId),
      ucId: d.ucId || null,
      unionCouncil: nameOf(toOptions(ucs), d.ucId),
      villageId: d.villageId || null,
      village: nameOf(toOptions(villages), d.villageId),
    });
  };

  const onDistrict = async (id) => {
    setDistrictId(id);
    setTehsilId(null); setUcId(null); setVillageId(null);
    setUcs([]); setVillages([]);
    const t = id ? await getChildren("tehsil", id) : [];
    setTehsils(t);
    emit({ districtId: id, tehsilId: null, ucId: null, villageId: null });
  };

  const onTehsil = async (id) => {
    setTehsilId(id);
    setUcId(null); setVillageId(null);
    setVillages([]);
    const u = id ? await getChildren("uc", id) : [];
    setUcs(u);
    emit({ tehsilId: id, ucId: null, villageId: null });
  };

  const onUc = async (id) => {
    setUcId(id);
    setVillageId(null);
    const v = id ? await getChildren("village", id) : [];
    setVillages(v);
    emit({ ucId: id, villageId: null });
  };

  const onVillage = (id) => {
    setVillageId(id);
    emit({ villageId: id });
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <div className="flex flex-col gap-2">
        <label>District</label>
        <Dropdown
          value={districtId}
          options={toOptions(districts)}
          onChange={(e) => onDistrict(e.value)}
          placeholder="Select district"
          filter
          showClear
        />
      </div>
      <div className="flex flex-col gap-2">
        <label>Tehsil</label>
        <Dropdown
          value={tehsilId}
          options={toOptions(tehsils)}
          onChange={(e) => onTehsil(e.value)}
          placeholder={districtId ? "Select tehsil" : "Select a district first"}
          disabled={!districtId}
          filter
          showClear
        />
      </div>
      <div className="flex flex-col gap-2">
        <label>Union Council</label>
        <Dropdown
          value={ucId}
          options={toOptions(ucs)}
          onChange={(e) => onUc(e.value)}
          placeholder={tehsilId ? "Select union council" : "Select a tehsil first"}
          disabled={!tehsilId}
          filter
          showClear
        />
      </div>
      <div className="flex flex-col gap-2">
        <label>Village</label>
        <Dropdown
          value={villageId}
          options={toOptions(villages)}
          onChange={(e) => onVillage(e.value)}
          placeholder={ucId ? "Select village" : "Select a union council first"}
          disabled={!ucId}
          filter
          showClear
        />
      </div>
    </div>
  );
};
