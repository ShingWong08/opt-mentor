// Edits on the textarea that keep the browser's input events, and the line spans they act on.

/**
 * Replace the selection with text, the way typing would: execCommand fires the same input
 * events and scrolls the caret into view. Text with a line break, or a browser that refuses
 * execCommand, goes through setRangeText instead. An empty text deletes the selection.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - text (string): Replacement text string.
 */
export function replaceSelection(textarea, text) {
  textarea.focus();
  let command = "insertText";
  // Chrome's insertText with "" leaves the caret before the final newline when it empties the
  // last line, so the caret seemed to jump up a line; "delete" keeps it on the emptied line.
  if (text === "" && textarea.selectionStart !== textarea.selectionEnd) {
    command = "delete";
  }
  if (text.includes("\n") || !document.execCommand(command, false, text)) {
    textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

/**
 * Replace a range of the editor text without moving focus or scrolling, as one undo step.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea.
 *         - start (number): First offset to replace.
 *         - end (number): Offset after the last one to replace.
 *         - text (string): Replacement; it may hold line breaks.
 */
export function replaceTextRange(textarea, start, end, text) {
  const savedTop = textarea.scrollTop;
  const savedLeft = textarea.scrollLeft;
  textarea.setRangeText(text, start, end, "end");
  textarea.scrollTop = savedTop;
  textarea.scrollLeft = savedLeft;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Whether an input event types a line break, from the browser or an IME.
 *
 * Parameters:
 *     Mandatory:
 *         - event (Event): An input or beforeinput event.
 * Returns:
 *     boolean: true when it inserts a line break.
 */
export function isNativeNewlineInput(event) {
  if (!event || !event.inputType) {
    return false;
  }
  if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
    return true;
  }
  return event.inputType === "insertText" && (event.data === "\n" || event.data === "\r");
}

/**
 * The whole lines a selection touches. A selection ending right after a line break leaves
 * the next line out.
 *
 * Parameters:
 *     Mandatory:
 *         - value (string): Full text string.
 *         - start (number): Selection start offset.
 *         - end (number): Selection end offset.
 * Returns:
 *     Array<number>: [lineStart, lineEnd]; lineEnd is before the last line's line break.
 */
export function getLineBounds(value, start, end) {
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  let searchFrom = end;
  if (end > start && value[end - 1] === "\n") {
    searchFrom = end - 1;
  }
  let lineEnd = value.indexOf("\n", searchFrom);
  if (lineEnd === -1) {
    lineEnd = value.length;
  }
  return [lineStart, lineEnd];
}

/**
 * Change every line the selection touches. A selection then covers the changed lines; a
 * caret stays by its text, as in PyCharm (Shift+Tab or Ctrl+/ no longer select the line).
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - transformLine (Function): (line) => the new line.
 */
export function replaceSelectedLines(textarea, transformLine) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  const original = value.slice(lineStart, lineEnd);
  const updated = [];
  for (const eachLine of original.split("\n")) {
    updated.push(transformLine(eachLine));
  }
  const replacement = updated.join("\n");
  // Nothing changes (Shift+Tab on a line without indent): no edit, so no empty undo step.
  if (replacement === original) {
    return;
  }

  textarea.setSelectionRange(lineStart, lineEnd);
  replaceSelection(textarea, replacement);
  if (selectionStart === selectionEnd && !original.includes("\n")) {
    const caret = moveCaretWithLineEdit(selectionStart, lineStart, original, replacement);
    textarea.setSelectionRange(caret, caret);
    return;
  }
  textarea.setSelectionRange(lineStart, lineStart + replacement.length);
}

/**
 * Where a caret goes when its line changes near the front (indent, outdent, comment): it
 * stays put before the change and moves with the text after it.
 *
 * Parameters:
 *     Mandatory:
 *         - caret (number): The caret's offset before the change.
 *         - lineStart (number): Offset of the line's start.
 *         - before (string): The line before.
 *         - after (string): The line after.
 * Returns:
 *     number: The caret's new offset.
 * Example:
 *     "    y = 2" -> "y = 2", caret after "y" (column 5) -> column 1
 */
function moveCaretWithLineEdit(caret, lineStart, before, after) {
  let samePrefix = 0;
  while (samePrefix < before.length && before[samePrefix] === after[samePrefix]) {
    samePrefix += 1;
  }
  if (caret - lineStart <= samePrefix) {
    return caret;
  }
  return Math.max(lineStart + samePrefix, caret + after.length - before.length);
}
