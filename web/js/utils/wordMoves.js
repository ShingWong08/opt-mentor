// Where Ctrl+Left and Ctrl+Right land, as VS Code moves by word.

// Letters and digits of any script, and "_": what Python names are made of.
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;

/**
 * Sort a character for word-wise moves.
 *
 * Parameters:
 *     Mandatory:
 *         - char (string): One character.
 * Returns:
 *     string: "word" (letters, digits, _), "space" (space, tab), "line" (line break) or "other".
 */
function getCharKind(char) {
  if (char === "\n") {
    return "line";
  }
  if (char === " " || char === "\t") {
    return "space";
  }
  if (WORD_CHAR_RE.test(char)) {
    return "word";
  }
  return "other";
}

/**
 * Where Ctrl+Left lands: the start of the word, or run of punctuation, before offset,
 * skipping spaces; from a line start, the end of the line above.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The editor text.
 *         - offset (number): Where the caret is.
 * Returns:
 *     number: Text offset.
 * Example:
 *     "total = price|" -> "total = |price"
 */
export function findWordStartLeft(text, offset) {
  let index = offset;
  while (index > 0 && getCharKind(text[index - 1]) === "space") {
    index -= 1;
  }
  if (index === 0) {
    return 0;
  }
  const kind = getCharKind(text[index - 1]);
  if (kind === "line") {
    if (index === offset) {
      return index - 1;
    }
    return index;
  }
  while (index > 0 && getCharKind(text[index - 1]) === kind) {
    index -= 1;
  }
  return index;
}

/**
 * Where Ctrl+Right lands: the end of the word, or run of punctuation, after offset, skipping
 * spaces; from a line end, the start of the next line.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): The editor text.
 *         - offset (number): Where the caret is.
 * Returns:
 *     number: Text offset.
 * Example:
 *     "|total = price" -> "total| = price"
 */
export function findWordEndRight(text, offset) {
  let index = offset;
  while (index < text.length && getCharKind(text[index]) === "space") {
    index += 1;
  }
  if (index === text.length) {
    return index;
  }
  const kind = getCharKind(text[index]);
  if (kind === "line") {
    if (index === offset) {
      return index + 1;
    }
    return index;
  }
  while (index < text.length && getCharKind(text[index]) === kind) {
    index += 1;
  }
  return index;
}
