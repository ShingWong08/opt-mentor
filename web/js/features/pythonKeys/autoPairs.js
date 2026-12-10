// Brackets and quotes that close themselves as you type them.

export const AUTO_PAIRS = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
};
export const CLOSING_CHARS = new Set([")", "]", "}", '"', "'"]);
export const OPENING_BRACKETS = new Set(["(", "[", "{"]);
// A pair closes itself only before these: typing "(" in front of a word must not add ")".
const AUTO_CLOSE_NEXT_CHARS = new Set(["", " ", "\t", "\n", "\r", ")", "]", "}", ",", ":", ";"]);
const QUOTE_CHARS = new Set(['"', "'"]);
// String prefixes a quote may follow without closing being wrong: f"", rb"", ...
const STRING_PREFIX_RE = /^(?:f|r|b|u|fr|rf|br|rb)$/i;
const NAME_CHAR_RE = /[A-Za-z0-9_]/;

/**
 * Whether typing an opening bracket or quote at the caret should add its closer too.
 *
 * Parameters:
 *     Mandatory:
 *         - openKey (string): Typed opening character, e.g. "(" or '"'.
 *         - value (string): Full editor text.
 *         - caret (number): Current caret offset.
 * Returns:
 *     boolean: true when the next character and what comes before permit it.
 */
export function shouldAutoClosePair(openKey, value, caret) {
  if (!AUTO_CLOSE_NEXT_CHARS.has(value[caret] || "")) {
    return false;
  }
  if (!QUOTE_CHARS.has(openKey)) {
    return true;
  }

  const prevChar = value[caret - 1] || "";
  if (prevChar === openKey) {
    return false;
  }
  if (!NAME_CHAR_RE.test(prevChar)) {
    return true;
  }
  // A quote right after a name closes only after a string prefix: f" yes, name" no.
  let scan = caret - 1;
  while (scan >= 0 && NAME_CHAR_RE.test(value[scan])) {
    scan -= 1;
  }
  return STRING_PREFIX_RE.test(value.slice(scan + 1, caret));
}
