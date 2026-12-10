// Typing, Enter, Backspace and Delete at every caret, with the same rules as one caret.

import { readTabSize } from "../../utils/textLayout.js";
import { findWordEndRight, findWordStartLeft } from "../../utils/wordMoves.js";
import { AUTO_PAIRS, CLOSING_CHARS, OPENING_BRACKETS, shouldAutoClosePair } from "../pythonKeys/autoPairs.js";
import { getCursorEnd, getCursorStart } from "./cursorModel.js";
import { editCursors } from "./multiEdit.js";

// Python indents with spaces and tabs only.
const LEADING_WHITESPACE_RE = /^[ \t]*/;
// A line ending in ":" (maybe with a comment after) opens a block: the next line goes deeper.
const BLOCK_OPENER_RE = /:\s*(#.*)?$/;

/**
 * Type text at every caret, replacing selections. A bracket or quote wraps a selection,
 * closes itself where the single caret would, and a typed closer steps over the same
 * closer instead of adding another.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - typed (string): The typed text.
 *     Optional:
 *         - canPair (boolean): Apply the bracket and quote rules; off for IME text.
 *     Default:
 *         - canPair: true
 */
export function typeIntoCursors(
  editor,
  typed,

  canPair = true,
) {
  let closer;
  if (canPair) {
    closer = AUTO_PAIRS[typed];
  }
  editCursors(editor, (cursor, text) => {
    const start = getCursorStart(cursor);
    const end = getCursorEnd(cursor);
    if (closer !== undefined && start !== end) {
      return { start, end, text: typed + text.slice(start, end) + closer, selectFrom: 1, selectTo: 1 + end - start };
    }
    if (canPair && start === end && CLOSING_CHARS.has(typed) && text[start] === typed) {
      return { start, end, text: "", selectFrom: 1, selectTo: 1 };
    }
    if (closer !== undefined && shouldAutoClosePair(typed, text, start)) {
      return { start, end, text: typed + closer, selectFrom: 1, selectTo: 1 };
    }
    return { start, end, text: typed };
  }, "insertText", typed);
}

/**
 * Start a new line at every caret, keeping its indent, one level deeper after a ":", and
 * opening an indented line between a bracket pair, as Enter does for one caret.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function newlineIntoCursors(editor) {
  const indentUnit = " ".repeat(readTabSize());
  editCursors(editor, (cursor, text) => {
    const start = getCursorStart(cursor);
    const end = getCursorEnd(cursor);
    const beforeCursor = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
    let indent = LEADING_WHITESPACE_RE.exec(beforeCursor)[0];
    const prevChar = text[start - 1];
    if (OPENING_BRACKETS.has(prevChar) && AUTO_PAIRS[prevChar] === text[end]) {
      const opened = "\n" + indent + indentUnit;
      return { start, end, text: opened + "\n" + indent, selectFrom: opened.length, selectTo: opened.length };
    }
    if (BLOCK_OPENER_RE.test(beforeCursor)) {
      indent += indentUnit;
    }
    return { start, end, text: "\n" + indent };
  }, "insertLineBreak");
}

/**
 * Backspace at every caret: delete the selection, or the character before, both halves of
 * an empty bracket pair, back to the previous indent level in leading spaces, or with Ctrl
 * the word before.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - isByWord (boolean): Ctrl is held.
 */
export function backspaceCursors(editor, isByWord) {
  const tabSize = readTabSize();
  editCursors(editor, (cursor, text) => {
    const start = getCursorStart(cursor);
    const end = getCursorEnd(cursor);
    if (start !== end || start === 0) {
      return { start, end, text: "" };
    }
    if (isByWord) {
      return { start: findWordStartLeft(text, start), end, text: "" };
    }
    const prevChar = text[start - 1];
    if (AUTO_PAIRS[prevChar] !== undefined && AUTO_PAIRS[prevChar] === text[start]) {
      return { start: start - 1, end: start + 1, text: "" };
    }
    const beforeCursor = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
    if (/^ +$/.test(beforeCursor)) {
      let dropCount = beforeCursor.length % tabSize;
      if (dropCount === 0) {
        dropCount = tabSize;
      }
      return { start: start - dropCount, end, text: "" };
    }
    return { start: start - 1, end, text: "" };
  }, "deleteContentBackward");
}

/**
 * Delete at every caret: the selection, or the character after, or with Ctrl the word after.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - isByWord (boolean): Ctrl is held.
 */
export function deleteCursors(editor, isByWord) {
  editCursors(editor, (cursor, text) => {
    const start = getCursorStart(cursor);
    const end = getCursorEnd(cursor);
    if (start !== end) {
      return { start, end, text: "" };
    }
    if (isByWord) {
      return { start, end: findWordEndRight(text, start), text: "" };
    }
    return { start, end: Math.min(text.length, start + 1), text: "" };
  }, "deleteContentForward");
}
