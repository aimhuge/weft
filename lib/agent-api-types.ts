import type { AgentInfo, TeamRef } from "./agents";

// The agents and skills shapes lib/client-api.ts sends and answers, kept here so that module stays a list of calls.

// Whose skill set: a project's, a card's or an agent's.
export type SkillSetWhere = { cwd: string } | { card: string } | { agent: string };

// The list after a share changes: every agent, your teams, and which teams each of yours is shared with.
export type AgentShares = { agents: AgentInfo[]; teams: TeamRef[]; shares: Record<string, string[]> };

// What Settings → Agents sends to make or edit one.
export type AgentDraft = Pick<AgentInfo, "name" | "emoji" | "tagline" | "soul">;
