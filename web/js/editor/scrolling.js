// Keeping the layers in step with the textarea's scroll, and scrolling text into view.

import { renderFindMatches } from "../features/find/renderFindMatches.js";
import { renderCursors } from "../features/multiCursor/renderCursors.js";
import { getLineOfOffset, readLayout, readTabSize } from "../utils/textLayout.js";
import { getLineHeightPx, measureCharWidthPx, measureLineX, readPadding } from "./measure.js";

// A line scrolled to from afar lands this far down the view, so the lines above it show too.
const SCROLL_TARGET_FRACTION = 0.35;

/**
 * Give the syntax overlay, line marks, gutter, carets and find matches the textarea's scroll.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function syncScroll(editor) {
  const { textarea, pre, lineMarks, gutter } = editor;
  pre.scrollTop = textarea.scrollTop;
  pre.scrollLeft = textarea.scrollLeft;
  lineMarks.scrollTop = textarea.scrollTop;
  // The rows span the whole width, so only their indent guides follow horizontal scrolling.
  lineMarks.style.setProperty("--scroll-x", `${textarea.scrollLeft}px`);
  gutter.scrollTop = textarea.scrollTop;
  if (editor.cursors) {
    renderCursors(editor);
  }
  renderFindMatches(editor);
}

/**
 * Scroll just enough to show the text at offset, as a caret move does.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - offset (number): Character offset into the text.
 */
export function keepOffsetInView(editor, offset) {
  const { textarea } = editor;
  const layout = readLayout(textarea);
  const line = getLineOfOffset(layout, offset);
  const padding = readPadding(textarea);
  const lineHeight = getLineHeightPx(editor);
  const charWidth = measureCharWidthPx(editor);

  const lineTop = line * lineHeight;
  if (lineTop < textarea.scrollTop) {
    textarea.scrollTop = lineTop;
  } else if (lineTop + lineHeight + padding.top * 2 > textarea.scrollTop + textarea.clientHeight) {
    textarea.scrollTop = lineTop + lineHeight + padding.top * 2 - textarea.clientHeight;
  }
  const caretLeft = measureLineX(editor, layout.lines[line], offset - layout.lineStarts[line], charWidth, layout.tabSize);
  if (caretLeft < textarea.scrollLeft) {
    textarea.scrollLeft = caretLeft;
  } else if (caretLeft + charWidth + padding.left * 2 > textarea.scrollLeft + textarea.clientWidth) {
    textarea.scrollLeft = caretLeft + charWidth + padding.left * 2 - textarea.clientWidth;
  }
}

/**
 * Scroll so the text at offset is in view, centred when it was far off. The browser does
 * this only for the caret of a focused editor, and a find match is selected while the find
 * box has focus.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - offset (number): Character offset into the editor text.
 */
export function revealOffset(editor, offset) {
  const { textarea } = editor;
  const before = textarea.value.slice(0, offset);
  const lineStart = before.lastIndexOf("\n") + 1;
  scrollLineIntoView(editor, before.split("\n").length);

  const offsetX = measureLineX(editor, before.slice(lineStart), offset - lineStart, measureCharWidthPx(editor), readTabSize());
  const visibleWidth = textarea.clientWidth - readPadding(textarea).left * 2;
  if (offsetX < textarea.scrollLeft || offsetX > textarea.scrollLeft + visibleWidth) {
    textarea.scrollLeft = Math.max(0, offsetX - visibleWidth / 2);
  }
}

/**
 * Scroll vertically so a line is comfortably inside the view; a line already in view stays.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - lineNum (number): Target 1-based line number.
 */
export function scrollLineIntoView(editor, lineNum) {
  const { textarea } = editor;
  const lineHeight = getLineHeightPx(editor);
  const lineY = (lineNum - 1) * lineHeight;
  const isOutOfView = lineY < textarea.scrollTop + lineHeight
    || lineY > textarea.scrollTop + textarea.clientHeight - lineHeight * 2;
  if (isOutOfView) {
    textarea.scrollTop = Math.max(0, lineY - textarea.clientHeight * SCROLL_TARGET_FRACTION);
  }
}
