// Shares one in-flight call among everyone who asks while it runs; the next ask after it settles starts a fresh one.
// The board's card list is megabytes on a big board, and a reconnect, a new folder and the repos view used to ask for
// it at the same moment, each getting its own copy (lib/client-api.ts api.list).
export function singleFlight<T>(run: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => {
    pending ??= run().finally(() => {
      pending = null;
    });
    return pending;
  };
}
