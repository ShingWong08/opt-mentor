// Where a pointer is in the text: the line and column under it, or the nearest character boundary.

import { readLayout } from "../utils/textLayout.js";
import { getLineHeightPx, measureCharWidthPx, measureLineX, readPadding } from "./measure.js";

/**
 * Convert a pointer position into a line and a visual column, as a column selection uses.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - clientX (number): Pointer clientX.
 *         - clientY (number): Pointer clientY.
 * Returns:
 *     object: { line, col }, zero-based, the line clamped to the text.
 */
export function clientPointToGrid(editor, clientX, clientY) {
  const { textarea } = editor;
  const rect = textarea.getBoundingClientRect();
  const padding = readPadding(textarea);
  const lineCount = textarea.value.split("\n").length;
  const rawLine = Math.floor((clientY - rect.top - padding.top + textarea.scrollTop) / getLineHeightPx(editor));
  const rawCol = Math.round((clientX - rect.left - padding.left + textarea.scrollLeft) / measureCharWidthPx(editor));
  return { line: Math.min(Math.max(0, rawLine), lineCount - 1), col: Math.max(0, rawCol) };
}

/**
 * Text offset of the character boundary nearest a pointer position, measured from the text
 * as drawn, where a click puts the caret even after Chinese text.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - clientX (number): Pointer clientX.
 *         - clientY (number): Pointer clientY.
 * Returns:
 *     number: Character offset into the text.
 */
export function getOffsetAtClientPoint(editor, clientX, clientY) {
  const { textarea } = editor;
  const layout = readLayout(textarea);
  const line = clientPointToGrid(editor, clientX, clientY).line;
  const lineText = layout.lines[line];
  const x = clientX - textarea.getBoundingClientRect().left - readPadding(textarea).left + textarea.scrollLeft;
  const charWidth = measureCharWidthPx(editor);
  const measureAt = (charIndex) => measureLineX(editor, lineText, charIndex, charWidth, layout.tabSize);

  // Boundaries only move right along a line: halve the range down to the pair around x.
  let low = 0;
  let high = lineText.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measureAt(middle) <= x) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  if (low < lineText.length && measureAt(low + 1) - x < x - measureAt(low)) {
    low += 1;
  }

  return layout.lineStarts[line] + low;
}
