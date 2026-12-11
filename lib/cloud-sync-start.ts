// Server start (lib/copilot.ts prewarm): the outbox on the account's client, with a blob store made the first
// time a flush needs one, the inbox that runs cards started on the weft.zip board, and the timer that keeps shared
// mini apps' link previews current (lib/app-preview-refresh.ts). Until a folder is in
// settings `syncFolders` the listener drops every event and the inbox holds nothing open, so this costs nothing
// on a board that doesn't sync (docs/architecture/cloud-sync.md).
import { accountClient } from "./account";
import { startAccountSettingsPush } from "./account-settings";
import { startPreviewRefresh } from "./app-preview-refresh";
import { siteBlobs } from "./blob-site-put";
import { createBlobStore, type BlobStoreBundle } from "./blob-store";
import type { BlobStore } from "./cloud-sync-types";
import { startCloudInbox } from "./cloud-inbox";
import { queueFolder, startCloudSync } from "./cloud-sync";
import { startMacPresence } from "./mac-presence";
import { startSyncRepos } from "./cloud-sync-repos";
import { startTeamSync } from "./cloud-sync-team";
import { startTeamAgentsSync } from "./team-agents";

export function startAccountCloudSync(): () => void {
  let store: BlobStoreBundle | null = null;
  const blobs = (): BlobStoreBundle => (store ??= createBlobStore({ client: accountClient(), ...siteBlobs(accountClient()) }));
  const lazy: BlobStore = {
    refFor: (localPath) => blobs().refFor(localPath),
    upload: (localPath, orgId) => blobs().upload(localPath, orgId),
    uploadPage: (localPath, orgId) => blobs().uploadPage(localPath, orgId),
    rewriteItem: (item, orgId) => blobs().rewriteItem(item, orgId),
  };
  const stopSync = startCloudSync({ blobs: lazy });
  const stopInbox = startCloudInbox();
  const stopPreviews = startPreviewRefresh();
  // Turn sync on for projects you sync from another Mac (lib/cloud-sync-repos.ts).
  const stopRepos = startSyncRepos();
  // A team's linked project syncs for every member (lib/cloud-sync-team.ts).
  const stopTeam = startTeamSync(queueFolder);
  // Your account's settings to your workers (lib/account-settings.ts); a save pushes again.
  const stopSettings = startAccountSettingsPush();
  // Your teams' agents in, and your shared ones out after each edit (lib/team-agents.ts).
  const stopTeamAgents = startTeamAgentsSync();
  // This Mac's idle time, so a phone push waits while you're at it (lib/mac-presence.ts).
  const stopPresence = startMacPresence();
  return () => {
    stopPresence();
    stopTeamAgents();
    stopSettings();
    stopTeam();
    stopRepos();
    stopPreviews();
    stopInbox();
    stopSync();
  };
}
