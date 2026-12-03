"use client";

// What sits under a thread's messages in ThreadView: a pending permission request (when it isn't a question, which
// the reply box asks) and the reply box, or just the status strip where the review panel stands in for the box or
// nothing can be sent. Both read what they can offer from the thread's transport (lib/thread-transport.ts): Wait,
// and "!" commands only where the Mac itself runs the card; a folder grant goes inside the answer on any other machine.
import type { TrackSend } from "@/lib/use-pending-sends";
import { useContext, type ReactNode } from "react";
import { ReplyElsewhereContext, ReplyLookContext } from "@/lib/reply-elsewhere";
import type { PlanResets } from "@/lib/schedule";
import { supportsMidTurn } from "@/lib/format";
import { turnCutOff } from "@/lib/reply-mode";
import { modelOn } from "@/lib/new-thread";
import type { GrantScope } from "@/lib/cloud-commands";
import { useThreadTransport } from "@/lib/thread-transport";
import type { Card } from "@/lib/types";
import type { CacheState } from "@/lib/types-card";
import { autoForCard } from "./AutoForCard";
import BackendPicker from "./BackendPicker";
import CrashGuard from "./CrashGuard";
import ElicitationForm from "./ElicitationForm";
import { guarded } from "./guarded";
import Icon from "./Icon";
import PermissionInput, { PermissionActions } from "./PermissionInput";
import SqlReview, { riskySql, safeForCard } from "./SqlReview";
import type { QuestionProps } from "./QuestionForm";
import StatusStrip from "./StatusStrip";
import { useMentionSend } from "./MentionAsk";

// Loaded in its own CrashGuard (components/guarded.tsx): a reply box that fails, even as its module loads,
// leaves the thread readable.
const ReplyBox = guarded(() => import("./ReplyBox"), { what: "reply box", className: "mx-4 my-2" });

// The request under the thread, with its answers unless the thread is read-only here. answer(allow) marks it answered;
// an MCP server's form (lib/elicitation.ts) answers with its values too.
type PermissionProps = { card: Card; readOnly: boolean; answered: boolean; answer: (allow: boolean, answers?: Record<string, string>, grant?: GrantScope) => void };

// Simple mode's full-page pane asks under the whole card instead (lib/reply-elsewhere.ts).
export function PermissionRequest(props: PermissionProps) {
  return useContext(ReplyElsewhereContext) ? null : <PermissionAsk {...props} />;
}

function PermissionAsk({ card, readOnly, answered, answer }: PermissionProps) {
  const { grantFolder, grantInAnswer, waitPermission, putFirst, putHolderFirst, allowSafeSql, setMode } = useThreadTransport();
  const pending = card.pending;
  if (!pending || pending.questions) return null;
  // "Allow safe SQL on this card": the switch goes on and this prompt is accepted, both at once, like a folder grant.
  const safe = safeForCard(pending.sql, card.safeSql, answered, allowSafeSql && (() => {
    void allowSafeSql(card.id).catch(() => {});
    answer(true);
  }));

  // "This card" / "Always" on an outside-folder prompt: grant the folder and allow the call (lib/folder-guard.ts).
  // Both go at once, the grant first, so the prompt leaves without waiting on the grant's round trip. On another
  // machine they are one command, and the folder is that machine's to read.
  const grant = (scope: GrantScope) => {
    if (grantInAnswer) {
      answer(true, undefined, scope);
      return;
    }
    const dir = pending.readScope?.directory;
    if (!dir || !grantFolder) return;
    void grantFolder(card.id, dir, scope).catch(() => {});
    answer(true);
  };

  return (
    <CrashGuard key={pending.id} what="permission request" className="mx-4 my-2">
      <div data-human-only className="flex shrink-0 flex-col border-t border-warn/40 bg-warn-soft px-4 py-3">
        <div className="flex items-start gap-2 text-[13px] font-medium text-ink">
          <Icon name="lock" size={14} className="mt-0.5 text-warn" />
          <span>{pending.title}</span>
        </div>
        {pending.sql && <SqlReview sql={pending.sql} />}
        {pending.elicitation ? (
          <ElicitationForm elicitation={pending.elicitation} answered={answered} readOnly={readOnly} risky={riskySql(pending.sql)} extra={safe} onAnswer={answer} />
        ) : (
          <PermissionInput input={pending.sql ? withoutSql(pending.input) : pending.input} edit={pending.edit} previewUrl={pending.previewUrl} askedBy={card.title} why={pending.why} me={card} />
        )}
        {!readOnly && !pending.elicitation && (
          <PermissionActions
            pending={pending}
            answered={answered}
            onAnswer={answer}
            onWait={waitPermission && (() => void waitPermission(card.id, pending.id).catch(() => {}))}
            onFirst={putFirst && (() => void putFirst(card.id, pending.id).catch(() => {}))}
            onOtherFirst={putHolderFirst && (() => void putHolderFirst(card.id, pending.id).catch(() => {}))}
            onGrant={grantFolder || grantInAnswer ? grant : undefined}
            elsewhere={grantInAnswer}
            extra={safe ?? autoForCard(card, answered, setMode, () => answer(true))}
          />
        )}
      </div>
    </CrashGuard>
  );
}

// The call's input without the SQL the review block above already shows.
const withoutSql = (input: Record<string, unknown>) => Object.fromEntries(Object.entries(input).filter(([k]) => k !== "query" && k !== "sql"));

type EditLast = { text: string; canRewind: boolean; fileEdits: number; onEdit: (text: string) => Promise<void> };

// The reply box, or (show false: the review panel stands in, or nothing can be sent) the status strip on its own, so
// the context and limits stay in view. The copilot keeps it short: the board's footer already shows the limits, so
// under its box sits only the model it runs on, to switch; no cold-cache split and no Done (it has no project).
// The cold-cache split on Send fresh: the reply box asks to resend without the cache, and `track` draws the
// message in the thread while it is sent (lib/use-pending-sends.ts). Copilot threads have no cache to split.
function staleSplit(
  card: Card,
  fresh: ((cardId: string, message: string) => Promise<void>) | undefined,
  track?: TrackSend,
): { cache: CacheState; onFresh: (message: string) => Promise<void> } | undefined {
  const cache = card.stats?.cache;
  if (!cache || !fresh) return undefined;
  const onFresh = (message: string) => (track ? track(message, () => fresh(card.id, message)) : fresh(card.id, message));
  return { cache, onFresh };
}

function replyControls(card: Card, desktop: boolean | undefined, show: boolean) {
  const pilot = card.role === "copilot";
  const modelPicker = (pilot || desktop) && <BackendPicker card={card} up />;
  const status = pilot
    ? !show && modelPicker
    : <StatusStrip stats={card.stats} cwd={card.cwd} backend={card.backend} cardLimits={!desktop} />;
  return { modelPicker, status };
}

export function ThreadReply({ card, show, live, placeholder, question, scheduling, editLast, onEditing, onSend, track }: {
  card: Card;
  show: boolean;
  live: boolean;
  placeholder: string;
  question?: QuestionProps & { key: string };
  scheduling?: { resets: PlanResets };
  editLast?: EditLast;
  onEditing: (editing: boolean) => void;
  onSend: (text: string) => Promise<void>;
  // Draws a Send fresh's message in the thread while it's sent (lib/use-pending-sends.ts).
  track?: TrackSend;
}): ReactNode {
  const transport = useThreadTransport();
  const { shell } = transport;
  const { fresh } = transport;
  const pilot = card.role === "copilot";
  // A shared card's @mentions ask before they let anyone in (lib/use-mention-ask.ts).
  const { send, bar } = useMentionSend(card, onSend, transport.desktop && !pilot);
  // Off this Mac (a worker's card, weft.zip) the plan limits are the card's own, from the CLI that runs it there.
  const { modelPicker, status } = replyControls(card, transport.desktop, show);
  // Simple mode's full-page pane has the card's one reply box, under the whole card (lib/reply-elsewhere.ts).
  const look = useContext(ReplyLookContext);
  if (useContext(ReplyElsewhereContext)) return null;
  if (!show) return <div className="shrink-0 border-t border-line px-4 py-1.5">{status}</div>;
  return (
    <>
    {bar}
    <ReplyBox key={card.id} question={question} cardId={card.id} cwd={card.cwd} live={live} placeholder={placeholder} suggestion={card.suggestion} look={look}
      midTurn={!pilot && supportsMidTurn(card.backend)}
      sendLater={scheduling && { backend: card.backend, resets: scheduling.resets, scheduled: card.scheduled ?? [] }}
      status={status}
      modelPicker={modelPicker}
      stale={pilot ? undefined : staleSplit(card, fresh, track)}
      cutOff={turnCutOff(card)}
      // No live session: a model/CLI was just switched (lib/backend-switch.ts clears sessionId), or the
      // card was never started. A long-running card whose cache just lapsed still has sessionId set, so
      // this is false there — Continue still works on cold cache with history.
      noPriorContext={!card.sessionId}
      noDone={pilot}
      fiveHour={card.stats?.fiveHour}
      backend={card.backend}
      // The model the thread runs on: the one it was started with, else the one its session runs on
      // (lib/new-thread.ts modelOn picks the card's own model only when it fits the CLI).
      model={modelOn(card.backend, card.model) ?? card.stats?.runsOn?.model}
      editLast={editLast} onEditing={onEditing}
      noShell={shell ? undefined : transport.shellRefusal}
      onSend={send} onShell={shell && ((command) => shell(card.id, command))} onStop={() => transport.stop(card.id)} />
    </>
  );
}
