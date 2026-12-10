// Undo and redo through the editor's own history (see historyState.js).

import { copyCursors } from "../features/multiCursor/cursorModel.js";
import { syncNativeCaret } from "../features/multiCursor/cursorSync.js";
import { revealPrimary } from "../features/multiCursor/moveCursors.js";
import { closePopups } from "./editorState.js";
import { rememberSelection } from "./historyState.js";
import { refreshAll } from "./render.js";

/**
 * Undo the last edit step.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function undo(editor) {
  moveThroughHistory(editor, editor.undoStack, editor.redoStack);
}

/**
 * Redo the last undone step.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function redo(editor) {
  moveThroughHistory(editor, editor.redoStack, editor.undoStack);
}

/**
 * Restore the newest state of one history stack and keep the current one on the other, so
 * undo and redo mirror each other. The carets the edit started from come back too, as in
 * VS Code.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - sourceStack (Array<object>): Stack to restore from.
 *         - targetStack (Array<object>): Stack that keeps the current state.
 */
function moveThroughHistory(editor, sourceStack, targetStack) {
  const { textarea } = editor;
  if (editor.readOnly || sourceStack.length === 0) {
    return;
  }
  rememberSelection(editor);
  targetStack.push(editor.currentState);
  editor.currentState = sourceStack.pop();
  editor.lastEditKind = "";
  closePopups(editor);

  const savedTop = textarea.scrollTop;
  const savedLeft = textarea.scrollLeft;
  textarea.value = editor.currentState.value;
  textarea.setSelectionRange(editor.currentState.start, editor.currentState.end);
  textarea.scrollTop = savedTop;
  textarea.scrollLeft = savedLeft;
  editor.columnSelect = null;
  editor.cursors = copyCursors(editor.currentState.cursors);
  if (editor.cursors) {
    syncNativeCaret(editor);
  }
  revealPrimary(editor);
  refreshAll(editor);
  if (editor.options.onChange) {
    editor.options.onChange(textarea.value);
  }
}
