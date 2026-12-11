// Card and worker changes heard live (lib/card-change-live.ts): one subscription per workspace, a burst of changes as
// one `cards_changed` event, and a failed channel tried again after RETRY_MS on the next read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const publish = vi.hoisted(() => vi.fn());
vi.mock("./bus", () => ({ publish }));

const { DEBOUNCE_MS, RETRY_MS, watchCardChanges } = await import("./card-change-live");

type Change = () => void;
type Status = (status: string) => void;

// A client whose channels remember their change and status callbacks, so a test can fire them.
function fakeClient() {
  const channels: { topic: string; changes: Change[]; status: Status }[] = [];
  const removeChannel = vi.fn(() => Promise.resolve("ok"));
  const client = {
    channel: vi.fn((topic: string) => {
      const entry = { topic, changes: [] as Change[], status: (() => {}) as Status };
      const ch = {
        on: (_kind: string, _opts: unknown, fn: Change) => {
          entry.changes.push(fn);
          return ch;
        },
        subscribe: (fn: Status) => {
          entry.status = fn;
          return ch;
        },
      };
      channels.push(entry);
      return ch;
    }),
    removeChannel,
  };
  return { client: client as unknown as Parameters<typeof watchCardChanges>[0], channels, removeChannel, raw: client };
}

describe("watchCardChanges", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    publish.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("subscribes once per workspace, and a second call while the channel is up does nothing", () => {
    const { client, channels } = fakeClient();
    watchCardChanges(client, "org-once");
    watchCardChanges(client, "org-once");
    expect(channels).toHaveLength(1);
    expect(channels[0]!.topic).toBe("cards-org-once");
  });

  it("publishes one cards_changed for a burst of changes", () => {
    const { client, channels } = fakeClient();
    watchCardChanges(client, "org-burst");
    for (const fire of channels[0]!.changes) {
      fire();
      fire();
    }
    expect(publish).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith({ type: "cards_changed" });
  });

  it("reads once more when the channel comes up", () => {
    const { client, channels } = fakeClient();
    watchCardChanges(client, "org-up");
    channels[0]!.status("SUBSCRIBED");
    vi.advanceTimersByTime(DEBOUNCE_MS);
    expect(publish).toHaveBeenCalledWith({ type: "cards_changed" });
  });

  it("drops a failed channel and tries again only after RETRY_MS, on the next read", () => {
    const { client, channels, removeChannel } = fakeClient();
    watchCardChanges(client, "org-retry");
    channels[0]!.status("CHANNEL_ERROR");
    expect(removeChannel).toHaveBeenCalledTimes(1);

    watchCardChanges(client, "org-retry");
    expect(channels).toHaveLength(1);

    vi.advanceTimersByTime(RETRY_MS);
    watchCardChanges(client, "org-retry");
    expect(channels).toHaveLength(2);
  });

  it("keeps a separate subscription for each workspace", () => {
    const { client, channels } = fakeClient();
    watchCardChanges(client, "org-a");
    watchCardChanges(client, "org-b");
    expect(channels.map((c) => c.topic)).toEqual(["cards-org-a", "cards-org-b"]);
  });

  it("does nothing, and throws nothing, on a client without Realtime", () => {
    expect(() => watchCardChanges({} as never, "org-none")).not.toThrow();
  });
});
