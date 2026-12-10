// Put an accepted suggestion in the code: it replaces the whole name the caret is in, so
// "pri|nt" plus "print" gives "print", not "printnt", as PyCharm's Tab does.

import { readWordAt } from "../../utils/wordAtCaret.js";
import { replaceSelection } from "../../utils/textareaEdits.js";
import { getCursorEnd, getCursorStart } from "../multiCursor/cursorModel.js";
import { editCursors } from "../multiCursor/multiEdit.js";

/**
 * Insert a suggestion at the caret, or at every caret, each replacing the name it is in.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - name (string): The accepted name.
 */
export function acceptCompletion(editor, name) {
  const { textarea } = editor;
  if (editor.cursors) {
    editCursors(editor, (cursor, text) => {
      const span = readReplacedSpan(text, cursor.head, getCursorStart(cursor), getCursorEnd(cursor));
      return { start: span.start, end: span.end, text: name };
    }, "insertReplacementText", name);
    return;
  }

  const span = readReplacedSpan(textarea.value, textarea.selectionStart, textarea.selectionStart, textarea.selectionEnd);
  textarea.setSelectionRange(span.start, span.end);
  replaceSelection(textarea, name);
}

/**
 * The span a suggestion replaces: the name around the caret, and any selection.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The editor text.
 *         - caret (number): Where the caret is.
 *         - selectionStart (number): Start of the caret's selection (the caret when none).
 *         - selectionEnd (number): End of the caret's selection.
 * Returns:
 *     object: { start, end } text offsets.
 */
function readReplacedSpan(text, caret, selectionStart, selectionEnd) {
  const word = readWordAt(text, caret);
  return {
    start: Math.min(selectionStart, caret - word.prefix.length),
    end: Math.max(selectionEnd, caret + word.suffix.length),
  };
}
