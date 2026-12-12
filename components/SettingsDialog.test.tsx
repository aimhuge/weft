// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsView } from "@/lib/types";
import SettingsDialog from "./SettingsDialog";
import { pickModel } from "./model-picker-test-utils";
import "./test-utils";

const api = vi.hoisted(() => ({ settings: vi.fn(), saveSettings: vi.fn() }));
vi.mock("@/lib/client", () => ({ api }));
// The pages' own pickers have their own tests; here they only need to show up on the right page.
vi.mock("./AppearancePicker", () => ({ default: () => <p>appearance picker</p> }));
vi.mock("./DictationSettings", () => ({ default: () => <p>dictation settings</p> }));
vi.mock("./AccountSettings", () => ({ default: () => <p>account settings</p> }));
vi.mock("./CliLogins", () => ({ default: () => <p>cli logins</p> }));
vi.mock("./SubagentPicker", () => ({ default: () => <p>subagent picker</p> }));
vi.mock("./DonePicker", () => ({ default: () => <p>done picker</p> }));
vi.mock("./TrustedFolders", () => ({ default: () => <p>trusted folders</p> }));
vi.mock("./TokenExpiry", () => ({ default: () => <p>token expiry</p> }));
vi.mock("./AutomationSettings", () => ({ default: () => <p>automation rules</p> }));
// LaptopModeCard is a thin wrapper around the keep-working IPC bridge; it has its own focused test
// (LaptopModeCard.test.tsx). Here it just needs to render on its own page.
vi.mock("./LaptopModeCard", () => ({ default: () => <p>laptop mode card</p> }));
// TeamSettings is a real component but reads from lib/use-team, which would need a board-side
// data fetch. Here it just needs to be reachable without throwing.
vi.mock("./TeamSettings", () => ({ default: () => <p>team settings</p> }));
// DevicesSettings has its own test; here the Devices page only has to reach it.
vi.mock("./DevicesSettings", () => ({ default: () => <p>devices settings</p> }));
// SyncSettings is the real component on the new "sync" page; it has its own test. Here it just
// needs to render so we can reach the page without firing useCloudSync / useAccount.
vi.mock("./SyncSettings", () => ({ default: ({ recentProjects }: { recentProjects: string[] }) => <p>sync settings: {recentProjects.join(",")}</p> }));
// The Agents page has its own test; here it shows the folders it was handed.
vi.mock("./SettingsAgentsPage", () => ({ default: ({ projects }: { projects: string[] }) => <p>agents page: {projects.join(",")}</p> }));

const SETTINGS: SettingsView = {
  threadPrompt: "be nice",
  defaultThreadPrompt: "be nice",
  keepAliveMinutes: 0,
  maxThreads: 6,
  defaultPermissionMode: "auto",
  defaultBackend: "claude",
  automations: [],
  pushOnDone: false,
  subagentModel: "choose",
  doneModel: "",
  doneEffort: "",
  copilotModel: "",
  reviewAllModel: "",
  backupModel: "",
  gooseProviderId: "",
  gooseModelId: "",
  gooseBaseUrl: "",
  gooseNamedModels: [],
  antigravityModels: [],
  codexModels: [],
  projects: [],
  issueFolders: [],
  issueLandings: {},
  syncFolders: [],
  allowedFolders: [],
};

beforeEach(() => {
  localStorage.clear();
  api.settings.mockReset().mockResolvedValue(SETTINGS);
  api.saveSettings.mockReset().mockResolvedValue({});
});

const pages = () => screen.getByRole("navigation", { name: "Settings pages" });
const go = (name: string) => userEvent.click(within(pages()).getByRole("button", { name }));

describe("SettingsDialog", () => {
  it("switches to Simplified Chinese, searches it and restores English", async () => {
    render(<SettingsDialog onClose={() => {}} />);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Interface language" }), "zh-CN");
    try {
      expect(screen.getByRole("heading", { name: "设置" })).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "显示待办" })).toBeInTheDocument();
      const search = screen.getByRole("combobox", { name: "搜索设置" });
      fireEvent.change(search, { target: { value: "界面语言" } });
      fireEvent.focus(search);
      fireEvent.mouseDown(screen.getByRole("option", { name: /界面语言/ }));
      const sections = screen.getByRole("navigation", { name: "本页设置项" });
      expect(await within(sections).findByRole("button", { name: "界面语言" })).toHaveAttribute("aria-current", "location");
      expect(within(sections).getByRole("button", { name: "离开时自动打开需要处理的卡片" })).toBeInTheDocument();
    } finally {
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "界面语言" }), "en");
    }
    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
  });

  it("draws Agents and Sync before the settings load, then hands them the recent folders", async () => {
    let load: (s: SettingsView) => void = () => {};
    api.settings.mockReturnValue(new Promise<SettingsView>((resolve) => (load = resolve)));
    render(<SettingsDialog onClose={() => {}} />);
    await go("Agents");
    expect(screen.getByText("agents page:")).toBeInTheDocument();
    await go("Sync");
    expect(screen.getByText("sync settings:")).toBeInTheDocument();
    load({ ...SETTINGS, projects: [{ path: "/dev/app" }] } as SettingsView);
    expect(await screen.findByText("sync settings: /dev/app")).toBeInTheDocument();
    await go("Agents");
    expect(screen.getByText("agents page: /dev/app")).toBeInTheDocument();
    // The dialog reopens on the last page; leave it where the other tests expect it.
    await go("General");
  });

  it("searches every page from the top of the page list and opens the pick at its section", async () => {
    render(<SettingsDialog onClose={() => {}} />);
    const pages = screen.getByRole("navigation", { name: "Settings pages" });
    await userEvent.type(within(pages).getByRole("combobox", { name: "Search settings" }), "permission");
    fireEvent.mouseDown(screen.getByRole("option", { name: /Default permission mode/ }));
    expect(screen.getByRole("heading", { name: "Security", level: 2 })).toBeInTheDocument();
    const sections = await screen.findByRole("navigation", { name: "Sections on this page" });
    expect(await within(sections).findByRole("button", { name: "Default permission mode" })).toHaveAttribute("aria-current", "location");
    await userEvent.click(within(sections).getByRole("button", { name: "Site notes" }));
    expect(within(sections).getByRole("button", { name: "Site notes" })).toHaveAttribute("aria-current", "location");
    await go("General");
  });

  it("shows the version and its commit under the page list", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "9.8.7");
    vi.stubEnv("NEXT_PUBLIC_APP_COMMIT", "abcdef1234");
    render(<SettingsDialog onClose={() => {}} />);
    const line = within(screen.getByRole("navigation", { name: "Settings pages" })).getByText("Weft v9.8.7", { exact: false });
    expect(line).toHaveTextContent("Weft v9.8.7abcdef1");
    expect(line).toHaveAttribute("title", "Built from abcdef1234");
    vi.unstubAllEnvs();
  });

  it("leaves the version line out when the build has none", () => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", "");
    render(<SettingsDialog onClose={() => {}} />);
    expect(screen.queryByText(/Weft v/)).not.toBeInTheDocument();
    vi.unstubAllEnvs();
  });

  it("puts a scene behind it and shows one page at a time", async () => {
    render(<SettingsDialog onClose={() => {}} />);
    expect(screen.getByRole("dialog").style.background).toContain("/api/scenes/salt-flats");
    expect(screen.getByRole("heading", { name: "General" })).toBeInTheDocument();
    expect(screen.getByText("appearance picker")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Show backlog" })).toBeInTheDocument();

    await go("Accounts");
    expect(screen.getByText("account settings")).toBeInTheDocument();
    expect(screen.getByText("cli logins")).toBeInTheDocument();
    expect(screen.queryByText("token expiry")).not.toBeInTheDocument();
    expect(screen.queryByText("appearance picker")).not.toBeInTheDocument();

    await go("Security");
    expect(await screen.findByText("trusted folders")).toBeInTheDocument();
    expect(screen.getByText("token expiry")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Default permission mode" })).toBeInTheDocument();

    await go("Shortcuts");
    expect(screen.getByRole("heading", { name: "Shortcuts", level: 2 })).toBeInTheDocument();
  });

  it("keeps every model choice on Models, and marks an unsaved CLI pick", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} />);
    await go("Models");
    const menu = await screen.findByRole("combobox", { name: "Default model" });
    expect(screen.getByText("subagent picker")).toBeInTheDocument();
    expect(screen.getByText("done picker")).toBeInTheDocument();
    expect(screen.queryByLabelText("Unsaved changes")).not.toBeInTheDocument();

    // The model and effort are the New thread dialog's remembered picks, so they change right away.
    pickModel("Default model", "Haiku 5.5");
    expect(localStorage.getItem("weft.model.claude")).toBe("claude-haiku-5-5");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Default effort" }), "low");
    expect(localStorage.getItem("weft.effort")).toBe("low");

    // The one menu is the CLI picker too: a puku model moves the CLI to puku-cli.
    pickModel("Default model", "Opus 4.8");
    expect(within(pages()).getByLabelText("Unsaved changes")).toBeInTheDocument();
    expect(menu).toHaveValue("Opus 4.8");

    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(api.saveSettings).toHaveBeenCalledWith({ defaultBackend: "puku" });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("sets how many threads run at once on Threads, and marks the page unsaved", async () => {
    render(<SettingsDialog onClose={() => {}} />);
    await go("Threads");
    const menu = await screen.findByRole("combobox", { name: "Threads running at once" });
    expect(menu).toHaveValue("6");
    await userEvent.selectOptions(menu, "0");
    expect(within(pages()).getByLabelText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(api.saveSettings).toHaveBeenCalledWith({ maxThreads: 0 });
  });

  it("keeps a cap that isn't on the menu, in order", async () => {
    api.settings.mockResolvedValue({ ...SETTINGS, maxThreads: 5 });
    render(<SettingsDialog onClose={() => {}} />);
    await go("Threads");
    const menu = await screen.findByRole("combobox", { name: "Threads running at once" });
    expect(menu).toHaveValue("5");
    expect(within(menu).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "2 threads", "3 threads", "4 threads", "5 threads", "6 threads", "8 threads", "12 threads", "No limit",
    ]);
  });

  it("says when the settings didn't load, on the pages that need them", async () => {
    api.settings.mockRejectedValue(new Error("offline"));
    render(<SettingsDialog onClose={() => {}} />);
    await go("Automations");
    expect(await screen.findByText("Couldn't load settings: offline")).toBeInTheDocument();
  });

  it("closes when the scene background is clicked, but not the panes on top of it", async () => {
    const onClose = vi.fn();
    render(<SettingsDialog onClose={onClose} />);
    // The full-panel wrapper is what the dialog listens on for backdrop clicks; the header, nav,
    // cards, and footer stop the event so their own clicks keep working.
    const dialog = screen.getByRole("dialog");
    // dialog > wrapper (CrashGuard's catchError wrapper renders its children directly when nothing
    // throws, so the SettingsDialog's full-panel div is the dialog's first child).
    const background = dialog.firstElementChild as HTMLElement;
    expect(background).toBeTruthy();
    fireEvent.mouseDown(background);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Clicking a nav button switches the page and doesn't close.
    onClose.mockClear();
    await go("Shortcuts");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Shortcuts", level: 2 })).toBeInTheDocument();

    // Clicking inside a card (a switch on General) doesn't close.
    await go("General");
    onClose.mockClear();
    await userEvent.click(screen.getByRole("switch", { name: "Show backlog" }));
    expect(onClose).not.toHaveBeenCalled();

    // The footer buttons close (Cancel) or save (Save) — Cancel calls onClose directly.
    onClose.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders the Teams page from the nav", async () => {
    render(<SettingsDialog onClose={() => {}} />);
    await go("Teams");
    expect(screen.getByText("team settings")).toBeInTheDocument();
  });

  it("renders the Devices page from the nav", async () => {
    render(<SettingsDialog onClose={() => {}} />);
    await go("Devices");
    expect(screen.getByText("devices settings")).toBeInTheDocument();
  });

  it("gives the Laptop mode card its own page", async () => {
    render(<SettingsDialog onClose={() => {}} />);
    // The page is whatever was last open in this test run; the card has its own page, so go there
    // before checking, and make sure it isn't on General.
    await go("Laptop mode");
    expect(screen.getByText("laptop mode card")).toBeInTheDocument();
    await go("General");
    expect(screen.queryByText("laptop mode card")).not.toBeInTheDocument();
  });
});
