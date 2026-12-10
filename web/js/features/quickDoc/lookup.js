// Ask the Python analysis what the name at the caret is, and drop answers that came too late.

import { readCaretPosition } from "../../utils/textLayout.js";

/**
 * Look up the name at the caret, or the call whose brackets hold it.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state; editor.options.onInspect does the lookup.
 *         - latest (object): From createLatestRequest, shared by this editor's lookups.
 * Returns:
 *     Promise<object>: { isStale, symbol }: isStale when a newer lookup began, the card was
 *         closed, or the text or caret changed meanwhile; symbol is { name, kind, signature,
 *         doc }, or null when nothing was found or the lookup failed.
 */
export async function lookupSymbol(editor, latest) {
  const { textarea } = editor;
  const ticket = latest.begin();
  const code = textarea.value;
  const caret = textarea.selectionStart;
  const position = readCaretPosition(textarea);

  let symbol = null;
  try {
    symbol = await editor.options.onInspect(code, position.line, position.column);
  } catch (error) {
    // Shown as "no documentation"; the console keeps why, for a bug report.
    console.warn("Quick documentation lookup failed:", error);
  }

  const isStale = !latest.isLatest(ticket) || textarea.value !== code || textarea.selectionStart !== caret;
  return { isStale, symbol: symbol || null };
}
