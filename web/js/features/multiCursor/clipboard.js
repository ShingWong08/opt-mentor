// Copy, cut and paste with several carets, as VS Code does them.

import { getLineOfOffset, readLayout } from "../../utils/textLayout.js";
import { getCursorEnd, getCursorStart, sortCursors } from "./cursorModel.js";
import { editCursors } from "./multiEdit.js";

/**
 * Take over copy, cut and paste while there are several carets.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function installClipboardEvents(editor) {
  const { textarea } = editor;
  textarea.addEventListener("copy", (event) => {
    if (!editor.cursors) {
      return;
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", copyFromCursors(editor));
  });
  textarea.addEventListener("cut", (event) => {
    if (!editor.cursors || editor.readOnly) {
      return;
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", cutFromCursors(editor));
  });
  textarea.addEventListener("paste", (event) => {
    if (!editor.cursors || editor.readOnly) {
      return;
    }
    event.preventDefault();
    pasteIntoCursors(editor, (event.clipboardData.getData("text/plain") || "").replace(/\r\n?/g, "\n"));
  });
}

/**
 * The text Ctrl+C takes: each caret's selection, or its whole line when it selects nothing,
 * a line each. Keeps the pieces, so pasting the same text onto as many carets gives each
 * caret its own piece back.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     string: Text for the clipboard; whole lines alone each end with a line break.
 */
function copyFromCursors(editor) {
  const layout = readLayout(editor.textarea);
  const pieces = [];
  let hasSelection = false;
  let previousLine = -1;
  for (const eachCursor of sortCursors(editor.cursors)) {
    const line = getLineOfOffset(layout, getCursorStart(eachCursor));
    if (eachCursor.anchor !== eachCursor.head) {
      pieces.push(layout.text.slice(getCursorStart(eachCursor), getCursorEnd(eachCursor)));
      hasSelection = true;
    } else if (line !== previousLine) {
      pieces.push(layout.lines[line]);
    }
    previousLine = line;
  }

  let copied = pieces.join("\n");
  if (!hasSelection) {
    copied += "\n";
  }
  editor.multiClipboard = { text: copied, pieces };
  return copied;
}

/**
 * Ctrl+X: copy as copyFromCursors does, then delete each caret's selection, or its whole
 * line when it selects nothing.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     string: Text for the clipboard.
 */
function cutFromCursors(editor) {
  const copied = copyFromCursors(editor);
  const layout = readLayout(editor.textarea);

  editCursors(editor, (cursor) => {
    if (cursor.anchor !== cursor.head) {
      return { start: getCursorStart(cursor), end: getCursorEnd(cursor), text: "" };
    }
    // The line goes with one of its line breaks: the one after it, or before the last line.
    const line = getLineOfOffset(layout, cursor.head);
    let start = layout.lineStarts[line];
    let end = start + layout.lines[line].length;
    if (line < layout.lines.length - 1) {
      end += 1;
    } else if (line > 0) {
      start -= 1;
    }
    return { start, end, text: "" };
  }, "deleteByCut");
  return copied;
}

/**
 * Paste at every caret. Text copied from as many carets, or with one line per caret, is
 * shared out a line each; anything else goes whole to every caret.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - pasted (string): Clipboard text with "\n" line breaks.
 */
function pasteIntoCursors(editor, pasted) {
  const caretCount = editor.cursors.length;
  let pieces = null;
  if (editor.multiClipboard && editor.multiClipboard.text === pasted && editor.multiClipboard.pieces.length === caretCount) {
    pieces = editor.multiClipboard.pieces;
  } else {
    const pastedLines = pasted.split("\n");
    if (pasted.endsWith("\n")) {
      pastedLines.pop();
    }
    if (pastedLines.length === caretCount) {
      pieces = pastedLines;
    }
  }

  editCursors(editor, (cursor, text, index) => {
    let piece = pasted;
    if (pieces) {
      piece = pieces[index];
    }
    return { start: getCursorStart(cursor), end: getCursorEnd(cursor), text: piece };
  }, "insertFromPaste");
}
