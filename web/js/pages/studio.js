// Python Live Preview studio: multi-tab editor on one side, the live preview on the other.
// Typing re-traces the program after a short pause; Run without preview lives in the More menu.

import {
  h, clear, icon, modal, toast, copyToClipboard, downloadText, quickPick, fmtRelativeTime,
  removeWithExit, withViewTransition, glideSelection, REDUCED_MOTION, EASE_OUT,
} from "../dom.js";
import { createPythonEditor } from "../editor/createEditor.js";
import { findExampleById } from "../examples.js";
import { openCustomizer } from "../app.js";
import { openShortcutsModal } from "../shortcuts/shortcutSheet.js";
import { createLineCard } from "../ui/lineCard.js";
import { createMemoryView } from "../ui/memoryView.js";
import { createPaneSplitter } from "../ui/paneSplitter.js";
import {
  getPreferences,
  updatePreferences,
  subscribePreferences,
  adjustFontSize,
  openThemePicker,
} from "../preferences.js";
import {
  getEngineStatus,
  setEngineMode,
  traceCode,
  runCode,
  runTests,
  completeCode,
  inspectSymbol,
  listSnippets,
  getSnippet,
  saveSnippet,
  stopWorker,
} from "../engine.js";

const WORKSPACE_STORAGE_KEY = "optmentor_workspace_v2";
// A fresh workspace starts with this file; new tabs then count on from it (2.py, 3.py, ...).
const DEFAULT_TAB_TITLE = "1.py";
// Trace events that end a program with an error; the preview status turns red for them.
const ERROR_EVENTS = new Set(["exception", "uncaught_exception"]);
// Traces that finish sooner than this never show "Updating…", so live typing does not flicker.
const BUSY_STATUS_DELAY_MS = 160;
// Enough hits to scan at a glance; past this the query is too broad to be useful.
const FIND_RESULTS_LIMIT = 40;
// A whole project folder as tabs would bury the strip; twenty is about two screens of tabs.
const FOLDER_FILE_LIMIT = 20;
// Alt+arrow puts the preview on that side of the editor, like VS Code's split editor commands.
const ARROW_LAYOUTS = new Map([
  ["ArrowRight", "right"],
  ["ArrowLeft", "left"],
  ["ArrowDown", "below"],
  ["ArrowUp", "above"],
]);
// Phones show one pane at a time, with the view tabs and step controls under the thumb.
// The width matches the phone rules in app.css.
const PHONE_LAYOUT = matchMedia("(max-width: 767px)");
// A file tab widens open about as fast as a browser tab; closing takes two thirds of that,
// as every exit in app.css does, so the row is never waited on.
const TAB_OPEN_MS = 220;
const TAB_CLOSE_MS = 150;
// A file tab narrowed to nothing: where an opening tab starts and a closing tab ends.
const FOLDED_TAB = { width: "0px", minWidth: "0px", paddingLeft: "0px", paddingRight: "0px" };

/**
 * Create a new blank Python file tab object.
 *
 * Parameters:
 *     Optional:
 *         - title (string): Tab display filename.
 *     Default:
 *         - title: DEFAULT_TAB_TITLE ("1.py")
 * Returns:
 *     object: Tab state descriptor.
 */
function createBlankTab(title = DEFAULT_TAB_TITLE) {
  return {
    id: `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    snippetId: null,
    exampleId: null,
    title,
    code: "",
    rawInputs: [],
    testCases: [],
    testResults: [],
    trace: [],
    curStep: 0,
    runOutput: null,
    breakpoints: [],
    isDirty: false,
  };
}

/**
 * Create a tab holding a saved script from the library.
 *
 * Parameters:
 *     Mandatory:
 *         - snippet (object): Saved record { id, title, code, rawInputs, testCases }.
 * Returns:
 *     object: Tab state descriptor linked to the record by snippetId.
 */
function createSnippetTab(snippet) {
  const tab = createBlankTab(snippet.title);
  tab.snippetId = snippet.id;
  tab.code = snippet.code;
  tab.rawInputs = snippet.rawInputs || [];
  tab.testCases = snippet.testCases || [];
  return tab;
}

/**
 * Whether the preview sits below or above the editor rather than beside it.
 *
 * Parameters:
 *     Mandatory:
 *         - layout (string): "right", "left", "below" or "above".
 * Returns:
 *     boolean: True for "below" and "above".
 */
function isStackedLayout(layout) {
  return layout === "below" || layout === "above";
}

/**
 * Render the Studio page inside mainElement and mount primary controls into studioActionsHost.
 *
 * Parameters:
 *     Mandatory:
 *         - mainElement (HTMLElement): Main content container.
 *     Optional:
 *         - routeState (object): { exampleId, snippetId, autoTrace, permalink }.
 *         - studioActionsHost (HTMLElement | null): Top-bar actions container.
 *         - mobileStudioHost (HTMLElement | null): Mobile header switcher container.
 *         - studioMoreHost (HTMLElement | null): Far-right Studio more button container.
 *     Default:
 *         - routeState: {}
 *         - studioActionsHost: null
 * Returns:
 *     Promise<Function>: Cleanup callback invoked when leaving Studio.
 */
export async function studioPage(mainElement, routeState = {}, studioActionsHost = null, mobileStudioHost = null, studioMoreHost = null) {
  let prefs = getPreferences();
  const workspace = await loadWorkspaceWithRoute(routeState);

  const state = {
    tabs: workspace.tabs,
    activeTabId: workspace.activeTabId,
    isPlaying: false,
    playSpeed: 1,
    rightTab: "steps",
    mobileTab: "code",
    isBusy: false,
  };

  let playTimer = null;
  let liveTimer = null;
  let busyStatusTimer = null;
  let morePopover = null;
  let mobileTabsPopover = null;
  // The trace and step last drawn: the line card plays its working only when the user steps
  // within one run, not when live mode re-runs the code on every edit.
  let lastDrawnTrace = null;
  let lastDrawnStep = -1;
  let mobileOutputCollapsed = false;
  let lastMobileOutputCopyText = "";
  let renamingTabId = null;
  const testEditors = [];

  /**
   * Return the currently active file tab object.
   */
  function currentTab() {
    for (const eachTab of state.tabs) {
      if (eachTab.id === state.activeTabId) {
        return eachTab;
      }
    }
    return state.tabs[0];
  }

  // Hidden pickers behind Ctrl+O (files) and Ctrl+Shift+O (a folder of .py files).
  const filePicker = h("input", {
    type: "file",
    accept: ".py,.txt,text/x-python",
    multiple: true,
    hidden: true,
    onchange: async () => {
      const pickedFiles = Array.from(filePicker.files);
      filePicker.value = "";
      await openFilesAsTabs(pickedFiles);
    },
  });
  const folderPicker = h("input", {
    type: "file",
    webkitdirectory: true,
    hidden: true,
    onchange: () => openPickedFolder(),
  });

  // Top-bar controls: the Live pill leads, Refresh / Save / More follow (More serves as Option on mobile).
  const liveBtn = h("button", {
    type: "button",
    class: "btn btn-sm live-hero-btn studio-desktop-only",
    "aria-pressed": String(prefs.liveMode),
    title: "Live preview: update the steps while you type",
    onclick: () => updatePreferences({ liveMode: !getPreferences().liveMode }),
  });

  /**
   * Sync visual state and label on the primary Live Preview toggle pill.
   *
   * Parameters:
   *     Mandatory:
   *         - liveEnabled (boolean): Whether automatic Live tracing is active.
   */
  function updateLiveButtonUi(liveEnabled) {
    clear(liveBtn);
    liveBtn.setAttribute("aria-pressed", String(liveEnabled));
    let label = "Live";
    if (!liveEnabled) {
      label = "Paused";
    }
    liveBtn.append(h("span", { class: "live-dot", "aria-hidden": "true" }), label);
  }
  updateLiveButtonUi(prefs.liveMode);

  const refreshBtn = h("button", {
    type: "button",
    class: "btn btn-sm studio-desktop-only",
    "aria-label": "Reload preview",
    title: "Reload preview (Ctrl+R)",
    onclick: () => executeTrace(getPreferences().defaultStep, false),
  }, icon("refresh", 16), h("span", { class: "bar-action-label" }, "Reload"));

  const saveDirtyDot = h("span", { class: "save-dirty-dot", hidden: true });
  const saveBtn = h("button", {
    type: "button",
    class: "btn btn-sm studio-desktop-only",
    "aria-label": "Save script",
    title: "Save script (Ctrl+S)",
    onclick: () => handleSave(),
  }, icon("save", 16), h("span", { class: "bar-action-label" }, "Save"), saveDirtyDot);

  const moreBtn = h("button", {
    type: "button",
    class: "bar-icon",
    "aria-label": "More workspace actions",
    title: "More actions & tools",
    onclick: (event) => toggleMorePopover(event.currentTarget),
  }, icon("more", 19));

  if (studioActionsHost) {
    clear(studioActionsHost).append(liveBtn, refreshBtn, saveBtn);
    if (!studioMoreHost) {
      studioActionsHost.append(moreBtn);
    }
  }
  if (studioMoreHost) {
    clear(studioMoreHost).append(moreBtn);
  }

  // Phone header: the file name opens the file menu; Reload sits on the right beside theme and More.
  // The Code / Steps / Output / Tests tabs live in the bottom bar (mobileDock).
  const mobileTabButtons = {};
  const mobileTestsBadge = h("span", { class: "tab-badge", hidden: true }, "0");
  const mobileFileNameEl = h("span", { class: "mobile-file-name" }, currentTab().title);
  const mobileFileDirtyDot = h("span", { class: "file-tab-dirty", hidden: !currentTab().isDirty, "aria-hidden": "true" });
  const mobileFileTrigger = h("button", {
    type: "button",
    class: "mobile-file-trigger",
    "aria-haspopup": "menu",
    "aria-expanded": "false",
    "aria-label": `Open file tabs (${currentTab().title})`,
    onclick: (event) => toggleMobileTabsDropdown(event.currentTarget),
  }, mobileFileDirtyDot, mobileFileNameEl, icon("chevron", 14));

  const mobileViewTabs = h("div", { class: "mobile-view-tabs", role: "tablist", "aria-label": "Workspace views" });
  const mobileTabDefs = [
    { id: "code", label: "Code", iconName: "code" },
    { id: "steps", label: "Steps", iconName: "steps" },
    { id: "output", label: "Output", iconName: "terminal" },
    { id: "tests", label: "Tests", iconName: "flask", badge: mobileTestsBadge },
  ];

  for (const eachDef of mobileTabDefs) {
    const tabBtn = h("button", {
      type: "button",
      class: "mobile-view-tab",
      role: "tab",
      "aria-selected": String(eachDef.id === state.mobileTab),
      onclick: () => selectMobileTab(eachDef.id),
    },
    h("span", { class: "mobile-view-icon" }, icon(eachDef.iconName, 20), eachDef.badge || null),
    h("span", { class: "mobile-view-label" }, eachDef.label));
    mobileTabButtons[eachDef.id] = tabBtn;
    mobileViewTabs.append(tabBtn);
  }

  const mobileReloadBtn = h("button", {
    type: "button",
    class: "bar-icon mobile-reload-btn",
    "aria-label": "Reload preview",
    title: "Reload preview",
    onclick: () => executeTrace(getPreferences().defaultStep, true),
  }, icon("refresh", 20));

  if (mobileStudioHost) {
    clear(mobileStudioHost).append(mobileFileTrigger, mobileReloadBtn);
  }

  // Desktop right-pane segmented tabs (height matches left tab strip)
  const desktopTabButtons = {};
  const desktopTestsBadge = h("span", { class: "tab-badge", hidden: true }, "0");
  const segTabs = h("div", { class: "seg-tabs", role: "tablist", "aria-label": "Inspector panels" });
  const rightTabDefs = [
    { id: "steps", label: "Steps", iconName: "steps" },
    { id: "output", label: "Output", iconName: "terminal" },
    { id: "tests", label: "Tests", iconName: "flask", badge: desktopTestsBadge },
  ];

  for (const eachDef of rightTabDefs) {
    const tabBtn = h("button", {
      type: "button",
      class: "seg-tab",
      role: "tab",
      "aria-selected": String(eachDef.id === state.rightTab),
      onclick: () => selectRightTab(eachDef.id),
    }, icon(eachDef.iconName, 17), h("span", {}, eachDef.label), eachDef.badge || null);
    desktopTabButtons[eachDef.id] = tabBtn;
    segTabs.append(tabBtn);
  }

  const previewStatusText = h("span", {}, "");
  const previewStatus = h("span", { class: "preview-status", "data-state": "idle", hidden: true },
    h("span", { class: "preview-status-dot", "aria-hidden": "true" }), previewStatusText);
  const rightHeader = h("div", { class: "right-header" }, segTabs, previewStatus);
  const rightBody = h("div", { class: "right-body" });

  // Left-pane file tabs: unified segmented pill strip matching the right-pane inspector tabs.
  const tabStrip = h("div", {
    class: "tab-strip",
    role: "tablist",
    "aria-label": "Open Python files",
    onkeydown: (event) => handleTabKeydown(event),
    onwheel: (event) => scrollTabsWithWheel(event),
  });
  const tabBar = h("div", { class: "tab-bar" },
    tabStrip,
    h("button", {
      type: "button",
      class: "tab-add-btn",
      "aria-label": "New Python tab",
      title: "New Python tab (Ctrl+T)",
      onclick: () => addBlankTab(),
    }, icon("plus", 17)));
  // Tab id -> its elements. Tabs are updated in place rather than rebuilt, preserving focus.
  const tabViews = new Map();
  let shownTabId = null;

  const initialTab = currentTab();
  const editor = createPythonEditor({
    value: initialTab.code,
    label: "Python code editor",
    showMobileBar: false,
    onChange: (nextCode) => {
      const tab = currentTab();
      tab.code = nextCode;
      tab.isDirty = true;
      updateSaveIndicator();
      persistWorkspace(state);
      const latestPrefs = getPreferences();
      if (latestPrefs.liveMode) {
        clearTimeout(liveTimer);
        liveTimer = setTimeout(() => executeTrace(latestPrefs.defaultStep, true), latestPrefs.liveDebounceMs || 380);
      }
    },
    onRun: () => executeTrace(getPreferences().defaultStep, false),
    onComplete: (code, line, col) => completeCode(code, line, col),
    onInspect: (code, line, col) => inspectSymbol(code, line, col),
    onBreakpointsChange: (bpSet) => {
      const tab = currentTab();
      tab.breakpoints = Array.from(bpSet);
      persistWorkspace(state);
      renderScrubberTicks();
    },
  });
  editor.setTypography(prefs);
  editor.setBreakpoints(new Set(initialTab.breakpoints || []));

  // Real-time Output dock shown directly beneath the code editor on mobile
  const mobileOutputDrag = h("div", {
    class: "mobile-output-drag",
    role: "separator",
    "aria-orientation": "horizontal",
    "aria-label": "Resize live output panel",
  });
  const mobileOutputDot = h("span", { class: "mobile-output-dot", "data-state": "idle", "aria-hidden": "true" });
  const mobileOutputMeta = h("span", { class: "mobile-output-meta num" }, "");
  const mobileOutputCopyBtn = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon",
    "aria-label": "Copy live output",
    title: "Copy output",
    hidden: true,
    onclick: async () => {
      await copyToClipboard(lastMobileOutputCopyText);
      toast("Copied output");
    },
  }, icon("copy", 16));
  const mobileOutputToggleBtn = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon",
    "aria-label": "Collapse live output",
    "aria-expanded": "true",
    onclick: () => {
      mobileOutputCollapsed = !mobileOutputCollapsed;
      mobileLiveOutput.classList.toggle("is-collapsed", mobileOutputCollapsed);
      clear(mobileOutputToggleBtn);
      if (mobileOutputCollapsed) {
        mobileOutputToggleBtn.append(icon("up", 16));
        mobileOutputToggleBtn.setAttribute("aria-label", "Expand live output");
        mobileOutputToggleBtn.setAttribute("aria-expanded", "false");
      } else {
        mobileOutputToggleBtn.append(icon("down", 16));
        mobileOutputToggleBtn.setAttribute("aria-label", "Collapse live output");
        mobileOutputToggleBtn.setAttribute("aria-expanded", "true");
      }
    },
  }, icon("down", 16));
  const mobileOutputBody = h("div", { class: "mobile-output-body" });
  const mobileLiveOutput = h("section", { class: "mobile-live-output", "aria-label": "Live output" },
    mobileOutputDrag,
    h("div", { class: "mobile-output-head" },
      h("div", { class: "mobile-output-title-wrap" },
        mobileOutputDot,
        h("span", { class: "mobile-output-title" }, "Output"),
        mobileOutputMeta),
      h("div", { class: "mobile-output-actions" }, mobileOutputCopyBtn, mobileOutputToggleBtn)),
    mobileOutputBody);

  const paneEditor = h("section", { class: "pane-editor", "aria-label": "Code editor" }, tabBar, editor.el, mobileLiveOutput);
  setupMobileOutputResizer(mobileOutputDrag, mobileLiveOutput, paneEditor);
  const divider = h("div", {
    class: "split-divider",
    role: "separator",
    "aria-label": "Resize editor and preview panes",
  });
  const paneRight = h("section", { class: "pane-right", "aria-label": "Live preview and output" }, rightHeader, rightBody);

  const splitEl = h("div", {
    class: "studio-split",
    "data-mobile-tab": state.mobileTab,
  }, paneEditor, divider, paneRight);

  /**
   * Put the preview on one side of the editor and forget any size dragged for the old side.
   *
   * Parameters:
   *     Mandatory:
   *         - layout (string): "right", "left", "below" or "above".
   */
  function applyLayout(layout) {
    splitEl.dataset.layout = layout;
    paneEditor.style.width = "";
    paneEditor.style.height = "";
    let orientation = "vertical";
    if (isStackedLayout(layout)) {
      orientation = "horizontal";
    }
    divider.setAttribute("aria-orientation", orientation);
  }

  applyLayout(prefs.layoutSplit);

  // The Steps view: the line card above the Variables view, with a bar between them to resize
  // the two or fold the variables away. As the card works its line out, the variables each
  // value comes from light up below.
  const vizAlertHost = h("div", { class: "viz-alert-host" });
  const inputQueueHost = h("div", { class: "viz-input-host" });
  const lineCardHost = h("section", { class: "viz-pane viz-pane-card", "aria-label": "Current line" });
  const memoryPane = h("section", { class: "viz-pane viz-pane-memory", "aria-label": "Variables" });
  const jumpToLine = (line) => {
    if (PHONE_LAYOUT.matches) {
      selectMobileTab("code");
    }
    editor.jumpToLine(line);
  };
  const memoryView = createMemoryView(memoryPane, { jumpToLine });
  const lineCard = createLineCard(lineCardHost, {
    jumpToLine,
    showReads: memoryView.markReads,
    clearReads: memoryView.clearReads,
  });
  const paneStack = h("div", { class: "viz-pane-stack" });
  const paneSplitter = createPaneSplitter({
    container: paneStack,
    topPane: lineCardHost,
    bottomPane: memoryPane,
  });
  paneStack.append(lineCardHost, paneSplitter.bar, memoryPane);
  setupSplitResizer(divider, paneEditor, splitEl);

  // On a phone the step bar is one row: the first/last buttons, the speed and the button words
  // drop out (the scrubber reaches both ends), so Play can grow to a full thumb target.
  const btnFirst = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon step-end-btn",
    "aria-label": "First step",
    onclick: () => goToStep(0),
  }, icon("stepFirst", 16));
  const btnPrev = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon",
    "aria-label": "Previous step",
    onclick: () => goToStep(currentTab().curStep - 1),
  }, icon("stepPrev", 16));
  const btnPlay = h("button", {
    type: "button",
    class: "btn btn-tonal btn-sm step-play-btn",
    "aria-label": "Play steps",
    onclick: () => togglePlayback(),
  }, icon("play", 16), h("span", { class: "step-btn-label" }, "Play"));
  const btnNext = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon",
    "aria-label": "Next step",
    onclick: () => goToStep(currentTab().curStep + 1),
  }, icon("stepNext", 16));
  const btnLast = h("button", {
    type: "button",
    class: "btn btn-sm btn-icon step-end-btn",
    "aria-label": "Last step",
    onclick: () => {
      const tab = currentTab();
      goToStep(Math.max(0, tab.trace.length - 1));
    },
  }, icon("stepLast", 16));
  const btnNextBp = h("button", {
    type: "button",
    class: "btn btn-sm",
    hidden: true,
    "aria-label": "Next breakpoint",
    title: "Jump to next breakpoint line",
    onclick: () => jumpToNextBreakpoint(),
  }, icon("nextBreakpoint", 16), h("span", { class: "step-btn-label" }, "Breakpoint"));

  const speedBtn = h("button", {
    type: "button",
    class: "btn btn-sm step-speed-btn",
    onclick: () => cyclePlaySpeed(),
  }, "1×");

  const stepCounter = h("span", { class: "step-counter" }, "");
  const scrubber = h("input", {
    type: "range",
    min: "0",
    max: "0",
    value: "0",
    "aria-label": "Execution step scrubber",
    oninput: () => {
      pausePlayback();
      goToStep(Number(scrubber.value), false);
    },
    // A drag shows each step it passes as it is; where the slider is let go (or clicked, or
    // moved with an arrow key) the line plays from its first row.
    onchange: () => lineCard.replay(),
  });
  const scrubberTicks = h("div", { class: "scrubber-ticks", "aria-hidden": "true" });

  const stepDock = h("div", { class: "step-dock", hidden: true },
    h("div", { class: "scrubber-wrap" }, scrubber, scrubberTicks),
    h("div", { class: "step-dock-row" },
      h("div", { class: "step-controls" }, btnFirst, btnPrev, btnPlay, btnNext, btnLast, btnNextBp),
      h("div", { class: "step-controls" }, speedBtn, stepCounter)));

  // The error banner, the input() prompt and the queued inputs sit under the panes, by the
  // step controls.
  const tracePanel = h("div", { class: "viz-wrap" }, paneStack, vizAlertHost, inputQueueHost, stepDock);
  // Output's console is drawn again for every step; the step controls under it stay put.
  const outputBody = h("div", { class: "output-body" });
  const outputPanel = h("div", { class: "viz-wrap", hidden: true }, outputBody);
  const testsPanel = h("div", { class: "viz-wrap", hidden: true });

  rightBody.append(tracePanel, outputPanel, testsPanel);

  // Phone bottom bar: the step controls (moved here from the trace panel) above the view tabs,
  // so stepping works from the Code view too. Hidden on wider screens.
  const mobileDock = h("div", { class: "mobile-dock" }, mobileViewTabs);

  /**
   * Put the step controls where they are used: the phone bottom bar, or the foot of the Steps
   * or Output panel, whichever is shown. Runs again when the width crosses the phone
   * breakpoint and when the view changes.
   */
  function placeStepDock() {
    if (PHONE_LAYOUT.matches) {
      mobileDock.prepend(stepDock);
    } else if (state.rightTab === "output") {
      outputPanel.append(stepDock);
    } else {
      tracePanel.append(stepDock);
    }
  }
  placeStepDock();
  PHONE_LAYOUT.addEventListener("change", placeStepDock);

  const shell = h("div", { class: "studio-shell" }, splitEl, mobileDock, filePicker, folderPicker);
  clear(mainElement).append(shell);

  /**
   * Keep the mobile top-bar file dropdown label and dirty indicator synced with active tab state.
   */
  function updateMobileFileTrigger() {
    const tab = currentTab();
    mobileFileNameEl.textContent = tab.title;
    mobileFileDirtyDot.hidden = !tab.isDirty;
    mobileFileTrigger.setAttribute("aria-label", `Open file tabs (${tab.title})`);
  }

  /**
   * Update unsaved indicator dots on the Save button, mobile file dropdown, and active tab.
   */
  function updateSaveIndicator() {
    const tab = currentTab();
    saveDirtyDot.hidden = !tab.isDirty;
    updateMobileFileTrigger();
    renderTabStrip();
  }

  /**
   * Bring the file tabs in line with state.tabs: drop closed tabs, add new ones, update the rest in
   * place and keep their order. Scroll newly activated tabs into view. After the first render,
   * tabs open and close with motion, as in a browser.
   */
  function renderTabStrip() {
    const activeTabId = currentTab().id;
    const isFirstRender = tabViews.size === 0;

    const openTabIds = new Set();
    for (const eachTab of state.tabs) {
      openTabIds.add(eachTab.id);
    }
    for (const [eachTabId, eachView] of tabViews) {
      if (!openTabIds.has(eachTabId)) {
        collapseTab(eachView.el);
        tabViews.delete(eachTabId);
      }
    }

    const openedTabEls = [];
    let expectedEl = tabStrip.firstElementChild;
    for (const eachTab of state.tabs) {
      let view = tabViews.get(eachTab.id);
      if (!view) {
        view = createTabView(eachTab.id);
        tabViews.set(eachTab.id, view);
        openedTabEls.push(view.el);
      }
      updateTabView(view, eachTab, eachTab.id === activeTabId);
      // A closing tab keeps its place while it narrows away; the open tabs line up around it.
      while (expectedEl && expectedEl.classList.contains("is-leaving")) {
        expectedEl = expectedEl.nextElementSibling;
      }
      if (view.el === expectedEl) {
        expectedEl = expectedEl.nextElementSibling;
      } else {
        tabStrip.insertBefore(view.el, expectedEl);
      }
    }

    if (activeTabId !== shownTabId) {
      shownTabId = activeTabId;
      tabViews.get(activeTabId).el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }

    if (isFirstRender) {
      return;
    }
    for (const eachTabEl of openedTabEls) {
      growTab(eachTabEl);
    }
  }

  /**
   * Open a new file tab the way a browser does: it widens from nothing while the tabs after it and
   * the + button slide over, and its label fades in once there is room for it (app.css). Skipped
   * when the row already overflows, where the tab would widen out of view.
   *
   * Parameters:
   *     Mandatory:
   *         - tabEl (HTMLElement): A tab just added to the row, at its full width.
   */
  function growTab(tabEl) {
    if (REDUCED_MOTION.matches || tabStrip.scrollWidth > tabStrip.clientWidth) {
      return;
    }

    const fullWidth = `${tabEl.offsetWidth}px`;
    tabEl.animate([FOLDED_TAB, { width: fullWidth }], { duration: TAB_OPEN_MS, easing: EASE_OUT });
  }

  /**
   * Close a file tab the way a browser does: it narrows to nothing while the tabs after it slide
   * over, then leaves the row. Its label fades out first (app.css), so nothing spills as it narrows.
   *
   * Parameters:
   *     Mandatory:
   *         - tabEl (HTMLElement): The tab of a file that was just closed.
   */
  function collapseTab(tabEl) {
    // Only the open file is raised into the editor; a closing tab narrows away flat.
    tabEl.classList.remove("is-active");
    if (!REDUCED_MOTION.matches) {
      const fullWidth = `${tabEl.offsetWidth}px`;
      tabEl.animate([{ width: fullWidth }, FOLDED_TAB], { duration: TAB_CLOSE_MS, easing: EASE_OUT, fill: "forwards" });
    }
    removeWithExit(tabEl);
  }

  /**
   * Build one file tab matching the right-pane segmented tab aesthetic: code icon, label, and close button.
   * Click opens the tab, double-click renames it, middle-click closes it.
   *
   * Parameters:
   *     Mandatory:
   *         - tabId (string): The tab's id in state.tabs.
   * Returns:
   *     object: { el, nameEl, closeBtn, renameInput }, renameInput null until a rename starts.
   */
  function createTabView(tabId) {
    const fileIconEl = icon("code", 16);
    const nameEl = h("span", { class: "file-tab-name" });
    const closeBtn = h("button", {
      type: "button",
      class: "file-tab-close",
      onclick: (event) => {
        event.stopPropagation();
        closeTab(tabId);
      },
    }, h("span", { class: "file-tab-dirty", "aria-hidden": "true" }), icon("close", 14));
    const tabElement = h("div", {
      class: "file-tab",
      role: "tab",
      "data-tab-id": tabId,
      onclick: () => {
        if (tabId !== currentTab().id) {
          switchTab(tabId);
        }
      },
      ondblclick: () => {
        if (tabId === currentTab().id) {
          startRenameActiveTab();
        }
      },
      // Middle-click closes the tab as in browsers; holding back mousedown stops Windows autoscroll.
      onmousedown: (event) => {
        if (event.button === 1) {
          event.preventDefault();
        }
      },
      onauxclick: (event) => {
        if (event.button === 1 && renamingTabId !== tabId) {
          closeTab(tabId);
        }
      },
    }, fileIconEl, nameEl, closeBtn);
    return { el: tabElement, nameEl, closeBtn, renameInput: null };
  }

  /**
   * Sync one tab's elements with its state: selected and unsaved marks, label, close label, and the
   * inline rename field. Only the open file and its close button sit in the Tab-key order.
   *
   * Parameters:
   *     Mandatory:
   *         - view (object): The tab's elements from createTabView.
   *         - tab (object): The tab's state from state.tabs.
   *         - isActive (boolean): Whether this is the open file.
   */
  function updateTabView(view, tab, isActive) {
    view.el.classList.toggle("is-active", isActive);
    view.el.classList.toggle("is-dirty", tab.isDirty);
    view.el.setAttribute("aria-selected", String(isActive));
    view.el.title = tab.title;
    // Writing the same text again would re-lay out the tab on every keystroke.
    if (view.nameEl.textContent !== tab.title) {
      view.nameEl.textContent = tab.title;
    }

    let tabIndex = -1;
    if (isActive) {
      tabIndex = 0;
    }
    view.el.tabIndex = tabIndex;
    view.closeBtn.tabIndex = tabIndex;

    let closeLabel = `Close ${tab.title}`;
    if (tab.isDirty) {
      closeLabel = `Close ${tab.title}, unsaved changes`;
    }
    view.closeBtn.setAttribute("aria-label", closeLabel);
    view.closeBtn.title = closeLabel;

    const isRenaming = renamingTabId === tab.id;
    view.el.classList.toggle("is-renaming", isRenaming);
    if (isRenaming && !view.renameInput) {
      view.renameInput = createRenameInput(tab.title);
      view.nameEl.replaceWith(view.renameInput);
      view.renameInput.focus();
      view.renameInput.select();
    } else if (!isRenaming && view.renameInput) {
      view.renameInput.replaceWith(view.nameEl);
      view.renameInput = null;
    }
  }

  /**
   * Build the inline rename field. Enter keeps the typed name and Escape the old one, both handing
   * the cursor back to the editor; clicking elsewhere keeps the typed name.
   *
   * Parameters:
   *     Mandatory:
   *         - currentTitle (string): The name before renaming, e.g. "1.py".
   * Returns:
   *     HTMLInputElement: The field, filled with currentTitle.
   */
  function createRenameInput(currentTitle) {
    const renameInput = h("input", {
      type: "text",
      class: "tab-rename-input",
      value: currentTitle,
      spellcheck: "false",
      "aria-label": "Rename script tab",
      onkeydown: (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finishTabRename(renameInput.value);
          editor.focus();
        } else if (event.key === "Escape") {
          event.preventDefault();
          finishTabRename(currentTitle);
          editor.focus();
        }
      },
      onblur: () => finishTabRename(renameInput.value),
    });
    return renameInput;
  }

  /**
   * Leave inline rename mode, naming the open file nextTitle when it is not blank and is new.
   *
   * Parameters:
   *     Mandatory:
   *         - nextTitle (string): The typed name, e.g. "bubble_sort.py".
   */
  function finishTabRename(nextTitle) {
    // Enter and Escape finish first; the blur that follows the field's removal finds nothing to do.
    if (!renamingTabId) {
      return;
    }

    renamingTabId = null;
    const tab = currentTab();
    const trimmedTitle = nextTitle.trim();
    if (trimmedTitle && trimmedTitle !== tab.title) {
      tab.title = trimmedTitle;
      tab.isDirty = true;
      persistWorkspace(state);
    }
    updateSaveIndicator();
    renderEmptyHintIfNeeded();
  }

  /**
   * Keyboard for the tab row, as WAI-ARIA tabs with manual activation: arrows, Home and End move
   * focus between tabs; Enter or Space opens the focused tab, or returns to the editor from the
   * open one. Handled keys stop here, so they do not also step the trace.
   *
   * Parameters:
   *     Mandatory:
   *         - event (KeyboardEvent): A keydown inside the tab row.
   */
  function handleTabKeydown(event) {
    const tabEl = event.target;
    const hasModifier = event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
    if (tabEl.getAttribute("role") !== "tab" || hasModifier) {
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      if (tabEl.dataset.tabId === currentTab().id) {
        editor.focus();
      } else {
        switchTab(tabEl.dataset.tabId);
      }
      return;
    }

    const tabEls = Array.from(tabStrip.querySelectorAll('[role="tab"]'));
    const focusedIndex = tabEls.indexOf(tabEl);
    let nextIndex = -1;
    if (event.key === "ArrowLeft") {
      nextIndex = (focusedIndex - 1 + tabEls.length) % tabEls.length;
    } else if (event.key === "ArrowRight") {
      nextIndex = (focusedIndex + 1) % tabEls.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabEls.length - 1;
    }
    if (nextIndex === -1) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    tabEls[nextIndex].focus();
  }

  /**
   * Turn a mouse wheel over the tab row into sideways scrolling while the tabs overflow;
   * trackpads already scroll sideways, and Ctrl+wheel stays with zoom.
   *
   * Parameters:
   *     Mandatory:
   *         - event (WheelEvent): A wheel turn over the tab row.
   */
  function scrollTabsWithWheel(event) {
    const overflows = tabStrip.scrollWidth > tabStrip.clientWidth;
    if (!overflows || event.ctrlKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
      return;
    }

    event.preventDefault();
    tabStrip.scrollLeft += event.deltaY;
  }

  /**
   * Switch the editor and the preview to the open tab tabId.
   *
   * Parameters:
   *     Mandatory:
   *         - tabId (string): Target tab ID to activate.
   */
  async function switchTab(tabId) {
    pausePlayback();
    clearTimeout(liveTimer);
    renamingTabId = null;
    state.activeTabId = tabId;
    const tab = currentTab();

    editor.value = tab.code;
    editor.setBreakpoints(new Set(tab.breakpoints || []));
    persistWorkspace(state);
    renderTabStrip();
    updateTestBadges();
    renderInputQueue();
    updateSaveIndicator();

    const activePrefs = getPreferences();
    if (tab.trace.length === 0 && activePrefs.liveMode && tab.code.trim()) {
      await executeTrace(activePrefs.defaultStep, true);
    } else {
      showTraceStatus();
      renderCurrentStep();
    }

    if (state.rightTab === "output") {
      renderOutputPanel();
    } else if (state.rightTab === "tests") {
      renderTestsPanel();
    }
    // A double-click can start renaming while the first trace runs; keep the cursor in that field.
    if (!renamingTabId) {
      editor.focus();
    }
  }

  /**
   * Open a new blank Python tab named by its number: 2.py, 3.py and so on after 1.py.
   * A number already taken by another tab is skipped.
   */
  function addBlankTab() {
    pausePlayback();
    clearTimeout(liveTimer);
    const existingTitles = new Set();
    for (const eachTab of state.tabs) {
      existingTitles.add(eachTab.title);
    }

    let nextIndex = state.tabs.length + 1;
    let candidate = `${nextIndex}.py`;
    while (existingTitles.has(candidate)) {
      nextIndex += 1;
      candidate = `${nextIndex}.py`;
    }

    const created = createBlankTab(candidate);
    state.tabs.push(created);
    switchTab(created.id);
  }

  /**
   * Close a tab by ID; if the last remaining tab closes, replace it with an empty 1.py.
   *
   * Parameters:
   *     Mandatory:
   *         - tabId (string): Target tab ID to close.
   */
  function closeTab(tabId) {
    pausePlayback();
    clearTimeout(liveTimer);

    if (state.tabs.length <= 1) {
      const fresh = createBlankTab();
      state.tabs = [fresh];
      state.activeTabId = fresh.id;
      editor.value = "";
      editor.setBreakpoints(new Set());
      showTraceStatus();
      persistWorkspace(state);
      renderTabStrip();
      updateSaveIndicator();
      updateTestBadges();
      renderInputQueue();
      renderCurrentStep();
      if (state.rightTab === "output") {
        renderOutputPanel();
      } else if (state.rightTab === "tests") {
        renderTestsPanel();
      }
      editor.focus();
      return;
    }

    let removedIndex = -1;
    for (let index = 0; index < state.tabs.length; index += 1) {
      if (state.tabs[index].id === tabId) {
        removedIndex = index;
        break;
      }
    }
    if (removedIndex === -1) {
      return;
    }

    state.tabs.splice(removedIndex, 1);
    if (state.activeTabId === tabId) {
      const fallbackIdx = Math.min(removedIndex, state.tabs.length - 1);
      switchTab(state.tabs[fallbackIdx].id);
    } else {
      persistWorkspace(state);
      renderTabStrip();
    }
  }

  /**
   * Select a mobile workspace tab (Code | Steps | Output | Tests).
   *
   * Parameters:
   *     Mandatory:
   *         - tabId (string): Panel identifier ("code", "steps", "output", or "tests").
   */
  function selectMobileTab(tabId) {
    state.mobileTab = tabId;
    splitEl.dataset.mobileTab = tabId;
    for (const [key, btn] of Object.entries(mobileTabButtons)) {
      btn.setAttribute("aria-selected", String(key === tabId));
    }
    if (tabId !== "code") {
      selectRightTab(tabId);
    }
  }

  /**
   * Select a right-hand inspector panel (Steps | Output | Tests). The step controls move to
   * the foot of Steps or Output, whichever is picked.
   *
   * Parameters:
   *     Mandatory:
   *         - tabId (string): Right-pane view identifier ("steps", "output", or "tests").
   */
  function selectRightTab(tabId) {
    const previousTabBtn = desktopTabButtons[state.rightTab];
    state.rightTab = tabId;
    for (const [key, btn] of Object.entries(desktopTabButtons)) {
      btn.setAttribute("aria-selected", String(key === tabId));
    }
    glideSelection(previousTabBtn, desktopTabButtons[tabId]);
    tracePanel.hidden = tabId !== "steps";
    outputPanel.hidden = tabId !== "output";
    testsPanel.hidden = tabId !== "tests";
    placeStepDock();

    if (tabId === "steps") {
      renderCurrentStep();
    } else if (tabId === "output") {
      renderOutputPanel();
    } else if (tabId === "tests") {
      renderTestsPanel();
    }
  }

  /**
   * Update test count badges on desktop and mobile tabs.
   */
  function updateTestBadges() {
    const count = currentTab().testCases.length;
    const text = String(count);
    mobileTestsBadge.textContent = text;
    desktopTestsBadge.textContent = text;
    mobileTestsBadge.hidden = count === 0;
    desktopTestsBadge.hidden = count === 0;
  }

  /**
   * Show what the preview is doing in the right pane header: a coloured dot and a short text.
   *
   * Parameters:
   *     Mandatory:
   *         - previewState (string): "idle", "live", "paused", "busy" or "error"; picks the dot colour.
   *     Optional:
   *         - text (string): Status text; an empty text hides the status.
   *     Default:
   *         - text: ""
   */
  function setPreviewStatus(previewState, text = "") {
    previewStatus.dataset.state = previewState;
    previewStatusText.textContent = text;
    previewStatus.hidden = !text;
    mobileOutputDot.dataset.state = previewState;
    if (previewState === "busy") {
      mobileOutputMeta.textContent = text;
    } else if (previewState === "idle" && !text) {
      mobileOutputMeta.textContent = "";
    }
  }

  /**
   * Summarise the active tab's trace in the status: live or paused with its step count,
   * the line of an uncaught error, or nothing when there is no trace.
   */
  function showTraceStatus() {
    const tab = currentTab();
    if (tab.trace.length === 0) {
      setPreviewStatus("idle");
      return;
    }

    const lastStep = tab.trace[tab.trace.length - 1];
    if (ERROR_EVENTS.has(lastStep.event)) {
      setPreviewStatus("error", `Error on line ${lastStep.line || 1}`);
      return;
    }

    let stepText = `${tab.trace.length} steps`;
    if (tab.trace.length === 1) {
      stepText = "1 step";
    }
    if (getPreferences().liveMode) {
      setPreviewStatus("live", `Live · ${stepText}`);
    } else {
      setPreviewStatus("paused", `Paused · ${stepText}`);
    }
  }

  /**
   * Mark a trace or run as in flight: disable Refresh and, if it is still running after
   * BUSY_STATUS_DELAY_MS, say so in the status.
   *
   * Parameters:
   *     Mandatory:
   *         - busy (boolean): True when work starts, false when it ends.
   *     Optional:
   *         - busyText (string): Status text while busy.
   *     Default:
   *         - busyText: "Updating…"
   */
  function setBusy(busy, busyText = "Updating…") {
    state.isBusy = busy;
    refreshBtn.disabled = busy;
    clearTimeout(busyStatusTimer);
    if (busy) {
      busyStatusTimer = setTimeout(() => setPreviewStatus("busy", busyText), BUSY_STATUS_DELAY_MS);
    } else if (previewStatus.dataset.state === "busy") {
      showTraceStatus();
    }
  }

  /**
   * Run step-by-step tracing and jump to targetStep (defaults to active preference).
   *
   * Parameters:
   *     Optional:
   *         - targetStep (string | number | null): Destination step ("start", "end", or index).
   *         - preserveCodeTabOnMobile (boolean): Keep mobile view on Code when triggered by live typing.
   *     Default:
   *         - targetStep: null
   *         - preserveCodeTabOnMobile: false
   */
  async function executeTrace(targetStep = null, preserveCodeTabOnMobile = false) {
    const tab = currentTab();
    const activePrefs = getPreferences();
    let resolvedTarget = targetStep;
    if (resolvedTarget === null) {
      resolvedTarget = activePrefs.defaultStep;
    }
    pausePlayback();
    tab.runOutput = null;

    if (!editor.value.trim()) {
      tab.trace = [];
      tab.curStep = 0;
      showTraceStatus();
      editor.setStepLines(null, null);
      editor.setErrorLine(null);
      renderCurrentStep();
      return;
    }

    setBusy(true);
    try {
      const response = await traceCode({
        code: editor.value,
        rawInputs: tab.rawInputs,
        maxSteps: 1000,
      });

      if (tab.id !== currentTab().id) {
        return;
      }

      tab.trace = response.trace || [];
      if (tab.trace.length === 0) {
        tab.trace = [{
          event: "return",
          line: 1,
          func_name: "<module>",
          globals: {},
          ordered_globals: [],
          stack_to_render: [],
          heap: {},
          stdout: "",
        }];
      }

      if (resolvedTarget === "end" || resolvedTarget === null || resolvedTarget === undefined) {
        tab.curStep = tab.trace.length - 1;
      } else if (resolvedTarget === "start") {
        tab.curStep = 0;
      } else {
        tab.curStep = Math.min(Math.max(0, Number(resolvedTarget)), tab.trace.length - 1);
      }

      showTraceStatus();

      if (!preserveCodeTabOnMobile && PHONE_LAYOUT.matches) {
        selectMobileTab("steps");
      } else if (!preserveCodeTabOnMobile) {
        selectRightTab("steps");
      }

      renderInputQueue();
      renderCurrentStep();
    } catch (error) {
      toast(error.message, { isError: true });
      setPreviewStatus("error", "Preview not updated");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Run the code once without tracing and show its console output (More > Run without preview).
   */
  async function executeFastRun() {
    const tab = currentTab();
    pausePlayback();
    setBusy(true, "Running…");
    try {
      const result = await runCode({
        code: editor.value,
        rawInputs: tab.rawInputs,
      });
      tab.runOutput = result;
      if (result.error) {
        setPreviewStatus("error", `Run failed · ${result.elapsedMs} ms`);
      } else {
        setPreviewStatus("idle", `Ran in ${result.elapsedMs} ms`);
      }
      if (result.errorLine) {
        editor.setErrorLine(result.errorLine);
      } else {
        editor.setErrorLine(null);
      }
      if (PHONE_LAYOUT.matches) {
        selectMobileTab("output");
      } else {
        selectRightTab("output");
      }
      renderOutputPanel();
      renderMobileLiveOutput();
    } catch (error) {
      toast(error.message, { isError: true });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Navigate to a specific step index and update the editor, line card, variables and output.
   * Stepping shows the trace's output again after a Run without preview.
   *
   * Parameters:
   *     Mandatory:
   *         - stepIndex (number): Target 0-based execution trace step index.
   *     Optional:
   *         - canAnimate (boolean): Let the line card play its working; the scrubber passes
   *           false, since a drag would restart it on every step it passes.
   *     Default:
   *         - canAnimate: true
   */
  function goToStep(stepIndex, canAnimate = true) {
    const tab = currentTab();
    if (tab.trace.length === 0) {
      return;
    }
    tab.runOutput = null;
    tab.curStep = Math.min(Math.max(0, stepIndex), tab.trace.length - 1);
    renderCurrentStep(canAnimate);
  }

  /**
   * Show the empty preview (what to type, which keys refresh it) when the tab has no trace.
   */
  function renderEmptyHintIfNeeded() {
    const tab = currentTab();
    if (tab.trace.length > 0) {
      return;
    }
    const activePrefs = getPreferences();
    clear(vizAlertHost);
    lineCard.clear();
    paneStack.classList.add("is-idle");
    stepDock.hidden = true;
    memoryView.showEmpty({
      tabTitle: tab.title,
      liveMode: activePrefs.liveMode,
      customKeymap: activePrefs.customKeymap,
      onResumeLive: () => updatePreferences({ liveMode: true }),
    });
    renderMobileLiveOutput();
  }

  /**
   * Format a traced global value cleanly for the compact live mobile variable strip.
   *
   * Parameters:
   *     Mandatory:
   *         - encoded (any): Encoded value token or reference tuple.
   *         - heap (object): Heap map from the current execution step.
   * Returns:
   *     string: Concise single-line value summary.
   */
  function formatCompactMobileValue(encoded, heap) {
    if (encoded === null) {
      return "None";
    }
    if (typeof encoded === "boolean") {
      if (encoded) {
        return "True";
      }
      return "False";
    }
    if (typeof encoded === "number") {
      return String(encoded);
    }
    if (typeof encoded === "string") {
      return JSON.stringify(encoded);
    }
    if (!Array.isArray(encoded)) {
      return String(encoded);
    }

    const tag = encoded[0];
    if (tag === "SPECIAL_FLOAT" || tag === "IMPORTED_FAUX_PRIMITIVE") {
      return String(encoded[1]);
    }
    if (tag === "REF") {
      const targetId = String(encoded[1]);
      const rec = (heap || {})[targetId];
      if (!rec) {
        return `#${targetId}`;
      }
      const kind = rec[0];
      if (kind === "LIST") {
        return `[${Math.max(0, rec.length - 1)} items]`;
      }
      if (kind === "TUPLE") {
        return `(${Math.max(0, rec.length - 1)} items)`;
      }
      if (kind === "SET") {
        return `{${Math.max(0, rec.length - 1)} set}`;
      }
      if (kind === "DICT") {
        return `{${Math.max(0, rec.length - 1)} keys}`;
      }
      if (kind === "FUNCTION") {
        return `fn ${rec[1]}`;
      }
      if (kind === "INSTANCE_PPRINT") {
        return String(rec[2]);
      }
      if (kind === "INSTANCE") {
        return `${rec[1]}()`;
      }
      if (kind === "CLASS") {
        return `class ${rec[1]}`;
      }
      return String(rec[1] || kind);
    }
    return String(encoded[1] || tag);
  }

  /**
   * Render the real-time Output dock below the code editor on mobile viewports.
   */
  function renderMobileLiveOutput() {
    const tab = currentTab();
    const activePrefs = getPreferences();
    const step = tab.trace[tab.curStep] || null;
    const runResult = tab.runOutput;

    clear(mobileOutputBody);
    lastMobileOutputCopyText = "";
    mobileOutputCopyBtn.hidden = true;

    if (!step && !runResult) {
      mobileOutputDot.dataset.state = "idle";
      if (activePrefs.liveMode) {
        mobileOutputMeta.textContent = "Live";
        mobileOutputBody.append(h("p", { class: "mobile-output-empty" }, "Live output updates here while you type."));
      } else {
        mobileOutputMeta.textContent = "Paused";
        mobileOutputBody.append(h("p", { class: "mobile-output-empty" }, "Live preview paused. Open Option to resume or refresh."));
      }
      return;
    }

    if (runResult !== null) {
      if (runResult.error) {
        mobileOutputDot.dataset.state = "error";
        mobileOutputMeta.textContent = `Error · ${runResult.elapsedMs} ms`;
      } else {
        mobileOutputDot.dataset.state = "live";
        mobileOutputMeta.textContent = `${runResult.elapsedMs} ms`;
      }

      const chunks = [];
      if (runResult.stdout) {
        chunks.push(runResult.stdout.trimEnd());
      }
      if (runResult.stderr) {
        chunks.push(runResult.stderr.trimEnd());
      }
      const stdoutJoined = chunks.join("\n");
      if (stdoutJoined) {
        lastMobileOutputCopyText = stdoutJoined;
        mobileOutputCopyBtn.hidden = false;
        const preEl = h("pre", { class: "mobile-output-pre" }, stdoutJoined);
        mobileOutputBody.append(preEl);
      }

      if (runResult.error) {
        if (lastMobileOutputCopyText) {
          lastMobileOutputCopyText += `\n${runResult.error}`;
        } else {
          lastMobileOutputCopyText = runResult.error;
        }
        mobileOutputCopyBtn.hidden = false;
        mobileOutputBody.append(
          h("button", {
            type: "button",
            class: "mobile-output-error",
            onclick: () => {
              if (runResult.errorLine) {
                editor.jumpToLine(runResult.errorLine);
              }
            },
          }, runResult.error),
        );
      } else if (!stdoutJoined) {
        mobileOutputBody.append(h("p", { class: "mobile-output-empty" }, "Finished with no printed output."));
      }
      return;
    }

    const isErr = ERROR_EVENTS.has(step.event) || step.event === "instruction_limit_reached";
    if (isErr) {
      mobileOutputDot.dataset.state = "error";
      mobileOutputMeta.textContent = `Line ${step.line || 1}`;
    } else if (activePrefs.liveMode) {
      mobileOutputDot.dataset.state = "live";
      mobileOutputMeta.textContent = `Step ${tab.curStep + 1}/${tab.trace.length}`;
    } else {
      mobileOutputDot.dataset.state = "paused";
      mobileOutputMeta.textContent = `Step ${tab.curStep + 1}/${tab.trace.length}`;
    }

    if (step.event === "raw_input") {
      const promptInput = h("input", {
        type: "text",
        placeholder: "Type input...",
        "aria-label": step.prompt || "Program input",
      });
      mobileOutputBody.append(
        h("form", {
          class: "mobile-input-form",
          onsubmit: (event) => {
            event.preventDefault();
            tab.rawInputs.push(promptInput.value);
            persistWorkspace(state);
            executeTrace(activePrefs.defaultStep, true);
          },
        },
        h("span", { class: "small" }, step.prompt || "input():"),
        promptInput,
        h("button", { type: "submit", class: "btn btn-primary btn-sm" }, "Send")),
      );
      return;
    }

    if (step.stdout) {
      const trimmedStdout = step.stdout.trimEnd();
      lastMobileOutputCopyText = trimmedStdout;
      mobileOutputCopyBtn.hidden = false;
      const preEl = h("pre", { class: "mobile-output-pre" }, trimmedStdout);
      mobileOutputBody.append(preEl);
      requestAnimationFrame(() => {
        preEl.scrollTop = preEl.scrollHeight;
      });
    }

    if (isErr) {
      const errText = `Line ${step.line || 1}: ${step.exception_msg || "Execution error"}`;
      if (lastMobileOutputCopyText) {
        lastMobileOutputCopyText += `\n${errText}`;
      } else {
        lastMobileOutputCopyText = errText;
      }
      mobileOutputCopyBtn.hidden = false;
      mobileOutputBody.append(
        h("button", {
          type: "button",
          class: "mobile-output-error",
          onclick: () => {
            if (step.line) {
              editor.jumpToLine(step.line);
            }
          },
        }, errText),
      );
      return;
    }

    if (!step.stdout) {
      const globals = step.globals || {};
      const globalNames = step.ordered_globals || [];
      if (globalNames.length > 0) {
        const chipRow = h("div", { class: "mobile-output-vars" });
        const limit = Math.min(globalNames.length, 6);
        for (let index = 0; index < limit; index += 1) {
          const varName = globalNames[index];
          const formatted = formatCompactMobileValue(globals[varName], step.heap);
          chipRow.append(
            h("span", { class: "mobile-output-var-chip" },
              h("span", { class: "muted" }, `${varName} = `),
              h("strong", {}, formatted)),
          );
        }
        mobileOutputBody.append(chipRow);
      } else {
        mobileOutputBody.append(h("p", { class: "mobile-output-empty" }, "Executed with no output."));
      }
    }
  }

  /**
   * Render the active step across the line card, the Variables view, the editor's step arrows,
   * the step controls and, while it is shown, Output.
   *
   * Parameters:
   *     Optional:
   *         - canAnimate (boolean): Let the line card play its working when the user stepped.
   *     Default:
   *         - canAnimate: true
   */
  function renderCurrentStep(canAnimate = true) {
    const tab = currentTab();
    if (tab.trace.length === 0) {
      editor.setStepLines(null, null);
      renderEmptyHintIfNeeded();
      return;
    }

    const step = tab.trace[tab.curStep];
    let prevStep = null;
    if (tab.curStep > 0) {
      prevStep = tab.trace[tab.curStep - 1];
    }

    // An error an except clause catches is marked like any step, the way its card stays calm.
    if (ERROR_EVENTS.has(step.event) && step.line && !step.caught) {
      editor.setErrorLine(step.line);
      editor.setStepLines(null, null);
    } else {
      editor.setErrorLine(null);
      let prevLine = null;
      if (prevStep && prevStep.line) {
        prevLine = prevStep.line;
      }
      editor.setStepLines(step.line || null, prevLine);
    }

    const isStepping = tab.trace === lastDrawnTrace && tab.curStep !== lastDrawnStep;
    lastDrawnTrace = tab.trace;
    lastDrawnStep = tab.curStep;
    paneStack.classList.remove("is-idle");
    // The variables are drawn first, since the card lights up the ones its line reads.
    memoryView.render(step, prevStep);
    // Autoplay moves on faster than a line's working plays, so it shows each line worked out.
    const isCardShown = state.rightTab === "steps";
    // A statement over several lines is shown whole, so its values sit where they are written.
    const sourceLines = editor.value.split("\n");
    const firstLine = step.line || 1;
    let shownText = sourceLines[firstLine - 1];
    if (shownText !== undefined && step.endLine) {
      shownText = sourceLines.slice(firstLine - 1, step.endLine).join("\n");
    }
    lineCard.render(step, shownText, {
      animate: isStepping && canAnimate && isCardShown && !state.isPlaying,
      nextStep: tab.trace[tab.curStep + 1],
    });
    renderStepAlerts(step);

    stepDock.hidden = false;
    scrubber.max = String(Math.max(0, tab.trace.length - 1));
    scrubber.value = String(tab.curStep);
    btnFirst.disabled = tab.curStep <= 0;
    btnPrev.disabled = tab.curStep <= 0;
    btnNext.disabled = tab.curStep >= tab.trace.length - 1;
    btnLast.disabled = tab.curStep >= tab.trace.length - 1;
    // "Step " drops out on a phone, where the counter shares one row with the scrubber.
    stepCounter.replaceChildren(
      h("span", { class: "step-counter-word" }, "Step "),
      `${tab.curStep + 1} of ${tab.trace.length}`);
    renderScrubberTicks();

    if (state.rightTab === "output") {
      renderOutputPanel();
    }
    renderMobileLiveOutput();
  }

  /**
   * Render the error banner and the input() prompt under the Steps panes.
   *
   * Parameters:
   *     Mandatory:
   *         - step (object): Current execution trace step snapshot.
   */
  function renderStepAlerts(step) {
    clear(vizAlertHost);

    // Steps with an error card explain themselves there; the banner is the fallback.
    const isErrorStep = step.event === "exception" || step.event === "uncaught_exception" || step.event === "instruction_limit_reached";
    if (isErrorStep && !step.error) {
      const exceptionText = step.exception_msg || "Execution error";
      const banner = h("div", { class: "viz-banner viz-banner-error", role: "alert" },
        h("span", {}, `Line ${step.line || 1}: ${exceptionText}`));
      if (step.line) {
        banner.append(h("button", {
          type: "button",
          class: "btn btn-sm",
          onclick: () => {
            if (PHONE_LAYOUT.matches) {
              selectMobileTab("code");
            }
            editor.jumpToLine(step.line);
          },
        }, "Jump to line"));
      }
      vizAlertHost.append(banner);
    }

    if (step.event === "raw_input") {
      vizAlertHost.append(buildInputForm(step.prompt, () => executeTrace("end", true)));
    }
  }

  /**
   * A form for a program waiting on input(): the text sent is queued for the active tab and
   * the code runs again with it.
   *
   * Parameters:
   *     Mandatory:
   *         - prompt (string | undefined): The text input() was called with.
   *         - runAgain (function): Runs the code again once the text is queued.
   * Returns:
   *     HTMLElement: The form; its field takes the focus once shown.
   */
  function buildInputForm(prompt, runAgain) {
    const tab = currentTab();
    const inputField = h("input", {
      type: "text",
      placeholder: "Type input and press Enter...",
      "aria-label": prompt || "Program input",
    });
    const form = h("form", {
      class: "input-prompt-form",
      onsubmit: (event) => {
        event.preventDefault();
        tab.rawInputs.push(inputField.value);
        persistWorkspace(state);
        runAgain();
      },
    },
    h("label", {}, prompt || "input() requested:"),
    inputField,
    h("button", { type: "submit", class: "btn btn-primary btn-sm" }, "Send input"));
    setTimeout(() => inputField.focus(), 20);
    return form;
  }

  /**
   * Render queued input() chips for the active tab.
   */
  function renderInputQueue() {
    const tab = currentTab();
    clear(inputQueueHost);
    if (tab.rawInputs.length === 0) {
      return;
    }

    const bar = h("div", { class: "input-queue-bar" },
      h("span", { class: "muted" }, "Queued inputs:"));

    for (let index = 0; index < tab.rawInputs.length; index += 1) {
      const value = tab.rawInputs[index];
      bar.append(
        h("span", { class: "input-chip" },
          JSON.stringify(value),
          h("button", {
            type: "button",
            "aria-label": `Remove input ${index + 1}`,
            onclick: () => {
              tab.rawInputs.splice(index, 1);
              persistWorkspace(state);
              renderInputQueue();
            },
          }, icon("close", 13))),
      );
    }

    bar.append(h("button", {
      type: "button",
      class: "btn-link",
      onclick: () => {
        tab.rawInputs = [];
        persistWorkspace(state);
        renderInputQueue();
      },
    }, "Clear"));
    inputQueueHost.append(bar);
  }

  /**
   * Draw tick marks along the step slider for breakpoint lines.
   */
  function renderScrubberTicks() {
    const tab = currentTab();
    clear(scrubberTicks);
    const bps = editor.getBreakpoints();
    btnNextBp.hidden = bps.size === 0;
    if (bps.size === 0 || tab.trace.length <= 1) {
      return;
    }
    const maxIndex = tab.trace.length - 1;
    for (let index = 0; index < tab.trace.length; index += 1) {
      const stepLine = tab.trace[index].line;
      if (stepLine && bps.has(stepLine)) {
        const leftPct = (index / maxIndex) * 100;
        scrubberTicks.append(h("span", { class: "scrubber-tick", style: { left: `${leftPct}%` } }));
      }
    }
  }

  /**
   * Jump forward to the next step whose line has a breakpoint marker.
   */
  function jumpToNextBreakpoint() {
    const tab = currentTab();
    const bps = editor.getBreakpoints();
    if (bps.size === 0 || tab.trace.length === 0) {
      return;
    }
    for (let offset = 1; offset <= tab.trace.length; offset += 1) {
      const stepIndex = (tab.curStep + offset) % tab.trace.length;
      const lineNum = tab.trace[stepIndex].line;
      if (lineNum && bps.has(lineNum)) {
        goToStep(stepIndex);
        return;
      }
    }
    toast("No traced step hits your breakpoints.");
  }

  /**
   * Toggle automatic step playback; if already at the last step, restart from Step 1.
   */
  function togglePlayback() {
    const tab = currentTab();
    if (state.isPlaying) {
      pausePlayback();
      return;
    }
    if (tab.trace.length === 0) {
      return;
    }
    if (tab.curStep >= tab.trace.length - 1) {
      tab.curStep = 0;
      renderCurrentStep();
    }
    state.isPlaying = true;
    btnPlay.setAttribute("aria-label", "Pause steps");
    clear(btnPlay);
    btnPlay.append(icon("pause", 16), h("span", { class: "step-btn-label" }, "Pause"));
    scheduleNextPlayTick();
  }

  /**
   * Schedule the next automatic playback step advance when playing.
   */
  function scheduleNextPlayTick() {
    clearTimeout(playTimer);
    if (!state.isPlaying) {
      return;
    }
    const tab = currentTab();
    const intervalMs = Math.round(650 / state.playSpeed);
    playTimer = setTimeout(() => {
      if (!state.isPlaying) {
        return;
      }
      if (tab.curStep < tab.trace.length - 1) {
        goToStep(tab.curStep + 1);
        scheduleNextPlayTick();
      } else {
        pausePlayback();
      }
    }, intervalMs);
  }

  /**
   * Halt step playback and reset the Play/Pause toggle button.
   */
  function pausePlayback() {
    if (!state.isPlaying) {
      return;
    }
    state.isPlaying = false;
    clearTimeout(playTimer);
    btnPlay.setAttribute("aria-label", "Play steps");
    clear(btnPlay);
    btnPlay.append(icon("play", 16), h("span", { class: "step-btn-label" }, "Play"));
  }

  /**
   * Cycle automatic playback speed between 1x, 2x, and 0.5x.
   */
  function cyclePlaySpeed() {
    if (state.playSpeed === 1) {
      state.playSpeed = 2;
    } else if (state.playSpeed === 2) {
      state.playSpeed = 0.5;
    } else {
      state.playSpeed = 1;
    }
    speedBtn.textContent = `${state.playSpeed}×`;
  }

  /**
   * Render the Output tab: what the program printed up to the step shown, with what the line
   * that just ran printed tinted (as the Variables view tints what it changed), or the output
   * of the last Run without preview. A program waiting on input() gets its form here too.
   */
  function renderOutputPanel() {
    const tab = currentTab();
    clear(outputBody);
    const result = tab.runOutput;
    const step = tab.trace[tab.curStep];

    let earlier = "";
    let latest = "";
    let errorText = "";
    let metaText = "Print output shows here once the preview runs";
    let inputForm = null;
    if (result !== null) {
      earlier = result.stdout || "";
      const errorParts = [];
      for (const eachText of [result.stderr, result.error]) {
        if (eachText) {
          errorParts.push(eachText);
        }
      }
      errorText = errorParts.join("\n");
      metaText = `Ran without preview in ${result.elapsedMs} ms`;
      if (result.needInput) {
        inputForm = buildInputForm(result.prompt, () => executeFastRun());
      }
    } else if (step) {
      const printedNow = step.stdout || "";
      let printedBefore = "";
      if (tab.curStep > 0) {
        printedBefore = tab.trace[tab.curStep - 1].stdout || "";
      }
      earlier = printedNow;
      if (printedNow.startsWith(printedBefore)) {
        earlier = printedBefore;
        latest = printedNow.slice(printedBefore.length);
      }
      errorText = step.exception_msg || "";
      metaText = "Printed so far";
      if (step.event === "raw_input") {
        inputForm = buildInputForm(step.prompt, () => executeTrace("end", true));
      }
    }

    const printed = earlier + latest;
    const box = h("pre", { class: "output-box" }, earlier);
    if (latest) {
      box.append(h("mark", { class: "output-new", title: "Printed by the line that just ran" }, latest));
    }
    if (errorText) {
      if (printed && !printed.endsWith("\n")) {
        box.append("\n");
      }
      box.append(h("span", { class: "output-error" }, errorText));
    }
    if (!printed && !errorText) {
      box.classList.add("is-empty");
      box.textContent = "Nothing printed yet";
    }

    // The same mark as a value the line before changed in the Variables pane.
    const metaLabel = h("span", { class: "output-meta-label" }, metaText);
    if (latest) {
      metaLabel.append(h("span", { class: "mem-legend-item is-changed" }, "just printed"));
    }
    outputBody.append(
      h("div", { class: "output-meta" },
        metaLabel,
        h("button", {
          type: "button",
          class: "btn btn-sm",
          onclick: async () => {
            let textToCopy = printed;
            if (errorText) {
              textToCopy += `\n${errorText}`;
            }
            await copyToClipboard(textToCopy);
            toast("Copied output");
          },
        }, icon("copy", 16), "Copy")),
      box);
    if (inputForm !== null) {
      outputBody.append(inputForm);
    }
    // The newest lines are the ones to see, as in a terminal.
    box.scrollTop = box.scrollHeight;

    const status = getEngineStatus();
    if (status.mode === "pyodide" && state.isBusy) {
      outputBody.append(
        h("button", {
          type: "button",
          class: "btn btn-danger btn-sm",
          onclick: () => {
            stopWorker();
            setBusy(false);
            toast("Stopped Python worker");
          },
        }, icon("stop", 16), "Stop Python"),
      );
    }
  }

  /**
   * Render Test Cases editor cards and run/visualize controls for the active tab.
   */
  function renderTestsPanel() {
    const tab = currentTab();
    for (const eachEd of testEditors) {
      eachEd.destroy();
    }
    testEditors.length = 0;
    clear(testsPanel);

    const headerRow = h("div", { class: "step-dock-row" },
      h("span", { class: "muted small" }, "Assertions & custom test snippets"),
      h("div", { class: "btn-row" },
        h("button", {
          type: "button",
          class: "btn btn-sm",
          onclick: () => {
            tab.testCases.push("assert True");
            tab.isDirty = true;
            persistWorkspace(state);
            updateSaveIndicator();
            updateTestBadges();
            renderTestsPanel();
          },
        }, icon("plus", 16), "Add test"),
        h("button", {
          type: "button",
          class: "btn btn-sm",
          disabled: tab.testCases.length === 0,
          onclick: () => runAllTests(),
        }, icon("play", 16), "Run all")));
    testsPanel.append(headerRow);

    if (tab.testCases.length === 0) {
      testsPanel.append(
        h("div", { class: "empty-state" },
          h("p", {}, "No test cases yet. Add Python assertions to check edge cases, then preview a failing one step by step.")),
      );
      return;
    }

    const stack = h("div", { class: "tests-stack" });
    for (let index = 0; index < tab.testCases.length; index += 1) {
      const testCode = tab.testCases[index];
      const result = tab.testResults[index] || null;
      let cardClass = "test-card";
      if (result) {
        if (result.passed) {
          cardClass += " is-pass";
        } else {
          cardClass += " is-fail";
        }
      }

      const testEditor = createPythonEditor({
        value: testCode,
        label: `Test case ${index + 1}`,
        showMobileBar: false,
        showStatusBar: false,
        onChange: (nextVal) => {
          tab.testCases[index] = nextVal;
          tab.testResults[index] = null;
          tab.isDirty = true;
          persistWorkspace(state);
          updateSaveIndicator();
        },
      });
      testEditor.el.style.minHeight = "96px";
      testEditor.el.style.maxHeight = "160px";
      testEditors.push(testEditor);

      const titleNodes = [h("span", {}, `Test ${index + 1}`)];
      if (result) {
        if (result.passed) {
          titleNodes.unshift(icon("check", 17, "icon-ok"));
        } else {
          titleNodes.unshift(icon("cross", 17, "icon-bad"));
        }
      }

      const card = h("article", { class: cardClass },
        h("div", { class: "test-head" },
          h("div", { class: "test-title" }, titleNodes),
          h("div", { class: "btn-row" },
            h("button", {
              type: "button",
              class: "btn btn-sm",
              onclick: () => runSingleTest(index),
            }, "Run"),
            h("button", {
              type: "button",
              class: "btn btn-sm",
              onclick: () => previewTest(index),
            }, "Preview"),
            h("button", {
              type: "button",
              class: "btn btn-danger btn-sm btn-icon",
              "aria-label": `Delete test ${index + 1}`,
              onclick: () => {
                tab.testCases.splice(index, 1);
                tab.testResults.splice(index, 1);
                tab.isDirty = true;
                persistWorkspace(state);
                updateSaveIndicator();
                updateTestBadges();
                renderTestsPanel();
              },
            }, icon("trash", 16)))),
        testEditor.el);

      if (result) {
        let resultMessage = result.stdout || "Passed";
        let resultClass = "test-result-msg";
        if (!result.passed) {
          const failParts = [];
          if (result.stdout) {
            failParts.push(result.stdout);
          }
          if (result.error) {
            failParts.push(result.error);
          }
          resultMessage = failParts.join("\n") || "Failed";
          resultClass += " is-fail";
        }
        card.append(h("div", { class: resultClass }, resultMessage));
      }

      stack.append(card);
    }

    testsPanel.append(stack);
  }

  /**
   * Execute a single test assertion at index against the active tab script.
   *
   * Parameters:
   *     Mandatory:
   *         - index (number): Zero-based index inside tab.testCases.
   */
  async function runSingleTest(index) {
    const tab = currentTab();
    try {
      const response = await runTests({
        code: editor.value,
        testCases: [tab.testCases[index]],
      });
      if (response.results && response.results[0]) {
        tab.testResults[index] = response.results[0];
        renderTestsPanel();
      }
    } catch (error) {
      toast(error.message, { isError: true });
    }
  }

  /**
   * Execute every assertion in tab.testCases and update the Tests panel cards.
   */
  async function runAllTests() {
    const tab = currentTab();
    try {
      const response = await runTests({
        code: editor.value,
        testCases: tab.testCases,
      });
      tab.testResults = response.results || [];
      renderTestsPanel();
    } catch (error) {
      toast(error.message, { isError: true });
    }
  }

  /**
   * Trace the file followed by one test case and show it in the Steps view.
   *
   * Parameters:
   *     Mandatory:
   *         - index (number): Position of the test in the active tab's testCases.
   */
  async function previewTest(index) {
    const tab = currentTab();
    const combined = `${editor.value.trimEnd()}\n\n# Test ${index + 1}\n${tab.testCases[index]}`;
    try {
      const response = await traceCode({
        code: combined,
        rawInputs: tab.rawInputs,
      });
      tab.trace = response.trace || [];
      tab.curStep = Math.max(0, tab.trace.length - 1);
      setPreviewStatus("paused", `Test ${index + 1} · ${tab.trace.length} steps`);
      if (PHONE_LAYOUT.matches) {
        selectMobileTab("steps");
      } else {
        selectRightTab("steps");
      }
      renderCurrentStep();
    } catch (error) {
      toast(error.message, { isError: true });
    }
  }

  /**
   * Save the active tab script, queued inputs, and tests into the Library store.
   */
  async function handleSave() {
    const tab = currentTab();
    try {
      const saved = await saveSnippet({
        id: tab.snippetId,
        title: tab.title || DEFAULT_TAB_TITLE,
        code: editor.value,
        rawInputs: tab.rawInputs,
        testCases: tab.testCases,
      });
      tab.snippetId = saved.id;
      tab.title = saved.title;
      tab.isDirty = false;
      persistWorkspace(state);
      updateSaveIndicator();
      toast(`Saved ${saved.title}`);
    } catch (error) {
      toast(error.message, { isError: true });
    }
  }

  /**
   * Generate a shareable permalink hash containing script, step, inputs, and tests.
   */
  async function handleShare() {
    const tab = currentTab();
    const params = new URLSearchParams();
    params.set("code", editor.value);
    params.set("curInstr", String(tab.curStep));
    params.set("mode", "display");
    params.set("py", "pyodide");
    params.set("rawInputLstJSON", JSON.stringify(tab.rawInputs));
    if (tab.testCases.length > 0) {
      params.set("testCasesJSON", JSON.stringify(tab.testCases));
    }
    const baseUrl = window.location.href.split("#")[0];
    const shareUrl = `${baseUrl}#${params.toString()}`;
    try {
      await copyToClipboard(shareUrl);
      toast("Copied permalink to clipboard");
    } catch {
      toast("Permalink updated in address bar");
      history.replaceState(null, "", `#${params.toString()}`);
    }
  }

  /**
   * Open files as new tabs and switch to the first of them.
   *
   * Parameters:
   *     Mandatory:
   *         - files (Array<File>): Files to open, in tab order.
   */
  async function openFilesAsTabs(files) {
    let firstTab = null;
    for (const eachFile of files) {
      const tab = createBlankTab(eachFile.name || "script.py");
      tab.code = (await eachFile.text()).replace(/\r\n/g, "\n");
      state.tabs.push(tab);
      if (!firstTab) {
        firstTab = tab;
      }
    }
    if (firstTab) {
      await switchTab(firstTab.id);
    }
  }

  /**
   * Open the .py files of the folder chosen in the folder picker (Ctrl+Shift+O).
   * Files nearest the top of the folder come first, so main.py beats a nested venv.
   */
  async function openPickedFolder() {
    const pythonFiles = [];
    for (const eachFile of folderPicker.files) {
      if (eachFile.name.toLowerCase().endsWith(".py")) {
        pythonFiles.push(eachFile);
      }
    }
    folderPicker.value = "";
    if (pythonFiles.length === 0) {
      toast("No .py files in that folder");
      return;
    }

    pythonFiles.sort((left, right) => {
      const depthGap = left.webkitRelativePath.split("/").length - right.webkitRelativePath.split("/").length;
      if (depthGap !== 0) {
        return depthGap;
      }
      return left.webkitRelativePath.localeCompare(right.webkitRelativePath);
    });
    if (pythonFiles.length > FOLDER_FILE_LIMIT) {
      toast(`Opened the first ${FOLDER_FILE_LIMIT} of ${pythonFiles.length} Python files`);
    }
    await openFilesAsTabs(pythonFiles.slice(0, FOLDER_FILE_LIMIT));
  }

  /**
   * Pick a saved script from the library and open it in a tab (Ctrl+Shift+M).
   */
  async function openRecentScript() {
    let snippets = [];
    try {
      snippets = await listSnippets();
    } catch (error) {
      toast(error.message, { isError: true });
      return;
    }
    if (snippets.length === 0) {
      toast("No saved scripts yet. Ctrl+S saves the current tab.");
      return;
    }

    const items = [];
    for (const eachSnippet of snippets) {
      items.push({
        id: eachSnippet.id,
        label: eachSnippet.title,
        detail: `Updated ${fmtRelativeTime(eachSnippet.updatedAt)}`,
        leading: icon("history", 16),
      });
    }
    const picked = await quickPick({ items, placeholder: "Open a saved script" });
    if (!picked) {
      return;
    }

    for (const eachTab of state.tabs) {
      if (eachTab.snippetId === picked.id) {
        await switchTab(eachTab.id);
        return;
      }
    }
    try {
      const tab = createSnippetTab(await getSnippet(picked.id));
      state.tabs.push(tab);
      await switchTab(tab.id);
    } catch (error) {
      toast(error.message, { isError: true });
    }
  }

  /**
   * Close all tabs and reset workspace to a single empty 1.py (Ctrl+Shift+W).
   */
  function closeAllTabs() {
    pausePlayback();
    clearTimeout(liveTimer);
    renamingTabId = null;
    const fresh = createBlankTab();
    state.tabs = [fresh];
    state.activeTabId = fresh.id;
    editor.value = "";
    editor.setBreakpoints(new Set());
    showTraceStatus();
    persistWorkspace(state);
    renderTabStrip();
    updateSaveIndicator();
    updateTestBadges();
    renderInputQueue();
    renderCurrentStep();
    editor.focus();
  }

  /**
   * Switch active file tab by relative index (-1 or +1, wrapping around).
   *
   * Parameters:
   *     Mandatory:
   *         - delta (number): Relative tab offset (-1 for previous, +1 for next).
   */
  function switchRelativeTab(delta) {
    if (state.tabs.length <= 1) {
      return;
    }
    let curIndex = 0;
    for (let index = 0; index < state.tabs.length; index += 1) {
      if (state.tabs[index].id === state.activeTabId) {
        curIndex = index;
        break;
      }
    }
    const nextIndex = (curIndex + delta + state.tabs.length) % state.tabs.length;
    switchTab(state.tabs[nextIndex].id);
  }

  /**
   * Enter inline rename mode on desktop (F2) or open a clean rename modal on mobile.
   */
  async function startRenameActiveTab() {
    if (window.innerWidth > 767) {
      renamingTabId = currentTab().id;
      renderTabStrip();
      return;
    }

    const tab = currentTab();
    const inputEl = h("input", {
      type: "text",
      value: tab.title,
      spellcheck: "false",
      "aria-label": "Tab filename",
      onkeydown: (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          const modalNode = inputEl.closest(".modal");
          if (modalNode) {
            const primaryBtn = modalNode.querySelector(".modal-footer .btn-primary");
            if (primaryBtn) {
              primaryBtn.click();
            }
          }
        }
      },
    });
    setTimeout(() => {
      inputEl.focus();
      inputEl.select();
    }, 30);

    const confirmed = await modal({
      title: "Rename file tab",
      body: inputEl,
      actions: [
        { label: "Cancel", value: false },
        { label: "Rename", value: true, primary: true },
      ],
    });
    if (confirmed) {
      const nextTitle = inputEl.value.trim();
      if (nextTitle && nextTitle !== tab.title) {
        tab.title = nextTitle;
        tab.isDirty = true;
        persistWorkspace(state);
      }
      updateSaveIndicator();
      renderEmptyHintIfNeeded();
    }
  }

  /**
   * Close mobile file tabs dropdown if open.
   */
  function closeMobileTabsDropdown() {
    if (mobileTabsPopover) {
      removeWithExit(mobileTabsPopover);
      mobileTabsPopover = null;
    }
    mobileFileTrigger.setAttribute("aria-expanded", "false");
  }

  /**
   * Open anchored dropdown menu listing all open file tabs and tab actions on mobile.
   *
   * Parameters:
   *     Mandatory:
   *         - anchorEl (HTMLElement): Button element anchoring the popover menu.
   */
  function toggleMobileTabsDropdown(anchorEl) {
    if (mobileTabsPopover) {
      closeMobileTabsDropdown();
      return;
    }
    if (morePopover) {
      removeWithExit(morePopover);
      morePopover = null;
    }

    const rect = anchorEl.getBoundingClientRect();
    const listWrap = h("div", { class: "mobile-tab-list" });

    const renderDropdown = () => {
      clear(listWrap);
      for (const eachTab of state.tabs) {
        const isActive = eachTab.id === state.activeTabId;
        let dirtyEl = null;
        if (eachTab.isDirty) {
          dirtyEl = h("span", { class: "file-tab-dirty", title: "Unsaved changes" });
        }
        const rowEl = h("div", { class: "mobile-tab-option", "data-active": String(isActive) },
          h("button", {
            type: "button",
            class: "mobile-tab-pick",
            onclick: () => {
              closeMobileTabsDropdown();
              if (eachTab.id !== state.activeTabId) {
                switchTab(eachTab.id);
              }
            },
          },
          h("span", { class: "mobile-tab-option-name" }, eachTab.title),
          dirtyEl),
          h("button", {
            type: "button",
            class: "mobile-tab-close",
            "aria-label": `Close ${eachTab.title}`,
            onclick: (event) => {
              event.stopPropagation();
              closeTab(eachTab.id);
              if (state.tabs.length <= 1) {
                closeMobileTabsDropdown();
              } else {
                renderDropdown();
              }
            },
          }, icon("close", 15)));
        listWrap.append(rowEl);
      }
    };
    renderDropdown();

    const footerActions = h("div", { class: "popover-actions", style: { borderBottom: "0", paddingBottom: "0" } },
      h("button", {
        type: "button",
        class: "popover-action",
        onclick: () => {
          closeMobileTabsDropdown();
          addBlankTab();
        },
      }, icon("plus", 16), "New tab"),
      h("button", {
        type: "button",
        class: "popover-action",
        onclick: () => {
          closeMobileTabsDropdown();
          startRenameActiveTab();
        },
      }, icon("edit", 16), "Rename active tab"),
      h("button", {
        type: "button",
        class: "popover-action",
        onclick: () => {
          closeMobileTabsDropdown();
          filePicker.click();
        },
      }, icon("openFile", 16), "Open .py file…"));

    const popoverRoot = document.getElementById("popover-root");
    const card = h("div", {
      class: "popover-card mobile-tabs-dropdown",
      style: {
        top: `${rect.bottom + 8}px`,
        left: `${Math.max(8, Math.min(rect.left, window.innerWidth - 270))}px`,
      },
    },
    listWrap,
    h("div", { class: "popover-divider", role: "separator" }),
    footerActions);

    clear(popoverRoot).append(card);
    mobileTabsPopover = card;
    mobileFileTrigger.setAttribute("aria-expanded", "true");
  }

  /**
   * Collect the lines of all open tabs that contain the query, ignoring case.
   *
   * Parameters:
   *     Mandatory:
   *         - query (string): Text to look for, e.g. "append".
   * Returns:
   *     Array: Up to FIND_RESULTS_LIMIT quick pick items { id, label, detail, mono, tabId, line };
   *     empty for an empty query.
   */
  function findLinesInTabs(query) {
    const matches = [];
    if (!query) {
      return matches;
    }

    const needle = query.toLowerCase();
    for (const eachTab of state.tabs) {
      for (const [index, lineText] of eachTab.code.split("\n").entries()) {
        if (!lineText.toLowerCase().includes(needle)) {
          continue;
        }
        matches.push({
          id: `${eachTab.id}:${index + 1}`,
          label: lineText.trim(),
          detail: `${eachTab.title}:${index + 1}`,
          mono: true,
          tabId: eachTab.id,
          line: index + 1,
        });
        if (matches.length >= FIND_RESULTS_LIMIT) {
          return matches;
        }
      }
    }
    return matches;
  }

  /**
   * Search every open tab and jump to the picked line (Ctrl+Alt+F).
   */
  async function openFindInTabs() {
    const picked = await quickPick({
      items: findLinesInTabs,
      placeholder: "Search open tabs",
      emptyText: (query) => {
        if (!query) {
          return "Type to search every open tab";
        }
        return "No matching lines in open tabs";
      },
    });
    if (!picked) {
      return;
    }

    if (picked.tabId !== state.activeTabId) {
      await switchTab(picked.tabId);
    }
    if (PHONE_LAYOUT.matches) {
      selectMobileTab("code");
    }
    editor.jumpToLine(picked.line);
  }

  /**
   * Open unified Option / More actions + settings popover anchored to Anchor.
   *
   * Parameters:
   *     Mandatory:
   *         - anchorEl (HTMLElement): Toolbar button anchoring the popover menu.
   */
  function toggleMorePopover(anchorEl) {
    if (morePopover) {
      removeWithExit(morePopover);
      morePopover = null;
      return;
    }
    closeMobileTabsDropdown();

    const tab = currentTab();
    const activePrefs = getPreferences();
    const isMobileView = PHONE_LAYOUT.matches;
    const rect = anchorEl.getBoundingClientRect();
    const closeMenu = () => {
      if (morePopover) {
        removeWithExit(morePopover);
        morePopover = null;
      }
    };

    /**
     * Build one menu row that closes the menu, then runs its action.
     */
    const menuAction = (iconName, label, onSelect, keys = "") => {
      let keyHint = null;
      if (keys && !isMobileView) {
        keyHint = h("span", { class: "popover-action-key" }, keys);
      }
      return h("button", {
        type: "button",
        class: "popover-action",
        onclick: () => {
          closeMenu();
          onSelect();
        },
      }, icon(iconName, 16), h("span", {}, label), keyHint);
    };

    /**
     * Show a custom-keymap shortcut only while the keymap is on.
     */
    const keymapKeys = (keys) => {
      if (activePrefs.customKeymap) {
        return keys;
      }
      return "";
    };

    const mobileHeaderNodes = [];
    if (isMobileView) {
      const mobileNavStrip = h("div", { class: "mobile-nav-pills", role: "navigation", "aria-label": "Pages" },
        h("a", {
          href: "#/",
          class: "mobile-nav-pill is-current",
          "aria-current": "page",
          onclick: () => closeMenu(),
        }, "Studio"),
        h("a", {
          href: "#/examples",
          class: "mobile-nav-pill",
          onclick: () => closeMenu(),
        }, "Examples"),
        h("a", {
          href: "#/library",
          class: "mobile-nav-pill",
          onclick: () => closeMenu(),
        }, "Library"));

      const liveSwitch = h("input", {
        type: "checkbox",
        class: "switch",
        role: "switch",
        checked: activePrefs.liveMode,
        onchange: () => updatePreferences({ liveMode: liveSwitch.checked }),
      });

      // Reload lives in the phone header, so the sheet only carries the Live switch.
      mobileHeaderNodes.push(
        mobileNavStrip,
        h("label", { class: "popover-row" }, h("span", {}, "Live preview"), liveSwitch),
        h("div", { class: "popover-divider", role: "separator" }),
      );
    }

    const actionList = h("div", { class: "popover-actions" });
    if (isMobileView) {
      actionList.append(menuAction("plus", "New file tab", () => addBlankTab()));
    }
    actionList.append(
      menuAction("openFile", "Open file…", () => filePicker.click(), keymapKeys("Ctrl+O")),
      menuAction("folderOpen", "Open folder…", () => folderPicker.click(), keymapKeys("Ctrl+Shift+O")),
      menuAction("history", "Open recent…", () => openRecentScript(), keymapKeys("Ctrl+Shift+M")),
      menuAction("save", "Save to library", () => handleSave(), "Ctrl+S"),
      menuAction("edit", "Rename tab", () => startRenameActiveTab(), keymapKeys("F2")),
      menuAction("download", "Download .py", () => {
        let filename = (tab.title || DEFAULT_TAB_TITLE).trim();
        if (!filename.endsWith(".py")) {
          filename += ".py";
        }
        downloadText(filename, editor.value);
      }),
      menuAction("share", "Copy share link", () => handleShare()),
      h("div", { class: "popover-divider", role: "separator" }),
      menuAction("format", "Format document", () => {
        if (editor.formatCode()) {
          toast("Formatted document");
        } else {
          toast("Document already clean");
        }
      }, "Ctrl+Shift+F"),
      menuAction("search", "Find in file…", () => {
        // The find bar sits on top of the editor, which a phone shows only in the Code view.
        if (isMobileView) {
          selectMobileTab("code");
        }
        editor.openFindBar("find");
      }, "Ctrl+F"),
      menuAction("edit", "Replace in file…", () => {
        if (isMobileView) {
          selectMobileTab("code");
        }
        editor.openFindBar("replace");
      }, "Ctrl+H"),
      menuAction("search", "Find in open tabs…", () => openFindInTabs(), keymapKeys("Ctrl+Alt+F")),
      menuAction("terminal", "Run without preview", () => executeFastRun()),
      h("div", { class: "popover-divider", role: "separator" }),
      menuAction("sliders", "Customize…", openCustomizer, keymapKeys("Ctrl+Shift+Alt+S")),
      menuAction("palette", "Color theme…", () => openThemePicker(), keymapKeys("Ctrl+`")),
    );
    // A phone has no keyboard to take shortcuts.
    if (!isMobileView) {
      actionList.append(menuAction("keyboard", "Keyboard shortcuts", () => openShortcutsModal()));
    }

    const fontSizeOutput = h("output", { class: "num", "aria-live": "polite" }, `${activePrefs.fontSize} px`);
    const fontStepper = h("div", { class: "popover-stepper" },
      h("button", {
        type: "button",
        class: "btn btn-sm btn-icon",
        "aria-label": "Smaller code font",
        onclick: () => {
          fontSizeOutput.textContent = `${adjustFontSize(-1)} px`;
        },
      }, icon("minus", 16)),
      fontSizeOutput,
      h("button", {
        type: "button",
        class: "btn btn-sm btn-icon",
        "aria-label": "Larger code font",
        onclick: () => {
          fontSizeOutput.textContent = `${adjustFontSize(1)} px`;
        },
      }, icon("plus", 16)));

    const status = getEngineStatus();
    let runtimeSummary = "Pyodide WASM";
    if (status.mode === "local" && status.serverInfo) {
      runtimeSummary = `Python ${status.serverInfo.python}`;
    }

    const runtimeNodes = [
      h("div", { class: "popover-row" }, h("span", { class: "muted" }, "Runtime"), h("span", { class: "small" }, runtimeSummary)),
    ];
    if (isMobileView && status.localAvailable) {
      let targetEngine = "local";
      let switchBtnLabel = "Use Local Python";
      if (status.mode === "local") {
        targetEngine = "pyodide";
        switchBtnLabel = "Use Browser Pyodide";
      }
      runtimeNodes.push(
        h("div", { class: "popover-row" },
          h("button", {
            type: "button",
            class: "btn btn-sm",
            style: { width: "100%" },
            onclick: () => {
              setEngineMode(targetEngine);
              closeMenu();
            },
          }, switchBtnLabel)),
      );
    }
    if (isMobileView && status.serverInfo && status.serverInfo.lanUrl) {
      runtimeNodes.push(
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

    const popoverRoot = document.getElementById("popover-root");
    const card = h("div", { class: "popover-card" },
    mobileHeaderNodes,
    actionList,
    h("div", { class: "popover-row" }, h("span", {}, "Code font size"), fontStepper),
    runtimeNodes);

    if (!isMobileView) {
      card.style.top = `${rect.bottom + 8}px`;
      card.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
      clear(popoverRoot).append(card);
      morePopover = card;
      return;
    }

    // On a phone the menu is a sheet from the bottom edge, in reach of the thumb. A tap on the
    // dimmed page closes it without reaching the control underneath.
    card.classList.add("is-sheet");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "More actions");
    const sheetBackdrop = h("div", {
      class: "sheet-backdrop",
      onclick: (event) => {
        if (event.target === sheetBackdrop) {
          closeMenu();
        }
      },
    }, card);
    clear(popoverRoot).append(sheetBackdrop);
    morePopover = sheetBackdrop;
  }

  const closeMoreOnOutside = (event) => {
    if (morePopover && !morePopover.contains(event.target) && !moreBtn.contains(event.target)) {
      removeWithExit(morePopover);
      morePopover = null;
    }
    if (mobileTabsPopover && !mobileTabsPopover.contains(event.target) && !mobileFileTrigger.contains(event.target)) {
      closeMobileTabsDropdown();
    }
  };
  document.addEventListener("pointerdown", closeMoreOnOutside);

  const unsubscribeStudioPrefs = subscribePreferences((nextPrefs) => {
    const previousPrefs = prefs;
    prefs = nextPrefs;
    editor.setTypography(nextPrefs);
    updateLiveButtonUi(nextPrefs.liveMode);

    if (nextPrefs.layoutSplit !== previousPrefs.layoutSplit) {
      withViewTransition(() => applyLayout(nextPrefs.layoutSplit));
    }

    const turnedLiveOn = nextPrefs.liveMode && !previousPrefs.liveMode;
    if (turnedLiveOn && editor.value.trim()) {
      executeTrace(nextPrefs.defaultStep, true);
      return;
    }

    if (!state.isBusy) {
      showTraceStatus();
    }
    renderCurrentStep();
  });

  const onStudioKeydown = (event) => {
    const activePrefs = getPreferences();
    const tab = currentTab();
    const target = event.target;
    const inInput = target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT" || target.tagName === "SELECT");
    const mod = event.ctrlKey || event.metaKey;

    if (event.key === "Escape" && (morePopover || mobileTabsPopover)) {
      event.preventDefault();
      if (morePopover) {
        removeWithExit(morePopover);
        morePopover = null;
      }
      closeMobileTabsDropdown();
      return;
    }

    if (activePrefs.customKeymap) {
      if (mod && !event.shiftKey && !event.altKey && event.code === "KeyR") {
        event.preventDefault();
        executeTrace(activePrefs.defaultStep, false);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.code === "KeyE") {
        // VS Code's debug.stop: end a running program, or stop stepping playback.
        event.preventDefault();
        if (state.isBusy) {
          stopWorker();
          setBusy(false);
          toast("Stopped the running program");
        } else if (state.isPlaying) {
          pausePlayback();
        }
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.code === "KeyS") {
        event.preventDefault();
        handleSave();
        return;
      }
      if (mod && !event.altKey && event.code === "KeyO") {
        event.preventDefault();
        if (event.shiftKey) {
          folderPicker.click();
        } else {
          filePicker.click();
        }
        return;
      }
      if (mod && event.shiftKey && !event.altKey && event.code === "KeyM") {
        event.preventDefault();
        openRecentScript();
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && (event.code === "KeyT" || event.code === "KeyN")) {
        event.preventDefault();
        addBlankTab();
        return;
      }
      if (mod && event.shiftKey && !event.altKey && event.code === "KeyW") {
        event.preventDefault();
        closeAllTabs();
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.key === "PageUp") {
        event.preventDefault();
        switchRelativeTab(-1);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.key === "PageDown") {
        event.preventDefault();
        switchRelativeTab(1);
        return;
      }
      if (event.key === "F2" && !mod && !event.altKey && !event.shiftKey && !renamingTabId && !document.querySelector(":is(.modal-backdrop, .quick-pick-backdrop):not(.is-leaving)")) {
        event.preventDefault();
        startRenameActiveTab();
        return;
      }
      if (mod && event.altKey && !event.shiftKey && event.code === "KeyF") {
        event.preventDefault();
        openFindInTabs();
        return;
      }
      if (mod && event.shiftKey && !event.altKey && event.code === "KeyZ") {
        event.preventDefault();
        if (PHONE_LAYOUT.matches) {
          selectMobileTab("output");
        } else {
          selectRightTab("output");
        }
        return;
      }
      // VS Code's split editor right / left / down / up: Alt+arrow puts the preview on that side.
      const arrowLayout = ARROW_LAYOUTS.get(event.key);
      if (arrowLayout && event.altKey && !mod && !event.shiftKey) {
        event.preventDefault();
        updatePreferences({ layoutSplit: arrowLayout });
        return;
      }
    } else if (mod && !event.shiftKey && !event.altKey && event.code === "KeyS") {
      event.preventDefault();
      handleSave();
      return;
    }

    if (tab.trace.length === 0) {
      return;
    }

    if (event.altKey && !mod) {
      if (event.key === "," || event.code === "Comma") {
        event.preventDefault();
        pausePlayback();
        goToStep(tab.curStep - 1);
        return;
      }
      if (event.key === "." || event.code === "Period") {
        event.preventDefault();
        pausePlayback();
        goToStep(tab.curStep + 1);
        return;
      }
      // Shift+Alt+arrows select a column in the editor, so only Alt alone steps.
      if (!activePrefs.customKeymap && !event.shiftKey && event.key === "ArrowLeft") {
        event.preventDefault();
        pausePlayback();
        goToStep(tab.curStep - 1);
        return;
      }
      if (!activePrefs.customKeymap && !event.shiftKey && event.key === "ArrowRight") {
        event.preventDefault();
        pausePlayback();
        goToStep(tab.curStep + 1);
        return;
      }
    }

    if (inInput || mod || event.altKey) {
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      pausePlayback();
      goToStep(tab.curStep - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      pausePlayback();
      goToStep(tab.curStep + 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      pausePlayback();
      goToStep(0);
    } else if (event.key === "End") {
      event.preventDefault();
      pausePlayback();
      goToStep(tab.trace.length - 1);
    }
  };
  document.addEventListener("keydown", onStudioKeydown);

  renderTabStrip();
  updateSaveIndicator();
  updateTestBadges();
  renderInputQueue();

  if (workspace.autoTrace && initialTab.code.trim()) {
    await executeTrace(workspace.targetStep, true);
  } else if (prefs.liveMode && initialTab.code.trim()) {
    await executeTrace(prefs.defaultStep, true);
  } else {
    renderCurrentStep();
  }

  return () => {
    pausePlayback();
    clearTimeout(liveTimer);
    clearTimeout(busyStatusTimer);
    unsubscribeStudioPrefs();
    document.removeEventListener("pointerdown", closeMoreOnOutside);
    document.removeEventListener("keydown", onStudioKeydown);
    PHONE_LAYOUT.removeEventListener("change", placeStepDock);
    if (morePopover) {
      removeWithExit(morePopover);
    }
    closeMobileTabsDropdown();
    if (studioActionsHost) {
      clear(studioActionsHost);
    }
    if (studioMoreHost) {
      clear(studioMoreHost);
    }
    if (mobileStudioHost) {
      clear(mobileStudioHost);
    }
    editor.destroy();
  };
}

/**
 * Enable smooth rAF-coalesced vertical drag-resizing of the mobile live Output dock below the editor.
 *
 * Parameters:
 *     Mandatory:
 *         - handleElement (HTMLElement): Drag handle bar above the mobile Output header.
 *         - dockElement (HTMLElement): Mobile live Output dock whose height is adjusted.
 *         - containerElement (HTMLElement): Parent editor pane providing height bounds.
 */
function setupMobileOutputResizer(handleElement, dockElement, containerElement) {
  let startY = 0;
  let startHeight = 0;
  let minHeight = 88;
  let maxHeight = 240;
  let latestY = 0;
  let lastAppliedHeight = -1;
  let pendingFrame = 0;
  let dragging = false;

  const applyFrameHeight = () => {
    pendingFrame = 0;
    const nextHeight = Math.round(
      Math.min(maxHeight, Math.max(minHeight, startHeight - (latestY - startY))),
    );
    if (nextHeight !== lastAppliedHeight) {
      lastAppliedHeight = nextHeight;
      dockElement.style.height = `${nextHeight}px`;
    }
  };

  handleElement.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    handleElement.setPointerCapture(event.pointerId);
    const containerRect = containerElement.getBoundingClientRect();
    const dockRect = dockElement.getBoundingClientRect();
    startY = event.clientY;
    latestY = event.clientY;
    startHeight = dockRect.height;
    minHeight = 88;
    maxHeight = Math.max(120, containerRect.height * 0.62);
    lastAppliedHeight = Math.round(startHeight);
    dragging = true;
    dockElement.classList.remove("is-collapsed");
    handleElement.classList.add("is-dragging");
    document.documentElement.classList.add("is-split-resizing");
  });

  handleElement.addEventListener("pointermove", (event) => {
    if (!dragging) {
      return;
    }
    latestY = event.clientY;
    if (pendingFrame === 0) {
      pendingFrame = requestAnimationFrame(applyFrameHeight);
    }
  });

  const endDrag = (event) => {
    if (!dragging) {
      return;
    }
    if (pendingFrame !== 0) {
      cancelAnimationFrame(pendingFrame);
      pendingFrame = 0;
    }
    applyFrameHeight();
    dragging = false;
    handleElement.classList.remove("is-dragging");
    document.documentElement.classList.remove("is-split-resizing");
    if (event && handleElement.hasPointerCapture(event.pointerId)) {
      handleElement.releasePointerCapture(event.pointerId);
    }
  };

  handleElement.addEventListener("pointerup", endDrag);
  handleElement.addEventListener("pointercancel", endDrag);
}

/**
 * Load open tabs from localStorage and apply any incoming route (permalink, example, or snippet).
 *
 * Parameters:
 *     Mandatory:
 *         - routeState (object): Parsed URL route parameters ({ exampleId, snippetId, autoTrace, permalink }).
 * Returns:
 *     Promise<object>: Initial workspace state ({ tabs, activeTabId, autoTrace, targetStep }).
 */
async function loadWorkspaceWithRoute(routeState) {
  let tabs = [];
  let activeTabId = "";

  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.tabs) && parsed.tabs.length > 0) {
        for (const eachSaved of parsed.tabs) {
          const tab = createBlankTab(eachSaved.title || DEFAULT_TAB_TITLE);
          tab.id = eachSaved.id || tab.id;
          tab.snippetId = eachSaved.snippetId || null;
          tab.exampleId = eachSaved.exampleId || null;
          tab.code = String(eachSaved.code || "");
          if (Array.isArray(eachSaved.rawInputs)) {
            tab.rawInputs = eachSaved.rawInputs;
          }
          if (Array.isArray(eachSaved.testCases)) {
            tab.testCases = eachSaved.testCases;
          }
          if (Array.isArray(eachSaved.breakpoints)) {
            tab.breakpoints = eachSaved.breakpoints;
          }
          tab.isDirty = Boolean(eachSaved.isDirty);
          tabs.push(tab);
        }
        activeTabId = parsed.activeTabId || tabs[0].id;
      }
    }
  } catch {
    tabs = [];
  }

  if (tabs.length === 0) {
    const firstTab = createBlankTab();
    tabs = [firstTab];
    activeTabId = firstTab.id;
  }

  let autoTrace = false;
  let targetStep = "end";

  if (routeState.permalink && routeState.permalink.code !== undefined) {
    const sharedTab = createBlankTab("shared.py");
    sharedTab.code = routeState.permalink.code;
    sharedTab.rawInputs = routeState.permalink.rawInputs || [];
    sharedTab.testCases = routeState.permalink.testCases || [];
    tabs.push(sharedTab);
    activeTabId = sharedTab.id;
    autoTrace = true;
    if (routeState.permalink.curInstr !== null && routeState.permalink.curInstr !== undefined) {
      targetStep = routeState.permalink.curInstr;
    } else {
      targetStep = "end";
    }
  } else if (routeState.exampleId) {
    let existing = null;
    for (const eachTab of tabs) {
      if (eachTab.exampleId === routeState.exampleId) {
        existing = eachTab;
        break;
      }
    }

    if (existing) {
      activeTabId = existing.id;
    } else {
      const example = findExampleById(routeState.exampleId);
      const exTab = createBlankTab(example.title);
      exTab.exampleId = example.id;
      exTab.code = example.code;
      exTab.rawInputs = [...example.rawInputs];
      exTab.testCases = [...example.testCases];
      tabs.push(exTab);
      activeTabId = exTab.id;
    }

    autoTrace = Boolean(routeState.autoTrace);
    targetStep = "end";
    history.replaceState(null, "", "#/");
  } else if (routeState.snippetId) {
    let existing = null;
    for (const eachTab of tabs) {
      if (eachTab.snippetId === routeState.snippetId) {
        existing = eachTab;
        break;
      }
    }

    if (existing) {
      activeTabId = existing.id;
    } else {
      try {
        const snTab = createSnippetTab(await getSnippet(routeState.snippetId));
        tabs.push(snTab);
        activeTabId = snTab.id;
      } catch (error) {
        toast(error.message, { isError: true });
      }
    }

    autoTrace = Boolean(routeState.autoTrace);
    targetStep = "end";
    history.replaceState(null, "", "#/");
  }

  persistWorkspace({ tabs, activeTabId });
  return { tabs, activeTabId, autoTrace, targetStep };
}

/**
 * Let the divider be dragged smoothly at display refresh rate (60-120FPS) to resize the editor
 * pane in all four preview layouts, without layout thrashing during pointer movement.
 *
 * Parameters:
 *     Mandatory:
 *         - divider (HTMLElement): The split divider.
 *         - paneEditor (HTMLElement): The editor pane whose width or height is set.
 *         - splitElement (HTMLElement): The split container carrying data-layout.
 */
function setupSplitResizer(divider, paneEditor, splitElement) {
  let startCoord = 0;
  let startSize = 0;
  let minSize = 260;
  let maxSize = 600;
  let dragDirection = 1;
  let isStacked = false;
  let latestCoord = 0;
  let lastAppliedSize = -1;
  let pendingFrame = 0;
  let dragging = false;

  const applyFrameSize = () => {
    pendingFrame = 0;
    const nextSize = Math.round(
      Math.min(maxSize, Math.max(minSize, startSize + dragDirection * (latestCoord - startCoord))),
    );
    if (nextSize === lastAppliedSize) {
      return;
    }
    lastAppliedSize = nextSize;
    if (isStacked) {
      paneEditor.style.height = `${nextSize}px`;
      paneEditor.style.width = "";
    } else {
      paneEditor.style.width = `${nextSize}px`;
      paneEditor.style.height = "";
    }
  };

  divider.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    divider.setPointerCapture(event.pointerId);
    const layout = splitElement.dataset.layout;
    const splitRect = splitElement.getBoundingClientRect();
    const editorRect = paneEditor.getBoundingClientRect();
    isStacked = isStackedLayout(layout);
    dragDirection = 1;
    if (layout === "left" || layout === "above") {
      dragDirection = -1;
    }
    if (isStacked) {
      startCoord = event.clientY;
      startSize = editorRect.height;
      minSize = 180;
      maxSize = Math.max(minSize, splitRect.height - 200);
    } else {
      startCoord = event.clientX;
      startSize = editorRect.width;
      minSize = 260;
      maxSize = Math.max(minSize, splitRect.width - 280);
    }
    latestCoord = startCoord;
    lastAppliedSize = Math.round(startSize);
    dragging = true;
    splitElement.classList.add("is-resizing");
    divider.classList.add("is-dragging");
    document.documentElement.classList.add("is-split-resizing");
  });

  divider.addEventListener("pointermove", (event) => {
    if (!dragging) {
      return;
    }
    if (isStacked) {
      latestCoord = event.clientY;
    } else {
      latestCoord = event.clientX;
    }
    if (pendingFrame === 0) {
      pendingFrame = requestAnimationFrame(applyFrameSize);
    }
  });

  const endDrag = (event) => {
    if (!dragging) {
      return;
    }
    if (pendingFrame !== 0) {
      cancelAnimationFrame(pendingFrame);
      pendingFrame = 0;
    }
    applyFrameSize();
    dragging = false;
    splitElement.classList.remove("is-resizing");
    divider.classList.remove("is-dragging");
    document.documentElement.classList.remove("is-split-resizing");
    if (event && divider.hasPointerCapture(event.pointerId)) {
      divider.releasePointerCapture(event.pointerId);
    }
  };

  divider.addEventListener("pointerup", endDrag);
  divider.addEventListener("pointercancel", endDrag);
  divider.addEventListener("dblclick", () => {
    paneEditor.style.width = "";
    paneEditor.style.height = "";
  });
}

/**
 * Persist all open workspace tabs and active tab selection into localStorage.
 *
 * Parameters:
 *     Mandatory:
 *         - state (object): Studio state container holding tabs and activeTabId.
 */
function persistWorkspace(state) {
  try {
    const serializedTabs = [];
    for (const eachTab of state.tabs) {
      serializedTabs.push({
        id: eachTab.id,
        snippetId: eachTab.snippetId,
        exampleId: eachTab.exampleId,
        title: eachTab.title,
        code: eachTab.code,
        rawInputs: eachTab.rawInputs,
        testCases: eachTab.testCases,
        breakpoints: eachTab.breakpoints,
        isDirty: eachTab.isDirty,
      });
    }
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify({
      tabs: serializedTabs,
      activeTabId: state.activeTabId,
    }));
  } catch {
    // Ignore storage quota errors.
  }
}
