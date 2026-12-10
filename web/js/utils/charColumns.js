// Visual columns: where a character sits on screen, counted as VS Code counts them.

/**
 * Visual column after one character: a tab runs to the next tab stop, a wide character
 * (Chinese, Japanese, Korean, full-width forms) takes two.
 *
 * Parameters:
 *     Mandatory:
 *         - charCode (number): The character's UTF-16 code.
 *         - col (number): Visual column before it.
 *         - tabSize (number): Tab stop width in spaces.
 * Returns:
 *     number: Visual column after it.
 */
export function getNextVisualCol(charCode, col, tabSize) {
  if (charCode === 9) {
    return col + tabSize - (col % tabSize);
  }
  const isWide = (charCode >= 0x2e80 && charCode <= 0xd7af)
    || (charCode >= 0xf900 && charCode <= 0xfaff)
    || (charCode >= 0xff01 && charCode <= 0xff5e);
  if (isWide) {
    return col + 2;
  }
  return col + 1;
}

/**
 * Convert a character offset within one line to its visual column.
 *
 * Parameters:
 *     Mandatory:
 *         - lineText (string): Text of one line.
 *         - charIndex (number): Zero-based index inside lineText.
 *         - tabSize (number): Tab stop width in spaces.
 * Returns:
 *     number: Zero-based visual column.
 */
export function charIndexToVisualCol(lineText, charIndex, tabSize) {
  let col = 0;
  const limit = Math.min(charIndex, lineText.length);
  for (let index = 0; index < limit; index += 1) {
    col = getNextVisualCol(lineText.charCodeAt(index), col, tabSize);
  }
  return col;
}

/**
 * Convert a visual column on one line into the character boundary nearest it, as VS Code
 * does: inside a tab or wide character the closer side wins, a tie goes left, and past the
 * end is the end.
 *
 * Parameters:
 *     Mandatory:
 *         - lineText (string): Text of one line.
 *         - targetCol (number): Zero-based visual column.
 *         - tabSize (number): Tab stop width in spaces.
 * Returns:
 *     number: Clamped zero-based character index inside lineText.
 */
export function visualColToCharIndex(lineText, targetCol, tabSize) {
  let col = 0;
  for (let index = 0; index < lineText.length; index += 1) {
    const nextCol = getNextVisualCol(lineText.charCodeAt(index), col, tabSize);
    if (nextCol >= targetCol) {
      if (nextCol - targetCol < targetCol - col) {
        return index + 1;
      }
      return index;
    }
    col = nextCol;
  }
  return lineText.length;
}
