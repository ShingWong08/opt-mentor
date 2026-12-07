// Debug event log: records keys, text input, mouse, focus, scrolling, popups and JS errors, each
// with the editor's caret, current line and open popups at that moment, so an editor bug can be
// traced afterwards. Entries stay in memory (Ctrl+Alt+L downloads them) and, while server.py
// runs, are also appended to data/eventlog/<session>.jsonl. Ctrl+Alt+B adds a "bug" marker
// that carries the full code.

import { downloadText, toast } from "./dom.js";
import { getEngineStatus } from "./engine.js";

// About 5,000 keystrokes of history (roughly 5 MB) kept in memory for the download.
const MAX_BUFFERED_ENTRIES = 20000;
// Trim the buffer in chunks so a full buffer is not shifted on every event.
const TRIM_CHUNK = 1000;
// Send entries to the server in batches: a crash loses at most this much, and requests stay rare.
const FLUSH_DELAY_MS = 1500;
// Drag moves, wheel, scroll and viewport resizes fire every frame; keep one per this many ms.
const SAMPLE_INTERVAL_MS = 50;
// Longest text kept from a line, a paste, a popup or an error, so one entry never holds a file.
const MAX_TEXT_LENGTH = 300;
// Stack traces are longer than other text and worth keeping whole up to this length.
const MAX_STACK_LENGTH = 1500;
// Longest element label kept in a target description.
const MAX_LABEL_LENGTH = 60;
// Most autocomplete names listed when the popup opens.
const MAX_LISTED_ITEMS = 20;
const SERVER_LOG_PATH = "./api/eventlog";
const EDITOR_TEXTAREA_SELECTOR = ".code-editor textarea";
const CONTROL_SELECTOR = "button, a, input, textarea, select, [role]";
const LABELLED_SELECTOR = "button, a, [role=option], [role=tab], [role=menuitem]";
// .is-leaving marks a popup playing its exit: it no longer takes clicks, so it is not "open".
const DIALOG_SELECTOR = ":is(.modal-backdrop, .quick-pick-backdrop, .customizer-backdrop):not(.is-leaving)";
const TEXT_EVENTS = ["beforeinput", "input"];
const COMPOSITION_EVENTS = ["compositionstart", "compositionupdate", "compositionend"];
const POINTER_EVENTS = ["pointerdown", "pointerup", "click", "dblclick", "contextmenu"];
const FOCUS_EVENTS = ["focusin", "focusout"];

const sessionId = buildSessionId();
const bufferedEntries = [];
const lastSampleTimes = {};
let unsentEntries = [];
let flushTimer = null;
let isServerSinkOn = true;
let lastEditorTextarea = null;

/**
 * Start recording. Call once, before the first page renders.
 */
export function startEventLog() {
  record("session", {
    session: sessionId,
    at: new Date().toISOString(),
    url: clip(location.href),
    userAgent: navigator.userAgent,
    viewport: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
  });

  const captureOptions = { capture: true };
  const passiveOptions = { capture: true, passive: true };

  window.addEventListener("keydown", onKeyDown, captureOptions);
  window.addEventListener("keyup", (event) => recordEvent(event, readKeyDetails(event)), captureOptions);
  for (const eachType of TEXT_EVENTS) {
    window.addEventListener(eachType, (event) => {
      recordEvent(event, { inputType: event.inputType, data: clip(event.data) });
    }, captureOptions);
  }
  for (const eachType of COMPOSITION_EVENTS) {
    window.addEventListener(eachType, (event) => recordEvent(event, { data: clip(event.data) }), captureOptions);
  }
  // Copied text is not on the clipboard yet at this point; the editor state shows the selection.
  window.addEventListener("copy", (event) => recordEvent(event, {}), captureOptions);
  window.addEventListener("cut", (event) => recordEvent(event, {}), captureOptions);
  window.addEventListener("paste", (event) => {
    recordEvent(event, { text: clip(event.clipboardData.getData("text/plain")) });
  }, captureOptions);
  for (const eachType of POINTER_EVENTS) {
    window.addEventListener(eachType, (event) => recordEvent(event, readPointerDetails(event)), captureOptions);
  }
  for (const eachType of FOCUS_EVENTS) {
    window.addEventListener(eachType, (event) => {
      recordEvent(event, { related: describeTarget(event.relatedTarget) });
    }, captureOptions);
  }

  window.addEventListener("pointermove", (event) => {
    // Only drags: a free-moving mouse would bury everything else.
    if (event.buttons === 0 || isSampledOut("pointermove")) {
      return;
    }
    const details = readPointerDetails(event);
    details.buttons = event.buttons;
    recordEvent(event, details);
  }, passiveOptions);

  window.addEventListener("wheel", (event) => {
    if (isSampledOut("wheel")) {
      return;
    }
    const details = readPointerDetails(event);
    details.dx = Math.round(event.deltaX);
    details.dy = Math.round(event.deltaY);
    recordEvent(event, details);
  }, passiveOptions);

  window.addEventListener("scroll", (event) => {
    // The highlight overlay and gutter follow the editor's scroll, so only the editor and the
    // page itself are worth logging.
    const isPage = event.target === document;
    if (!isPage && !isEditorTextarea(event.target)) {
      return;
    }
    let scroller = event.target;
    let sampleKey = "scroll-editor";
    if (isPage) {
      scroller = document.scrollingElement;
      sampleKey = "scroll-page";
    }
    if (isSampledOut(sampleKey)) {
      return;
    }
    recordEvent(event, { top: Math.round(scroller.scrollTop), left: Math.round(scroller.scrollLeft) });
  }, passiveOptions);

  window.addEventListener("hashchange", () => record("route", { hash: clip(location.hash) }));

  document.addEventListener("visibilitychange", () => {
    record("visibility", { state: document.visibilityState });
    if (document.visibilityState === "hidden") {
      // The page may be closing: send what is left while the browser still allows it.
      flushToServer(true);
    }
  });

  window.addEventListener("error", (event) => {
    let stack;
    if (event.error) {
      stack = clip(event.error.stack, MAX_STACK_LENGTH);
    }
    record("js-error", {
      message: clip(event.message),
      source: `${event.filename}:${event.lineno}:${event.colno}`,
      stack,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    let message = String(event.reason);
    if (event.reason && event.reason.stack) {
      message = event.reason.stack;
    }
    record("js-rejection", { message: clip(message, MAX_STACK_LENGTH) });
  });

  if (window.visualViewport) {
    // On phones this is the on-screen keyboard opening and closing.
    window.visualViewport.addEventListener("resize", () => {
      if (isSampledOut("viewport")) {
        return;
      }
      const viewport = window.visualViewport;
      record("viewport", {
        width: Math.round(viewport.width),
        height: Math.round(viewport.height),
        offsetTop: Math.round(viewport.offsetTop),
      });
    });
  }

  // Autocomplete, docstring popups and toasts are added to <body>; dialogs and menus to the roots.
  const popupObserver = new MutationObserver(onPopupMutations);
  popupObserver.observe(document.body, { childList: true });
  for (const eachRootId of ["modal-root", "popover-root"]) {
    const rootElement = document.getElementById(eachRootId);
    if (rootElement) {
      popupObserver.observe(rootElement, { childList: true });
    }
  }
}

/**
 * Record a key press and handle the log's own shortcuts (Ctrl+Alt+B, Ctrl+Alt+L).
 *
 * Parameters:
 *     Mandatory:
 *         - event (KeyboardEvent): The keydown event, seen before any other handler.
 */
function onKeyDown(event) {
  recordEvent(event, readKeyDetails(event));

  if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) {
    return;
  }

  if (event.code === "KeyB") {
    event.preventDefault();
    event.stopPropagation();
    markBug();
  } else if (event.code === "KeyL") {
    event.preventDefault();
    event.stopPropagation();
    downloadLog();
  }
}

/**
 * Record a DOM event with its target, the editor state and the open popups. After the event has
 * gone through every handler, mark it "prevented" if one cancelled it: that is how the editor
 * swallows a key or a click.
 *
 * Parameters:
 *     Mandatory:
 *         - event (Event): The event, seen in the capture phase.
 *         - details (object): Event-specific fields to store.
 * Returns:
 *     object: The stored entry.
 */
function recordEvent(event, details) {
  const fields = { target: describeTarget(event.target), ...details };

  if (isEditorTextarea(event.target)) {
    lastEditorTextarea = event.target;
    fields.editor = readEditorState(event.target);
  }

  const openPopups = readOpenPopups();
  if (openPopups.length > 0) {
    fields.ui = openPopups;
  }

  const entry = record(event.type, fields);
  if (event.cancelable) {
    setTimeout(() => {
      if (event.defaultPrevented) {
        entry.prevented = true;
      }
    });
  }

  return entry;
}

/**
 * Store one entry in memory and queue it for the server.
 *
 * Parameters:
 *     Mandatory:
 *         - type (string): Entry type, usually the DOM event type.
 *         - details (object): Fields to store with it.
 * Returns:
 *     object: The stored entry, { ms, type, ...details }; ms counts from page load.
 */
function record(type, details) {
  const entry = { ms: Math.round(performance.now()), type, ...details };

  bufferedEntries.push(entry);
  if (bufferedEntries.length > MAX_BUFFERED_ENTRIES + TRIM_CHUNK) {
    bufferedEntries.splice(0, bufferedEntries.length - MAX_BUFFERED_ENTRIES);
  }

  if (isServerSinkOn) {
    unsentEntries.push(entry);
    if (flushTimer === null) {
      flushTimer = setTimeout(flushToServer, FLUSH_DELAY_MS, false);
    }
  }

  return entry;
}

/**
 * Send the queued entries to server.py. Stops sending for the rest of the page's life when the
 * page runs without the server or the server fails; the in-memory log keeps recording.
 *
 * Parameters:
 *     Mandatory:
 *         - isLeavingPage (boolean): Use a keepalive request that survives the page closing.
 */
async function flushToServer(isLeavingPage) {
  clearTimeout(flushTimer);
  flushTimer = null;
  if (!isServerSinkOn || unsentEntries.length === 0) {
    return;
  }

  const engine = getEngineStatus();
  if (engine.mode === "detecting") {
    flushTimer = setTimeout(flushToServer, FLUSH_DELAY_MS, false);
    return;
  }
  if (!engine.localAvailable) {
    isServerSinkOn = false;
    unsentEntries = [];
    return;
  }

  const batch = unsentEntries;
  unsentEntries = [];
  try {
    const response = await fetch(SERVER_LOG_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-OPTMentor": "1" },
      body: JSON.stringify({ session: sessionId, entries: batch }),
      keepalive: isLeavingPage,
    });
    if (!response.ok) {
      throw new Error(`server answered ${response.status}`);
    }
  } catch (error) {
    isServerSinkOn = false;
    unsentEntries = [];
    console.warn("Event log: writing to data/eventlog stopped; Ctrl+Alt+L still downloads it.", error);
    record("eventlog-error", { message: `Writing to the server stopped: ${error.message}` });
  }
}

/**
 * Add a "bug" marker holding the full code and the editor state, and send it to the server now.
 */
function markBug() {
  const details = { at: new Date().toISOString(), ui: readOpenPopups() };
  if (lastEditorTextarea !== null && lastEditorTextarea.isConnected) {
    details.editor = readEditorState(lastEditorTextarea);
    // The whole file, unclipped, so the bug can be reproduced with the exact same code.
    details.code = lastEditorTextarea.value;
  }

  record("mark", details);
  // Send now rather than after FLUSH_DELAY_MS, but one tick later so the "prevented" checks
  // queued by recordEvent for this key press land first.
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flushToServer, 0, false);
  toast("Bug marked in the event log");
}

/**
 * Download the in-memory log as a JSON-lines file.
 */
function downloadLog() {
  const lines = [];
  for (const eachEntry of bufferedEntries) {
    lines.push(JSON.stringify(eachEntry));
  }

  downloadText(`optmentor-eventlog-${sessionId}.jsonl`, `${lines.join("\n")}\n`);
  toast(`Downloaded ${bufferedEntries.length} event log entries`);
}

/**
 * Record popups, dialogs and toasts as they appear and disappear.
 *
 * Parameters:
 *     Mandatory:
 *         - mutations (Array<MutationRecord>): childList changes on <body> and the popup roots.
 */
function onPopupMutations(mutations) {
  for (const eachMutation of mutations) {
    for (const eachNode of eachMutation.addedNodes) {
      if (eachNode instanceof Element) {
        record("ui-open", describePopup(eachNode));
      }
    }
    for (const eachNode of eachMutation.removedNodes) {
      if (eachNode instanceof Element) {
        // afterExit: it stopped taking input when its exit began, up to --dur-exit earlier.
        record("ui-close", {
          target: describeElement(eachNode),
          afterExit: eachNode.classList.contains("is-leaving"),
        });
      }
    }
  }
}

/**
 * Describe a popup that just appeared: where it sits and what it shows.
 *
 * Parameters:
 *     Mandatory:
 *         - popup (Element): The element added to the page.
 * Returns:
 *     object: { target, box, items, count } for autocomplete, { target, box, text } otherwise.
 */
function describePopup(popup) {
  const rect = popup.getBoundingClientRect();
  const details = {
    target: describeElement(popup),
    box: `${Math.round(rect.left)},${Math.round(rect.top)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
  };

  if (!popup.classList.contains("ac-popup")) {
    details.text = clip(popup.textContent.trim());
    return details;
  }

  const names = [];
  for (const eachName of popup.querySelectorAll(".ac-item > span:first-child")) {
    if (names.length === MAX_LISTED_ITEMS) {
      break;
    }
    names.push(eachName.textContent);
  }
  details.items = names;
  details.count = popup.childElementCount;

  return details;
}

/**
 * List the popups and panels open right now, so each entry shows what was in the way.
 *
 * Returns:
 *     Array<string>: e.g. ["autocomplete(12) selected=print", "find"]; empty when none is open.
 */
function readOpenPopups() {
  const openPopups = [];

  const completionPopup = document.querySelector(".ac-popup:not(.is-leaving)");
  if (completionPopup) {
    let selectedName = "";
    const selectedItem = completionPopup.querySelector('[aria-selected="true"] > span:first-child');
    if (selectedItem) {
      selectedName = selectedItem.textContent;
    }
    openPopups.push(`autocomplete(${completionPopup.childElementCount}) selected=${selectedName}`);
  }
  if (document.querySelector(".doc-popup:not(.is-leaving)")) {
    openPopups.push("docstring");
  }
  if (document.querySelector(".find-bar:not([hidden])")) {
    openPopups.push("find");
  }
  if (document.querySelector(DIALOG_SELECTOR)) {
    openPopups.push("dialog");
  }
  // On a phone the More menu is a card inside .sheet-backdrop, which takes the .is-leaving.
  if (document.querySelector(".popover-card:not(.is-leaving, .is-leaving *)")) {
    openPopups.push("popover");
  }

  return openPopups;
}

/**
 * Read the caret position, selection and current line of an editor textarea.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): An editor textarea.
 * Returns:
 *     object: { line, col, length, lineText, selected }; line and col are 1-based, selected is
 *         the selection length and appears only when text is selected.
 */
function readEditorState(textarea) {
  const text = textarea.value;
  const caret = textarea.selectionStart;

  let lineStart = 0;
  if (caret > 0) {
    lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  }
  let lineEnd = text.indexOf("\n", caret);
  if (lineEnd === -1) {
    lineEnd = text.length;
  }
  let line = 1;
  let newlineIndex = text.indexOf("\n");
  while (newlineIndex !== -1 && newlineIndex < caret) {
    line += 1;
    newlineIndex = text.indexOf("\n", newlineIndex + 1);
  }

  const state = {
    line,
    col: caret - lineStart + 1,
    length: text.length,
    lineText: clip(text.slice(lineStart, lineEnd)),
  };
  if (textarea.selectionEnd !== caret) {
    state.selected = textarea.selectionEnd - caret;
  }

  return state;
}

/**
 * Read the key with its modifiers, e.g. "Ctrl+Shift+F".
 *
 * Parameters:
 *     Mandatory:
 *         - event (KeyboardEvent): A keydown or keyup event.
 * Returns:
 *     object: { key, code, repeat, composing }; repeat and composing appear only when true.
 */
function readKeyDetails(event) {
  const pressed = readModifiers(event);
  pressed.push(event.key);

  const details = { key: pressed.join("+"), code: event.code };
  if (event.repeat) {
    details.repeat = true;
  }
  if (event.isComposing) {
    details.composing = true;
  }

  return details;
}

/**
 * Read the button, position and modifiers of a mouse, pen or touch event.
 *
 * Parameters:
 *     Mandatory:
 *         - event (MouseEvent): A pointer, mouse or wheel event.
 * Returns:
 *     object: { button, pointer, x, y, mods }; x and y are viewport pixels, mods appears only
 *         when a modifier is held.
 */
function readPointerDetails(event) {
  const details = {
    button: event.button,
    pointer: event.pointerType,
    x: Math.round(event.clientX),
    y: Math.round(event.clientY),
  };
  const modifiers = readModifiers(event);
  if (modifiers.length > 0) {
    details.mods = modifiers.join("+");
  }

  return details;
}

/**
 * List the modifier keys held during an event.
 *
 * Parameters:
 *     Mandatory:
 *         - event (KeyboardEvent | MouseEvent): The event.
 * Returns:
 *     Array<string>: e.g. ["Ctrl", "Shift"]; empty when none is held.
 */
function readModifiers(event) {
  const pressed = [];
  if (event.ctrlKey) {
    pressed.push("Ctrl");
  }
  if (event.altKey) {
    pressed.push("Alt");
  }
  if (event.shiftKey) {
    pressed.push("Shift");
  }
  if (event.metaKey) {
    pressed.push("Meta");
  }
  return pressed;
}

/**
 * Describe an event target, adding the control it sits in when the target is only part of one.
 *
 * Parameters:
 *     Mandatory:
 *         - target (EventTarget | null): The event target.
 * Returns:
 *     string: e.g. 'path in button.bar-icon "Menu"'; "none" for null.
 */
function describeTarget(target) {
  if (target === null) {
    return "none";
  }
  if (!(target instanceof Element)) {
    return target.nodeName || "window";
  }

  const control = target.closest(CONTROL_SELECTOR);
  if (control === null || control === target) {
    return describeElement(target);
  }

  return `${describeElement(target)} in ${describeElement(control)}`;
}

/**
 * Describe an element as tag#id.classes[line] "label".
 *
 * Parameters:
 *     Mandatory:
 *         - element (Element): The element.
 * Returns:
 *     string: e.g. 'button.ac-item "printfunction"' or 'div.gutter-row[line=4]'.
 */
function describeElement(element) {
  let description = element.tagName.toLowerCase();
  if (element.id) {
    description += `#${element.id}`;
  }
  for (const eachClass of element.classList) {
    description += `.${eachClass}`;
  }
  if (element.dataset && element.dataset.line) {
    description += `[line=${element.dataset.line}]`;
  }

  let label = element.getAttribute("aria-label");
  if (!label && element.matches(LABELLED_SELECTOR)) {
    label = element.textContent.trim();
  }
  if (label) {
    description += ` "${clip(label, MAX_LABEL_LENGTH)}"`;
  }

  return description;
}

/**
 * Whether a node is the textarea of a code editor.
 *
 * Parameters:
 *     Mandatory:
 *         - node (EventTarget | null): The node to test.
 * Returns:
 *     boolean: true for an editor textarea.
 */
function isEditorTextarea(node) {
  return node instanceof HTMLTextAreaElement && node.matches(EDITOR_TEXTAREA_SELECTOR);
}

/**
 * Whether a high-rate event should be skipped because one of its kind was logged moments ago.
 *
 * Parameters:
 *     Mandatory:
 *         - sampleKey (string): The kind, e.g. "wheel".
 * Returns:
 *     boolean: true to skip this event.
 */
function isSampledOut(sampleKey) {
  const now = performance.now();
  if (now - (lastSampleTimes[sampleKey] || 0) < SAMPLE_INTERVAL_MS) {
    return true;
  }
  lastSampleTimes[sampleKey] = now;
  return false;
}

/**
 * Shorten long text, noting the original length.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string | null | undefined): The text; anything else passes through unchanged.
 *     Optional:
 *         - limit (number): Most characters kept.
 *     Default:
 *         - limit: MAX_TEXT_LENGTH (300)
 * Returns:
 *     string | null | undefined: The text, cut to limit with "… (N chars)" when longer.
 */
function clip(text, limit = MAX_TEXT_LENGTH) {
  if (typeof text !== "string" || text.length <= limit) {
    return text;
  }
  return `${text.slice(0, limit)}… (${text.length} chars)`;
}

/**
 * Build a session id that sorts by start time and is safe as a file name.
 *
 * Returns:
 *     string: e.g. "20261207-153012-k3f9".
 */
function buildSessionId() {
  const now = new Date();
  const pad = (number) => String(number).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${date}-${time}-${Math.random().toString(36).slice(2, 6)}`;
}
