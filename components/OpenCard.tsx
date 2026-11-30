"use client";

// The framed window over the board (New thread, or an open card) and the open card's four-column
// workspace inside it: thread | editor | pane | show, in order. The columns remember which are open
// and how wide each is (lib/use-workspace-layout.ts); closing the last open column is a no-op so the
// card always has at least its thread.
import type { ReactNode } from "react";
import type { ProjectWorker } from "@/lib/board-view";
import type { BrowserState } from "@/lib/client";
import type { Card, ThreadItem } from "@/lib/types";
import type { UseWorkspaceLayout } from "@/lib/use-workspace-layout";
import type { ColumnId } from "@/lib/workspace-layout";
import type { ThreadHandlerSet } from "@/lib/thread-handlers";
import type { planResets } from "@/lib/schedule";
import { NO_DRAG } from "@/lib/no-drag";
import { FilesSourceContext } from "@/lib/files-source";
import { PaneOpenContext } from "@/lib/pane-open";
import { ThreadTransportContext } from "@/lib/thread-transport";
import { AskProjectContext } from "@/lib/use-ask-folder";
import { useProjectHost } from "@/lib/use-project-host";
import { ReplyElsewhereContext, ReplyLookContext } from "@/lib/reply-elsewhere";
import { usePaneFull } from "@/lib/use-pane-full";
import { useBoardSlot } from "@/lib/use-board-slot";
import { ToolResultSourceContext } from "@/lib/use-tool-result";
import { useWorkerQueued } from "@/lib/worker-acts";
import { heldUpdateLine } from "@/lib/worker-notes";
import { guarded } from "./guarded";
import HideThread from "./HideThread";

const BrowserPane = guarded(() => import("./BrowserPane"), { what: "browser pane", className: "m-3 w-[360px] self-start" });
const PaneBottom = guarded(() => import("./PaneBottom"), { what: "pane reply box", className: "m-3" });
const RailPill = guarded(() => import("./RailPill"), { inline: true, what: "show rail pill" });
const PaneCardMarks = guarded(() => import("./PaneCardMarks"), { inline: true, what: "card marks" });
const ShowRail = guarded(() => import("./ShowRail"), { what: "show rail", className: "w-[72px] shrink-0" });
const ThreadPanel = guarded(() => import("./ThreadPanel"), { what: "thread", className: "m-3 w-[360px] self-start" });
// The four-column workspace that holds the thread + editor + pane + show when a card is open.
const CardWorkspace = guarded(() => import("./CardWorkspace"), { what: "card workspace", className: "flex-1 min-w-0" });
// The code/markdown editor column, in its own CrashGuard so a broken editor leaves the thread and the pane.
const EditorColumn = guarded(() => import("./EditorColumn"), { what: "editor column" });
// A worker card's pane: the page it opened, framed through this Mac's server, or its live screen.
const WorkerPane = guarded(() => import("./WorkerPane"), { what: "worker pane", className: "m-3 w-[360px] self-start" });
// A teammate's card's pane: its page, read-only (lib/team-host.ts).
const TeamPane = guarded(() => import("./TeamPane"), { what: "teammate's pane", className: "m-3 w-[360px] self-start" });
// Where a teammate's card's reply box would be: whose Mac runs it, and Continue here (lib/team-takeover.ts).
const TeamTakeoverBar = guarded(() => import("./TeamTakeoverBar"), { inline: true, what: "takeover bar" });
// On your own card, a teammate's ask for it (lib/handover.ts).
const HandoverAskBar = guarded(() => import("./HandoverAskBar"), { inline: true, what: "handover ask" });

// The backdrop and the window: framed while a card or New thread is open, else `contents` so the
// children (none) take no space. `bottom` stops the window above an open terminal drawer. The framed
// window is a dialog — it sits over the board with a backdrop and takes the focus — so it says so.
// `label` names it (the card's title on weft.zip); the desktop leaves it to the panel's own heading.
export function CardFrame({ framed, inBoard, bottom, onBackdrop, label, children }: { framed: boolean; inBoard?: boolean; bottom?: number; onBackdrop: () => void; label?: string; children: ReactNode }) {
  const { slot, frame } = useBoardSlot(framed && Boolean(inBoard));
  if (slot) {
    return (
      <div ref={frame} data-in-board aria-label={label} style={{ ...NO_DRAG, ...slot }} className="fixed z-40 flex overflow-hidden border-l border-line bg-panel">
        {children}
      </div>
    );
  }
  return (
    <>
      {framed && <div data-backdrop style={NO_DRAG} className="fixed inset-0 z-30 bg-black/40" onClick={onBackdrop} aria-hidden="true" />}
      <div
        role={framed ? "dialog" : undefined}
        aria-modal={framed ? true : undefined}
        aria-label={framed ? label : undefined}
        style={framed ? { ...NO_DRAG, bottom } : undefined}
        className={framed ? "fixed inset-4 z-40 flex overflow-hidden rounded-xl border border-line-strong bg-panel shadow-2xl" : "contents"}
      >
        {children}
      </div>
    </>
  );
}

export interface OpenCardProps {
  card: Card;
  // Send, answer, release, delete, rename, mode, New chat and close (lib/thread-handlers.ts).
  handlers: ThreadHandlerSet;
  items: ThreadItem[];
  streaming: string;
  resets: ReturnType<typeof planResets>;
  editTitle: boolean;
  workspace: UseWorkspaceLayout;
  browser: { desktop: boolean; state: BrowserState; width: number; onWidth: (width: number) => void; obscured: boolean };
  onStar: () => void;
  onTags: () => void;
  // Share… links a card this Mac syncs, so a worker's card has none.
  onShare?: () => void;
  onArchive: () => void;
  // The first-message-error banner's "Pick a backup model" jumps to Settings → Models.
  onOpenSettings: () => void;
  // The worker the card runs on, when it isn't this Mac (docs/architecture/project-hosts.md).
  worker?: ProjectWorker;
}

// A worker that's offline still takes what you send: it waits in the queue (lib/worker-board.ts). The same line says how
// many of this card's changes wait for the worker to take them (lib/worker-acts.ts): drawn already, and run in order.
// What waits for the worker: this card's changes it hasn't taken, or, offline, whatever you send.
function waitsLine(name: string, queued: number, offline: boolean): string {
  if (queued) return `${queued === 1 ? "1 change waits" : `${queued} changes wait`} for ${name} to take ${queued === 1 ? "it" : "them, in order"}.`;
  return offline ? "What you send here waits until it's back." : "";
}

// Its standing note goes under it too: a worker holding an update or a restart for a card holds what you send to every
// card on it ("after restart"), so the card it waits on is named here rather than your message vanishing.
function WorkerNote({ worker, cardId }: { worker?: ProjectWorker; cardId: string }) {
  const queued = useWorkerQueued(cardId);
  const note = heldUpdateLine(worker?.note);
  if (worker?.status !== "offline" && !queued && !note) return null;
  const name = worker?.name ?? "Your worker";
  const offline = worker?.status === "offline";
  const waits = waitsLine(name, queued, offline);
  return (
    <div className="shrink-0 border-t border-line px-4 py-2 text-[12.5px] text-faint">
      {(offline || waits) && <p>{offline ? `${name} is offline. ` : ""}{waits}</p>}
      {note && <p className="text-warn">{name}: {note}</p>}
    </div>
  );
}

// Under the thread: a teammate's card's Take over bar, a teammate's ask for one of yours, or a worker's queue.
function CardFooter({ card, worker, cloud }: { card: Card; worker?: ProjectWorker; cloud: boolean }) {
  if (card.team) return <TeamTakeoverBar card={{ ...card, team: card.team }} />;
  if (card.handoverAsk) return <HandoverAskBar card={{ ...card, handoverAsk: card.handoverAsk }} />;
  return cloud ? <WorkerNote worker={worker} cardId={card.id} /> : null;
}

// Where the editor would be, for a card whose files are on another machine: said once, not a silent empty column.
function NotOnHost({ onClose }: { onClose: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 border-l border-line px-6 text-center text-[12.5px] text-faint">
      <p>The editor can&apos;t open this card&apos;s files: its host doesn&apos;t serve them yet.</p>
      <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-muted hover:bg-sunken hover:text-ink">Close the editor</button>
    </div>
  );
}

// The open card in its host's context (lib/use-project-host.ts): the thread reads and acts through the host's transport,
// so the same columns serve a card on this Mac and one on a worker. The editor reads and saves through the host's files
// (lib/files-source.ts: this Mac's card routes, or a worker's file verbs). What only this Mac has (its pane, its page
// pictures) comes from the host or says it isn't there.
export default function OpenCard(props: OpenCardProps) {
  const { card, items, browser, workspace, onShare, onStar, onArchive } = props;
  const { host, items: shown, page } = useProjectHost(card, { items, pageUrl: browser.state.url });
  const closeEditor = () => workspace.setOpen("editor", false);
  const closePane = () => workspace.setOpen("pane", false);
  // Share… links the card's cloud rows: a synced card's on this Mac, the rows a worker published for its own.
  const share = host.can("share") ? onShare : undefined;
  const marks = <PaneCardMarks card={card} onShare={share} onStar={onStar} onArchive={onArchive} />;
  const show = <ShowRail card={card} hidden={false} items={shown} pageUrl={page.url} shots={page.shots} onReopen={page.open} />;
  // Simple mode's full-page pane (lib/use-pane-full.ts): the rail folds into a pill, the thread hides behind the live
  // line, and the reply strip runs under the whole card.
  const { full, rail, thread, hidden } = usePaneFull(host.can("pane"), workspace.layout.open.pane);
  return (
    <ToolResultSourceContext.Provider value={host.tools}>
      <FilesSourceContext.Provider value={host.files}>
        <ThreadTransportContext.Provider value={host.thread}>
          {/* A worker card's review tour puts its pages in this pane column, not this Mac's native pane (lib/pane-open.ts). */}
          <PaneOpenContext.Provider value={page.open}>
            {/* A worker card's ask_add input fills this Mac's checkout of its repo (lib/use-ask-folder.ts). */}
            <AskProjectContext.Provider value={card.cwd}>
              {/* One reply box: under the page while the thread is hidden, else the thread column's own, in the phone's look. */}
              <ReplyLookContext.Provider value={full ? "phone" : undefined}>
              <UnderCard bottom={full && !thread ? <PaneBottom card={card} items={shown} onSend={props.handlers.onSend} onAnswer={props.handlers.onAnswer} /> : null}>
              <Workspace
                {...props}
                onShare={share}
                files={host.can("files")}
                footer={<CardFooter card={card} worker={props.worker} cloud={host.kind === "cloud"} />}
                editor={host.can("files") ? <EditorColumn cardId={card.id} cwd={card.cwd} onClose={closeEditor} /> : <NotOnHost onClose={closeEditor} />}
                pane={
                  host.can("pane") ? (
                    <BrowserPane
                      desktop={browser.desktop}
                      state={browser.state}
                      obscured={browser.obscured || workspace.dragging}
                      width={browser.width}
                      onWidth={browser.onWidth}
                      // The pane's X closes the pane column, not the card; the card is closed from
                      // the thread column's X or the framed window's backdrop / Escape.
                      onClose={closePane}
                      expanded
                      actions={marks}
                      rail={rail ? <div className="flex w-[72px] shrink-0">{show}</div> : undefined}
                      pill={full ? <>{thread && <HideThread />}<RailPill card={card} items={shown} /></> : undefined}
                    />
                  ) : card.team ? (
                    <TeamPane card={{ ...card, team: card.team }} url={page.url} browser={{ ...browser, obscured: browser.obscured || workspace.dragging }} onClose={closePane} />
                  ) : (
                    <WorkerPane card={card} worker={props.worker} url={page.url} browser={{ ...browser, obscured: browser.obscured || workspace.dragging }} marks={marks} onClose={closePane} />
                  )
                }
                show={show}
                hidden={hidden}
              />
              </UnderCard>
              </ReplyLookContext.Provider>
            </AskProjectContext.Provider>
          </PaneOpenContext.Provider>
        </ThreadTransportContext.Provider>
      </FilesSourceContext.Provider>
    </ToolResultSourceContext.Provider>
  );
}

// The card's columns, and simple mode's reply strip under all of them at full width when there is one: the columns
// then leave their own reply box and ask out (lib/reply-elsewhere.ts), and the strip keeps them.
function UnderCard({ bottom, children }: { bottom: ReactNode; children: ReactNode }) {
  if (!bottom) return children;
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <ReplyElsewhereContext.Provider value>
        <div className="flex min-h-0 flex-1">{children}</div>
      </ReplyElsewhereContext.Provider>
      {bottom}
    </div>
  );
}

type WorkspaceProps = OpenCardProps & { files: boolean; footer: ReactNode; editor: ReactNode; pane: ReactNode; show: ReactNode; hidden?: readonly ColumnId[] };

function Workspace({ card, handlers, items, streaming, resets, editTitle, workspace, onStar, onTags, onShare, onArchive, onOpenSettings, files, footer, editor, pane, show, hidden }: WorkspaceProps) {
  return (
    <CardWorkspace
      layout={workspace.layout}
      fill={workspace.fill}
      dragging={workspace.dragging}
      setDragging={workspace.setDragging}
      toggle={workspace.toggle}
      dragDivider={workspace.dragDivider}
      fitToContainer={workspace.fitToContainer}
      hidden={hidden}
      columns={{
        thread: (
          <ThreadPanel
            key={card.id}
            guardName={card.title}
            card={card}
            onStar={onStar}
            onTags={onTags}
            onShare={onShare}
            marksInPane={workspace.layout.open.pane}
            resets={resets}
            items={items}
            streaming={streaming}
            {...handlers}
            // A teammate's card (lib/team-host.ts): no reply box and no answers; it runs on their Mac.
            readOnly={Boolean(card.team)}
            onArchive={onArchive}
            onOpenSettings={onOpenSettings}
            editorOpen={files && workspace.layout.open.editor}
            onEditor={files ? () => workspace.toggle("editor") : undefined}
            editTitle={editTitle}
            footer={footer}
            className="flex h-full min-h-0 w-full flex-col bg-panel"
          />
        ),
        editor,
        pane,
        show,
      }}
    />
  );
}
