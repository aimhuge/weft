// The board's side of Set it up (lib/vault-arrival.ts): the routes and the shell it runs through. Clone and the welcome
// page go through the local server (app/api/repos/clone, app/api/repos/welcome); Accept and .env.local through the 🔐
// bridge, each behind its own Touch ID in main.
import { api, call } from "./client-api";
import { openCardById } from "./open-card";
import { openInPane } from "./open-in-pane";
import type { Backend, Project } from "./types";
import type { SetupDeps, SetupStep } from "./vault-arrival";
import type { VaultBridge } from "./vault-view";

export const arrivalApi = {
  cloneInto: (fullName: string, folder: string) => call<{ path: string; projects: Project[] }>("POST", "/api/repos/clone", { fullName, folder }),
  welcome: (input: { folder: string; repo: string; from: string; envWritten: boolean }) =>
    call<{ page: string; prompt: string; backend: string; source: string | null; install: string | null; dev: string | null }>("POST", "/api/repos/welcome", input),
};

// The deps setUpArrival runs with on the desktop board; null in a shell that can't Accept.
export function arrivalDeps(bridge: VaultBridge | null, progress: (step: SetupStep) => void): SetupDeps | null {
  const join = bridge?.join?.bind(bridge);
  if (!join) return null;
  return {
    clone: async (repo, folder) => (await arrivalApi.cloneInto(repo, folder)).path,
    join,
    writeBack: bridge?.writeBack?.bind(bridge),
    welcome: arrivalApi.welcome,
    createCard: async ({ backend, ...input }) => (await api.create({ ...input, backend: backend as Backend, start: false })).card.id,
    openPane: openInPane,
    openCard: openCardById,
    progress,
  };
}
