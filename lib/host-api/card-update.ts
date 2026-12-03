// card.update: the PATCH body of one card (title, archive, marks, read scope, mode, agent, skill, folder, column, place),
// applied in that order. The validation is here, not in the route, so every host refuses what the Mac refuses.
import { isAgent, storedAgent } from "../agents";
import { listAgents } from "../agent-store";
import { repointCard } from "../card-repoint";
import { resolveFolder } from "../folders";
import { buildThreadPatch } from "../ask-mode";
import { asText, cleanTitle } from "../format";
import { withReadScope } from "../read-scope";
import { endSession, isBusy, setPermissionMode } from "../runner";
import { getCard, reorderCard, updateCard } from "../store";
import { rememberTags } from "../tag-store";
import { normalizeTags } from "../tags";
import { MODES, type Card, type PermissionMode } from "../types";
import { moveCard } from "./card-move";
import type { CardPatch, CardUpdateArgs } from "./calls";
import { requireCard } from "./types";

function validatePermissionMode(card: Card, value: unknown) {
  if (!MODES.includes(value as PermissionMode)) throw new Error("Unknown permission mode.");
  if (card.backend === "codex" && value !== card.permissionMode && isBusy(card.id)) {
    throw new Error("Stop the Codex turn before changing its sandbox mode.");
  }
  if (value === "bypassPermissions" && (card.role === "copilot" || card.backend === "puku")) {
    throw new Error("This thread can't skip permission prompts.");
  }
}

function setTitleAndArchive(card: Card, body: CardPatch) {
  if (body.title !== undefined) {
    const title = cleanTitle(asText(body.title));
    if (title) updateCard(card.id, { title, titleBy: "user" });
  }
  if (body.archived !== undefined) {
    if (card.role === "copilot") throw new Error("The copilot isn't on the board.");
    updateCard(card.id, { archived: Boolean(body.archived) });
  }
}

// ★ (a starred card is never auto-archived) and tags. Tags you set stay yours: retitle stops picking them (lib/tags.ts).
// `broke: null` dismisses the card's "Broke Weft" mark (lib/crash-blame.ts).
function setMarks(id: string, body: CardPatch) {
  if (body.starred !== undefined) updateCard(id, { starred: Boolean(body.starred) });
  if (body.broke === null) updateCard(id, { broke: undefined });
  // "Make it a build thread": an Ask card (lib/ask-mode.ts) becomes an ordinary one, its ask tag gone.
  if (body.ask === false) updateCard(id, buildThreadPatch(getCard(id) ?? {}));
  if (body.tags === undefined) return;
  if (!Array.isArray(body.tags)) throw new Error("Tags must be a list.");
  const tags = normalizeTags(body.tags.map((t) => asText(t)));
  updateCard(id, { tags, tagsBy: "user" });
  // New ones join the catalog (lib/tag-store.ts), so they stay listed.
  rememberTags(tags);
}

// Read-scope grant: the agent's question named a path outside the project, the user picked
// "Read from <path>". Persist it: the folder guard (lib/folder-guard.ts) reads it live, so the
// in-flight turn can use it right away, and the next session starts with it as additionalDirectories.
// No /add-dir follow-up: the SDK CLI refuses it ("isn't available in this environment"), and the
// empty turn it started let the after-turn update page replace the page the thread had shown.
// Then the mode: Claude and puku can switch modes mid-turn; Codex reads the mode when it starts each turn.
function grantReadAndMode(card: Card, body: CardPatch) {
  if (body.readScope !== undefined) {
    if (typeof body.readScope !== "string" || !body.readScope) throw new Error("readScope must be a non-empty path.");
    if (card.role === "copilot") throw new Error("The copilot doesn't read from project folders.");
    updateCard(card.id, { readScope: withReadScope(card.readScope, body.readScope, card.cwd) });
  }
  if (body.permissionMode !== undefined) {
    validatePermissionMode(card, body.permissionMode);
    setPermissionMode(card.id, body.permissionMode);
  }
}

// Who the thread is (lib/agents.ts). Its CLI read the old soul as it started, so the CLI ends here and the next
// turn resumes the same conversation under the new one.
async function setAgent(card: Card, value: unknown) {
  const agents = listAgents();
  if (!isAgent(value, agents)) throw new Error("Unknown agent.");
  if (card.role === "copilot") throw new Error("The copilot picks a persona, not an agent.");
  const agent = storedAgent(value, agents);
  if (agent === card.agent) return;
  await repointCard(card, { agent }, "Stop the thread before switching its agent.", { isBusy, endSession });
}

// One skill or plugin on or off for this card alone, as the host's own skill set has it: the ✦ chip on a card whose host
// isn't this Mac (lib/use-card-skill-set.ts). Its CLI closes when idle, so the next message starts with the new set.
// Loaded only for that change: the skill library and its usage scan are no other field's business.
async function setSkill(card: Card, value: unknown) {
  const { isSkillName, setCardSkill } = await import("../skill-set-actions");
  const { name, on } = (value && typeof value === "object" ? value : {}) as { name?: unknown; on?: unknown };
  if (!isSkillName(name) || typeof on !== "boolean") throw new Error("That skill change names no skill.");
  if (card.role === "copilot") throw new Error("The copilot's skills aren't set per card.");
  await setCardSkill(card.id, name, on);
}

// Re-points a thread whose folder moved or was renamed.
async function setFolder(card: Card, cwd: string) {
  const refused = "Stop the thread before moving its folder.";
  if (isBusy(card.id)) throw new Error(refused);
  const folder = resolveFolder(cwd);
  if (folder === card.cwd) {
    updateCard(card.id, { error: undefined });
    return;
  }
  await repointCard(card, { cwd: folder, error: undefined }, refused, { isBusy, endSession });
}

// Reorder inside a column. We accept before only on its own (no other body fields
// required) so a drag can land its PATCH even when nothing else changed. The card's
// own column is reordered — other columns are left alone.
function reorder(id: string, body: CardPatch) {
  if (!("before" in body)) return;
  if (body.before !== null && typeof body.before !== "string") {
    throw new Error("before must be a card id or null.");
  }
  reorderCard(id, body.before ?? null);
}

// "Allow safe SQL on this card" (lib/db-calls.ts harmless decides what's safe); false turns it back off.
function setSafeSql(card: Card, value: unknown) {
  if (value === undefined) return;
  if (typeof value !== "boolean") throw new Error("safeSql must be true or false.");
  updateCard(card.id, { safeSql: value || undefined });
}

export async function updateCardVerb({ id, body }: CardUpdateArgs): Promise<{ card: Card | undefined }> {
  const card = requireCard(id);
  setTitleAndArchive(card, body);
  setMarks(id, body);
  grantReadAndMode(card, body);
  setSafeSql(card, body.safeSql);
  if (body.agent !== undefined) await setAgent(card, body.agent);
  if (body.skill !== undefined) await setSkill(card, body.skill);
  if (body.cwd !== undefined) await setFolder(card, body.cwd);
  if (body.column && body.column !== card.column) moveCard(card, body.column);
  reorder(id, body);
  return { card: getCard(id) };
}
