// What nativeTheme should follow for the board's Appearance cookie (lib/theme.ts): a scene follows
// its own base palette, anything unknown follows the system. Keep in step with SCENES there
// (electron/theme-source.test.ts checks).
const BASES = {
  light: "light",
  dark: "dark",
  "twin-suns": "dark",
  canyon: "dark",
  "coast-road": "dark",
  "neon-city": "dark",
  "snow-pass": "dark",
  cockpit: "dark",
  "night-cockpit": "dark",
  "salt-flats": "light",
};

// A theme you prompted up ("custom-<id>") keeps its base in its own cookie, weft-custom-theme
// (lib/custom-theme.ts), beside its palette; a stale or missing one follows the system.
const CUSTOM_COOKIE = "weft-custom-theme";

function customBase(value, custom) {
  try {
    const saved = JSON.parse(decodeURIComponent(custom || ""));
    return `custom-${saved.id}` === value && (saved.base === "light" || saved.base === "dark") ? saved.base : "system";
  } catch {
    return "system";
  }
}

function themeSource(value, custom) {
  if (typeof value === "string" && value.startsWith("custom-")) return customBase(value, custom);
  return Object.hasOwn(BASES, value) ? BASES[value] : "system";
}

// The board keeps the user's Appearance choice in a cookie (lib/theme.ts). Following it gives the
// window background, menus and the startup screen the same theme as the board.
const THEME_COOKIE = "weft-theme";

// main.cjs awaits this before it creates the window, and Chromium answers cookies.get from its network
// service. When that process comes up late (it did ten minutes late after a restart-when-idle relaunch
// 2026-12-13), an unbounded read left Weft with no window and no server. So a read that takes longer than
// this gives up and the window follows the system until the next change to either cookie.
const READ_TIMEOUT_MS = 1500;

function readCookie(cookies, name, timeoutMs) {
  let timer;
  const late = new Promise((resolve) => (timer = setTimeout(() => resolve([]), timeoutMs)));
  const read = cookies.get({ name }).catch(() => []);
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

async function syncThemeSource(cookies, nativeTheme, timeoutMs) {
  const [[saved], [custom]] = await Promise.all([
    readCookie(cookies, THEME_COOKIE, timeoutMs),
    readCookie(cookies, CUSTOM_COOKIE, timeoutMs),
  ]);
  nativeTheme.themeSource = themeSource(saved?.value, custom?.value);
}

async function followThemeChoice(cookies, nativeTheme, { timeoutMs = READ_TIMEOUT_MS } = {}) {
  await syncThemeSource(cookies, nativeTheme, timeoutMs);
  cookies.on("changed", (_event, cookie, cause, removed) => {
    // Rewriting a cookie first reports the old value as removed; wait for the new one.
    if (![THEME_COOKIE, CUSTOM_COOKIE].includes(cookie.name) || (removed && cause === "overwrite")) return;
    void syncThemeSource(cookies, nativeTheme, timeoutMs);
  });
}

module.exports = { BASES, CUSTOM_COOKIE, followThemeChoice, themeSource };
