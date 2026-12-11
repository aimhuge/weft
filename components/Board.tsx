"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { copilotLaneOpen, copilotLanePeek, showBacklog, subscribeBoardPrefs } from "@/lib/board-prefs";
import { laneStateFromPrefs, type LaneState } from "@/lib/copilot-lane";
import { COLUMNS, type Card, type Column, type Project } from "@/lib/types";
import { useShortcutHint } from "@/lib/hotkeys";
import { preloadChimes } from "@/lib/chimes";
import { useWorkspaceLayout } from "@/lib/use-workspace-layout";
import { onOpenFile } from "@/lib/open-file";
import { hitPlanLimit, latestLimits } from "@/lib/board-view";
import { useProjectTwins } from "@/lib/use-project-twins";
import { useBoardLive } from "@/lib/board-live";
import { useProjectRoots } from "@/lib/use-project-roots";
import { useBoardDialogs } from "@/lib/use-board-dialogs";
import { useOpenCard } from "@/lib/use-open-card";
import { useAwayOpen } from "@/lib/use-away-open";
import { useNewThreadPane } from "@/lib/use-new-thread-pane";
import { useOwnerFilterUrl } from "@/lib/use-owner-filter-url";
import { filterState, footerFor, framedCard, headerCounts, menuProject, openCardMarks, openCardOf, workFolder } from "@/lib/board-derive";
import { useRestart } from "@/lib/use-restart";
import { useDesktopBridge } from "@/lib/use-desktop-bridge";
import { useStartupCheck } from "@/lib/use-startup-check";
import { useSimpleSwitch } from "@/lib/simple-switch";
import { useNow } from "@/lib/use-now";
import { useToast } from "@/lib/use-toast";
import { useCloudSync } from "@/lib/use-cloud-sync";
import { useCopilotCard } from "@/lib/use-copilot-card";
import { useBoardCardActions } from "@/lib/use-board-card-actions";
import { useBoardView } from "@/lib/use-board-view";
import { useViewMode } from "@/lib/use-view-mode";
import { useSurfaceMode } from "@/lib/use-board-sidebar";
import { useBoardArchive } from "@/lib/use-board-archive";
import { useBoardActions } from "@/lib/use-board-actions";
import { useBoardToggles } from "@/lib/use-board-toggles";
import { removeCard } from "@/lib/use-delete-dialog";
import { resumeActions } from "@/lib/resume-actions";
import { useEscape } from "@/lib/use-escape";
import { useEscapeTogglesView } from "@/lib/use-escape-view";
import { useViewHint } from "@/lib/use-view-hint";
import { guarded } from "./guarded";
import { useBoardCommands } from "./use-board-commands";
import { railPinned, toggleTag, type RailFilter, type RailPanel } from "@/lib/rail-view";
import { TagColors } from "./TagPill";
import { useTagCatalog } from "./use-tag-catalog";
import { useBoardMenus } from "./use-board-menus";
import { projectMenuHandler } from "./project-menu-handler";
import { useSwitchAll } from "./switch-all-button";
import { folderName } from "./ProjectBar";
import { CLOSED_BROWSER, showPage } from "@/lib/board-helpers";
import { openWorkerThread, useBoardWorkers } from "@/lib/use-worker-board";
import { localPath } from "@/lib/worker-project";
import { projectFolders } from "@/lib/board-folders";
import { useTerminalDrawer } from "@/lib/use-terminal-drawer";
import { useWorkerNotices } from "@/lib/card-notice";
import { useThreadHandlers } from "@/lib/thread-handlers";
import { useBoardCards } from "@/lib/use-board-cards";
import BoardHeader from "./BoardHeader";
import { CardSkeleton } from "./BoardColumn";
import BoardSurface from "./BoardSurface";
import BoardOverlays from "./BoardOverlays";
import BoardRail from "./BoardRail";
import BoardBottom from "./BoardBottom";
import BoardBeside from "./BoardBeside";
import BoardProjectBar from "./BoardProjectBar";

// Each loads in its own CrashGuard (components/guarded.tsx), so a piece a thread left half-written, even one that
// fails as its module loads, breaks only its own spot on the board.
const AccountButton = guarded(() => import("./AccountButton"), { inline: true, what: "account button" });
const CopilotButton = guarded(() => import("./CopilotButton"), { inline: true, what: "copilot button" });
const CopilotLane = guarded(() => import("./CopilotLane"), { what: "copilot", className: "fixed bottom-4 right-4 z-[96]" });
const EmptyBoardStart = guarded(() => import("./EmptyBoardStart"), { what: "start panel", inline: true });
const RestartChip = guarded(() => import("./RestartChip"), { inline: true, what: "restart chip" });
const CardView = guarded(() => import("./CardView"), { what: "card", placeholder: <CardSkeleton /> });
const HeaderBadges = guarded(() => import("./HeaderBadges"), { inline: true, what: "header badges" });

export default function Board() {
  const [cards, setCards] = useState<Card[]>([]);
  // Your workers' projects and cards, from the cloud rows. `cards` stays this Mac's own, so nothing that acts on a
  // local card can reach one; only what's drawn reads boardCards (docs/architecture/weft-worker.md).
  const { workers, boardCards } = useBoardWorkers(cards);
  const [home, setHome] = useState("");
  const [loaded, setLoaded] = useState(false);
  const { toast, setToast, notify } = useToast();
  // Restart when idle (lib/restart-when-idle.ts): the header chip and the palette command.
  const restartView = useRestart();
  // The folder "New Thread in This Folder" asked for; otherwise the dialog picks.
  const [newCwd, setNewCwd] = useState<string | undefined>();
  // The left rail's open drawer (🏷 tags, 🔐 and the tools under it).
  const [libraryOpen, setLibraryOpen] = useState<RailPanel | null>(null);
  // ★ and 🏷 on the rail narrow the board to starred cards, a tag, or both.
  const [railFilter, setRailFilter] = useState<RailFilter>({});
  useOwnerFilterUrl(railFilter, setRailFilter);
  const [dragOver, setDragOver] = useState<Column | null>(null);
  const [webBrowserOpen, setWebBrowserOpen] = useState(false);
  // The four-column workspace for an open card: open/close state, widths, and the divider drag.
  // Declared before the hooks below that need it (lib/workspace-layout.ts has the rest).
  const workspace = useWorkspaceLayout();
  // Which card is open, its thread and streaming text, the last one opened, Rename…, unseen moves (lib/use-open-card.ts).
  const {
    selectedId, setSelectedId, lastOpenId, thread, setThread, streaming, setStreaming,
    renameId, setRenameId, unseen, setUnseen, selectedRef, loadThread, select,
  } = useOpenCard({ setWebBrowserOpen, openPane: () => workspace.setOpen("pane", true) });
  const [browserWidth, setBrowserWidth] = useState(560);
  const { copilot, update: updateCopilot, load: loadCopilot } = useCopilotCard();
  const copilotNeedsYou = copilot?.column === "needs_you";
  const [projects, setProjects] = useState<Project[]>([]);
  // Worktree folder -> its main repo, from the server; the bar shows each worktree's cards under that repo.
  const { setRoots, resolvedFolders, rootOf, resolveFolders } = useProjectRoots();
  const [showArchived, setShowArchived] = useState(false);
  // New thread, Settings, Share board, Help, the palette, a sign-in and the project menu (lib/use-board-dialogs.ts).
  const {
    showNew, setShowNew, setMenuOpen, showSettings, setShowSettings, sharingBoard, setSharingBoard,
    showHelp, setShowHelp, showPalette, setShowPalette, paletteQuery, setPaletteQuery, login, setLogin, overlay, boardKeys,
  } = useBoardDialogs();
  // Columns showing all their cards, for the project and filter they were expanded under.
  const [expanded, setExpanded] = useState<{ view: string; columns: Column[] }>({ view: "", columns: [] });
  // Each card's last known column, to notice when one moves.
  const columns = useRef(new Map<string, Column>());
  // Each card's last known error, to chime when a new one appears.
  const errors = useRef(new Map<string, string | undefined>());
  const now = useNow();
  const { desktop, mac, browser } = useDesktopBridge(CLOSED_BROWSER, selectedId, boardCards);
  // Cloud sync to weft.zip: the projects opted in and how the last flush went. The project's
  // right-click menu reads both (Sync / Don't Sync, Sync Status), and the avatar menu shares
  // this one instance instead of polling twice.
  const sync = useCloudSync();
  useStartupCheck(loaded, setToast);
  useSimpleSwitch(loaded, setToast);
  // The New thread dialog's splash page in the pane (lib/use-new-thread-pane.ts).
  const paneHeld = useNewThreadPane(showNew, selectedRef, browser.visible);

  // Decode the chime files now, so the first card that moves isn't late to sound.
  useEffect(() => preloadChimes(), []);


  // Computed early so the hooks below (actions, toggles, archive) can take it as a dep.
  const laneOpen = useSyncExternalStore(subscribeBoardPrefs, copilotLaneOpen, () => false);
  const lanePeek = useSyncExternalStore(subscribeBoardPrefs, copilotLanePeek, () => false);
  const laneState: LaneState = laneStateFromPrefs(laneOpen, lanePeek);
  // The copilot opens in the same window as any card, though it lives apart from `cards`.
  const selected = openCardOf(cards, copilot, selectedId);
  // The most recent card's folder, for places that need a cwd when no card is open.
  const latest = latestLimits(cards);
  const latestCwd = latest?.cwd;

  // Drag/drop, tag, and the "skip my own move's chime" ref (used by useBoardEvents below).
  const { ownMoves, move, drop, reorder, tagCard } = useBoardCardActions({ cards, remote: workers.cards, setCards, setDragOver, notify });
  // Project filter and sort, persisted to a cookie; the card filter clears when the project changes.
  const { project: selectedProject, sort, query, setQuery, chooseProject, chooseSort, loadFromPrefs, reviewFilter, toggleReviewFilter } = useBoardView({ select, setWebBrowserOpen });
  // One chip per project: a worker's checkout folds into its local twin (lib/use-project-twins.ts).
  const { projectOf, project, summaries: projectSummaries, byColumn, archivedCount, owners } = useProjectTwins({
    selected: selectedProject, projects, cards: boardCards, workerProjects: workers.projects, rootOf, railFilter,
    view: { query, sort, showArchived, reviewFilter },
  });

  // The board's layout: cards in columns or in one list (lib/use-view-mode.ts).
  const { mode: viewMode, choose: chooseView } = useViewMode();
  // Simple mode's three piles draw the board as a sidebar list instead (components/BoardSidebar.tsx).
  const surfaceMode = useSurfaceMode(viewMode);
  // Archive, unarchive, focus the next card, and the last batch (for Z / Undo).
  const { archiveTarget, archiveCards, toggleArchive, unarchive, lastArchived } = useBoardArchive({
    cards: boardCards,
    selected,
    selectedIdRef: selectedRef,
    select,
    setToast,
    notify,
  });
  // Open, create, and the header badges' "start a card" callbacks.
  const { openCard, openNew, create, improveQuality, reviewAll } = useBoardActions({
    selected,
    select,
    setShowNew,
    setNewCwd,
    project,
    latestCwd,
    notify,
    onSentToWorker: (worker) => setToast(`Sent to ${worker}.`),
  });
  // Browser and copilot-lane state; the terminal drawer's is useTerminalDrawer, below.
  const { toggleBrowser, toggleCopilot, setCopilotState } = useBoardToggles({
    selectedRef,
    browserVisible: browser.visible,
    setWebBrowserOpen,
    laneState,
    select,
  });

  const browserOpen = desktop ? browser.visible : webBrowserOpen;
  // Opens a card that needs you while you're away, and stacks the ones behind it (lib/away-open.ts).
  const awayMove = useAwayOpen({ select, selectedId, selectedRef, busy: showNew || (browserOpen && !selectedId), columns });
  // Live updates (lib/board-live.ts). The first open (and every reconnect) reloads everything, so nothing is missed.
  useBoardLive({
    columns, errors, ownMoves, selectedRef, resolvedFolders,
    select, setSelectedId, setCards, setUnseen, setThread, setStreaming, setProjects, setLogin, setToast, setHome, setRoots, setLoaded,
    updateCopilot, loadCopilot, resolveFolders, restart: restartView, loadFromPrefs, loadThread, notify, awayMove,
  });
  // A worker's card that moves chimes and announces as this Mac's do (lib/card-notice.ts).
  useWorkerNotices(workers.cards, { ownMoves, selectedRef, select, setUnseen, awayMove });

  // Picking another project or changing the filter collapses the columns again (lib/board-derive.ts).
  const { filtering, view } = filterState(project, query, railFilter);
  const expandedColumns = expanded.view === view ? expanded.columns : [];

  // The Done cards on screen that Shift+E and "Archive all" file away.
  const doneToArchive = (byColumn.get("done") ?? []).filter((c) => !c.archived && c.column === "done");
  const { resume, all: resumeAll } = resumeActions(byColumn.get("review") ?? [], notify);
  // Backlog hides unless Settings turns it on, but never hides cards waiting in it.
  const backlogOn = useSyncExternalStore(subscribeBoardPrefs, showBacklog, () => false);
  const visibleColumns = COLUMNS.filter(
    (c) => c.id !== "backlog" || backlogOn || boardCards.some((card) => card.column === "backlog" && !card.archived),
  );

  const localProject = localPath(project);

  // The 🔐 drawer's vaults: every project's on the board, so you can add secrets to any of them and copy
  // between them; its filter starts on the selected project.
  const railFolders = useMemo(() => {
    const paths = projects.map((p) => p.path);
    return localProject && !paths.includes(localProject) ? [localProject, ...paths] : paths;
  }, [localProject, projects]);

  // An open card, or the New thread form, fills a framed window with the browser pane beside it.
  const workerThread = openWorkerThread(workers, selectedId, { select, notify });
  const shown = framedCard(selected, workerThread);
  const framed = Boolean(shown) || showNew;
  const footer = footerFor(selected);
  // Each folder has its own shell; with All projects showing, the latest card's folder. The badges read a worker's too.
  const { folder, reads, terminalCwd } = projectFolders(workFolder(selected, project, latest), home);
  const terminal = useTerminalDrawer({ cwd: terminalCwd, openWorker: workerThread?.worker, project, projects: workers.projects, cardOpen: Boolean(selectedId) });
  const counts = headerCounts(boardCards);
  // "Switch all" only shows once a thread hit its plan limit.
  const limitHit = hitPlanLimit(boardCards, now);

  // Shortcuts that act on the board stand down while a dialog or the project menu is up.

  // Shortcuts, the command palette and the app menu (components/use-board-commands.ts).
  const { openPalette, paletteItems, findPrompts } = useBoardCommands({
    cards: boardCards, selected, selectedId, lastOpenId, projectSummaries, project, sort, home, columns: visibleColumns, query, boardKeys,
    dialogs: { showNew, showSettings, showHelp, showPalette, login },
    doneToArchive, lastArchived, archivedCount, showArchived, rootOf, projectOf, restart: restartView.restart,
    openNew: () => openNew(), openCard, select, toggleCopilot, toggleBrowser, toggleTerminal: terminal.toggle, toggleColumn: workspace.toggle,
    setShowPalette, setPaletteQuery, setShowHelp, setShowSettings, setSharingBoard, setLibraryOpen, setShowArchived,
    archiveTarget, archiveCards, unarchive, toggleArchive, chooseSort, chooseProject, move, notify, toast: setToast,
  });
  const hint = useShortcutHint();

  // Escape closes the newest open layer. The board's own panels sit under any dialog or menu, even one
  // opened before them. The thread closes even mid-reply: ReplyBox keeps the draft for next time. A card
  // and its browser are one window, so they close together.
  useEscape(Boolean(selectedId), () => select(null), { panel: true });
  useEscape(browserOpen && !selectedId && !showNew, toggleBrowser, { panel: true });
  // Registered last, so an open rail drawer closes before the browser does.
  useEscape(Boolean(libraryOpen) && !selectedId && !showNew && !railPinned(), () => setLibraryOpen(null), { panel: true });
  // With nothing left to close, Escape steps Simple → Board → List (lib/view-stops.ts). The flip pops a little pane
  // saying where it took you, so the switch isn't silent.
  const { hint: viewHint, show: showViewHint, clear: clearViewHint } = useViewHint();
  const boardLayers = { thread: Boolean(selectedId), newThread: showNew, browser: browserOpen, drawer: Boolean(libraryOpen) };
  useEscapeTogglesView(boardLayers, {
    onFlip: showViewHint,
    hintUp: Boolean(viewHint),
    onDismiss: clearViewHint,
  });

  const tagCatalog = useTagCatalog(cards, notify);
  // Open the editor column automatically when something asks for a file in this card's folder.
  // The editor itself drains the waiting requests in onOpenFile (lib/open-file.ts); here we just
  // flip the column open so the user sees the tab. `setOpenEditor` is captured to keep the
  // effect from depending on the whole `workspace` object (which re-creates each render).
  const setOpenEditor = workspace.setOpen;
  useEffect(() => {
    if (!selectedId) return;
    return onOpenFile(selectedId, () => setOpenEditor("editor", true));
  }, [selectedId, setOpenEditor]);
  const { onCardMenu, onColumnMenu, toggleStar, tagging, editTags, saveTags, closeTags, sharing, closeShare, shareCard, deleteDialog } = useBoardMenus({
    doneShown: byColumn.get("done") ?? [],
    archivedCount,
    showArchived,
    openCard,
    renameCard: (card) => {
      openCard(card);
      setRenameId(card.id);
    },
    move,
    toggleArchive,
    archive: archiveCards,
    remove: (card) => removeCard(card, (c) => selectedRef.current === c.id, select, notify),
    openNew,
    toggleArchived: () => setShowArchived((v) => !v),
    toast: setToast,
    notify,
  });
  const onProjectMenu = projectMenuHandler({
    projects: projectSummaries, cards: boardCards, projectOf, workerProjects: workers.projects, openNew, chooseProject, openDrawer: setLibraryOpen, archive: archiveCards, toast: setToast, notify,
    syncFolders: sync.folders, syncStatus: sync.status, readSync: sync.read, shareBoard: () => setSharingBoard(true),
  });
  const onTag = (tag: string) => setRailFilter((f) => toggleTag(f, tag));
  const cardCtx = { openCard, resume, move, onCardMenu, toggleStar, toggleArchive, onTag, notify };
  // How the board draws a card, as a card and as a row of the list view (lib/use-board-cards.ts).
  const { renderCard, renderRow } = useBoardCards({
    cards: boardCards,
    now,
    selectedId,
    lastOpenId,
    unseen,
    restartRequestedBy: restartView.restart?.requestedBy?.id ?? null,
    ctx: cardCtx,
    CardView,
  });
  const threadProps = useThreadHandlers(selected, { select, notify });

  // "Switch all to <other CLI>" on the Running and Needs you columns. Idle cards flip right
  // away; busy ones come back in `pending` and the modal polls for them.
  const { switchColumn: switchAll, dialog: switchAllDialog } = useSwitchAll({
    byColumn,
    setToast: (msg) => setToast(msg),
    notify,
  });

  return (
    <TagColors.Provider value={tagCatalog.colors}>
    <div className="flex h-screen flex-col">
      <BoardHeader
        mac={mac}
        counts={counts}
        hint={hint}
        panes={{ browserOpen, terminalOpen: terminal.open, onToggleBrowser: toggleBrowser, onToggleTerminal: terminal.toggle }}
        onShareBoard={() => setSharingBoard(true)}
        onOpenSettings={() => setShowSettings(true)}
        onOpenNew={() => openNew()}
        slots={{
          restart: <RestartChip restart={restartView.restart} notify={notify} />,
          badges: <HeaderBadges cwd={reads} cards={boardCards} start={improveQuality} notify={notify} toast={setToast} />,
          copilot: <CopilotButton open={laneOpen} needsYou={copilotNeedsYou} title={hint("copilot", "Copilot")} onClick={toggleCopilot} />,
          account: <AccountButton onOpenSettings={() => setShowSettings(true)} onShareBoard={() => setSharingBoard(true)} project={menuProject(folder, rootOf)} sync={sync} teamError={workers.teamError} />,
        }}
      />

      <BoardProjectBar
        projects={projectSummaries}
        total={boardCards.length}
        project={project}
        onProject={chooseProject}
        railFilter={railFilter}
        onRailFilter={setRailFilter}
        owners={owners}
        query={query}
        onQuery={setQuery}
        byColumn={byColumn}
        onOpenCard={openCard}
        onSearchAll={openPalette}
        sort={sort}
        onSort={chooseSort}
        view={viewMode}
        onView={chooseView}
        viewHint={viewHint}
        onDismissViewHint={clearViewHint}
        home={home}
        onMenuOpenChange={setMenuOpen}
        onProjectMenu={onProjectMenu}
        onNotice={setToast}
      />

      <div className="flex min-h-0 flex-1">
        <BoardRail
          open={libraryOpen}
          onOpen={setLibraryOpen}
          ctx={{ project, folders: railFolders, cards, onOpenUrl: showPage, onOpenCard: openCard, onStartCard: improveQuality, notify, toast: setToast }}
          filter={railFilter}
          onFilter={setRailFilter}
          onStarCard={toggleStar}
          onTagCard={tagCard}
          catalog={tagCatalog}
          onClosePane={toggleBrowser}
          paneUrl={desktop ? browser.url : undefined}
        />
        <BoardBeside
          mode={surfaceMode}
          framed={framed}
          sidebar={{ columns: visibleColumns, byColumn, loaded, now, selectedId, onOpen: openCard, onMenu: onCardMenu }}
          pane={{ open: browserOpen, held: paneHeld, desktop, state: browser, width: browserWidth, onWidth: setBrowserWidth, obscured: overlay, onClose: toggleBrowser, items: thread }}
        />
        <BoardSurface
          mode={surfaceMode}
          columns={visibleColumns}
          byColumn={byColumn}
          allCards={boardCards}
          expanded={expandedColumns}
          onExpand={(id) => setExpanded({ view, columns: [...expandedColumns, id] })}
          renderCard={renderCard}
          renderRow={renderRow}
          loaded={loaded}
          filtering={filtering}
          laneState={laneState}
          drag={{ over: dragOver, setOver: setDragOver, onDrop: drop, onReorder: reorder }}
          onColumnMenu={(id, e) => void onColumnMenu(id, e)}
          archive={{
            count: archivedCount,
            shown: showArchived,
            onToggleShown: () => setShowArchived((v) => !v),
            done: doneToArchive,
            tip: hint("archive-done", `Archive all ${doneToArchive.length}`),
            cards: archiveCards,
            restore: unarchive,
          }}
          review={{ resumeAll, onReviewAll: reviewAll, filter: reviewFilter, toggleFilter: toggleReviewFilter }}
          onSwitchAll={limitHit ? switchAll : undefined}
          onNew={() => openNew()}
          toast={setToast}
          notify={notify}
        />
        <EmptyBoardStart cards={cards} loaded={loaded} filtering={filtering} />
      </div>

      <BoardBottom
        footer={footer}
        onHelp={() => setShowHelp(true)}
        terminal={{ open: terminal.open, cwd: terminalCwd, height: terminal.height, onHeight: terminal.setHeight, onClose: terminal.toggle, away: terminal.away, host: terminal.host }}
      />

      <BoardOverlays
        frame={{
          showNew, framed, selected, workerThread, cards, home, newCwd, project, restart: restartView.restart, onCreate: create,
          onCloseNew: () => setShowNew(false), items: thread, handlers: threadProps, streaming, renameId,
          workspace, desktop, browser, obscured: overlay, browserWidth, onBrowserWidth: setBrowserWidth,
          ...openCardMarks(shown, { star: toggleStar, tags: editTags, share: shareCard, archive: toggleArchive }),
          onOpenSettings: () => setShowSettings(true),
          bottom: terminal.open ? terminal.height + 16 : undefined,
          onBackdrop: () => (showNew ? setShowNew(false) : select(null)),
        }}
        dialogs={{
          settings: showSettings, onCloseSettings: () => setShowSettings(false),
          help: showHelp, onCloseHelp: () => setShowHelp(false),
          tagging, tagOptions: tagCatalog.tags.map((t) => ({ tag: t.name, count: t.count })),
          onTagsChange: saveTags, onCloseTags: closeTags,
          sharing, onCloseShare: closeShare,
          sharingBoard, onCloseShareBoard: () => setSharingBoard(false),
          palette: showPalette, paletteQuery, paletteItems, findPrompts,
          paletteProject: localProject ? { path: localProject, name: folderName(localProject) } : null,
          onClosePalette: () => setShowPalette(false),
          login, onCloseLogin: () => setLogin(null),
          switchAllDialog, deleteDialog, newOpen: showNew, onDropCard: openCard, onDropNew: () => openNew(),
          toast, onDismissToast: () => setToast(null),
        }}
      />

      {/* The copilot floats bottom-right over the board and every dialog (lib/copilot-float.ts). */}
      <CopilotLane
        state={laneState}
        project={localProject}
        onHide={() => setCopilotState("hidden")}
        onPeek={() => setCopilotState("peek")}
        onOpen={() => setCopilotState("open")}
        toggleTip={hint("copilot", "Copilot")}
      />
    </div>
    </TagColors.Provider>
  );
}

