// The editor's keydown, in order: open popups first, then the keymap table, then Escape,
// then the extra carets, then Python's typing help.

import { handleMultiCursorKey } from "../features/multiCursor/cursorKeys.js";
import { keepPrimaryCursor } from "../features/multiCursor/cursorSync.js";
import { handlePythonKeydown } from "../features/pythonKeys/pythonKeydown.js";
import { findEditorCommand } from "../shortcuts/editorKeymap.js";
import { runEditorCommand } from "./commands.js";
import { keepCaretInState, rememberSelection } from "./historyState.js";
import { refreshAll } from "./render.js";

const MODIFIER_KEYS = new Set(["Shift", "Alt", "Control", "Meta", "AltGraph"]);
// After a smart Enter, some IMEs still send their own line break; it is dropped this long.
const ENTER_SUPPRESS_MS = 80;

/**
 * Listen for keys on the editor's textarea.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function installKeydown(editor) {
  editor.textarea.addEventListener("keydown", (event) => handleKeydown(editor, event));
}

/**
 * Route one keydown. Whatever handles it calls preventDefault, so the browser's own
 * shortcut for the same keys (Ctrl+F, Ctrl+H, Ctrl+B, Ctrl+Q) never runs as well.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - event (KeyboardEvent): The keydown.
 */
function handleKeydown(editor, event) {
  // While an IME composes, its keys pick characters.
  if (event.isComposing) {
    return;
  }
  rememberSelection(editor);
  const command = findEditorCommand(event, editor.readOnly);
  const isModifierKey = MODIFIER_KEYS.has(event.key);
  // Only Shift+Alt+arrows go on growing a column selection; any other key ends it, except a
  // modifier pressed on the way to one.
  if (command !== "columnSelect" && !isModifierKey) {
    editor.columnSelect = null;
  }
  // Any key but Ctrl+Q itself (which toggles it) closes the documentation card; Esc only that.
  if (editor.quickDoc.isOpen() && command !== "quickDocumentation" && !isModifierKey) {
    editor.quickDoc.close();
    if (event.key === "Escape") {
      event.preventDefault();
      return;
    }
  }
  if (editor.completion.handleKey(event)) {
    event.preventDefault();
    return;
  }
  if (command) {
    event.preventDefault();
    runEditorCommand(editor, command, event);
    return;
  }
  if (event.key === "Escape" && handleEscape(editor)) {
    event.preventDefault();
    return;
  }
  if (editor.cursors && handleCursorsKey(editor, event)) {
    event.preventDefault();
    return;
  }
  if (editor.readOnly) {
    return;
  }

  const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
  if (event.key === "Enter" && !hasModifier && !event.repeat && editor.enterSuppressUntil > performance.now()) {
    event.preventDefault();
    return;
  }
  if (handlePythonKeydown(editor.textarea, event) === "enter") {
    editor.enterSuppressUntil = performance.now() + ENTER_SUPPRESS_MS;
  }
  // Auto-pairs, Enter between brackets and Tab place the caret after their edit, so the input
  // event's refresh drew the caret line and Ln/Col one step early.
  if (event.defaultPrevented) {
    keepCaretInState(editor);
    refreshAll(editor);
  }
}

/**
 * Escape after the popups: back to one caret, else close the find bar.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     boolean: true when Escape did something.
 */
function handleEscape(editor) {
  if (editor.cursors) {
    keepPrimaryCursor(editor);
    return true;
  }
  if (editor.findBar.mode !== "") {
    editor.findBar.close();
    return true;
  }
  return false;
}

/**
 * Run a key on every caret. Page moves, Ctrl+Home / End, Ctrl+Up / Down and Ctrl+A act on the
 * primary caret alone, as the textarea does them, so the others are dropped first.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - event (KeyboardEvent): The keydown.
 * Returns:
 *     boolean: true when every caret took the key.
 */
function handleCursorsKey(editor, event) {
  if (handleMultiCursorKey(editor, event)) {
    return true;
  }
  const key = event.key;
  const isPageKey = key === "PageUp" || key === "PageDown";
  const isJumpKey = key === "Home" || key === "End" || key === "ArrowUp" || key === "ArrowDown" || key.toLowerCase() === "a";
  if (isPageKey || ((event.ctrlKey || event.metaKey) && !event.altKey && isJumpKey)) {
    keepPrimaryCursor(editor);
  }
  return false;
}
