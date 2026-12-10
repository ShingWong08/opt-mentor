// Ctrl+Shift+F: format the whole file, keeping the caret's line and column.

import { formatPythonCode } from "../formatter.js";
import { lineStartOffset, readCaretPosition, readTabSize } from "../utils/textLayout.js";
import { refreshAll } from "./render.js";

/**
 * Format the editor's Python code safely, as one undo step.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     boolean: true when the code changed, false when it was already formatted.
 */
export function formatDocument(editor) {
  const { textarea } = editor;
  const before = textarea.value;
  const formatted = formatPythonCode(before, readTabSize());
  if (formatted === before) {
    return false;
  }

  const position = readCaretPosition(textarea);
  textarea.select();
  textarea.setRangeText(formatted, 0, textarea.value.length, "start");
  const nextLines = formatted.split("\n");
  const targetLine = Math.min(position.line, nextLines.length);
  const lineStart = lineStartOffset(formatted, targetLine);
  const caret = lineStart + Math.min(position.column, nextLines[targetLine - 1].length);
  textarea.setSelectionRange(caret, caret);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
  refreshAll(editor);
  return true;
}
