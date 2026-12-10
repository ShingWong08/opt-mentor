// Whole-line edits on the textarea selection: indent, outdent, delete, comment.

import { readTabSize } from "../../utils/textLayout.js";
import { getLineBounds, replaceSelectedLines, replaceSelection } from "../../utils/textareaEdits.js";

/**
 * Tab and Shift+Tab: indent the selected lines, or put spaces up to the next tab stop at a
 * caret inside one line; Shift+Tab always outdents the lines.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - isOutdent (boolean): Outdent when true, indent otherwise.
 */
export function indentOrOutdent(textarea, isOutdent) {
  const { value, selectionStart: start, selectionEnd: end } = textarea;
  const tabSize = readTabSize();
  if (isOutdent) {
    const outdentRe = new RegExp(`^ {1,${tabSize}}`);
    replaceSelectedLines(textarea, (eachLine) => eachLine.replace(outdentRe, ""));
    return;
  }
  if (value.slice(start, end).includes("\n")) {
    const indentUnit = " ".repeat(tabSize);
    replaceSelectedLines(textarea, (eachLine) => {
      if (eachLine.length > 0) {
        return indentUnit + eachLine;
      }
      return eachLine;
    });
    return;
  }

  const col = start - (value.lastIndexOf("\n", start - 1) + 1);
  replaceSelection(textarea, " ".repeat(tabSize - (col % tabSize)));
}

/**
 * Delete every line the caret or selection touches, with one of its line breaks.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 */
export function deleteSelectedLines(textarea) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  let deleteStart = lineStart;
  let deleteEnd = lineEnd;
  if (lineEnd < value.length) {
    deleteEnd = lineEnd + 1;
  } else if (lineStart > 0) {
    deleteStart = lineStart - 1;
  }

  textarea.focus();
  textarea.setRangeText("", deleteStart, deleteEnd, "start");
  const nextCaret = Math.min(deleteStart, textarea.value.length);
  textarea.setSelectionRange(nextCaret, nextCaret);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Toggle "# " at the start of every line the selection touches: all commented lines are
 * uncommented, otherwise every non-blank line gets a comment at its indent.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 */
export function toggleLineComments(textarea) {
  const [lineStart, lineEnd] = getLineBounds(textarea.value, textarea.selectionStart, textarea.selectionEnd);
  let isAllCommented = true;
  for (const eachLine of textarea.value.slice(lineStart, lineEnd).split("\n")) {
    if (eachLine.trim() && !/^\s*#/.test(eachLine)) {
      isAllCommented = false;
      break;
    }
  }

  replaceSelectedLines(textarea, (eachLine) => {
    if (!eachLine.trim()) {
      return eachLine;
    }
    if (isAllCommented) {
      return eachLine.replace(/^(\s*)# ?/, "$1");
    }
    const indent = /^ */.exec(eachLine)[0];
    return indent + "# " + eachLine.slice(indent.length);
  });
}
