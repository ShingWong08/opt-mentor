// Keeping the extra carets (editor.cursors) and the textarea's own selection in step.

import { refreshGutterAndMarks } from "../../editor/gutter.js";
import { rememberSelection } from "../../editor/historyState.js";
import { readCaretPosition } from "../../utils/textLayout.js";
import { mergeCursors } from "./cursorModel.js";
import { renderCursors, showCaretStatus } from "./renderCursors.js";

/**
 * The textarea's own selection as a caret.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): The editor's textarea.
 * Returns:
 *     object: { anchor, head, goalCol }.
 */
export function readNativeCursor(textarea) {
  if (textarea.selectionDirection === "backward") {
    return { anchor: textarea.selectionEnd, head: textarea.selectionStart, goalCol: null };
  }
  return { anchor: textarea.selectionStart, head: textarea.selectionEnd, goalCol: null };
}

/**
 * Put the textarea's own selection on a caret, keeping its direction and the scroll position.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): The editor's textarea.
 *         - cursor (object): { anchor, head }.
 */
export function setNativeSelection(textarea, cursor) {
  const savedTop = textarea.scrollTop;
  const savedLeft = textarea.scrollLeft;
  if (cursor.head < cursor.anchor) {
    textarea.setSelectionRange(cursor.head, cursor.anchor, "backward");
  } else {
    textarea.setSelectionRange(cursor.anchor, cursor.head, "forward");
  }
  textarea.scrollTop = savedTop;
  textarea.scrollLeft = savedLeft;
}

/**
 * Merge the carets, and go back to the textarea's own caret when one is left.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function normalizeCursors(editor) {
  const merged = mergeCursors(editor.cursors);
  if (merged.length === 1) {
    editor.cursors = null;
    setNativeSelection(editor.textarea, merged[0]);
    return;
  }
  editor.cursors = merged;
}

/**
 * Collapse the hidden native selection onto the primary caret's head. A selection made before
 * (Ctrl+A) would otherwise stay live under the carets, and IME input, which starts at the
 * native caret, would replace it. Also notes the text the carets belong to.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function syncNativeCaret(editor) {
  const head = editor.cursors[0].head;
  setNativeSelection(editor.textarea, { anchor: head, head });
  editor.cursorsValue = editor.textarea.value;
}

/**
 * Whether something other than the multi-caret code moved the caret or changed the text
 * (find, formatting, a plain click), which leaves the carets pointing at the wrong places.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     boolean: true when the carets should be dropped.
 */
export function areCursorsStale(editor) {
  const { cursors, textarea } = editor;
  if (!cursors || editor.isApplyingMultiEdit || editor.compositionBase) {
    return false;
  }
  const head = cursors[0].head;
  return textarea.value !== editor.cursorsValue || textarea.selectionStart !== head || textarea.selectionEnd !== head;
}

/**
 * Settle the carets after a change: merge them, point the textarea's own caret at the
 * primary, redraw, and note them for undo. Cheaper than refreshAll: the code is unchanged.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function commitCursors(editor) {
  normalizeCursors(editor);
  if (editor.cursors) {
    syncNativeCaret(editor);
  }
  renderCursors(editor);
  if (!editor.cursors) {
    showCaretStatus(editor);
  }
  refreshGutterAndMarks(editor, readCaretPosition(editor.textarea).line);
  rememberSelection(editor);
}

/**
 * Drop the extra carets without moving the textarea's own selection.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function clearCursors(editor) {
  editor.cursors = null;
  editor.columnSelect = null;
  renderCursors(editor);
}

/**
 * Keep only the primary caret, with its selection, as VS Code's Escape does.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function keepPrimaryCursor(editor) {
  const primary = editor.cursors[0];
  clearCursors(editor);
  setNativeSelection(editor.textarea, primary);
  showCaretStatus(editor);
  refreshGutterAndMarks(editor, readCaretPosition(editor.textarea).line);
  rememberSelection(editor);
}
