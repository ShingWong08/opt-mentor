// Where text sits on screen: line height, character width, a character's x, the padding.

// Tabs and anything outside printable ASCII: where a line holds them, x positions are measured.
const MEASURED_CHAR_RE = /[^\x20-\x7e]/;
// Used only when the styles give nothing: app.css's 16px font at 1.3 line height.
const FALLBACK_LINE_HEIGHT = 21;
const FALLBACK_FONT_PX = 16;
// A monospace cell is about 0.6 of the font size wide.
const MONOSPACE_ADVANCE = 0.6;

/**
 * Read the computed editor line height in pixels.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     number: One line's height in CSS pixels.
 */
export function getLineHeightPx(editor) {
  const computed = parseFloat(getComputedStyle(editor.editorBox).lineHeight);
  if (Number.isFinite(computed) && computed > 0) {
    return computed;
  }
  return FALLBACK_LINE_HEIGHT;
}

/**
 * Measure one monospace cell from the textarea's font. Also sets that font on the measuring
 * canvas, which measureLineX relies on.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     number: Width of one character cell in CSS pixels.
 */
export function measureCharWidthPx(editor) {
  const style = getComputedStyle(editor.textarea);
  const context = editor.measureCanvas.getContext("2d");
  if (context) {
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const sampleWidth = context.measureText("0".repeat(100)).width / 100;
    if (Number.isFinite(sampleWidth) && sampleWidth > 0) {
      return sampleWidth;
    }
  }
  return (parseFloat(style.fontSize) || FALLBACK_FONT_PX) * MONOSPACE_ADVANCE;
}

/**
 * Distance from a line's start to one of its character boundaries, as the browser lays the
 * text out. Columns times the character width is right for plain ASCII; Chinese and other
 * wide characters, and tabs after them, are measured with the font measureCharWidthPx set.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - lineText (string): Text of one line.
 *         - charIndex (number): Zero-based index inside lineText.
 *         - charWidth (number): One character cell, from measureCharWidthPx.
 *         - tabSize (number): Tab stop width in spaces.
 * Returns:
 *     number: Distance in CSS pixels.
 */
export function measureLineX(editor, lineText, charIndex, charWidth, tabSize) {
  const prefix = lineText.slice(0, charIndex);
  if (!MEASURED_CHAR_RE.test(prefix)) {
    return prefix.length * charWidth;
  }
  const context = editor.measureCanvas.getContext("2d");
  const tabWidth = tabSize * charWidth;
  let x = 0;
  for (const [index, eachSegment] of prefix.split("\t").entries()) {
    if (index > 0) {
      x = (Math.floor(x / tabWidth) + 1) * tabWidth;
    }
    x += context.measureText(eachSegment).width;
  }
  return x;
}

/**
 * The textarea's left and top padding, where the text starts inside it.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): The editor's textarea.
 * Returns:
 *     object: { left, top } in CSS pixels.
 */
export function readPadding(textarea) {
  const style = getComputedStyle(textarea);
  return { left: parseFloat(style.paddingLeft) || 0, top: parseFloat(style.paddingTop) || 0 };
}
