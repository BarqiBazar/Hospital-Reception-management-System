import { useEffect, useState } from "react";
import { lmsApi } from "../api/lmsApi";

/**
 * What the signed-in account may do in the laboratory module, from the server (`GET /lms/me`). The server always
 * enforces the same rules; this only decides what the screen shows.
 */
export const useLmsAccess = () => {
  const [state, setState] = useState({ loading: true, role: "", permissions: [] });
  useEffect(() => {
    let live = true;
    (async () => {
      try { const me = await lmsApi.me(); if (live) setState({ loading: false, role: me.role, permissions: me.permissions || [] }); }
      catch (e) { if (live) setState({ loading: false, role: "", permissions: [] }); }
    })();
    return () => { live = false; };
  }, []);
  const has = (p) => state.permissions.includes(p);
  return { ...state, has, isAdministrator: state.role === "administrator", can: { create: has("lms.samples.create"), edit: has("lms.samples.edit"), configure: has("lms.config.manage"), sync: has("lms.sync.run"), enterResults: has("lms.results.enter"), correctResults: has("lms.results.correct"), approveReports: has("lms.reports.approve"), viewDeskReports: has("lms.reports.view"), confirmReports: has("lms.reports.confirm") } };
};
