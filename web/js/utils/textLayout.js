// Text offsets <-> lines and visual columns, read once per operation from the editor text.

import { getPreferences } from "../preferences.js";
import { charIndexToVisualCol, visualColToCharIndex } from "./charColumns.js";

// What a tab stop is when the preferences hold none.
const DEFAULT_TAB_SIZE = 4;

/**
 * The tab size the user chose.
 *
 * Returns:
 *     number: Spaces per indent level.
 */
export function readTabSize() {
  return getPreferences().tabSize || DEFAULT_TAB_SIZE;
}

/**
 * The editor text with what offset and column maths needs.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): The editor's textarea.
 * Returns:
 *     object: { text, lines, lineStarts, tabSize }; lineStarts[n] is where line n begins.
 */
export function readLayout(textarea) {
  const text = textarea.value;
  const lineStarts = [0];
  let newlineIndex = text.indexOf("\n");
  while (newlineIndex !== -1) {
    lineStarts.push(newlineIndex + 1);
    newlineIndex = text.indexOf("\n", newlineIndex + 1);
  }
  return { text, lines: text.split("\n"), lineStarts, tabSize: readTabSize() };
}

/**
 * Line holding a text offset.
 *
 * Parameters:
 *     Mandatory:
 *         - layout (object): From readLayout.
 *         - offset (number): Character offset into the text.
 * Returns:
 *     number: Zero-based line index.
 */
export function getLineOfOffset(layout, offset) {
  let low = 0;
  let high = layout.lineStarts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (layout.lineStarts[middle] <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return low;
}

/**
 * Line and visual column of a text offset.
 *
 * Parameters:
 *     Mandatory:
 *         - layout (object): From readLayout.
 *         - offset (number): Character offset into the text.
 * Returns:
 *     object: { line, col }, both zero-based.
 */
export function offsetToPoint(layout, offset) {
  const line = getLineOfOffset(layout, offset);
  const col = charIndexToVisualCol(layout.lines[line], offset - layout.lineStarts[line], layout.tabSize);
  return { line, col };
}

/**
 * Text offset nearest a visual column on a line; a column past the line's end gives the end.
 *
 * Parameters:
 *     Mandatory:
 *         - layout (object): From readLayout.
 *         - line (number): Zero-based line index.
 *         - col (number): Zero-based visual column.
 * Returns:
 *     number: Character offset into the text.
 */
export function pointToOffset(layout, line, col) {
  return layout.lineStarts[line] + visualColToCharIndex(layout.lines[line], col, layout.tabSize);
}

/**
 * Line and column of the textarea caret (its selection start).
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): The editor's textarea.
 * Returns:
 *     object: { line, column, offset }: 1-based line, 0-based column in characters.
 */
export function readCaretPosition(textarea) {
  const offset = textarea.selectionStart || 0;
  const before = textarea.value.slice(0, offset);
  let line = 1;
  let newlineIndex = before.indexOf("\n");
  while (newlineIndex !== -1) {
    line += 1;
    newlineIndex = before.indexOf("\n", newlineIndex + 1);
  }
  return { line, column: offset - (before.lastIndexOf("\n") + 1), offset };
}

/**
 * Offset where a 1-based line starts, the line clamped to the text.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The editor text.
 *         - lineNumber (number): 1-based line.
 * Returns:
 *     number: Character offset of the line's first character.
 */
export function lineStartOffset(text, lineNumber) {
  let offset = 0;
  for (let line = 1; line < lineNumber; line += 1) {
    const newlineIndex = text.indexOf("\n", offset);
    if (newlineIndex === -1) {
      break;
    }
    offset = newlineIndex + 1;
  }
  return offset;
}
