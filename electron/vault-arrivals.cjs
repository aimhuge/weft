// Vaults sent to this computer for a repo it has no board project for (docs/architecture/teams-vault.md, "Receiving a
// vault on a computer without the repo"). Send to… seals a vault to a computer that may never have cloned the repo, a
// teammate's new PC, say: Accept writes into a project folder's vault, so without a project the share has nowhere to
// land. The 🔐 drawer lists these ("fotoflo/groovenfill was sent to this computer by MacBook-Air-3 · Set it up"), and Set
// it up clones the repo, accepts and opens its welcome. Metadata only: ids, a repo, who sent it.

const { sharedBlock } = require("./vault-shared-meta.cjs");

/** @typedef {import("../lib/vault-shared").VaultJoin} VaultJoin */

/**
 * The granted joins another computer sent here whose repo no board project is a clone of and that this computer hasn't
 * opened yet (`<hash>.shared.json` exists once it has).
 *
 * @param {{ joins: Map<string, VaultJoin>, projectRepos: Set<string>, opened: (repo: string) => boolean }} deps
 * @returns {import("../lib/vault-arrival").VaultArrival[]}
 */
function arrivalsFrom({ joins, projectRepos, opened }) {
  const out = [];
  for (const join of joins.values()) {
    if (join.state !== "granted" || !join.from) continue;
    const repo = String(join.repo).toLowerCase();
    if (projectRepos.has(repo) || opened(repo)) continue;
    out.push({ vaultId: join.vaultId, orgId: join.orgId, repo: join.repo, from: join.from });
  }
  return out.sort((a, b) => a.repo.localeCompare(b.repo));
}

// The repos the board's projects are clones of, lower case, from the overview's vault ids (`github:owner/name`).
function reposOf(ids) {
  const repos = new Set();
  for (const id of ids) if (id.startsWith("github:")) repos.add(id.slice("github:".length).toLowerCase());
  return repos;
}

// The overview's arrivals: opened means this computer already holds the vault (`<hash>.shared.json` in the vault dir).
function arrivalsHere({ joins, placed, dir }) {
  return arrivalsFrom({ joins, projectRepos: placed, opened: (repo) => Boolean(sharedBlock({ dir, id: `github:${repo}` })) });
}

module.exports = { arrivalsFrom, arrivalsHere, reposOf };
