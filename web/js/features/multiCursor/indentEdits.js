// Tab and Shift+Tab with several carets, as in VS Code.

import { getLineOfOffset, offsetToPoint, readLayout } from "../../utils/textLayout.js";
import { getCursorEnd, getCursorStart } from "./cursorModel.js";
import { applyMultiEdit, editCursors } from "./multiEdit.js";

/**
 * A caret, or a selection inside one line, becomes spaces up to the next tab stop; when some
 * caret holds whole lines, every caret's lines are indented instead. Shift+Tab outdents
 * every caret's lines.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - isOutdent (boolean): Shift is held.
 */
export function indentCursors(editor, isOutdent) {
  const layout = readLayout(editor.textarea);
  let hasWholeLines = false;
  for (const eachCursor of editor.cursors) {
    const start = getCursorStart(eachCursor);
    const end = getCursorEnd(eachCursor);
    const line = getLineOfOffset(layout, start);
    const lineEnd = layout.lineStarts[line] + layout.lines[line].length;
    if (start !== end && (end > lineEnd || (start === layout.lineStarts[line] && end === lineEnd))) {
      hasWholeLines = true;
    }
  }
  if (isOutdent || hasWholeLines) {
    shiftCursorLines(editor, layout, isOutdent);
    return;
  }

  editCursors(editor, (cursor) => {
    const start = getCursorStart(cursor);
    const col = offsetToPoint(layout, start).col;
    return { start, end: getCursorEnd(cursor), text: " ".repeat(layout.tabSize - (col % layout.tabSize)) };
  });
}

/**
 * Indent or outdent, by one level, every line a caret touches, each line once however many
 * carets it holds, and keep the carets on the same text.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - layout (object): From readLayout, for the text before the change.
 *         - isOutdent (boolean): Remove up to one level of leading spaces instead.
 */
function shiftCursorLines(editor, layout, isOutdent) {
  const indentUnit = " ".repeat(layout.tabSize);
  const outdentRe = new RegExp(`^ {1,${layout.tabSize}}`);
  const touchedLines = new Set();
  for (const eachCursor of editor.cursors) {
    const lastLine = getLineOfOffset(layout, getCursorEnd(eachCursor));
    for (let line = getLineOfOffset(layout, getCursorStart(eachCursor)); line <= lastLine; line += 1) {
      touchedLines.add(line);
    }
  }

  const nextLines = [];
  // Characters each line gained at its start (negative when outdented), and where it now begins.
  const shifts = [];
  const nextLineStarts = [];
  let nextOffset = 0;
  for (const [index, eachLine] of layout.lines.entries()) {
    let nextLine = eachLine;
    if (touchedLines.has(index) && isOutdent) {
      nextLine = eachLine.replace(outdentRe, "");
    } else if (touchedLines.has(index) && eachLine.length > 0) {
      nextLine = indentUnit + eachLine;
    }
    nextLines.push(nextLine);
    shifts.push(nextLine.length - eachLine.length);
    nextLineStarts.push(nextOffset);
    nextOffset += nextLine.length + 1;
  }

  const mapOffset = (offset) => {
    const line = getLineOfOffset(layout, offset);
    return nextLineStarts[line] + Math.max(0, offset - layout.lineStarts[line] + shifts[line]);
  };
  for (const eachCursor of editor.cursors) {
    eachCursor.anchor = mapOffset(eachCursor.anchor);
    eachCursor.head = mapOffset(eachCursor.head);
    eachCursor.goalCol = null;
  }
  applyMultiEdit(editor, nextLines.join("\n"), "", null);
}
