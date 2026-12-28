import { useEffect, useState } from "react";
import getServerLink from "@/conf/AuthServer";
import { deskProblem, mustUpdateFirst, readServerVersion } from "../utils/updateHelpers";

const STATE_EVERY_MS = 2000;
const VERSION_EVERY_MS = 20000;

/**
 * The state of a desk app (reception client, laboratory desk): is it too old or too new for the server, and is an update
 * waiting? Does nothing in the server app. `serverUrl` overrides the saved address (the sign-in screen's field).
 */
export const useDeskUpdate = (serverUrl) => {
  const api = typeof window !== "undefined" ? window.electronAPI?.deskUpdates : null;
  const [update, setUpdate] = useState(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!api) return undefined;
    let live = true;
    const read = async () => { try { const s = await api.state(); if (live) setUpdate(s); } catch { /* ignore */ } };
    read();
    const id = setInterval(read, STATE_EVERY_MS);
    return () => { live = false; clearInterval(id); };
  }, [api]);

  useEffect(() => {
    if (!api) return undefined;
    let live = true;
    const read = async () => {
      try {
        const own = await window.electronAPI.appVersion();
        const base = serverUrl || (await getServerLink()).backendDesktopUrl;
        const answer = await readServerVersion(base, window.fetch.bind(window));
        if (!live) return;
        setProblem(deskProblem(own, answer));
        if (answer) api.look();                       // the server answers: ask it for an update
      } catch { /* ignore */ }
    };
    const first = setTimeout(read, 600);              // wait for the typed address to settle
    const id = setInterval(read, VERSION_EVERY_MS);
    return () => { live = false; clearTimeout(first); clearInterval(id); };
  }, [api, serverUrl]);

  const install = async () => { try { setUpdate(await api.install()); } catch { /* the app is closing */ } };

  return { isDesk: !!api, update, problem, blocked: !!problem || mustUpdateFirst(update), install };
};
