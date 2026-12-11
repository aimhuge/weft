import { agentLabel, agentOf, BUILT_IN_AGENTS, isBuiltIn, type AgentInfo, type ThreadAgent } from "./agents";
import { codexTurnRunning, isLive } from "./format";
import { isLimitHit } from "./limit-hit";
import { permissionOptions, type Backend, type Card, type Column, type DevServerStatus, type PermissionMode } from "./types";
import { BACKENDS } from "./new-thread";

// The right-click menus on the board, as plain data: the board builds them, the desktop shell
// shows them natively (electron/main.cjs) and hands back the id of the item picked.
// A card's menu is one click per item; a project's groups each other machine's items in a submenu.

// checked shows a tick (the card's current permission mode). accelerator is the item's key (an Electron
// accelerator, e.g. "Shift+A"): drawn beside it, and pressing it while the menu is open picks the item.
// detail is a dimmer second line on the item (Electron's sublabel), for the status a menu item carries.
export type MenuItem =
  | { id: string; label: string; enabled?: boolean; checked?: boolean; accelerator?: string; detail?: string }
  // A submenu: its own items, one level deep (electron/main-menu-popup.cjs). It has no id: only its items are picked.
  | { label: string; submenu: MenuItem[]; enabled?: boolean; detail?: string }
  | { type: "separator" };

export function translateMenuItems(items: MenuItem[], translate: (text: string) => string): MenuItem[] {
  return items.map((item) => ("id" in item ? { ...item, label: translateMenuLabel(item.label, translate) } : item));
}

function translateMenuLabel(label: string, translate: (text: string) => string): string {
  const skill = /^Run (\/.*)$/.exec(label)?.[1];
  if (skill !== undefined) return `${translate("Run /")}${skill.slice(1)}`;

  const backendMatch = /^Run on (.+?)( \(hit plan limit\))?$/.exec(label);
  const backend = backendMatch?.[1];
  if (backend !== undefined) {
    const key = backendMatch?.[2] ? "Run on {backend} (hit plan limit)" : "Run on {backend}";
    return translate(key).replace("{backend}", backend);
  }

  const permission = /^Permissions: (.+)$/.exec(label)?.[1];
  if (permission !== undefined) return `${translate("Permissions")}：${translate(permission)}`;

  const agent = /^Agent: (.+)$/.exec(label)?.[1];
  if (agent !== undefined) {
    const name = agent.replace(/\bBuilder\b/g, translate("Builder")).replace(/\bCopywriter\b/g, translate("Copywriter"));
    return translate("Agent: {name}").replace("{name}", name);
  }

  const archived = /^Show (\d+) Archived$/.exec(label)?.[1];
  if (archived !== undefined) return translate("Show {count} Archived").replace("{count}", archived);

  const archiveAll = /^Archive All (\d+) in Done$/.exec(label)?.[1];
  if (archiveAll !== undefined) return translate("Archive All {count} in Done").replace("{count}", archiveAll);

  return translate(label);
}

export type CardAction =
  | "open"
  | "rename"
  | "start"
  | `move:${Column}`
  | "stop"
  | `skill:${string}`
  | `mode:${PermissionMode}`
  | `switch:${Backend}`
  | `agent:${ThreadAgent}`
  | "dev:start"
  | "dev:restart"
  | "dev:stop"
  | "vault:grant"
  | "vault:revoke"
  | "new-here"
  | "reveal"
  | "copy-path"
  | "copy-resume"
  | "star"
  | "build-thread"
  | "tags"
  | "share"
  | "archive"
  | "delete";

// Items that widen what a card can do (its permissions, agent, CLI, vault access, a folder): the page's own menu
// (components/web-board/WebMenu.tsx) marks them data-human-only so board_view can't pick them.
const HUMAN_ONLY_ITEM = /^(mode|agent|switch):|^(vault:grant|new-here|reveal)$/;
export const humanOnlyItem = (id: string): boolean => HUMAN_ONLY_ITEM.test(id);

const SEPARATOR: MenuItem = { type: "separator" };

// Weft's own skills, offered on every card.
export const MENU_SKILLS = ["weft:done", "weft:commit", "weft:preview"];

// The key for the "Run on <CLI>" item at this position in BACKENDS. The first is plain J and the
// rest add a modifier, so every CLI gets a key no other item uses. Derived from the position
// rather than written out, so a CLI added to BACKENDS always gets one.
// J with a different modifier per CLI, in BACKENDS order; append new ones so every existing key stays put.
const SWITCH_MODIFIERS = ["", "Shift+", "Alt+", "Ctrl+", "Ctrl+Shift+", "Alt+Shift+", "Ctrl+Alt+", "Ctrl+Alt+Shift+"];

// Past the modifiers, Alt+1, Alt+2…: still one key per CLI (the skills' plain digits stay free).
export function switchKey(index: number) {
  const modifier = SWITCH_MODIFIERS[index];
  return modifier === undefined ? `Alt+${index - SWITCH_MODIFIERS.length + 1}` : `${modifier}J`;
}

// Columns you can move a card to by hand (app/api/cards/[id]/route.ts); Running and Needs you follow the thread.
const MOVES: { column: Column; label: string }[] = [
  { column: "review", label: "Move to Review" },
  { column: "done", label: "Move to Done" },
  { column: "backlog", label: "Move to Backlog" },
];

// Every item's key while its menu is open, by item id. Items with a board shortcut get the board's key
// instead (components/use-board-menus.ts), so the two always agree. Letters are free here: the board's
// own keys don't run while a menu is open. Not Return, Escape, Space or arrows: the open menu uses those.
const MENU_KEYS: Record<string, string> = {
  open: "O",
  rename: "R",
  start: "S",
  "move:review": "V",
  "move:done": "D",
  "move:backlog": "B",
  stop: "X",
  "dev:start": "L",
  "dev:restart": "L",
  "dev:stop": "Shift+L",
  "mode:bypassPermissions": "Y",
  "mode:auto": "U",
  "mode:acceptEdits": "E",
  "mode:default": "M",
  // The "Run on <CLI>" keys, one per CLI the menu offers. Built from the same list the items come
  // from (BACKENDS), so a CLI added there always gets a key: a hand-written list went stale once
  // already, and the new item came out with no key at all.
  ...Object.fromEntries(BACKENDS.map((backend, i) => [`switch:${backend.id}`, switchKey(i)])),
  "new-here": "N",
  reveal: "F",
  "copy-path": "C",
  "copy-resume": "Shift+C",
  star: "K",
  "build-thread": "Shift+B",
  tags: "G",
  share: "Shift+S",
  archive: "Shift+A",
  delete: "CmdOrCtrl+Backspace",
  // Column menus.
  new: "N",
  "toggle-archived": "H",
  "archive-done": "Shift+E",
  // The skills go 1, 2, 3 in MENU_SKILLS order.
  ...Object.fromEntries(MENU_SKILLS.map((skill, i) => [`skill:${skill}`, String(i + 1)])),
};

// dev is the card's dev server, when its review plan names one.
// access: whether the card has standing 🔐 vault access (electron/vault-grants.cjs), or undefined when the shell
// can't give it (a plain browser tab, an older shell), which leaves the item out.
// agents: every agent there is (lib/use-agents.ts), for the "Agent: …" items; the built-ins when left out.
export function cardMenu(card: Card, dev?: DevServerStatus | null, access?: boolean, agents: AgentInfo[] = BUILT_IN_AGENTS): MenuItem[] {
  const live = isLive(card);
  const items: MenuItem[] = [{ id: "open", label: "Open Thread" }, { id: "rename", label: "Rename…" }, SEPARATOR];

  if (card.column === "backlog") items.push({ id: "start", label: "Start Now" });
  for (const m of MOVES) {
    if (m.column !== card.column) items.push({ id: `move:${m.column}`, label: m.label, enabled: !live });
  }
  items.push(SEPARATOR);

  if (live) items.push({ id: "stop", label: "Stop Turn" });
  for (const skill of MENU_SKILLS) items.push({ id: `skill:${skill}`, label: `Run /${skill}`, enabled: !live });
  if (card.review?.dev) {
    const up = dev?.state === "running" || dev?.state === "starting" || Boolean(dev?.reachable);
    if (up) items.push({ id: "dev:restart", label: "Restart Dev Server" }, { id: "dev:stop", label: "Stop Dev Server" });
    else items.push({ id: "dev:start", label: "Start Dev Server" });
  }
  items.push(...vaultItems(access), SEPARATOR);

  // Codex reads its sandbox mode when its turn starts.
  for (const m of permissionOptions(card.backend)) {
    items.push({ id: `mode:${m.id}`, label: `Permissions: ${m.label}`, checked: card.permissionMode === m.id, enabled: !codexTurnRunning(card) });
  }
  items.push(SEPARATOR);
  items.push(...switchItems(card, live), ...agentItems(card, live, agents));
  items.push(SEPARATOR);

  items.push({ id: "new-here", label: "New Thread in This Folder" }, { id: "reveal", label: "Reveal Folder in Finder" });
  items.push({ id: "copy-path", label: "Copy Folder Path" });
  if (card.sessionId && card.backend === "claude") items.push({ id: "copy-resume", label: "Copy Resume Command" });
  items.push(SEPARATOR);

  items.push(...markItems(card), SEPARATOR);

  items.push({ id: "archive", label: card.archived ? "Unarchive" : "Archive" }, { id: "delete", label: "Delete…" });
  return withAccelerators(items, MENU_KEYS);
}

// Give or take back the card's standing 🔐 vault access: one Touch ID, then its fills, runs and dev server don't ask
// for an hour. Extracted to keep cardMenu's complexity in check.
function vaultItems(access: boolean | undefined): MenuItem[] {
  if (access === undefined) return [];
  return [access ? { id: "vault:revoke", label: "Revoke 🔐 Vault Access" } : { id: "vault:grant", label: "Give 🔐 Vault Access for 1 Hour" }];
}

// The "Run on <other>" menu item. Extracted to keep cardMenu's complexity in check.
function switchItems(card: Card, live: boolean): MenuItem[] {
  const atLimit = isLimitHit(card);
  return BACKENDS.filter((backend) => backend.id !== card.backend).map((backend) => ({
    id: `switch:${backend.id}`,
    label: `Run on ${backend.label}${atLimit ? " (hit plan limit)" : ""}`,
    enabled: !live,
  }));
}

// Each agent's key: a letter for each built-in, and ⌥1 to ⌥9 for the ones you made (and your team's), in order, so a
// new built-in never moves the keys you've learned for yours.
const BUILT_IN_KEYS: Record<string, string> = { builder: "Shift+W", copywriter: "W", researcher: "Shift+R" };

function agentKey(agents: AgentInfo[], index: number): string | undefined {
  const id = agents[index]?.id ?? "";
  if (isBuiltIn(id)) return BUILT_IN_KEYS[id];
  const n = agents.slice(0, index).filter((a) => !isBuiltIn(a.id)).length + 1;
  return n <= 9 ? `Alt+${n}` : undefined;
}

// "Agent: <name>", ticked on the card's own: who the thread is (lib/agents.ts). A switch ends its CLI, so not mid-turn.
function agentItems(card: Card, live: boolean, agents: AgentInfo[]): MenuItem[] {
  const current = agentOf(card.agent, agents).id;
  return agents.map((agent, i) => {
    const key = agentKey(agents, i);
    return {
      id: `agent:${agent.id}`,
      label: `Agent: ${agentLabel(agent)}`,
      checked: current === agent.id,
      enabled: !live || current === agent.id,
      ...(key ? { accelerator: key } : {}),
    };
  });
}

// A starred card is never auto-archived. Tags are the card's own, or ones Weft picked (lib/tags.ts).
// Share… opens the card's link to weft.zip (components/ShareCardDialog.tsx).
// An Ask card (lib/ask-mode.ts) offers to become a build thread once the question turns into real work.
function markItems(card: Card): MenuItem[] {
  const build: MenuItem[] = card.ask ? [{ id: "build-thread", label: "Make It a Build Thread" }] : [];
  return [{ id: "star", label: card.starred ? "Unstar" : "Star" }, { id: "tags", label: "Tags…" }, { id: "share", label: "Share…" }, ...build];
}

// What to paste in a terminal to pick the thread up in Claude Code.
export function resumeCommand(card: Card): string {
  return `cd ${shellQuote(card.cwd)} && claude --resume ${card.sessionId}`;
}

function shellQuote(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

export type ColumnAction = "new" | "toggle-archived" | "archive-done";

// Right-clicking a column's empty space.
export function columnMenu(column: Column, done: { count: number; archived: number; showArchived: boolean }): MenuItem[] {
  const items: MenuItem[] = [{ id: "new", label: "New Thread" }];
  if (column === "done") {
    if (done.archived > 0) items.push({ id: "toggle-archived", label: done.showArchived ? "Hide Archived" : `Show ${done.archived} Archived` });
    if (done.count > 0) items.push(SEPARATOR, { id: "archive-done", label: `Archive All ${done.count} in Done` });
  }
  return withAccelerators(items, MENU_KEYS);
}

// Gives items their keys, by item id (Electron accelerators); an id left out or undefined keeps its key.
export function withAccelerators(items: MenuItem[], keys: Record<string, string | undefined>): MenuItem[] {
  return items.map((item) => ("id" in item && keys[item.id] ? { ...item, accelerator: keys[item.id] } : item));
}
