// Go to definition (Ctrl+B, or Ctrl+click / Cmd+click, as in PyCharm): jump to where a name
// is defined in this file.

import { toast } from "../dom.js";
import { refreshAll } from "../editor/render.js";
import { scrollLineIntoView } from "../editor/scrolling.js";
import { lineStartOffset } from "../utils/textLayout.js";
import { readWordAt } from "../utils/wordAtCaret.js";

/**
 * Move the caret to the definition of the name at offset, or say why it cannot.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - offset (number): A text offset in or next to the name.
 */
export function goToDefinition(editor, offset) {
  const { textarea } = editor;
  const text = textarea.value;
  const word = readWordAt(text, offset);
  if (!word.name) {
    toast("Put the caret on a name to go to its definition");
    return;
  }
  const currentLine = text.slice(0, offset).split("\n").length;
  const definition = findDefinition(text, word.name, currentLine);
  if (definition === null) {
    toast(`No definition of ${word.name} in this file`);
    return;
  }

  const caret = lineStartOffset(text, definition.line) + definition.column;
  textarea.focus();
  textarea.setSelectionRange(caret, caret + word.name.length);
  scrollLineIntoView(editor, definition.line);
  refreshAll(editor);
}

/**
 * Find where a name is defined, other than on the line it is used on: a def or class first,
 * then an assignment (self.name = ... included), then an import.
 *
 * Parameters:
 *     Mandatory:
 *         - code (string): The whole file.
 *         - name (string): The name, e.g. "total".
 *         - currentLine (number): 1-based line to skip, where the name is used.
 * Returns:
 *     object | null: { line, column } of the name in its definition (line 1-based,
 *         column 0-based), or null when the file does not define it.
 */
export function findDefinition(code, name, currentLine) {
  // Names are letters, digits and "_" (Chinese names too), so the name is matched whole with
  // Unicode-aware edges; \b only knows ASCII.
  const nameRe = `(?<![\\p{L}\\p{N}_])(${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?![\\p{L}\\p{N}_])`;
  // The "d" flag gives each match's position, so the caret lands on the name itself.
  const patterns = [
    new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${nameRe}`, "du"),
    new RegExp(`^\\s*(?:self\\.)?${nameRe}\\s*(?::[^=]*)?=(?!=)`, "du"),
    new RegExp(`^\\s*(?:from\\s+\\S+\\s+)?import\\s.*?${nameRe}`, "du"),
  ];
  const lines = code.split("\n");

  for (const eachPattern of patterns) {
    for (const [index, eachLine] of lines.entries()) {
      if (index + 1 === currentLine) {
        continue;
      }
      const match = eachPattern.exec(eachLine);
      if (match) {
        return { line: index + 1, column: match.indices[1][0] };
      }
    }
  }
  return null;
}
