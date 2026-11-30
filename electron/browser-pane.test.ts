import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createBrowserPane } from "./browser-pane.cjs";

class Contents extends EventEmitter {
  url = "";
  destroyed = false;
  getURL = () => this.url;
  getTitle = () => "";
  isDestroyed = () => this.destroyed;
  isFocused = () => false;
  isLoading = () => false;
  getZoomFactor = () => 1;
  navigationHistory = { canGoBack: () => false, canGoForward: () => false };
  setVisualZoomLevelLimits = () => Promise.resolve();
  setWindowOpenHandler = vi.fn();
  setAudioMuted = vi.fn();
  setBackgroundThrottling = vi.fn();
  loadURL = (url: string) => {
    this.url = url;
    return Promise.resolve();
  };
}

class View {
  webContents: Contents | undefined = new Contents();
  setBackgroundColor = vi.fn();
  setBounds = vi.fn();
  setVisible = vi.fn();

  destroyContents() {
    const wc = this.webContents!;
    wc.destroyed = true;
    this.webContents = undefined;
    wc.emit("destroyed");
  }
}

function setup() {
  const views: View[] = [];
  const contentView = {
    addChildView: (view: View) => views.push(view),
    removeChildView: vi.fn(),
  };
  const pane = createBrowserPane({
    getWindow: () => ({ contentView, isDestroyed: () => false }),
    getAppView: () => undefined,
    token: "test",
    onContents: undefined,
    pages: undefined,
    onLink: undefined,
    secrets: undefined,
    askUser: undefined,
    sites: undefined,
  }, { WebContentsView: View } as unknown as typeof import("electron"));
  pane.setBounds({ x: 0, y: 0, width: 100, height: 100 });
  return { pane, views, contentView };
}

describe("browser pane tab destruction", () => {
  it("can switch cards and open a replacement after Electron destroys a background card's last tab", async () => {
    const { pane, views, contentView } = setup();
    await pane.open("about:blank", "first", true, { fromBoard: true });
    pane.setVisible(true, "second");
    const first = views[0]!;
    first.destroyContents();

    expect(contentView.removeChildView).toHaveBeenCalledWith(first);
    expect(pane.contentsFor("first")).toBeUndefined();
    pane.setVisible(true, "first");
    expect(views).toHaveLength(3);
    expect(pane.state()).toMatchObject({ tabs: [{ url: "" }], visible: true });
  });

  it("shows the surviving tab when Electron destroys the current one", async () => {
    const { pane, views } = setup();
    await pane.open("https://example.com/first", "card", true, { fromBoard: true });
    await pane.open("https://example.com/second", "card", true, { fromBoard: true, newTab: true });
    views[1]!.destroyContents();

    expect(pane.state()).toMatchObject({
      url: "https://example.com/first",
      tabs: [{ url: "https://example.com/first" }],
    });
    expect(views[0]!.setVisible).toHaveBeenLastCalledWith(true);
  });

  it("reports a closed tab when its navigation finishes after destruction", async () => {
    const { pane, views } = setup();
    const opening = pane.open("about:blank", "card", true, { fromBoard: true });
    views[0]!.destroyContents();

    await expect(opening).rejects.toThrow("The browser tab closed while loading");
  });
});
