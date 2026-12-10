// Copying lines up or down, and moving them past their neighbour.

import { getLineBounds } from "../../utils/textareaEdits.js";

/**
 * Duplicate the lines the selection touches, above or below them; the selection follows the
 * copy below.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - direction (string): "up" or "down".
 */
export function copySelectedLines(textarea, direction) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  const block = value.slice(lineStart, lineEnd);

  textarea.focus();
  if (direction === "up") {
    textarea.setRangeText(`${block}\n`, lineStart, lineStart, "start");
    textarea.setSelectionRange(selectionStart, selectionEnd);
  } else {
    textarea.setRangeText(`\n${block}`, lineEnd, lineEnd, "end");
    const shift = block.length + 1;
    textarea.setSelectionRange(selectionStart + shift, selectionEnd + shift);
  }
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Swap the selected lines with the line above (delta -1) or below (delta 1).
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - delta (number): -1 for up, 1 for down.
 */
export function moveSelectedLines(textarea, delta) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  const block = value.slice(lineStart, lineEnd);

  if (delta < 0) {
    if (lineStart === 0) {
      return;
    }
    const prevLineStart = value.lastIndexOf("\n", lineStart - 2) + 1;
    const prevLine = value.slice(prevLineStart, lineStart - 1);
    const shift = prevLine.length + 1;
    textarea.focus();
    textarea.setRangeText(`${block}\n${prevLine}`, prevLineStart, lineEnd, "start");
    textarea.setSelectionRange(selectionStart - shift, selectionEnd - shift);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }

  if (lineEnd >= value.length) {
    return;
  }
  let nextLineEnd = value.indexOf("\n", lineEnd + 1);
  if (nextLineEnd === -1) {
    nextLineEnd = value.length;
  }
  const nextLine = value.slice(lineEnd + 1, nextLineEnd);
  const shift = nextLine.length + 1;
  textarea.focus();
  textarea.setRangeText(`${nextLine}\n${block}`, lineStart, nextLineEnd, "start");
  textarea.setSelectionRange(selectionStart + shift, selectionEnd + shift);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}
