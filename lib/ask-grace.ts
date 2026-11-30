// How long a card stopped on a question or a permission holds a restart or a worker's update. It isn't running anything,
// only waiting for you, and an answer that never comes mustn't hold every other card's messages forever (a worker with
// a card asking overnight held them all). Past this the restart goes ahead: the store marks the card interrupted on the
// way back up and lib/resume.ts carries its turn on, so it asks again. Used by lib/restart-when-idle.ts and
// lib/worker-update-loop.ts.
export const ASK_GRACE_MS = 10 * 60_000;
