const { contextBridge, ipcRenderer, webFrame } = require("electron");

function listen(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.off(channel, listener);
}

// The UI's only door into the shell: the side browser pane, the copilot window, native dialogs,
// and menu, dock, tray, and shortcut actions.
contextBridge.exposeInMainWorld("weft", {
  desktop: true,
  platform: process.platform,
  // The page's zoom (View > Zoom In/Out); the traffic lights don't zoom, so the title bar scales back.
  zoomFactor: () => webFrame.getZoomFactor(),
  // A hover tip in its own window, over the browser pane (electron/native-tip.cjs).
  tip: {
    show: (text, anchor) => ipcRenderer.send("tip:show", text, anchor),
    hide: () => ipcRenderer.send("tip:hide"),
  },
  browser: {
    open: (url, key) => ipcRenderer.invoke("browser:open", url, key),
    setActive: (key) => ipcRenderer.send("browser:active", key),
    prune: (keys) => ipcRenderer.send("browser:prune", keys),
    getState: () => ipcRenderer.invoke("browser:state"),
    sites: () => ipcRenderer.invoke("browser:sites"),
    addSite: (host) => ipcRenderer.invoke("browser:addSite", host),
    removeSite: (host) => ipcRenderer.invoke("browser:removeSite", host),
    setVisible: (visible, key) => ipcRenderer.send("browser:visible", visible, key),
    setBounds: (rect) => ipcRenderer.send("browser:bounds", rect),
    back: () => ipcRenderer.send("browser:back"),
    forward: () => ipcRenderer.send("browser:forward"),
    reload: () => ipcRenderer.send("browser:reload"),
    zoom: (action) => ipcRenderer.send("browser:zoom", action),
    newTab: () => ipcRenderer.send("browser:newTab"),
    selectTab: (id) => ipcRenderer.send("browser:selectTab", id),
    closeTab: (id) => ipcRenderer.send("browser:closeTab", id),
    onState: (callback) => listen("browser:state", callback),
    find: (text, options) => ipcRenderer.send("browser:find", text, options),
    stopFind: (refocus) => ipcRenderer.send("browser:stopFind", refocus),
    onFound: (callback) => listen("browser:found", callback),
  },
  dialog: {
    openFolder: () => ipcRenderer.invoke("dialog:openFolder"),
  },
  openExternal: (url) => ipcRenderer.send("shell:openExternal", url),
  // The printers macOS has, and printing a page of HTML through the system print dialog (electron/print.cjs).
  print: {
    printers: () => ipcRenderer.invoke("print:printers"),
    html: (html) => ipcRenderer.invoke("print:html", html),
  },
  revealFolder: (folder) => ipcRenderer.send("shell:reveal", folder),
  openIn: (folder, target) => ipcRenderer.invoke("shell:openIn", folder, target),
  popupMenu: (items) => ipcRenderer.invoke("menu:popup", items),
  // This shell draws a menu item's `submenu` (electron/main-menu-popup.cjs); an older one would drop it.
  menuSubmenus: true,
  setBadge: (count) => ipcRenderer.send("badge:set", count),
  copilot: {
    toggle: () => ipcRenderer.send("copilot:toggle"),
    onState: (callback) => listen("copilot:state", callback),
  },
  // Dictate anywhere (electron/dictation-helper.cjs): the mic button starts the floating pill, and the board tells
  // main which key to listen for in every app.
  dictation: {
    toggle: () => ipcRenderer.send("dictation:toggle"),
    cancel: () => ipcRenderer.send("dictation:cancel"),
    setShortcut: (accelerator) => ipcRenderer.send("dictation:shortcut", accelerator),
    onState: (callback) => listen("dictation:state", callback),
  },
  // Sign in to Claude for a Weft Worker (electron/claude-sign-in.cjs): resolves { token } or { error }.
  claudeSignIn: {
    start: (click) => ipcRenderer.invoke("claude-sign-in:start", click),
    cancel: () => ipcRenderer.send("claude-sign-in:cancel"),
  },
  // The terminal drawer's shells (electron/terminal.cjs).
  terminal: {
    open: (id, cwd, cols, rows) => ipcRenderer.invoke("terminal:open", id, cwd, cols, rows),
    write: (id, data) => ipcRenderer.send("terminal:write", id, data),
    resize: (id, cols, rows) => ipcRenderer.send("terminal:resize", id, cols, rows),
    kill: (id) => ipcRenderer.send("terminal:kill", id),
    onData: (callback) => listen("terminal:data", callback),
    onExit: (callback) => listen("terminal:exit", callback),
  },
  // Keep Working (electron/keep-working.cjs): Settings → Laptop mode uses this; main pushes
  // "keep-working:changed" on every state change (chip flipped, deadline ticked, watchdog restored sleep).
  keepWorking: {
    state: () => ipcRenderer.invoke("keep-working:state"),
    start: (mode, hours) => ipcRenderer.invoke("keep-working:start", mode, hours),
    stop: () => ipcRenderer.invoke("keep-working:stop"),
    setPrefs: (patch) => ipcRenderer.invoke("keep-working:prefs", patch),
    onChange: (callback) => listen("keep-working:changed", callback),
  },
  // The secrets vault (electron/vault.cjs). Main answers only the board window, so the copilot's copy of
  // this bridge gets errors; browser-pane pages have no preload at all.
  vault: {
    overview: (folders) => ipcRenderer.invoke("vault:overview", folders),
    scan: (folder) => ipcRenderer.invoke("vault:scan", folder),
    import: (folder, picks) => ipcRenderer.invoke("vault:import", folder, picks),
    locate: (folder) => ipcRenderer.invoke("vault:locate", folder),
    reveal: (id, name, environment) => ipcRenderer.invoke("vault:reveal", id, name, environment),
    copy: (id, name, environment) => ipcRenderer.invoke("vault:copy", id, name, environment),
    set: (folder, name, environment, value) => ipcRenderer.invoke("vault:set", folder, name, environment, value),
    addBlank: (folder, name, environment) => ipcRenderer.invoke("vault:add-blank", folder, name, environment),
    copyTo: (id, name, environment, folder) => ipcRenderer.invoke("vault:copy-to", id, name, environment, folder),
    remove: (id, name, environment) => ipcRenderer.invoke("vault:remove", id, name, environment),
    lock: () => ipcRenderer.invoke("vault:lock"),
    writeBack: (folder) => ipcRenderer.invoke("vault:write-back", folder),
    // Threads' standing access (electron/vault-grants.cjs) and the audit log (electron/keychain-audit.cjs).
    grants: () => ipcRenderer.invoke("vault:grants"),
    grant: (folder, card, thread) => ipcRenderer.invoke("vault:grant", folder, card, thread),
    revoke: (card, id) => ipcRenderer.invoke("vault:revoke", card, id),
    activity: (limit) => ipcRenderer.invoke("vault:activity", limit),
    // A managed .env.local was edited by hand: load the vaults again.
    onChange: (callback) => listen("vault:changed", callback),
    // This machine's registration in the shared vault (docs/architecture/teams-vault.md, "Device
    // registration"). The board reads its own devices and its own fingerprint, so it can show the
    // TOFU string. The private key and every secret value stay in main: the renderer only ever sees
    // a public key, a fingerprint and a name.
    devices: {
      list: () => ipcRenderer.invoke("vault:devices"),
      register: (options) => ipcRenderer.invoke("vault:devices-register", options ?? {}),
      fingerprint: () => ipcRenderer.invoke("vault:devices-fingerprint"),
      // Registered, removed (revoked) or never registered, and Re-add for a removed Mac: a new key after Touch ID.
      standing: () => ipcRenderer.invoke("vault:device-standing"),
      readd: () => ipcRenderer.invoke("vault:device-readd"),
    },
    // The shared vault's cross-device flow (docs/architecture/teams-vault.md, "Granting a teammate's
    // devices"). These are not the thread grants above: `grant` gives a card's thread access to a
    // local vault for an hour, while `deviceGrant` seals the vault key to a teammate's machine so it
    // can open the shared vault at all. Nothing here carries a value or a key.
    deviceGrant: (pendingId) => ipcRenderer.invoke("vault:device-grant", pendingId),
    deviceDecline: (pendingId) => ipcRenderer.invoke("vault:device-decline", pendingId),
    requestJoin: (vaultId) => ipcRenderer.invoke("vault:join-request", vaultId),
    // Send to…: the Macs a vault can go to (name, whose, fingerprint) and the send, one Touch ID in main.
    sendTargets: (orgId, vaultId) => ipcRenderer.invoke("vault:send-targets", orgId, vaultId ?? null),
    sendTo: (vaultId, orgId, deviceIds) => ipcRenderer.invoke("vault:send-to", vaultId, orgId, deviceIds),
    // Who has it: the computers holding a shared vault's key (name, whose, state). No key, ever.
    holders: (vaultId) => ipcRenderer.invoke("vault:holders", vaultId),
    // Your own Macs: iCloud Keychain or the email path's state, and the "Confirm this Mac" email.
    accountStatus: () => ipcRenderer.invoke("vault:account-status"),
    confirmMac: () => ipcRenderer.invoke("vault:confirm-mac"),
    join: (folder, details) => ipcRenderer.invoke("vault:join", folder, details),
    share: (folder, orgId, repo, label) => ipcRenderer.invoke("vault:share", folder, orgId, repo, label),
    // A team linked this repo: share this Mac's vault for it with the team (docs/architecture/teams-vault.md).
    shareRepo: (orgId, orgName, repo) => ipcRenderer.invoke("vault:share-repo", orgId, orgName, repo),
    // Push: this Mac's values a shared vault has none for go to the team, after one Touch ID naming them.
    pushLocal: (folder) => ipcRenderer.invoke("vault:push-local", folder),
    // A shared vault's rotate (docs/architecture/teams-vault.md, "Removal and rotation"): the new key
    // is made in main, because that is the only place a vault key exists. The board asks for it and
    // gets back the names to change at their providers — names, never a value.
    rotate: (org, userId) => ipcRenderer.invoke("vault:rotate", org, userId),
    // The shared vault's event log (docs/architecture/teams-vault.md, "What the 🔐 drawer shows"): who
    // did what, never a value. The tab reads the last hundred rows and watches for the ones that land.
    events: (id, query) => ipcRenderer.invoke("vault:events", id, query ?? {}),
    watchEvents: (id, scope) => ipcRenderer.invoke("vault:events-watch", id, scope),
    unwatchEvents: (id) => ipcRenderer.invoke("vault:events-unwatch", id),
    onEvents: (callback) => listen("vault:events-live", callback),
    // A shared vault's recovery key (docs/architecture/teams-vault.md, "Recovery key"): the 24 words
    // the user writes down. The vault key is unwrapped in main behind Touch ID, and the words are
    // shown once — nothing here keeps them. `show` hands the words to the renderer; `status` says
    // whether the vault has a recovery key yet.
    recovery: {
      show: (vaultId, passphrase) => ipcRenderer.invoke("vault:recovery-show", vaultId, passphrase ?? ""),
      status: (vaultId) => ipcRenderer.invoke("vault:recovery-status", vaultId),
    },
  },
  // Vercel (electron/vercel.cjs): the token stays in main; links are .vercel/project.json. Board window only.
  vercel: {
    status: (folders) => ipcRenderer.invoke("vercel:status", folders),
    setToken: (token) => ipcRenderer.invoke("vercel:set-token", token),
    forgetToken: () => ipcRenderer.invoke("vercel:forget-token"),
    // A token a project vault holds, by name: main asks Touch ID, reads it and keeps it; no value crosses (electron/provider-vault-token.cjs).
    vaultTokenCandidates: (folders) => ipcRenderer.invoke("vercel:vault-token-candidates", folders),
    useVaultToken: (pick) => ipcRenderer.invoke("vercel:use-vault-token", pick),
    projects: () => ipcRenderer.invoke("vercel:projects"),
    scopes: () => ipcRenderer.invoke("vercel:scopes"),
    link: (folder, projectId, orgId) => ipcRenderer.invoke("vercel:link", folder, projectId, orgId),
    create: (folder, options) => ipcRenderer.invoke("vercel:create", folder, options),
    unlink: (folder) => ipcRenderer.invoke("vercel:unlink", folder),
    // Vault → Vercel (electron/vercel-env.cjs): names only come back; a push asks Touch ID in main.
    envStatus: (folder) => ipcRenderer.invoke("vercel:env-status", folder),
    envPush: (folder, name, environment) => ipcRenderer.invoke("vercel:env-push", folder, name, environment),
    envPushAll: (folder, only) => ipcRenderer.invoke("vercel:env-push-all", folder, only),
    // The vault ⇄ Vercel drift from main's cached lists (electron/vercel-env-cache.cjs), and when one lands.
    envDrift: (folders) => ipcRenderer.invoke("vercel:env-drift", folders),
    onDrift: (callback) => listen("vercel:drift", callback),
    envPull: (folder) => ipcRenderer.invoke("vercel:env-pull", folder),
  },
  // Supabase (electron/supabase.cjs): the token stays in main; links are supabase/.temp/project-ref. Board window only.
  supabase: {
    status: (folders) => ipcRenderer.invoke("supabase:status", folders),
    setToken: (token) => ipcRenderer.invoke("supabase:set-token", token),
    forgetToken: () => ipcRenderer.invoke("supabase:forget-token"),
    // A token a project vault holds, by name: main asks Touch ID, reads it and keeps it; no value crosses (electron/provider-vault-token.cjs).
    vaultTokenCandidates: (folders) => ipcRenderer.invoke("supabase:vault-token-candidates", folders),
    useVaultToken: (pick) => ipcRenderer.invoke("supabase:use-vault-token", pick),
    projects: () => ipcRenderer.invoke("supabase:projects"),
    orgs: () => ipcRenderer.invoke("supabase:orgs"),
    create: (folder, opts) => ipcRenderer.invoke("supabase:create", folder, opts),
    link: (folder, ref) => ipcRenderer.invoke("supabase:link", folder, ref),
    unlink: (folder) => ipcRenderer.invoke("supabase:unlink", folder),
    restore: (ref) => ipcRenderer.invoke("supabase:restore", ref),
  },
  // BlastCP (electron/blastcp.cjs): the sign-in stays in main; links live in Weft's data folder. Board window only.
  blastcp: {
    status: (folders) => ipcRenderer.invoke("blastcp:status", folders),
    connect: () => ipcRenderer.invoke("blastcp:connect"),
    forget: () => ipcRenderer.invoke("blastcp:forget"),
    workspaces: () => ipcRenderer.invoke("blastcp:workspaces"),
    link: (folder, org, property, name) => ipcRenderer.invoke("blastcp:link", folder, org, property, name),
    createProperty: (folder, org, name) => ipcRenderer.invoke("blastcp:create-property", folder, org, name),
    unlink: (folder) => ipcRenderer.invoke("blastcp:unlink", folder),
  },
  // Cloudflare (electron/cloudflare.cjs): the token stays in main; links live in Weft's data folder. Board window only.
  cloudflare: {
    status: (folders) => ipcRenderer.invoke("cloudflare:status", folders),
    setToken: (token) => ipcRenderer.invoke("cloudflare:set-token", token),
    forgetToken: () => ipcRenderer.invoke("cloudflare:forget-token"),
    // A token a project vault holds, by name: main asks Touch ID, reads it and keeps it; no value crosses (electron/provider-vault-token.cjs).
    vaultTokenCandidates: (folders) => ipcRenderer.invoke("cloudflare:vault-token-candidates", folders),
    useVaultToken: (pick) => ipcRenderer.invoke("cloudflare:use-vault-token", pick),
    projects: () => ipcRenderer.invoke("cloudflare:projects"),
    link: (folder, kind, accountId, name) => ipcRenderer.invoke("cloudflare:link", folder, kind, accountId, name),
    unlink: (folder) => ipcRenderer.invoke("cloudflare:unlink", folder),
  },
  // Slack (electron/slack.cjs): the bot and app tokens stay in main; the board only asks what's there.
  // Board window only.
  slack: {
    status: () => ipcRenderer.invoke("slack:status"),
    setTokens: (bot, app) => ipcRenderer.invoke("slack:set-tokens", bot, app),
    forgetToken: () => ipcRenderer.invoke("slack:forget-token"),
    channels: () => ipcRenderer.invoke("slack:channels"),
    createChannel: (name) => ipcRenderer.invoke("slack:create-channel", name),
  },
  // Pairing a phone or browser (electron/pairing-ipc.cjs, docs/architecture/mobile-security.md): the pairing link
  // and the paired list come back; the code's secret check, the keys and Touch ID stay in main.
  pairing: {
    start: (orgId, opts) => ipcRenderer.invoke("pairing:start", orgId, opts),
    check: (id) => ipcRenderer.invoke("pairing:check", id),
    cancel: (id) => ipcRenderer.invoke("pairing:cancel", id),
    list: () => ipcRenderer.invoke("pairing:list"),
    revoke: (id) => ipcRenderer.invoke("pairing:revoke", id),
    settings: () => ipcRenderer.invoke("pairing:settings"),
    setSettings: (change) => ipcRenderer.invoke("pairing:set-settings", change),
  },
  // The desktop's signed approval (electron/desktop-signer.cjs): Touch ID, then main signs; the key stays in main.
  approval: {
    sign: (request) => ipcRenderer.invoke("approval:sign", request),
    // Signed widening on a remote host (electron/widen-sign.cjs): Touch ID in main's words, then main signs.
    widen: (request) => ipcRenderer.invoke("approval:widen", request),
    endorse: (request) => ipcRenderer.invoke("approval:endorse", request),
    endorseRefresh: () => ipcRenderer.invoke("approval:endorse-refresh"),
    endorseConfirm: (request) => ipcRenderer.invoke("approval:endorse-confirm", request),
  },
  // Your other Macs that may ask this one for its uncommitted work (electron/mac-pair.cjs): copy this Mac's code, paste
  // another's (Touch ID in main), list and forget them.
  macPair: {
    code: () => ipcRenderer.invoke("mac-pair:code"),
    trust: (code) => ipcRenderer.invoke("mac-pair:trust", code),
    list: () => ipcRenderer.invoke("mac-pair:list"),
    forget: (id) => ipcRenderer.invoke("mac-pair:forget", id),
  },
  // Adding a worker by pairing it (electron/host-pairing-ipc.cjs, docs/architecture/device-registry.md): the install
  // line comes back; the code's secret check and Touch ID stay in main.
  hostPairing: {
    start: (orgId) => ipcRenderer.invoke("host-pairing:start", orgId),
    check: (id) => ipcRenderer.invoke("host-pairing:check", id),
    cancel: (id) => ipcRenderer.invoke("host-pairing:cancel", id),
    // Re-pin: main forgets the worker's pinned keys after Touch ID (electron/worker-pins.cjs).
    forgetPin: (id, name) => ipcRenderer.invoke("worker-pins:forget", id, name),
    // Approve re-pair: main asks Touch ID and signs the swap with this Mac's key (electron/worker-repair.cjs).
    approveRepair: (id, code) => ipcRenderer.invoke("worker-repair:approve", id, code),
    // Seal… : main grants the worker the workspace key after Touch ID; drop after a revoke; status for the list
    // (electron/worker-key-grants.cjs).
    grantKey: (id) => ipcRenderer.invoke("worker-keys:grant", id),
    dropKeys: (id) => ipcRenderer.invoke("worker-keys:drop", id),
    keyStatus: () => ipcRenderer.invoke("worker-keys:status"),
  },
  // "Keep on this worker" (electron/worker-keep.cjs): names only come back; keeping asks Touch ID in main.
  workerKeep: {
    list: (worker) => ipcRenderer.invoke("worker-keep:list", worker),
    keep: (request) => ipcRenderer.invoke("worker-keep:keep", request),
    stop: (request) => ipcRenderer.invoke("worker-keep:stop", request),
    wipe: (worker) => ipcRenderer.invoke("worker-keep:wipe", worker),
  },
  // A worker's connectors (electron/connector-grants.cjs): on, settings, Allows and vouching for another Mac, each behind
  // Touch ID in main and signed by this Mac's approval key; the Mac keys of yours and whether each is trusted yet.
  connectors: {
    set: (workerId, workerName, connector, settings) => ipcRenderer.invoke("connectors:set", workerId, workerName, connector, settings),
    allow: (grantId, workerName, kind, subject, label) => ipcRenderer.invoke("connectors:allow", grantId, workerName, kind, subject, label),
    signers: () => ipcRenderer.invoke("connectors:signers"),
    trust: (key, name) => ipcRenderer.invoke("connectors:trust", key, name),
    forgetSigner: (id) => ipcRenderer.invoke("connectors:forget-signer", id),
  },
  // Goose (electron/goose-ipc.cjs): a provider key per provider, sealed in the Keychain. The board sends a key
  // once and never reads one back — the runner's Goose subprocess gets it in its env (electron/goose-env.cjs).
  goose: {
    listProviders: () => ipcRenderer.invoke("goose:list-providers"),
    setProviderKey: (payload) => ipcRenderer.invoke("goose:set-provider-key", payload),
    forgetProviderKey: (payload) => ipcRenderer.invoke("goose:forget-provider-key", payload),
  },
  onMenu: (callback) => listen("menu", callback),
  // The board's first cards are on screen; resolves to this launch's timing (electron/startup-timer.cjs).
  startupReady: () => ipcRenderer.invoke("startup:ready"),
  // Buttons on the startup screen when the server fails to start, and "relaunch" to restart Weft.
  splashAction: (action) => ipcRenderer.send("splash:action", action),
  // Hosted mini apps: the Share dialog's "Upload secrets" button calls this to ship the
  // manifest's author secrets and public values to weft.zip, after Touch ID in main.
  appSecrets: {
    push: (appId) => ipcRenderer.invoke("apps:push-secrets", String(appId ?? "")),
  },
  // The dev server supervisor (electron/server.cjs, electron/server-ipc.cjs). The bar that shows
  // when the budget trips (components/ServerErrorBar.tsx) calls retry/logTail/createFixCard and
  // listens to onStatus / onFatal — main pushes those when a child crashes or the budget trips.
  server: {
    retry: () => ipcRenderer.invoke("server:retry"),
    logTail: () => ipcRenderer.invoke("server:log-tail"),
    openLogs: () => ipcRenderer.invoke("server:open-logs"),
    createFixCard: () => ipcRenderer.invoke("weft:create-fix-card"),
    onStatus: (callback) => listen("server:status", callback),
    onFatal: (callback) => listen("server:fatal", callback),
  },
});
