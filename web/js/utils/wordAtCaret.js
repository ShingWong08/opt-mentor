// The Python name around a caret: what completion replaces and what Ctrl+B looks up.

// One character of a Python name: letters of any script, digits, "_" (PEP 3131).
const NAME_CHAR_RE = /[\p{L}\p{N}_]/u;
// A dot, then maybe spaces, right before the word: "nums.ap|" completes an attribute.
const DOT_BEFORE_RE = /\.\s*$/;

/**
 * Whether one character can be part of a Python name.
 *
 * Parameters:
 *     Mandatory:
 *         - char (string | undefined): One character, undefined past either end of the text.
 * Returns:
 *     boolean: true for letters, digits and "_".
 */
export function isNameChar(char) {
  return char !== undefined && NAME_CHAR_RE.test(char);
}

/**
 * The name the caret is in or touching, split at the caret.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The editor text.
 *         - offset (number): Caret offset.
 * Returns:
 *     object: { start, end, name, prefix, suffix, isAfterDot }: prefix is the part of name
 *         before the caret, suffix the part after it; isAfterDot when a "." comes right
 *         before the name. A number is no name: its name, prefix and suffix are "".
 * Example:
 *     "pri|nt(x)" -> { start: 0, end: 5, name: "print", prefix: "pri", suffix: "nt", ... }
 */
export function readWordAt(text, offset) {
  let start = offset;
  while (start > 0 && isNameChar(text[start - 1])) {
    start -= 1;
  }
  let end = offset;
  while (end < text.length && isNameChar(text[end])) {
    end += 1;
  }
  // A name cannot start with a digit: "3.1|4" is a number, not an attribute.
  if (/^\p{N}/u.test(text.slice(start, end))) {
    return { start: offset, end: offset, name: "", prefix: "", suffix: "", isAfterDot: false };
  }
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;

  return {
    start,
    end,
    name: text.slice(start, end),
    prefix: text.slice(start, offset),
    suffix: text.slice(offset, end),
    isAfterDot: DOT_BEFORE_RE.test(text.slice(lineStart, start)),
  };
}
