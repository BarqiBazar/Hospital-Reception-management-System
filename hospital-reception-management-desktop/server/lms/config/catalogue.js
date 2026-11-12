/**
 * @module LMS/Config/Catalogue
 * The bridge to HMS Hospital Setup. The lab catalogue and its PRICES live in `settings.labTests` (edited only by
 * the Super Admin in Hospital Setup). LMS only READS it, here, and never stores or writes a price. This view tells
 * the Super Admin which billed tests still need laboratory configuration.
 */

/** @param {(hospitalId:string)=>Promise<Array<{id:string,name:string,price:number}>>} fetchCatalogue */
const createCatalogueService = ({ fetchCatalogue, tests }) => {
  const overview = async (hospitalId) => {
    const [items, defs] = await Promise.all([fetchCatalogue(hospitalId), tests.list(hospitalId)]);
    const byHmsId = new Map(defs.map((t) => [t.hmsTestId, t]));
    const catalogue = items.map((i) => {
      const t = byHmsId.get(i.id);
      return {
        id: i.id, name: i.name, price: i.price,                       // price: read from Hospital Setup, never stored
        status: !t ? "needs_configuration" : t.active ? "configured" : "configured_inactive",
        testCode: t ? t.code : null,
      };
    });
    const ids = new Set(items.map((i) => i.id));
    const removed = defs.filter((t) => !ids.has(t.hmsTestId)).map((t) => ({ testCode: t.code, name: t.name, hmsTestId: t.hmsTestId, hmsTestName: t.hmsTestName, active: t.active }));
    return { catalogue, removedFromHospitalSetup: removed };
  };
  return { overview };
};

module.exports = { createCatalogueService };
