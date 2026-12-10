// Blocks drawn behind or over the code (carets, selections, find matches), placed on the
// character boundaries the text is drawn at.

import { h } from "../dom.js";
import { readTabSize } from "../utils/textLayout.js";
import { getLineHeightPx, measureCharWidthPx, measureLineX, readPadding } from "./measure.js";

/**
 * Read once what placing blocks needs: sizes, scroll, and which lines are in view.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     object: { padLeft, padTop, lineHeight, charWidth, tabSize, firstVisibleLine,
 *         lastVisibleLine }, lines zero-based.
 */
export function readBlockMetrics(editor) {
  const { textarea } = editor;
  const padding = readPadding(textarea);
  const lineHeight = getLineHeightPx(editor);
  return {
    padLeft: padding.left,
    padTop: padding.top,
    lineHeight,
    charWidth: measureCharWidthPx(editor),
    tabSize: readTabSize(),
    firstVisibleLine: Math.floor((textarea.scrollTop - padding.top) / lineHeight),
    lastVisibleLine: Math.ceil((textarea.scrollTop + textarea.clientHeight - padding.top) / lineHeight),
  };
}

/**
 * A block between two character boundaries of one line, plus extraWidth (a line break's
 * cell when a selection runs on past the line).
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - metrics (object): From readBlockMetrics.
 *         - className (string): The block's class, e.g. "multi-sel".
 *         - line (number): Zero-based line index.
 *         - lineText (string): That line's text.
 *         - startIndex (number): Boundary the block starts at, inside lineText.
 *         - endIndex (number): Boundary it ends at.
 *         - extraWidth (number): Pixels added after endIndex.
 * Returns:
 *     HTMLElement: The positioned block.
 */
export function createLineBlock(editor, metrics, className, line, lineText, startIndex, endIndex, extraWidth) {
  const { textarea } = editor;
  const startX = measureLineX(editor, lineText, startIndex, metrics.charWidth, metrics.tabSize);
  const endX = measureLineX(editor, lineText, endIndex, metrics.charWidth, metrics.tabSize) + extraWidth;
  return h("div", {
    class: className,
    style: {
      top: `${metrics.padTop + line * metrics.lineHeight - textarea.scrollTop}px`,
      left: `${metrics.padLeft + startX - textarea.scrollLeft}px`,
      width: `${endX - startX}px`,
      height: `${metrics.lineHeight}px`,
    },
  });
}
