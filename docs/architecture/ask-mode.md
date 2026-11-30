# Ask mode: quick questions

A question to Weft used to have no proper home. The copilot (⌘J) is off by default, so a question went in a full build
card, with a stage, a BOARD STATUS line and a review tour, and then sat in Review. An **Ask** card is the home for it.

## What the user sees

- The ⌘N New thread dialog has an **Ask** switch in its footer, beside Start (no row of its own). On, the start button
  reads **Ask** and Add to backlog steps aside. On weft.zip's phone layout it's the first chip over the input.
- The card runs like any other, on the warm spare, so its reply starts in about 2 seconds. Its reply is the answer: no
  stage, no plan page, no review tour, and the pane shows something only when that helps the answer.
- When the turn ends, the card files itself in **Done**, tagged `ask`. It never goes to Review, so a move to Done's
  wrap-up (/weft:done's commit and push) never runs. A turn that asks something back waits in Needs you; a stopped
  or failed one goes to Review, as any card's does.
- Reply to it and it reopens like any card, then settles in Done again once answered.
- When the question turns into real work, the card's right-click menu has **Make It a Build Thread** (⇧B): the flag
  and the `ask` tag go, and its next turn is an ordinary build turn.

## How it works

`lib/ask-mode.ts` holds every rule; the rest of Weft calls it.

- **The flag.** `card.ask` (`lib/types-card-detail.ts`), set from a create body's `ask: true` in `createCardFromBody`
  (`lib/new-card.ts` → `askFromBody`), which also adds the `ask` tag as the user's own (`tagsBy: "user"`, so retitle
  doesn't pick others). Every entry point passes it: the dialog (`lib/use-new-card-dialog.ts`), a worker
  (`lib/worker-new-thread.ts` `createArgs`, `lib/worker-pending-cards.ts`), and weft.zip (`NewCardForm.ask` →
  `newCardCommand`'s payload in `packages/weft-client/src/cloud-commands.ts` → `newCardBody` in `lib/cloud-commands.ts`).
- **The prompt rides on the turn.** A warm spare's system prompt was fixed before anyone knew what the card would be,
  so an Ask card can't have a different one without losing the spare. Instead `turnEnv` (`lib/turn-env.ts`) adds
  `ASK_LINE` as a fourth line of the hidden `<weft-env>` block on every turn of an Ask card. It lifts the build rules
  and asks for `column=done`. It has no `<`, so `stripEnvBlock` still takes the whole block out of the thread.
- **Where the turn settles.** `handleResult` (`lib/runner-turn.ts`) passes the usual `columnAfterTurn` through
  `askColumn`: an answered Ask turn goes to Done whatever its status line said; Needs you, Running, and a stopped or
  failed turn's Review stay. Setting `column: "done"` from a turn's end never starts a wrap-up: only a Done move does.
- **The pane.** An Ask card gets no starter page (`sendMessage`'s `wantsStarter`, `lib/runner.ts`) and no Haiku update
  page (`wantsUpdatePage`, `lib/runner-turn.ts`).
- **Make it a build thread.** The card menu item `build-thread` (`lib/card-menu.ts`, kept on remote hosts by
  `lib/card-menu-remote.ts`) sends `card.update` with `ask: false` (`components/use-board-menus.ts`), and
  `lib/host-api/card-update.ts` applies `buildThreadPatch`: the flag and its tag go.

## Tests

`lib/ask-mode.test.ts` (the rules), `lib/runner-ask-mode.test.ts` (the runner: the line on the turn, Done after the
answer, Needs you kept), `lib/turn-env.test.ts`, `lib/new-card.test.ts`, `lib/card-menu.test.ts`,
`lib/card-menu-remote.test.ts`, `lib/host-api/card-update.test.ts`, `lib/new-card-transport.test.ts`,
`lib/cloud-commands.test.ts` and `components/AskSwitch.test.tsx` (the switch and the footer).

## Next

- A ⌘N shortcut that opens the dialog with Ask already on.
- Remember the switch per project, for a project you mostly ask about.
