// Column (box) selection, as VS Code makes it: one caret per line between two corners.
// editor.columnSelect is { fromLine, fromCol, toLine, toCol } in visual columns; its columns
// may lie past line ends, so dragging through short lines keeps the shape.

import { keepOffsetInView } from "../../editor/scrolling.js";
import { charIndexToVisualCol } from "../../utils/charColumns.js";
import { offsetToPoint, pointToOffset, readLayout } from "../../utils/textLayout.js";
import { commitCursors, readNativeCursor } from "./cursorSync.js";

/**
 * The column selection a Shift+Alt gesture grows: from the primary caret's (or the textarea
 * selection's) anchor to its head. After Ctrl+A that is the top of the file.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     object: { fromLine, fromCol, toLine, toCol }.
 */
export function startColumnSelect(editor) {
  let cursor = readNativeCursor(editor.textarea);
  if (editor.cursors) {
    cursor = editor.cursors[0];
  }
  const layout = readLayout(editor.textarea);
  const from = offsetToPoint(layout, cursor.anchor);
  const to = offsetToPoint(layout, cursor.head);
  return { fromLine: from.line, fromCol: from.col, toLine: to.line, toCol: to.col };
}

/**
 * Turn the column selection's corners into one caret per line. Each line's span stops at
 * that line's text, so nothing is padded with spaces. When the span has width, a line that
 * ends before its left edge gets no caret; if that leaves none, every line gets a caret at
 * its end. The first line's caret is the primary.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function applyColumnSelect(editor) {
  const layout = readLayout(editor.textarea);
  const { fromLine, fromCol, toLine, toCol } = editor.columnSelect;
  const leftCol = Math.min(fromCol, toCol);
  let lineStep = 1;
  if (toLine < fromLine) {
    lineStep = -1;
  }
  const lineCount = Math.abs(toLine - fromLine) + 1;
  const nextCursors = [];
  const lineEnds = [];

  for (let step = 0; step < lineCount; step += 1) {
    const line = fromLine + step * lineStep;
    const lineText = layout.lines[line];
    lineEnds.push(layout.lineStarts[line] + lineText.length);
    const lineWidth = charIndexToVisualCol(lineText, lineText.length, layout.tabSize);
    if (fromCol !== toCol && lineWidth < leftCol) {
      continue;
    }
    nextCursors.push({
      anchor: pointToOffset(layout, line, fromCol),
      head: pointToOffset(layout, line, toCol),
      goalCol: null,
    });
  }
  if (nextCursors.length === 0) {
    for (const eachEnd of lineEnds) {
      nextCursors.push({ anchor: eachEnd, head: eachEnd, goalCol: null });
    }
  }

  editor.cursors = nextCursors;
  commitCursors(editor);
}

/**
 * Move the column selection's moving corner one line or column, as Shift+Alt+arrows do.
 * Right stops at the end of the longest line in the selection, as in VS Code.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - key (string): ArrowUp, ArrowDown, ArrowLeft or ArrowRight.
 */
export function stepColumnSelect(editor, key) {
  if (!editor.columnSelect) {
    editor.columnSelect = startColumnSelect(editor);
  }
  const corners = editor.columnSelect;
  const layout = readLayout(editor.textarea);

  if (key === "ArrowUp") {
    corners.toLine = Math.max(0, corners.toLine - 1);
  } else if (key === "ArrowDown") {
    corners.toLine = Math.min(layout.lines.length - 1, corners.toLine + 1);
  } else if (key === "ArrowLeft") {
    corners.toCol = Math.max(0, corners.toCol - 1);
  } else {
    let widestCol = 0;
    const bottomLine = Math.max(corners.fromLine, corners.toLine);
    for (let line = Math.min(corners.fromLine, corners.toLine); line <= bottomLine; line += 1) {
      const lineText = layout.lines[line];
      widestCol = Math.max(widestCol, charIndexToVisualCol(lineText, lineText.length, layout.tabSize));
    }
    if (corners.toCol < widestCol) {
      corners.toCol += 1;
    }
  }

  applyColumnSelect(editor);
  keepOffsetInView(editor, pointToOffset(layout, corners.toLine, corners.toCol));
}
