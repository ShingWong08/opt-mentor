// Adding and removing carets: Alt+click, Ctrl+Alt+Up / Down, Shift+Alt+I.

import { keepOffsetInView } from "../../editor/scrolling.js";
import { getLineOfOffset, offsetToPoint, pointToOffset, readLayout } from "../../utils/textLayout.js";
import { getCursorEnd, getCursorStart } from "./cursorModel.js";
import { commitCursors, readNativeCursor } from "./cursorSync.js";
import { revealPrimary } from "./moveCursors.js";

/**
 * Add a caret where Alt was clicked, or, when there are several, remove the one whose
 * selection holds that spot, as VS Code's Alt+click does.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - offset (number): Text offset of the click.
 */
export function toggleCursorAt(editor, offset) {
  if (!editor.cursors) {
    editor.cursors = [readNativeCursor(editor.textarea)];
  }
  editor.columnSelect = null;
  if (editor.cursors.length > 1) {
    for (const [index, eachCursor] of editor.cursors.entries()) {
      if (getCursorStart(eachCursor) <= offset && offset <= getCursorEnd(eachCursor)) {
        editor.cursors.splice(index, 1);
        commitCursors(editor);
        return;
      }
    }
  }
  editor.cursors.push({ anchor: offset, head: offset, goalCol: null });
  commitCursors(editor);
}

/**
 * Add a caret on the line above or below every caret, at the same column where the line
 * is long enough, as VS Code's Ctrl+Alt+Up / Down does.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - lineDelta (number): -1 for the line above, 1 for the line below.
 */
export function addCursorsVertically(editor, lineDelta) {
  if (!editor.cursors) {
    editor.cursors = [readNativeCursor(editor.textarea)];
  }
  const layout = readLayout(editor.textarea);
  const added = [];
  for (const eachCursor of editor.cursors) {
    const anchorPoint = offsetToPoint(layout, eachCursor.anchor);
    const headPoint = offsetToPoint(layout, eachCursor.head);
    const anchorLine = anchorPoint.line + lineDelta;
    const headLine = headPoint.line + lineDelta;
    if (Math.min(anchorLine, headLine) < 0 || Math.max(anchorLine, headLine) >= layout.lines.length) {
      continue;
    }
    let goalCol = headPoint.col;
    if (eachCursor.goalCol !== null) {
      goalCol = eachCursor.goalCol;
    }
    const head = pointToOffset(layout, headLine, goalCol);
    // A caret without a selection stays one: its anchor goes where its head goes.
    let anchor = head;
    if (eachCursor.anchor !== eachCursor.head) {
      anchor = pointToOffset(layout, anchorLine, anchorPoint.col);
    }
    added.push({ anchor, head, goalCol });
  }
  editor.cursors.push(...added);

  editor.columnSelect = null;
  commitCursors(editor);
  if (added.length > 0) {
    keepOffsetInView(editor, added.at(-1).head);
  }
}

/**
 * Put a caret at the end of every line each selection covers, as VS Code's Shift+Alt+I
 * does; on a selection's last line the caret goes where the selection ends. Carets without
 * a selection add nothing.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function addCursorsToLineEnds(editor) {
  let selections = [readNativeCursor(editor.textarea)];
  if (editor.cursors) {
    selections = editor.cursors;
  }
  const layout = readLayout(editor.textarea);
  const added = [];
  for (const eachCursor of selections) {
    const start = getCursorStart(eachCursor);
    const end = getCursorEnd(eachCursor);
    if (start === end) {
      continue;
    }
    const lastLine = getLineOfOffset(layout, end);
    for (let line = getLineOfOffset(layout, start); line < lastLine; line += 1) {
      const lineEnd = layout.lineStarts[line] + layout.lines[line].length;
      added.push({ anchor: lineEnd, head: lineEnd, goalCol: null });
    }
    if (end > layout.lineStarts[lastLine]) {
      added.push({ anchor: end, head: end, goalCol: null });
    }
  }
  if (added.length === 0) {
    return;
  }

  editor.cursors = added;
  editor.columnSelect = null;
  commitCursors(editor);
  revealPrimary(editor);
}
