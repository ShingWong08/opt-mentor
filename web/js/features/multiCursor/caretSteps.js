// Where one caret goes for an arrow key, Home or End, as VS Code moves each of several carets.

import { getLineOfOffset, offsetToPoint, pointToOffset } from "../../utils/textLayout.js";
import { findWordEndRight, findWordStartLeft } from "../../utils/wordMoves.js";
import { getCursorEnd, getCursorStart } from "./cursorModel.js";

// Python indents with spaces and tabs only.
const LEADING_WHITESPACE_RE = /^[ \t]*/;

/**
 * Where Left or Right takes one caret.
 *
 * Parameters:
 *     Mandatory:
 *         - layout (object): From readLayout.
 *         - cursor (object): The caret.
 *         - key (string): ArrowLeft or ArrowRight.
 *         - isCollapsing (boolean): A selection collapses to its edge instead of moving.
 *         - isByWord (boolean): Move a word.
 * Returns:
 *     number: The new head offset.
 */
export function findSideStep(layout, cursor, key, isCollapsing, isByWord) {
  if (key === "ArrowLeft") {
    if (isByWord) {
      return findWordStartLeft(layout.text, cursor.head);
    }
    if (isCollapsing) {
      return getCursorStart(cursor);
    }
    return Math.max(0, cursor.head - 1);
  }
  if (isByWord) {
    return findWordEndRight(layout.text, cursor.head);
  }
  if (isCollapsing) {
    return getCursorEnd(cursor);
  }
  return Math.min(layout.text.length, cursor.head + 1);
}

/**
 * Where Up or Down takes one caret, keeping its goal column across shorter lines.
 *
 * Parameters:
 *     Mandatory:
 *         - layout (object): From readLayout.
 *         - cursor (object): The caret.
 *         - key (string): ArrowUp or ArrowDown.
 *         - isCollapsing (boolean): Move from the selection's edge instead of its head.
 * Returns:
 *     object: { head, goalCol }; goalCol is null past the first or last line.
 */
export function findLineStep(layout, cursor, key, isCollapsing) {
  let lineDelta = -1;
  let from = getCursorStart(cursor);
  if (key === "ArrowDown") {
    lineDelta = 1;
    from = getCursorEnd(cursor);
  }
  if (!isCollapsing) {
    from = cursor.head;
  }
  const point = offsetToPoint(layout, from);
  let goalCol = point.col;
  if (cursor.goalCol !== null && !isCollapsing) {
    goalCol = cursor.goalCol;
  }
  const targetLine = point.line + lineDelta;
  if (targetLine < 0) {
    return { head: 0, goalCol: null };
  }
  if (targetLine >= layout.lines.length) {
    return { head: layout.text.length, goalCol: null };
  }
  return { head: pointToOffset(layout, targetLine, goalCol), goalCol };
}

/**
 * Where Home or End takes one caret: End to the line end; Home to the first non-blank
 * character, or to the line start when already there.
 *
 * Parameters:
 *     Mandatory:
 *         - layout (object): From readLayout.
 *         - cursor (object): The caret.
 *         - key (string): Home or End.
 * Returns:
 *     number: The new head offset.
 */
export function findLineEdge(layout, cursor, key) {
  const line = getLineOfOffset(layout, cursor.head);
  const lineStart = layout.lineStarts[line];
  const lineText = layout.lines[line];
  if (key === "End") {
    return lineStart + lineText.length;
  }
  const indentLength = LEADING_WHITESPACE_RE.exec(lineText)[0].length;
  let firstNonBlank = lineStart + indentLength;
  if (indentLength === lineText.length) {
    firstNonBlank = lineStart;
  }
  if (cursor.head === firstNonBlank) {
    return lineStart;
  }
  return firstNonBlank;
}
