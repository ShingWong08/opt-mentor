// Ask the Python analysis for suggestions at the caret, and drop answers that came too late.

import { readCaretPosition } from "../../utils/textLayout.js";

/**
 * Look up suggestions for the primary caret.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state; editor.options.onComplete does the lookup.
 *         - latest (object): From createLatestRequest, shared by every lookup of this editor.
 * Returns:
 *     Promise<Array<object> | null>: Suggestions { name, kind, detail }, or null when the
 *         lookup failed or is stale: a newer lookup began, or the text, the caret or the
 *         focus changed while it ran. Showing a stale answer let Tab insert in the wrong place.
 */
export async function requestSuggestions(editor, latest) {
  const { textarea } = editor;
  const ticket = latest.begin();
  const code = textarea.value;
  const caret = textarea.selectionStart;
  const position = readCaretPosition(textarea);

  let suggestions = [];
  try {
    suggestions = await editor.options.onComplete(code, position.line, position.column);
  } catch {
    // A lookup that fails while typing is dropped; the next key asks again.
    return null;
  }

  const isStale = !latest.isLatest(ticket)
    || textarea.value !== code
    || textarea.selectionStart !== caret
    || document.activeElement !== textarea;
  if (isStale) {
    return null;
  }
  return suggestions || [];
}
