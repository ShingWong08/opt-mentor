// Python typing help for the single caret: Tab indent, smart Enter, smart Backspace, and
// brackets and quotes that close themselves.

import { readTabSize } from "../../utils/textLayout.js";
import { replaceSelection } from "../../utils/textareaEdits.js";
import { AUTO_PAIRS, CLOSING_CHARS, OPENING_BRACKETS, shouldAutoClosePair } from "./autoPairs.js";
import { indentOrOutdent } from "./lineEdits.js";

// A line ending in ":" (maybe with a comment after) opens a block: the next line goes deeper.
const BLOCK_OPENER_RE = /:\s*(#.*)?$/;

/**
 * Handle one keydown with Python's typing rules. It calls preventDefault on what it handles.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - event (KeyboardEvent): Keydown event.
 * Returns:
 *     string: "enter" after a smart Enter (the editor then drops the browser's own line
 *         break that some IMEs still send), else "".
 */
export function handlePythonKeydown(textarea, event) {
  const hasModifier = event.ctrlKey || event.metaKey || event.altKey;
  if (event.key === "Tab" && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    indentOrOutdent(textarea, event.shiftKey);
    return "";
  }
  if (event.key === "Enter" && !hasModifier) {
    event.preventDefault();
    insertSmartNewline(textarea);
    return "enter";
  }
  if (event.key === "Backspace") {
    deleteSmartBackward(textarea, event);
    return "";
  }
  if (!hasModifier) {
    typePairedChar(textarea, event);
  }
  return "";
}

/**
 * Enter: keep the line's indent, one level deeper after a ":", and between a bracket pair
 * open an indented line with the closer on the line after.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 */
function insertSmartNewline(textarea) {
  const { value, selectionStart: start, selectionEnd: end } = textarea;
  const tabSize = readTabSize();
  const indentUnit = " ".repeat(tabSize);
  const beforeCursor = value.slice(value.lastIndexOf("\n", start - 1) + 1, start);
  let indent = /^ */.exec(beforeCursor)[0];

  const prevChar = value[start - 1];
  if (OPENING_BRACKETS.has(prevChar) && AUTO_PAIRS[prevChar] === value[end]) {
    replaceSelection(textarea, "\n" + indent + indentUnit + "\n" + indent);
    const caret = start + 1 + indent.length + tabSize;
    textarea.setSelectionRange(caret, caret);
    return;
  }
  if (BLOCK_OPENER_RE.test(beforeCursor)) {
    indent += indentUnit;
  }
  replaceSelection(textarea, "\n" + indent);
}

/**
 * Backspace: delete both halves of an empty bracket pair, or in leading spaces go back to
 * the previous indent level. Anything else is left to the browser.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - event (KeyboardEvent): The keydown, prevented when handled here.
 */
function deleteSmartBackward(textarea, event) {
  const { value, selectionStart: start, selectionEnd: end } = textarea;
  if (start !== end || start === 0) {
    return;
  }
  // At the end of the file the next character is undefined, and so is AUTO_PAIRS of any
  // non-bracket: without the first check every Backspace there took the pair path.
  const prevChar = value[start - 1];
  if (AUTO_PAIRS[prevChar] !== undefined && AUTO_PAIRS[prevChar] === value[start]) {
    event.preventDefault();
    textarea.setSelectionRange(start - 1, start + 1);
    replaceSelection(textarea, "");
    return;
  }

  const beforeCursor = value.slice(value.lastIndexOf("\n", start - 1) + 1, start);
  if (/^ +$/.test(beforeCursor)) {
    event.preventDefault();
    const tabSize = readTabSize();
    let dropCount = beforeCursor.length % tabSize;
    if (dropCount === 0) {
      dropCount = tabSize;
    }
    textarea.setSelectionRange(start - dropCount, start);
    replaceSelection(textarea, "");
  }
}

/**
 * A typed closer steps over the same closer; an opener wraps the selection, or closes itself
 * where shouldAutoClosePair allows.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - event (KeyboardEvent): The keydown, prevented when handled here.
 */
function typePairedChar(textarea, event) {
  const { value, selectionStart: start, selectionEnd: end } = textarea;
  if (start === end && CLOSING_CHARS.has(event.key) && value[start] === event.key) {
    event.preventDefault();
    textarea.setSelectionRange(start + 1, start + 1);
    return;
  }
  const closer = AUTO_PAIRS[event.key];
  if (!closer) {
    return;
  }
  if (start !== end) {
    event.preventDefault();
    replaceSelection(textarea, event.key + value.slice(start, end) + closer);
    textarea.setSelectionRange(start + 1, end + 1);
  } else if (shouldAutoClosePair(event.key, value, start)) {
    event.preventDefault();
    replaceSelection(textarea, event.key + closer);
    textarea.setSelectionRange(start + 1, start + 1);
  }
}
