"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "./client";
import { DEFAULT_REFRESH_MS, servicesRefreshMs, subscribeServicesRefresh } from "./services-prefs";
import type { DevLauncher, MachineInfo, ServiceEntry } from "./types";
import type { WorkerDevGroup } from "./worker-dev-list";

// While the drawer is closed the list is only asked for now and then, for the rail's count.
export const IDLE_POLL_MS = 30_000;

// Every process Weft spawned (GET /api/services), grouped by what started it. Loaded when the board
// starts, on focus, and on a timer: the user's refresh rate while the drawer is open (lib/services-prefs.ts).
export function useServices(open = false) {
  const [services, setServices] = useState<ServiceEntry[]>([]);
  const [launchers, setLaunchers] = useState<DevLauncher[]>([]);
  const [workers, setWorkers] = useState<WorkerDevGroup[]>([]);
  const [machine, setMachine] = useState<MachineInfo | undefined>();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshMs = useSyncExternalStore(subscribeServicesRefresh, servicesRefreshMs, () => DEFAULT_REFRESH_MS);
  const latest = useRef(0);
  const loading = useRef(false);
  // Read in reload: an open drawer also asks for each dev server's real memory (lib/dev-footprint.ts).
  const active = useRef(open);
  useEffect(() => {
    active.current = open;
  }, [open]);

  const reload = useCallback(async () => {
    const mine = ++latest.current;
    loading.current = true;
    try {
      const answer = await api.services(active.current);
      if (mine !== latest.current) return;
      setServices(answer.services);
      setLaunchers(answer.launchers ?? []);
      setWorkers(answer.workers ?? []);
      setMachine(answer.machine);
      setLoaded(true);
      setError(null);
    } catch (err) {
      if (mine === latest.current) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (mine === latest.current) loading.current = false;
    }
  }, []);

  useEffect(() => {
    // A slow process snapshot can span several ticks. User actions and
    // opening the drawer still request fresh data immediately.
    const load = () => { if (!loading.current) void reload(); };
    void reload();
    window.addEventListener("focus", load);
    const every = open ? refreshMs : IDLE_POLL_MS;
    const poll = every ? setInterval(load, every) : undefined;
    return () => {
      window.removeEventListener("focus", load);
      clearInterval(poll);
    };
  }, [reload, open, refreshMs]);

  // End a service or one of its processes, or start a dev server again; the list reloads right after.
  const kill = async (target: { id: string } | { pid: number }) => {
    await api.serviceAction({ action: "kill", ...target });
    await reload();
  };
  const restart = async (id: string) => {
    await api.serviceAction({ action: "restart", id });
    await reload();
  };

  // Don't stop an idle dev server Weft didn't start (the toast's Undo, the row's Keep).
  const keep = async (id: string) => {
    await api.serviceAction({ action: "keep", id });
    await reload();
  };

  // Start a working folder's dev command, or restart the run serving it: answers "started" or "restarted".
  const launch = async (cwd: string, command: string) => {
    const { result } = await api.launchDev(cwd, command);
    await reload();
    return result;
  };

  return { services, launchers, workers, machine, loaded, error, reload, kill, restart, keep, launch, refreshMs };
}
