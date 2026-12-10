// Redraw everything that follows the text: highlighting, caret status, bracket badge,
// gutter, and the layers that follow the scroll.

import { findMatchingBracket, highlightPython } from "../lexer.js";
import { areCursorsStale, clearCursors } from "../features/multiCursor/cursorSync.js";
import { readCaretPosition } from "../utils/textLayout.js";
import { refreshGutterAndMarks } from "./gutter.js";
import { syncScroll } from "./scrolling.js";

/**
 * Re-render the highlighted code, the caret's line and column, the matching bracket badge,
 * the gutter and the line marks.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function refreshAll(editor) {
  const code = editor.textarea.value;
  editor.pre.innerHTML = highlightPython(code, { padNewline: true, allowUnclosedStrings: true });

  if (areCursorsStale(editor)) {
    clearCursors(editor);
  }
  const position = readCaretPosition(editor.textarea);
  if (!editor.cursors) {
    editor.cursorText.textContent = `Ln ${position.line}, Col ${position.column + 1}`;
  }

  const bracketMatch = findMatchingBracket(code, position.offset);
  editor.matchBadge.hidden = bracketMatch === null;
  if (bracketMatch !== null) {
    editor.matchBadge.textContent = `${code[bracketMatch.openIndex]} ${code[bracketMatch.closeIndex]}`;
  }

  refreshGutterAndMarks(editor, position.line);
  syncScroll(editor);
}
