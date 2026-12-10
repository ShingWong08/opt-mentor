// One edit per caret, applied as one change to the text and one undo step.

import { sortCursors } from "./cursorModel.js";
import { commitCursors, normalizeCursors, syncNativeCaret } from "./cursorSync.js";
import { revealPrimary } from "./moveCursors.js";

/**
 * Apply one edit per caret, in text order. Each edit names the old span it replaces and the
 * text that goes there; the caret then selects selectFrom..selectTo of that text (default:
 * just after it). An edit reaching back into the previous caret's starts after it instead.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - makeEdit (Function): (cursor, text, index) => { start, end, text, selectFrom?,
 *           selectTo? }, index counting carets in text order.
 *     Optional:
 *         - inputType (string): The edit's kind for the undo history.
 *         - data (string | null): Typed text, for insertText.
 *     Default:
 *         - inputType: "", data: null
 */
export function editCursors(
  editor,
  makeEdit,

  inputType = "",
  data = null,
) {
  if (editor.readOnly) {
    return;
  }
  const text = editor.textarea.value;
  let nextText = "";
  let copiedUpTo = 0;
  let shift = 0;

  for (const [index, eachCursor] of sortCursors(editor.cursors).entries()) {
    const edit = makeEdit(eachCursor, text, index);
    const start = Math.max(edit.start, copiedUpTo);
    const end = Math.max(edit.end, start);
    let selectFrom = edit.text.length;
    let selectTo = edit.text.length;
    if (edit.selectFrom !== undefined) {
      selectFrom = edit.selectFrom;
      selectTo = edit.selectTo;
    }
    nextText += text.slice(copiedUpTo, start) + edit.text;
    eachCursor.anchor = start + shift + selectFrom;
    eachCursor.head = start + shift + selectTo;
    eachCursor.goalCol = null;
    shift += edit.text.length - (end - start);
    copiedUpTo = end;
  }
  nextText += text.slice(copiedUpTo);
  applyMultiEdit(editor, nextText, inputType, data);
}

/**
 * Put new text in the editor after a multi-caret edit, replacing only the part that
 * changed. The carets must already hold their places in the new text. The input event it
 * sends records the undo step (typing in one run stays one step) and tells the studio.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - nextText (string): The whole text after the edit.
 *         - inputType (string): The edit's kind, as an InputEvent names it; "" for none.
 *         - data (string | null): Typed text, for insertText.
 */
export function applyMultiEdit(editor, nextText, inputType, data) {
  const { textarea } = editor;
  const text = textarea.value;
  editor.columnSelect = null;
  if (nextText === text) {
    commitCursors(editor);
    return;
  }

  let prefix = 0;
  const shorterLength = Math.min(text.length, nextText.length);
  while (prefix < shorterLength && text[prefix] === nextText[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (suffix < shorterLength - prefix && text[text.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]) {
    suffix += 1;
  }

  const savedTop = textarea.scrollTop;
  const savedLeft = textarea.scrollLeft;
  editor.isApplyingMultiEdit = true;
  try {
    textarea.setRangeText(nextText.slice(prefix, nextText.length - suffix), prefix, text.length - suffix);
    normalizeCursors(editor);
    if (editor.cursors) {
      syncNativeCaret(editor);
    }
    textarea.scrollTop = savedTop;
    textarea.scrollLeft = savedLeft;
    textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data }));
  } finally {
    editor.isApplyingMultiEdit = false;
  }
  revealPrimary(editor);
}
