// Place a popup at a caret: under its line, or above it when there is more room there.

import { getLineHeightPx, measureCharWidthPx, measureLineX, readPadding } from "../editor/measure.js";
import { readTabSize } from "../utils/textLayout.js";

// Room kept between a popup and the window's edges.
const VIEWPORT_MARGIN = 8;
// Gap between the caret's line and the popup.
const CARET_GAP = 2;

/**
 * Where a text offset is drawn on screen, measured like the text (Chinese and tabs included).
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - offset (number): Character offset into the text.
 * Returns:
 *     object: { left, top, bottom } in viewport pixels: the offset's x and its line's edges.
 */
export function measureCaretAnchor(editor, offset) {
  const { textarea } = editor;
  const text = textarea.value;
  const lineStart = text.lastIndexOf("\n", offset - 1) + 1;
  let lineEnd = text.indexOf("\n", offset);
  if (lineEnd === -1) {
    lineEnd = text.length;
  }
  let lineIndex = 0;
  let newlineIndex = text.indexOf("\n");
  while (newlineIndex !== -1 && newlineIndex < lineStart) {
    lineIndex += 1;
    newlineIndex = text.indexOf("\n", newlineIndex + 1);
  }

  const rect = textarea.getBoundingClientRect();
  const padding = readPadding(textarea);
  const lineHeight = getLineHeightPx(editor);
  const lineX = measureLineX(editor, text.slice(lineStart, lineEnd), offset - lineStart, measureCharWidthPx(editor), readTabSize());
  const top = rect.top + padding.top + lineIndex * lineHeight - textarea.scrollTop;
  return {
    left: rect.left + padding.left + lineX - textarea.scrollLeft,
    top,
    bottom: top + lineHeight,
  };
}

/**
 * Move a popup (already in the page, so it has a size) next to an anchor. It opens below the
 * line and flips above it when it does not fit below and there is more room above; it
 * never leaves the window. Its transform origin follows, so it grows out of the caret.
 *
 * Parameters:
 *     Mandatory:
 *         - popup (HTMLElement): A position: fixed popup.
 *         - anchor (object): From measureCaretAnchor.
 */
export function placeAtAnchor(popup, anchor) {
  const width = popup.offsetWidth;
  const height = popup.offsetHeight;
  const left = Math.max(VIEWPORT_MARGIN, Math.min(anchor.left, window.innerWidth - width - VIEWPORT_MARGIN));
  const roomBelow = window.innerHeight - VIEWPORT_MARGIN - (anchor.bottom + CARET_GAP);
  const roomAbove = anchor.top - CARET_GAP - VIEWPORT_MARGIN;

  let top = anchor.bottom + CARET_GAP;
  let origin = "top left";
  if (height > roomBelow && roomAbove > roomBelow) {
    top = Math.max(VIEWPORT_MARGIN, anchor.top - CARET_GAP - height);
    origin = "bottom left";
  } else {
    top = Math.min(top, window.innerHeight - VIEWPORT_MARGIN - height);
  }

  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
  popup.style.transformOrigin = origin;
  popup.classList.toggle("is-above", origin === "bottom left");
}
