// Application shell: hash routing, permalink compatibility, theme switching,
// mobile menu sheet, runtime engine popover, and the keyboard shortcuts sheet.

import {
  h, clear, icon, modal, toast, copyToClipboard, dismissQuickPick, removeWithExit, withViewTransition,
} from "./dom.js";
import { detectEngine, onEngineStatus, setEngineMode } from "./engine.js";
import { startEventLog } from "./eventlog.js";
import {
  getPreferences,
  resolveThemeMode,
  updatePreferences,
  applyPreferencesToDom,
  subscribePreferences,
  adjustFontSize,
  adjustUiScale,
  resetZoom,
  openCustomizerDrawer,
  openThemePicker,
} from "./preferences.js";
import { studioPage } from "./pages/studio.js";
import { examplesPage } from "./pages/examples.js";
import { libraryPage } from "./pages/library.js";

const SYSTEM_LIGHT = window.matchMedia("(prefers-color-scheme: light)");
// Ctrl+Shift+= / - change the interface zoom by this much, about one browser zoom step.
const UI_ZOOM_KEY_STEP = 0.1;

// The shortcuts sheet: [what it does, key combos, separator]. Combos are alternatives ("or")
// unless the separator is "/", which pairs them with the slash-separated parts of the label,
// as in "Previous / next tab".
const SHORTCUT_SECTIONS = [
  {
    heading: "Live preview",
    rows: [
      ["Refresh the preview", ["Ctrl+R", "Ctrl+Enter"]],
      ["Stop the running program", ["Ctrl+E"]],
      ["Previous / next step", ["Alt+,", "Alt+."], "/"],
      ["First / last step", ["Home", "End"], "/"],
      ["Show print output", ["Ctrl+Shift+Z"]],
    ],
  },
  {
    heading: "Files & tabs",
    rows: [
      ["New tab", ["Ctrl+T", "Ctrl+N"]],
      ["Open file", ["Ctrl+O"]],
      ["Open folder", ["Ctrl+Shift+O"]],
      ["Open recent", ["Ctrl+Shift+M"]],
      ["Save to library", ["Ctrl+S"]],
      ["Rename tab", ["F2"]],
      ["Previous / next tab", ["Ctrl+PgUp", "Ctrl+PgDn"], "/"],
      ["Close all tabs", ["Ctrl+Shift+W"]],
    ],
  },
  {
    heading: "Editing",
    rows: [
      ["Undo / redo", ["Ctrl+Z", "Ctrl+Y"], "/"],
      ["Add or remove a caret", ["Alt+click"]],
      ["Column selection (with Shift, it starts at the current caret)", ["Alt+drag", "Shift+Alt+drag", "Middle drag"]],
      ["Column selection with the keyboard", ["Shift+Alt+Arrows"]],
      ["Add a caret above / below", ["Ctrl+Alt+Up", "Ctrl+Alt+Down"], "/"],
      ["Caret at the end of each selected line", ["Shift+Alt+I"]],
      ["Back to one caret", ["Esc"]],
      ["Format document", ["Ctrl+Shift+F"]],
      ["Toggle comment", ["Ctrl+/"]],
      ["Delete line", ["Ctrl+J"]],
      ["Copy line down / up", ["Ctrl+K", "Ctrl+Shift+K"], "/"],
      ["Move line up / down", ["Ctrl+Shift+↑", "Ctrl+Shift+↓"], "/"],
      ["Jump to matching bracket", ["Ctrl+[", "Ctrl+]"]],
      ["Go to definition", ["Ctrl+Q"]],
      ["Suggest completions", ["Ctrl+Space"]],
      ["Insert the highlighted suggestion (Enter starts a new line)", ["Tab"]],
    ],
  },
  {
    heading: "Find",
    rows: [
      ["Find in file", ["Ctrl+F"]],
      ["Replace in file", ["Ctrl+H"]],
      ["Next / previous match", ["F3", "Shift+F3"], "/"],
      ["Line break in the find or replace box", ["Shift+Enter"]],
      ["Replace all (in the replace box)", ["Ctrl+Alt+Enter"]],
      ["Find in open tabs", ["Ctrl+Alt+F"]],
    ],
  },
  {
    heading: "Layout & view",
    rows: [
      ["Preview right / left", ["Alt+→", "Alt+←"], "/"],
      ["Preview below / above", ["Alt+↓", "Alt+↑"], "/"],
      ["Code font larger / smaller", ["Ctrl+=", "Ctrl+-"], "/"],
      ["Interface zoom in / out", ["Ctrl+Shift+=", "Ctrl+Shift+-"], "/"],
      ["Reset zoom", ["Ctrl+0"]],
      ["Color theme", ["Ctrl+`"]],
      ["Customize", ["Ctrl+Shift+Alt+S"]],
    ],
  },
  {
    heading: "Event log (always on)",
    rows: [
      ["Mark a bug, with the current code", ["Ctrl+Alt+B"]],
      ["Download the event log", ["Ctrl+Alt+L"]],
    ],
  },
];

const mainElement = document.getElementById("main");
const siteBar = document.getElementById("bar-site");
const menuButton = document.getElementById("bar-menu");
const themeButton = document.getElementById("bar-theme");
const customizeButton = document.getElementById("bar-customize");
const mobileStudioHost = document.getElementById("bar-mobile-studio");
const studioActionsHost = document.getElementById("bar-studio-actions");
const studioMoreHost = document.getElementById("bar-studio-more");
const enginePill = document.getElementById("engine-pill");
const engineLabel = document.getElementById("engine-label");

let activeCleanup = null;
let enginePopover = null;

/**
 * Mark the active top-bar navigation link.
 *
 * Parameters:
 *     Mandatory:
 *         - navKey (string): Navigation target key ("studio", "examples", or "library").
 */
function markNav(navKey) {
  for (const eachLink of siteBar.querySelectorAll("[data-nav]")) {
    if (eachLink.dataset.nav === navKey) {
      eachLink.setAttribute("aria-current", "page");
    } else {
      eachLink.removeAttribute("aria-current");
    }
  }
}

/**
 * Toggle the mobile sheet menu under 768px.
 *
 * Parameters:
 *     Mandatory:
 *         - isOpen (boolean): Whether the mobile drawer is expanded.
 */
function setMenu(isOpen) {
  document.body.classList.toggle("is-menu-open", isOpen);
  menuButton.setAttribute("aria-expanded", String(isOpen));
}

/**
 * Sync the theme toggle button accessible label to the resolved light/dark theme.
 *
 * Parameters:
 *     Mandatory:
 *         - prefs (object): Active preferences snapshot containing themeMode.
 */
function syncThemeButtonLabel(prefs) {
  const activeTheme = resolveThemeMode(prefs.themeMode);
  if (activeTheme === "dark") {
    themeButton.setAttribute("aria-label", "Switch to the light theme");
  } else {
    themeButton.setAttribute("aria-label", "Switch to the dark theme");
  }
}

/**
 * Toggle between light and dark theme with View Transitions when available.
 */
function toggleTheme() {
  const current = resolveThemeMode(getPreferences().themeMode);
  let nextTheme = "dark";
  if (current === "dark") {
    nextTheme = "light";
  }

  withViewTransition(() => updatePreferences({ themeMode: nextTheme }));
}

/**
 * Parse OPTMentor legacy/share permalinks (#code=...&curInstr=...) or route hashes (#/examples).
 *
 * Parameters:
 *     Mandatory:
 *         - rawHash (string): Current window.location.hash value.
 * Returns:
 *     object: Parsed route descriptor ({ page, topic, exampleId, snippetId, autoTrace, permalink }).
 */
function parseRoute(rawHash) {
  const cleaned = rawHash.replace(/^#/, "");

  if (cleaned && !cleaned.startsWith("/")) {
    const legacyParams = new URLSearchParams(cleaned);
    if (legacyParams.has("code")) {
      let rawInputs = [];
      let testCases = [];
      try {
        const rawJson = legacyParams.get("rawInputLstJSON");
        if (rawJson) {
          rawInputs = JSON.parse(rawJson);
        }
      } catch {
        rawInputs = [];
      }
      try {
        const tcJson = legacyParams.get("testCasesJSON");
        if (tcJson) {
          testCases = JSON.parse(tcJson);
        }
      } catch {
        testCases = [];
      }

      let curInstr = null;
      if (legacyParams.has("curInstr")) {
        curInstr = Number(legacyParams.get("curInstr"));
      }

      return {
        page: "studio",
        permalink: {
          code: legacyParams.get("code") || "",
          curInstr,
          rawInputs,
          testCases,
        },
      };
    }
  }

  const normalized = cleaned || "/";
  const [path, query] = normalized.split("?");
  const params = new URLSearchParams(query || "");

  if (path === "/examples") {
    return { page: "examples", topic: params.get("topic") || "All" };
  }
  if (path === "/library") {
    return { page: "library" };
  }

  return {
    page: "studio",
    exampleId: params.get("example") || null,
    snippetId: params.get("snippet") || null,
    autoTrace: params.get("run") === "1",
  };
}

/**
 * Navigate to the route described by window.location.hash.
 */
async function route() {
  setMenu(false);
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }

  const target = parseRoute(location.hash);

  if (target.page === "examples") {
    clear(studioActionsHost);
    if (studioMoreHost) {
      clear(studioMoreHost);
    }
    if (mobileStudioHost) {
      clear(mobileStudioHost);
    }
    document.body.dataset.mode = "page";
    markNav("examples");
    examplesPage(mainElement, target.topic);
    return;
  }

  if (target.page === "library") {
    clear(studioActionsHost);
    if (studioMoreHost) {
      clear(studioMoreHost);
    }
    if (mobileStudioHost) {
      clear(mobileStudioHost);
    }
    document.body.dataset.mode = "page";
    markNav("library");
    await libraryPage(mainElement);
    return;
  }

  document.body.dataset.mode = "studio";
  markNav("studio");
  activeCleanup = await studioPage(mainElement, target, studioActionsHost, mobileStudioHost, studioMoreHost);
}

/**
 * Show the keyboard shortcuts sheet, grouped like the Customize drawer.
 */
export function openShortcutsModal() {
  const body = h("div", {});
  if (!getPreferences().customKeymap) {
    body.append(h("p", { class: "shortcut-note" },
      "The custom keymap is off, so most of these keys do nothing. Turn it on in Customize › Keyboard."));
  }

  const sectionsEl = h("div", { class: "shortcut-sections" });
  for (const eachSection of SHORTCUT_SECTIONS) {
    const tbody = h("tbody", {});
    for (const [action, combos, separator = "or"] of eachSection.rows) {
      tbody.append(h("tr", {}, h("td", {}, action), h("td", {}, renderKeyCombos(combos, separator))));
    }
    sectionsEl.append(
      h("section", { class: "shortcut-group" },
        h("h3", {}, eachSection.heading),
        h("table", { class: "shortcut-table" }, tbody)),
    );
  }
  body.append(sectionsEl, h("p", { class: "shortcut-note" },
    "In a normal Chrome tab, Ctrl+T, Ctrl+N and Ctrl+Shift+W stay with the browser; the + button and the More menu do the same jobs."));

  modal({
    title: "Keyboard shortcuts",
    body,
    actions: [{ label: "Close", value: true, primary: true }],
    wide: true,
  });
}

/**
 * Render key combos as keycaps with a separator word between them.
 *
 * Parameters:
 *     Mandatory:
 *         - combos (Array<string>): e.g. ["Ctrl+R", "Ctrl+Enter"].
 *         - separator (string): "or" for alternatives, "/" for paired actions.
 * Returns:
 *     HTMLElement: A .shortcut-keys span.
 */
function renderKeyCombos(combos, separator) {
  const keysEl = h("span", { class: "shortcut-keys" });
  for (const [index, eachCombo] of combos.entries()) {
    if (index > 0) {
      keysEl.append(h("span", { class: "shortcut-or" }, separator));
    }
    keysEl.append(h("kbd", { class: "kbd" }, eachCombo));
  }
  return keysEl;
}

/**
 * Toggle the Engine status & LAN Phone URL popover anchored to the top-right pill.
 */
function toggleEnginePopover() {
  if (enginePopover) {
    closeEnginePopover();
    return;
  }

  const rect = enginePill.getBoundingClientRect();
  const popoverRoot = document.getElementById("popover-root");
  const card = h("div", {
    class: "popover-card",
    style: {
      top: `${rect.bottom + 8}px`,
      right: `${Math.max(12, window.innerWidth - rect.right)}px`,
    },
  });

  const renderContent = (status) => {
    clear(card);
    card.append(h("h3", {}, "Python Runtime"));

    let activeText = "Pyodide (Browser WASM)";
    if (status.mode === "local") {
      activeText = `Local Python ${status.serverInfo.python}`;
    } else if (status.mode === "detecting") {
      activeText = "Detecting...";
    }

    card.append(
      h("div", { class: "popover-row" }, h("span", {}, "Active engine"), h("strong", {}, activeText)),
    );

    if (status.pyodideStatusText && status.mode === "pyodide") {
      card.append(
        h("div", { class: "popover-row" }, h("span", {}, "Status"), h("span", { class: "muted" }, status.pyodideStatusText)),
      );
    }

    if (status.localAvailable) {
      let switchTarget = "local";
      let switchLabel = "Switch to Local Python";
      if (status.mode === "local") {
        switchTarget = "pyodide";
        switchLabel = "Switch to Browser Pyodide";
      }
      card.append(
        h("div", { class: "popover-row" },
          h("button", {
            type: "button",
            class: "btn btn-sm",
            style: { width: "100%" },
            onclick: () => {
              setEngineMode(switchTarget);
              renderContent({
                ...status,
                mode: switchTarget,
              });
            },
          }, switchLabel)),
      );
    }

    if (status.serverInfo && status.serverInfo.lanUrl) {
      card.append(
        h("p", { class: "small muted", style: { margin: "10px 0 4px" } }, "Open on your phone (same Wi-Fi):"),
        h("div", { class: "lan-box" },
          h("span", {}, status.serverInfo.lanUrl),
          h("button", {
            type: "button",
            class: "btn btn-sm btn-icon",
            "aria-label": "Copy phone URL",
            onclick: async () => {
              await copyToClipboard(status.serverInfo.lanUrl);
              toast("Copied phone URL");
            },
          }, icon("copy", 16))),
      );
    }
  };

  const unsubscribe = onEngineStatus(renderContent);
  clear(popoverRoot).append(card);
  enginePopover = card;
  enginePopover._unsub = unsubscribe;
  enginePill.setAttribute("aria-expanded", "true");
}

/**
 * Close the engine popover: stop its status updates and let it shrink back into the pill.
 */
function closeEnginePopover() {
  enginePopover._unsub();
  removeWithExit(enginePopover);
  enginePopover = null;
  enginePill.setAttribute("aria-expanded", "false");
}

onEngineStatus((status) => {
  if (status.mode === "local") {
    enginePill.dataset.state = "local";
    engineLabel.textContent = `Python ${status.serverInfo.python}`;
  } else if (status.mode === "pyodide") {
    if (status.pyodideState === "loading") {
      enginePill.dataset.state = "loading";
      engineLabel.textContent = "Loading WASM";
    } else if (status.pyodideState === "error") {
      enginePill.dataset.state = "error";
      engineLabel.textContent = "Pyodide Error";
    } else {
      enginePill.dataset.state = "pyodide";
      engineLabel.textContent = "Pyodide WASM";
    }
  } else {
    enginePill.dataset.state = "loading";
    engineLabel.textContent = "Detecting";
  }
});

document.getElementById("skip-link").addEventListener("click", (event) => {
  event.preventDefault();
  mainElement.focus();
});

menuButton.addEventListener("click", () => {
  setMenu(menuButton.getAttribute("aria-expanded") !== "true");
});

/**
 * Open the Customize drawer, with its link to the shortcuts sheet.
 */
export function openCustomizer() {
  openCustomizerDrawer({ onOpenShortcuts: openShortcutsModal });
}

themeButton.addEventListener("click", toggleTheme);
if (customizeButton) {
  customizeButton.addEventListener("click", openCustomizer);
}
enginePill.addEventListener("click", toggleEnginePopover);

SYSTEM_LIGHT.addEventListener("change", () => {
  const prefs = getPreferences();
  if (prefs.themeMode === "system") {
    applyPreferencesToDom(prefs);
    syncThemeButtonLabel(prefs);
  }
});

subscribePreferences((prefs) => {
  syncThemeButtonLabel(prefs);
});
applyPreferencesToDom(getPreferences());
syncThemeButtonLabel(getPreferences());

siteBar.addEventListener("click", (event) => {
  if (event.target.closest(".bar-link, .brand")) {
    setMenu(false);
  }
});

document.addEventListener("pointerdown", (event) => {
  if (enginePopover && !enginePopover.contains(event.target) && !enginePill.contains(event.target)) {
    closeEnginePopover();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("is-menu-open")) {
    setMenu(false);
    menuButton.focus();
    return;
  }

  const prefs = getPreferences();
  if (!prefs.customKeymap) {
    return;
  }

  const mod = event.ctrlKey || event.metaKey;
  if (mod && !event.shiftKey && !event.altKey && event.code === "Backquote") {
    // VS Code's selectTheme: a second press closes the picker again.
    event.preventDefault();
    if (dismissQuickPick()) {
      return;
    }
    openThemePicker({ onCustomize: openCustomizer });
    return;
  }
  if (mod && event.shiftKey && event.altKey && event.code === "KeyS") {
    event.preventDefault();
    openCustomizer();
    return;
  }
  if (mod && !event.shiftKey && !event.altKey && event.code === "Digit0") {
    event.preventDefault();
    resetZoom();
    toast("Zoom and code font reset");
    return;
  }
  if (mod && event.shiftKey && !event.altKey && (event.code === "Equal" || event.code === "Minus")) {
    event.preventDefault();
    let step = UI_ZOOM_KEY_STEP;
    if (event.code === "Minus") {
      step = -UI_ZOOM_KEY_STEP;
    }
    toast(`Interface zoom ${Math.round(adjustUiScale(step) * 100)}%`);
    return;
  }
  if (mod && !event.shiftKey && !event.altKey && (event.code === "Equal" || event.code === "Minus")) {
    event.preventDefault();
    let step = 1;
    if (event.code === "Minus") {
      step = -1;
    }
    toast(`Code font ${adjustFontSize(step)} px`);
  }
});

window.addEventListener("hashchange", route);

startEventLog();

(async () => {
  await detectEngine();
  await route();
})();
