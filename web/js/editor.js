// Interactive Python code editor with full syntax highlighting, line-number breakpoints,
// step execution gutter markers, autocomplete, docstring inspect, find/replace, and mobile quick-keys.

import { EASE_OUT, REDUCED_MOTION, h, icon, removeWithExit, toast } from "./dom.js";
import { highlightPython, findMatchingBracket } from "./lexer.js";
import { formatPythonCode } from "./formatter.js";
import { getPreferences } from "./preferences.js";

const AUTO_PAIRS = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "'": "'",
};
const CLOSING_CHARS = new Set([")", "]", "}", '"', "'"]);
const OPENING_BRACKETS = new Set(["(", "[", "{"]);
const AUTO_CLOSE_NEXT_CHARS = new Set(["", " ", "\t", "\n", "\r", ")", "]", "}", ",", ":", ";"]);
const QUOTE_CHARS = new Set(['"', "'"]);
const STRING_PREFIX_RE = /^(?:f|r|b|u|fr|rf|br|rb)$/i;
// Pause after the last key before asking for suggestions. An open popup is re-filtered on every
// key, so this only decides how soon new names appear; the lookup itself takes under 1 ms locally.
const AUTOCOMPLETE_DELAY_MS = 50;
// Shortest word that opens suggestions by itself; Ctrl+Space and "." open them at any length.
const MIN_AUTOCOMPLETE_PREFIX = 2;
const WORD_BEFORE_CARET_RE = /[A-Za-z_][A-Za-z0-9_]*$/;
const AFTER_DOT_RE = /\.\s*[A-Za-z0-9_]*$/;
// Keys that move the caret off the word being completed, which closes the popup.
const CARET_MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);
// Python indents with spaces and tabs only, so the indent guides measure just those.
const LEADING_WHITESPACE_RE = /^[ \t]*/;
// Most undo steps kept per document; each step holds the whole text, and a script is a few KB.
const HISTORY_LIMIT = 500;
// Typing or deleting with pauses shorter than this undoes as one step.
const HISTORY_GROUP_MS = 1000;
// Tabs and anything outside printable ASCII: where a line holds them, x positions are measured.
const MEASURED_CHAR_RE = /[^\x20-\x7e]/;
const ARROW_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const MODIFIER_KEYS = new Set(["Shift", "Alt", "Control", "Meta", "AltGraph"]);
// The find and replace boxes grow one row per line of a multi-line search, up to this many.
const FIND_MAX_ROWS = 4;
// A longer selection is not copied into the find box when it opens (Ctrl+A, then Ctrl+F).
const FIND_SEED_MAX_LENGTH = 1000;
// A new breakpoint dot grows out of the click; quick, so a row of clicks never waits on it.
const BREAKPOINT_POP_MS = 180;
const QUICK_KEYS = [
  { label: "Tab", title: "Indent", action: "tab", word: true },
  { label: "Out", title: "Outdent", action: "outdent", word: true },
  { label: ":", insert: ":" },
  { label: "()", insert: "()", cursorOffset: -1 },
  { label: "[]", insert: "[]", cursorOffset: -1 },
  { label: "{}", insert: "{}", cursorOffset: -1 },
  { label: '""', insert: '""', cursorOffset: -1 },
  { label: "''", insert: "''", cursorOffset: -1 },
  { label: "=", insert: " = " },
  { label: "_", insert: "_" },
  { label: "#", insert: "# " },
  { label: ".", insert: "." },
  { label: ",", insert: ", " },
  { label: "+", insert: " + " },
  { label: "-", insert: " - " },
  { label: "*", insert: "*" },
  { label: "/", insert: "/" },
  { label: "==", insert: " == " },
  { label: "!=", insert: " != " },
  { label: "Undo", title: "Undo", action: "undo", word: true },
  { label: "Redo", title: "Redo", action: "redo", word: true },
];

/**
 * Create a syntax-highlighted Python editor component.
 *
 * Parameters:
 *     Optional:
 *         - options (object):
 *             - value (string): Initial Python source.
 *             - readOnly (boolean): Disable editing when true.
 *             - label (string): Accessible textarea label.
 *             - showMobileBar (boolean): Include the mobile quick-key bar.
 *             - showStatusBar (boolean): Include cursor/indentation status bar.
 *             - onChange (Function): Called with new code string on edits.
 *             - onRun (Function): Called when user presses Ctrl/Cmd+Enter.
 *             - onComplete (Function): Async (code, line, col) => Promise<Array>.
 *             - onInspect (Function): Async (code, line, col) => Promise<object|null>.
 *             - onBreakpointsChange (Function): Called with Set<number> of 1-based lines.
 *     Default:
 *         - value: "", readOnly: false, label: "Python code", showMobileBar: true, showStatusBar: true
 * Returns:
 *     object: Editor controller { el, textarea, value, setStepLines, setErrorLine, setBreakpoints,
 *         getBreakpoints, jumpToLine, setTypography, formatCode, openFindBar("find" | "replace"),
 *         focus, destroy }.
 */
export function createPythonEditor({
  value = "",
  readOnly = false,
  label = "Python code",
  showMobileBar = true,
  showStatusBar = true,
  onChange = null,
  onRun = null,
  onComplete = null,
  onInspect = null,
  onBreakpointsChange = null,
} = {}) {
  const gutter = h("div", { class: "gutter", "aria-hidden": "true" });
  const lineMarks = h("div", { class: "line-marks", "aria-hidden": "true" });
  const pre = h("pre", { class: "hl", "aria-hidden": "true" });

  let readonlyAttr = null;
  if (readOnly) {
    readonlyAttr = true;
  }

  const textarea = h("textarea", {
    spellcheck: "false",
    autocapitalize: "off",
    autocomplete: "off",
    autocorrect: "off",
    wrap: "off",
    "aria-label": label,
    readonly: readonlyAttr,
  });
  textarea.value = value;

  const boxLayer = h("div", { class: "cursor-layer", "aria-hidden": "true" });
  const findLayer = h("div", { class: "find-layer", "aria-hidden": "true" });
  const body = h("div", { class: "body" }, lineMarks, findLayer, boxLayer, pre, textarea);
  const editorBox = h("div", { class: "code-editor" }, gutter, body);
  if (readOnly) {
    editorBox.classList.add("readonly");
  }

  const findBar = createFindBar(textarea, readOnly, refreshAll, revealOffset);
  const cursorText = h("span", {}, "Ln 1, Col 1");
  const matchBadge = h("span", { class: "bracket-badge", hidden: true });
  const initialTabSize = getPreferences().tabSize || 4;
  const spacesLabel = h("span", {}, `Spaces: ${initialTabSize}`);
  let replaceButton = null;
  if (!readOnly) {
    replaceButton = h("button", {
      type: "button",
      class: "btn-link",
      title: "Replace (Ctrl+H)",
      onclick: () => toggleFindBar("replace"),
    }, "Replace");
  }
  const statusRight = h("div", { class: "editor-status-right" },
    h("button", {
      type: "button",
      class: "btn-link",
      title: "Find (Ctrl+F)",
      onclick: () => toggleFindBar("find"),
    }, "Find"),
    replaceButton,
    spacesLabel);
  const statusBar = h("div", { class: "editor-status" },
    h("div", { class: "editor-status-left" }, cursorText, matchBadge),
    statusRight);

  const shell = h("div", { class: "editor-shell" }, findBar.el, editorBox);

  let mobileBar = null;
  if (showMobileBar && !readOnly) {
    mobileBar = createMobileKeybar(textarea, undo, redo);
    shell.append(mobileBar);
  }
  if (showStatusBar) {
    shell.append(statusBar);
  }

  let curStepLine = null;
  let prevStepLine = null;
  let errorLine = null;
  const breakpoints = new Set();
  let lastRenderedLineCount = -1;
  // The --indent last written to each line-mark row, so unchanged rows are not restyled.
  let renderedIndents = [];
  let activeAcPopup = null;
  let activeDocPopup = null;
  let acTimer = null;
  let acSelectedIndex = 0;
  let acItems = [];
  let acWordStart = 0;
  let acRequestId = 0;
  let enterSuppressUntil = 0;
  // VS Code style carets: null while the textarea's own caret is the only one, else every
  // caret as { anchor, head, goalCol }, the primary first. anchor and head are text offsets;
  // goalCol is the visual column Up and Down aim for across shorter lines, null after other moves.
  let cursors = null;
  // The text the carets were placed in; a different text means someone else edited it.
  let cursorsValue = "";
  // The column selection being made (Alt+drag, Shift+Alt+click, Shift+Alt+arrows) as
  // { fromLine, fromCol, toLine, toCol }. Its columns may lie past line ends, so dragging
  // through short lines keeps the shape; the carets themselves never do.
  let columnSelect = null;
  let isColumnDragging = false;
  // Where an Alt or middle-button press began, until it moves (a column drag) or ends (a click):
  // its grid point for a drag, and the character boundary under it for a click.
  let pressPoint = null;
  let pressOffset = 0;
  let isMiddlePress = false;
  let isApplyingMultiEdit = false;
  // The text and carets when an IME composition began over several carets, so the composed
  // text, shown at the primary caret only while composing, can go to every caret at the end.
  let compositionBase = null;
  // The last copy from several carets, so pasting it back gives each caret its own piece.
  let multiClipboard = null;
  const measureCanvas = document.createElement("canvas");
  // The editor keeps its own undo history: box edits, Enter, formatting and line moves set the
  // text directly, which the browser's own undo either skips or loses track of.
  const undoStack = [];
  const redoStack = [];
  // The text and selection as they are now; it becomes an undo step when the next edit lands.
  let currentState = captureState();
  // "type" or "delete" while the next edit of that kind can still join the last undo step.
  let lastEditKind = "";
  let lastEditTime = 0;

  /**
   * Read the computed editor line-height in pixels.
   */
  function getLineHeightPx() {
    const computed = parseFloat(getComputedStyle(editorBox).lineHeight);
    if (Number.isFinite(computed) && computed > 0) {
      return computed;
    }
    return 21;
  }

  /**
   * Measure the monospace cell advance width in pixels using computed font metrics.
   *
   * Returns:
   *     number: Width of one character cell in CSS pixels.
   */
  function measureCharWidthPx() {
    const style = getComputedStyle(textarea);
    const context = measureCanvas.getContext("2d");
    if (context) {
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const sampleWidth = context.measureText("0".repeat(100)).width / 100;
      if (Number.isFinite(sampleWidth) && sampleWidth > 0) {
        return sampleWidth;
      }
    }
    const fontPx = parseFloat(style.fontSize) || 16;
    return fontPx * 0.6;
  }

  /**
   * Distance from a line's start to one of its character boundaries, as the browser lays the
   * text out. Columns times the character width is right for plain ASCII; Chinese and other
   * wide characters (16px against 9.6px at 16px) and tabs after them are measured. Uses the
   * font measureCharWidthPx last set.
   *
   * Parameters:
   *     Mandatory:
   *         - lineText (string): Text of one line.
   *         - charIndex (number): Zero-based index inside lineText.
   *         - charWidth (number): One character cell, from measureCharWidthPx.
   *         - tabSize (number): Tab stop width in spaces.
   * Returns:
   *     number: Distance in CSS pixels.
   */
  function measureLineX(lineText, charIndex, charWidth, tabSize) {
    const prefix = lineText.slice(0, charIndex);
    if (!MEASURED_CHAR_RE.test(prefix)) {
      return prefix.length * charWidth;
    }
    const context = measureCanvas.getContext("2d");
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
   * Convert a character offset within a single line to its expanded visual column index.
   *
   * Parameters:
   *     Mandatory:
   *         - lineText (string): Text of one line.
   *         - charIndex (number): Zero-based index inside lineText.
   *         - tabSize (number): Tab stop width in spaces.
   * Returns:
   *     number: Zero-based visual column.
   */
  function charIndexToVisualCol(lineText, charIndex, tabSize) {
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
  function visualColToCharIndex(lineText, targetCol, tabSize) {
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

  /**
   * The editor text with what offset and column maths needs, read once per operation.
   *
   * Returns:
   *     object: { text, lines, lineStarts, tabSize }; lineStarts[n] is the offset where line n
   *     begins.
   */
  function readLayout() {
    const text = textarea.value;
    const lineStarts = [0];
    let newlineIndex = text.indexOf("\n");
    while (newlineIndex !== -1) {
      lineStarts.push(newlineIndex + 1);
      newlineIndex = text.indexOf("\n", newlineIndex + 1);
    }
    return { text, lines: text.split("\n"), lineStarts, tabSize: getPreferences().tabSize || 4 };
  }

  /**
   * Line holding a text offset.
   *
   * Parameters:
   *     Mandatory:
   *         - layout (object): From readLayout.
   *         - offset (number): Character offset into the text.
   * Returns:
   *     number: Zero-based line index.
   */
  function getLineOfOffset(layout, offset) {
    let low = 0;
    let high = layout.lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (layout.lineStarts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return low;
  }

  /**
   * Line and visual column of a text offset.
   *
   * Parameters:
   *     Mandatory:
   *         - layout (object): From readLayout.
   *         - offset (number): Character offset into the text.
   * Returns:
   *     object: { line, col }, both zero-based.
   */
  function offsetToPoint(layout, offset) {
    const line = getLineOfOffset(layout, offset);
    const col = charIndexToVisualCol(layout.lines[line], offset - layout.lineStarts[line], layout.tabSize);
    return { line, col };
  }

  /**
   * Text offset nearest a visual column on a line; a column past the line's end gives the end.
   *
   * Parameters:
   *     Mandatory:
   *         - layout (object): From readLayout.
   *         - line (number): Zero-based line index.
   *         - col (number): Zero-based visual column.
   * Returns:
   *     number: Character offset into the text.
   */
  function pointToOffset(layout, line, col) {
    return layout.lineStarts[line] + visualColToCharIndex(layout.lines[line], col, layout.tabSize);
  }

  /**
   * The textarea's own selection as a caret.
   *
   * Returns:
   *     object: { anchor, head, goalCol }, head being the end the selection grows from.
   */
  function readNativeCursor() {
    if (textarea.selectionDirection === "backward") {
      return { anchor: textarea.selectionEnd, head: textarea.selectionStart, goalCol: null };
    }
    return { anchor: textarea.selectionStart, head: textarea.selectionEnd, goalCol: null };
  }

  /**
   * Copy a caret list for the undo history, so later moves do not change the saved one.
   *
   * Parameters:
   *     Mandatory:
   *         - cursorList (Array<object> | null): Carets, or null for the textarea's own.
   * Returns:
   *     Array<object> | null: An independent copy.
   */
  function copyCursors(cursorList) {
    if (!cursorList) {
      return null;
    }
    const copied = [];
    for (const eachCursor of cursorList) {
      copied.push({ anchor: eachCursor.anchor, head: eachCursor.head, goalCol: eachCursor.goalCol });
    }
    return copied;
  }

  /**
   * Whether two caret lists put the carets in the same places.
   *
   * Parameters:
   *     Mandatory:
   *         - first (Array<object> | null): A caret list.
   *         - second (Array<object> | null): Another caret list.
   * Returns:
   *     boolean: true when both are null or hold equal carets in the same order.
   */
  function isSameCursorList(first, second) {
    if (!first || !second) {
      return first === second;
    }
    if (first.length !== second.length) {
      return false;
    }
    for (const [index, eachCursor] of first.entries()) {
      if (eachCursor.anchor !== second[index].anchor || eachCursor.head !== second[index].head) {
        return false;
      }
    }
    return true;
  }

  /**
   * Sort the carets, merge those that overlap, or touch where one has no selection, as VS Code
   * does, and go back to the textarea's own caret when one is left. The primary stays first.
   */
  function normalizeCursors() {
    const primary = cursors[0];
    const sorted = sortCursors(cursors);
    const merged = [];
    let nextPrimary = primary;

    for (const eachCursor of sorted) {
      const previous = merged[merged.length - 1];
      if (!previous || !shouldMergeCursors(previous, eachCursor)) {
        merged.push(eachCursor);
        continue;
      }
      const start = Math.min(getCursorStart(previous), getCursorStart(eachCursor));
      const end = Math.max(getCursorEnd(previous), getCursorEnd(eachCursor));
      // Two carets on the same spot keep their goal column; a merged selection starts afresh.
      if (start !== getCursorStart(previous) || end !== getCursorEnd(previous)) {
        previous.goalCol = null;
      }
      if (previous.head < previous.anchor) {
        previous.anchor = end;
        previous.head = start;
      } else {
        previous.anchor = start;
        previous.head = end;
      }
      if (eachCursor === primary) {
        nextPrimary = previous;
      }
    }

    if (merged.length === 1) {
      cursors = null;
      setNativeSelection(merged[0]);
      return;
    }
    cursors = [nextPrimary];
    for (const eachCursor of merged) {
      if (eachCursor !== nextPrimary) {
        cursors.push(eachCursor);
      }
    }
  }

  /**
   * Whether the next caret in text order runs into the previous one.
   *
   * Parameters:
   *     Mandatory:
   *         - previous (object): The earlier caret.
   *         - next (object): The caret after it.
   * Returns:
   *     boolean: true when they should become one.
   */
  function shouldMergeCursors(previous, next) {
    const isEitherEmpty = previous.anchor === previous.head || next.anchor === next.head;
    if (isEitherEmpty) {
      return getCursorStart(next) <= getCursorEnd(previous);
    }
    return getCursorStart(next) < getCursorEnd(previous);
  }

  /**
   * Put the textarea's own selection on a caret, keeping its direction and the scroll position.
   *
   * Parameters:
   *     Mandatory:
   *         - cursor (object): { anchor, head }.
   */
  function setNativeSelection(cursor) {
    const savedTop = textarea.scrollTop;
    const savedLeft = textarea.scrollLeft;
    if (cursor.head < cursor.anchor) {
      textarea.setSelectionRange(cursor.head, cursor.anchor, "backward");
    } else {
      textarea.setSelectionRange(cursor.anchor, cursor.head, "forward");
    }
    textarea.scrollTop = savedTop;
    textarea.scrollLeft = savedLeft;
  }

  /**
   * Convert pointer viewport coordinates into a 0-based { line, col } grid coordinate.
   *
   * Parameters:
   *     Mandatory:
   *         - clientX (number): Pointer clientX.
   *         - clientY (number): Pointer clientY.
   * Returns:
   *     object: { line, col } clamped to valid editor bounds.
   */
  function clientPointToGrid(clientX, clientY) {
    const rect = textarea.getBoundingClientRect();
    const style = getComputedStyle(textarea);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;
    const lineHeight = getLineHeightPx();
    const charWidth = measureCharWidthPx();
    const lines = textarea.value.split("\n");
    const rawLine = Math.floor((clientY - rect.top - padTop + textarea.scrollTop) / lineHeight);
    const line = Math.min(Math.max(0, rawLine), lines.length - 1);
    const rawCol = Math.round((clientX - rect.left - padLeft + textarea.scrollLeft) / charWidth);
    const col = Math.max(0, rawCol);
    return { line, col };
  }

  /**
   * Text offset of the character boundary nearest a pointer position, measured from the text
   * as drawn, where a click puts the caret even after Chinese text.
   *
   * Parameters:
   *     Mandatory:
   *         - clientX (number): Pointer clientX.
   *         - clientY (number): Pointer clientY.
   * Returns:
   *     number: Character offset into the text.
   */
  function getOffsetAtClientPoint(clientX, clientY) {
    const layout = readLayout();
    const line = clientPointToGrid(clientX, clientY).line;
    const lineText = layout.lines[line];
    const padLeft = parseFloat(getComputedStyle(textarea).paddingLeft) || 0;
    const x = clientX - textarea.getBoundingClientRect().left - padLeft + textarea.scrollLeft;
    const charWidth = measureCharWidthPx();

    // Boundaries only move right along a line: halve the range down to the pair around x.
    let low = 0;
    let high = lineText.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (measureLineX(lineText, middle, charWidth, layout.tabSize) <= x) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    let index = low;
    if (index < lineText.length) {
      const leftX = measureLineX(lineText, index, charWidth, layout.tabSize);
      const rightX = measureLineX(lineText, index + 1, charWidth, layout.tabSize);
      if (rightX - x < x - leftX) {
        index += 1;
      }
    }

    return layout.lineStarts[line] + index;
  }

  /**
   * Collapse the hidden native selection onto the primary caret's head. A selection made before
   * (Ctrl+A) would otherwise stay live under the carets, and IME input, which starts at the
   * native caret, would replace it. Also notes the text the carets belong to.
   */
  function syncNativeCaret() {
    const head = cursors[0].head;
    setNativeSelection({ anchor: head, head });
    cursorsValue = textarea.value;
  }

  /**
   * Whether something other than the multi-caret code moved the caret or changed the text
   * (find, formatting, a plain click), which leaves the carets pointing at the wrong places.
   *
   * Returns:
   *     boolean: true when the carets should be dropped.
   */
  function areCursorsStale() {
    if (!cursors || isApplyingMultiEdit || compositionBase) {
      return false;
    }
    const head = cursors[0].head;
    return textarea.value !== cursorsValue || textarea.selectionStart !== head || textarea.selectionEnd !== head;
  }

  /**
   * Settle the carets after a change: merge them, point the textarea's own caret at the
   * primary, redraw, and note them for undo. Cheaper than refreshAll: the code is unchanged.
   */
  function commitCursors() {
    normalizeCursors();
    if (cursors) {
      syncNativeCaret();
    }
    renderCursors();
    if (!cursors) {
      showCaretStatus();
    }
    refreshGutterAndMarks(getCursorPosition().line);
    rememberSelection();
  }

  /**
   * Drop the extra carets without moving the textarea's own selection.
   */
  function clearCursors() {
    cursors = null;
    columnSelect = null;
    renderCursors();
  }

  /**
   * Keep only the primary caret, with its selection, as VS Code's Escape does.
   */
  function keepPrimaryCursor() {
    const primary = cursors[0];
    clearCursors();
    setNativeSelection(primary);
    showCaretStatus();
    refreshGutterAndMarks(getCursorPosition().line);
    rememberSelection();
  }

  /**
   * Scroll just enough to show the text at offset, as a caret move does.
   *
   * Parameters:
   *     Mandatory:
   *         - offset (number): Character offset into the text.
   */
  function keepOffsetInView(offset) {
    const layout = readLayout();
    const line = getLineOfOffset(layout, offset);
    const style = getComputedStyle(textarea);
    const padTop = parseFloat(style.paddingTop) || 0;
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const lineHeight = getLineHeightPx();
    const charWidth = measureCharWidthPx();

    const lineTop = line * lineHeight;
    if (lineTop < textarea.scrollTop) {
      textarea.scrollTop = lineTop;
    } else if (lineTop + lineHeight + padTop * 2 > textarea.scrollTop + textarea.clientHeight) {
      textarea.scrollTop = lineTop + lineHeight + padTop * 2 - textarea.clientHeight;
    }
    const caretLeft = measureLineX(layout.lines[line], offset - layout.lineStarts[line], charWidth, layout.tabSize);
    if (caretLeft < textarea.scrollLeft) {
      textarea.scrollLeft = caretLeft;
    } else if (caretLeft + charWidth + padLeft * 2 > textarea.scrollLeft + textarea.clientWidth) {
      textarea.scrollLeft = caretLeft + charWidth + padLeft * 2 - textarea.clientWidth;
    }
  }

  /**
   * Draw every caret and selection over the code, for the lines in view, and sum them up in
   * the status bar. Without extra carets it only empties the layer.
   */
  function renderCursors() {
    if (!cursors) {
      boxLayer.replaceChildren();
      editorBox.classList.remove("has-multi-cursor");
      return;
    }
    editorBox.classList.add("has-multi-cursor");

    const layout = readLayout();
    const style = getComputedStyle(textarea);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;
    const lineHeight = getLineHeightPx();
    const charWidth = measureCharWidthPx();
    const firstVisibleLine = Math.floor((textarea.scrollTop - padTop) / lineHeight);
    const lastVisibleLine = Math.ceil((textarea.scrollTop + textarea.clientHeight - padTop) / lineHeight);
    const frag = document.createDocumentFragment();
    let selectedCount = 0;

    // A block between two character boundaries of a line, at the x the text is drawn at, plus
    // extraWidth (a line break's cell).
    const placeBlock = (className, line, startIndex, endIndex, extraWidth) => {
      const lineText = layout.lines[line];
      const startX = measureLineX(lineText, startIndex, charWidth, layout.tabSize);
      const endX = measureLineX(lineText, endIndex, charWidth, layout.tabSize) + extraWidth;
      return h("div", {
        class: className,
        style: {
          top: `${padTop + line * lineHeight - textarea.scrollTop}px`,
          left: `${padLeft + startX - textarea.scrollLeft}px`,
          width: `${endX - startX}px`,
          height: `${lineHeight}px`,
        },
      });
    };

    for (const eachCursor of getDrawnCursors(layout)) {
      const start = getCursorStart(eachCursor);
      const end = getCursorEnd(eachCursor);
      selectedCount += end - start;
      if (end > start) {
        const startLine = getLineOfOffset(layout, start);
        const endLine = getLineOfOffset(layout, end);
        const lastLine = Math.min(endLine, lastVisibleLine);
        for (let line = Math.max(startLine, firstVisibleLine); line <= lastLine; line += 1) {
          let startIndex = 0;
          if (line === startLine) {
            startIndex = start - layout.lineStarts[line];
          }
          // A selection running on past this line takes in its line break: one cell more.
          let endIndex = layout.lines[line].length;
          let breakWidth = charWidth;
          if (line === endLine) {
            endIndex = end - layout.lineStarts[line];
            breakWidth = 0;
          }
          frag.append(placeBlock("multi-sel", line, startIndex, endIndex, breakWidth));
        }
      }
      const headLine = getLineOfOffset(layout, eachCursor.head);
      if (headLine >= firstVisibleLine && headLine <= lastVisibleLine) {
        const headIndex = eachCursor.head - layout.lineStarts[headLine];
        frag.append(placeBlock("multi-caret", headLine, headIndex, headIndex, 0));
      }
    }
    boxLayer.replaceChildren(frag);

    // VS Code's status bar words for several carets.
    if (selectedCount > 0) {
      cursorText.textContent = `${cursors.length} selections (${selectedCount} characters selected)`;
      return;
    }
    cursorText.textContent = `${cursors.length} selections`;
  }

  /**
   * The carets where they stand in the text on screen. While an IME composes over several
   * carets its text sits at the primary caret only, so the carets after it move along by its
   * length until compositionend types it at every caret.
   *
   * Parameters:
   *     Mandatory:
   *         - layout (object): From readLayout, for the text on screen.
   * Returns:
   *     Array<object>: The carets to draw, the primary first.
   */
  function getDrawnCursors(layout) {
    if (!compositionBase) {
      return cursors;
    }
    const growth = layout.text.length - compositionBase.value.length;
    const composeAt = cursors[0].head;
    const composedEnd = textarea.selectionEnd;
    const drawn = [{ anchor: composedEnd, head: composedEnd, goalCol: null }];
    for (const eachCursor of cursors.slice(1)) {
      let shift = 0;
      if (getCursorStart(eachCursor) >= composeAt) {
        shift = growth;
      }
      drawn.push({ anchor: eachCursor.anchor + shift, head: eachCursor.head + shift, goalCol: null });
    }
    return drawn;
  }

  /**
   * Write the textarea caret's line and column in the status bar.
   */
  function showCaretStatus() {
    const pos = getCursorPosition();
    cursorText.textContent = `Ln ${pos.line}, Col ${pos.column + 1}`;
  }

  /**
   * The column selection a Shift+Alt gesture grows: from the primary caret's (or the textarea
   * selection's) anchor to its head, as VS Code starts one. After Ctrl+A that is the top of
   * the file.
   *
   * Returns:
   *     object: { fromLine, fromCol, toLine, toCol } in visual columns.
   */
  function startColumnSelect() {
    let cursor = readNativeCursor();
    if (cursors) {
      cursor = cursors[0];
    }
    const layout = readLayout();
    const from = offsetToPoint(layout, cursor.anchor);
    const to = offsetToPoint(layout, cursor.head);
    return { fromLine: from.line, fromCol: from.col, toLine: to.line, toCol: to.col };
  }

  /**
   * Turn the column selection's corners into one caret per line, as VS Code's column select
   * does: each line's span stops at that line's text, so nothing is padded with spaces. When
   * the span has width, a line that ends before its left edge gets no caret; if that leaves
   * none, every line gets a caret at its end. The first line's caret is the primary.
   */
  function applyColumnSelect() {
    const layout = readLayout();
    const { fromLine, fromCol, toLine, toCol } = columnSelect;
    const leftCol = Math.min(fromCol, toCol);
    let lineStep = 1;
    if (toLine < fromLine) {
      lineStep = -1;
    }
    const lineCount = Math.abs(toLine - fromLine) + 1;
    const nextCursors = [];
    const lineEnds = [];

    for (let step = 0; step < lineCount; step += 1) {
      const line = fromLine + step * lineStep;
      const lineText = layout.lines[line];
      lineEnds.push(layout.lineStarts[line] + lineText.length);
      const lineWidth = charIndexToVisualCol(lineText, lineText.length, layout.tabSize);
      if (fromCol !== toCol && lineWidth < leftCol) {
        continue;
      }
      nextCursors.push({
        anchor: pointToOffset(layout, line, fromCol),
        head: pointToOffset(layout, line, toCol),
        goalCol: null,
      });
    }
    if (nextCursors.length === 0) {
      for (const eachEnd of lineEnds) {
        nextCursors.push({ anchor: eachEnd, head: eachEnd, goalCol: null });
      }
    }

    cursors = nextCursors;
    commitCursors();
  }

  /**
   * Move the column selection's moving corner one line or column, as Shift+Alt+arrows do.
   * Right stops at the end of the longest line in the selection, as in VS Code.
   *
   * Parameters:
   *     Mandatory:
   *         - key (string): ArrowUp, ArrowDown, ArrowLeft or ArrowRight.
   */
  function stepColumnSelect(key) {
    if (!columnSelect) {
      columnSelect = startColumnSelect();
    }
    const layout = readLayout();

    if (key === "ArrowUp") {
      columnSelect.toLine = Math.max(0, columnSelect.toLine - 1);
    } else if (key === "ArrowDown") {
      columnSelect.toLine = Math.min(layout.lines.length - 1, columnSelect.toLine + 1);
    } else if (key === "ArrowLeft") {
      columnSelect.toCol = Math.max(0, columnSelect.toCol - 1);
    } else {
      const topLine = Math.min(columnSelect.fromLine, columnSelect.toLine);
      const bottomLine = Math.max(columnSelect.fromLine, columnSelect.toLine);
      let widestCol = 0;
      for (let line = topLine; line <= bottomLine; line += 1) {
        const lineText = layout.lines[line];
        widestCol = Math.max(widestCol, charIndexToVisualCol(lineText, lineText.length, layout.tabSize));
      }
      if (columnSelect.toCol < widestCol) {
        columnSelect.toCol += 1;
      }
    }

    applyColumnSelect();
    keepOffsetInView(pointToOffset(layout, columnSelect.toLine, columnSelect.toCol));
  }

  /**
   * Scroll the primary caret, or the textarea's own, into view after a move.
   */
  function revealPrimary() {
    if (cursors) {
      keepOffsetInView(cursors[0].head);
      return;
    }
    keepOffsetInView(readNativeCursor().head);
  }

  /**
   * Move every caret with an arrow, Home or End key, as VS Code moves multiple cursors. Left
   * and Right first collapse a selection to that edge; Up and Down keep aiming at the column
   * they started from across shorter lines; Home goes to the first non-blank character, then
   * to the line start.
   *
   * Parameters:
   *     Mandatory:
   *         - key (string): An arrow key, Home or End.
   *         - isExtending (boolean): Shift is held, so the selections grow instead.
   *         - isByWord (boolean): Ctrl is held, so Left and Right move a word.
   */
  function moveCursors(key, isExtending, isByWord) {
    const layout = readLayout();

    for (const eachCursor of cursors) {
      const start = getCursorStart(eachCursor);
      const end = getCursorEnd(eachCursor);
      const isCollapsing = start !== end && !isExtending;
      let head = eachCursor.head;
      let goalCol = null;

      if (key === "ArrowLeft") {
        if (isByWord) {
          head = findWordStartLeft(layout.text, head);
        } else if (isCollapsing) {
          head = start;
        } else {
          head = Math.max(0, head - 1);
        }
      } else if (key === "ArrowRight") {
        if (isByWord) {
          head = findWordEndRight(layout.text, head);
        } else if (isCollapsing) {
          head = end;
        } else {
          head = Math.min(layout.text.length, head + 1);
        }
      } else if (key === "ArrowUp" || key === "ArrowDown") {
        let lineDelta = -1;
        let from = start;
        if (key === "ArrowDown") {
          lineDelta = 1;
          from = end;
        }
        if (!isCollapsing) {
          from = head;
        }
        const point = offsetToPoint(layout, from);
        goalCol = point.col;
        if (eachCursor.goalCol !== null && !isCollapsing) {
          goalCol = eachCursor.goalCol;
        }
        const targetLine = point.line + lineDelta;
        if (targetLine < 0) {
          head = 0;
          goalCol = null;
        } else if (targetLine >= layout.lines.length) {
          head = layout.text.length;
          goalCol = null;
        } else {
          head = pointToOffset(layout, targetLine, goalCol);
        }
      } else {
        const line = getLineOfOffset(layout, head);
        const lineStart = layout.lineStarts[line];
        const lineText = layout.lines[line];
        if (key === "End") {
          head = lineStart + lineText.length;
        } else {
          const indentLength = LEADING_WHITESPACE_RE.exec(lineText)[0].length;
          let firstNonBlank = lineStart + indentLength;
          if (indentLength === lineText.length) {
            firstNonBlank = lineStart;
          }
          head = firstNonBlank;
          if (eachCursor.head === firstNonBlank) {
            head = lineStart;
          }
        }
      }

      eachCursor.head = head;
      if (!isExtending) {
        eachCursor.anchor = head;
      }
      eachCursor.goalCol = goalCol;
    }

    columnSelect = null;
    commitCursors();
    revealPrimary();
  }

  /**
   * Add a caret where Alt was clicked, or, when there are several, remove the one whose
   * selection holds that spot, as VS Code's Alt+click does.
   *
   * Parameters:
   *     Mandatory:
   *         - offset (number): Text offset of the click.
   */
  function toggleCursorAt(offset) {
    if (!cursors) {
      cursors = [readNativeCursor()];
    }
    columnSelect = null;
    if (cursors.length > 1) {
      for (const [index, eachCursor] of cursors.entries()) {
        if (getCursorStart(eachCursor) <= offset && offset <= getCursorEnd(eachCursor)) {
          cursors.splice(index, 1);
          commitCursors();
          return;
        }
      }
    }
    cursors.push({ anchor: offset, head: offset, goalCol: null });
    commitCursors();
  }

  /**
   * Add a caret on the line above or below every caret, at the same column where the line
   * is long enough, as VS Code's Ctrl+Alt+Up / Down does.
   *
   * Parameters:
   *     Mandatory:
   *         - lineDelta (number): -1 for the line above, 1 for the line below.
   */
  function addCursorsVertically(lineDelta) {
    if (!cursors) {
      cursors = [readNativeCursor()];
    }
    const layout = readLayout();
    const added = [];
    for (const eachCursor of cursors) {
      const anchorPoint = offsetToPoint(layout, eachCursor.anchor);
      const headPoint = offsetToPoint(layout, eachCursor.head);
      const anchorLine = anchorPoint.line + lineDelta;
      const headLine = headPoint.line + lineDelta;
      if (Math.min(anchorLine, headLine) < 0 || Math.max(anchorLine, headLine) >= layout.lines.length) {
        continue;
      }
      let goalCol = headPoint.col;
      if (eachCursor.goalCol !== null) {
        goalCol = eachCursor.goalCol;
      }
      const head = pointToOffset(layout, headLine, goalCol);
      // A caret without a selection stays one: its anchor goes where its head goes.
      let anchor = head;
      if (eachCursor.anchor !== eachCursor.head) {
        anchor = pointToOffset(layout, anchorLine, anchorPoint.col);
      }
      added.push({ anchor, head, goalCol });
    }
    for (const eachCursor of added) {
      cursors.push(eachCursor);
    }

    columnSelect = null;
    commitCursors();
    if (added.length > 0) {
      keepOffsetInView(added[added.length - 1].head);
    }
  }

  /**
   * Put a caret at the end of every line each selection covers, as VS Code's Shift+Alt+I
   * does; on a selection's last line the caret goes where the selection ends. Carets without
   * a selection add nothing.
   */
  function addCursorsToLineEnds() {
    let selections = [readNativeCursor()];
    if (cursors) {
      selections = cursors;
    }
    const layout = readLayout();
    const added = [];
    for (const eachCursor of selections) {
      const start = getCursorStart(eachCursor);
      const end = getCursorEnd(eachCursor);
      if (start === end) {
        continue;
      }
      const lastLine = getLineOfOffset(layout, end);
      for (let line = getLineOfOffset(layout, start); line < lastLine; line += 1) {
        const lineEnd = layout.lineStarts[line] + layout.lines[line].length;
        added.push({ anchor: lineEnd, head: lineEnd, goalCol: null });
      }
      if (end > layout.lineStarts[lastLine]) {
        added.push({ anchor: end, head: end, goalCol: null });
      }
    }
    if (added.length === 0) {
      return;
    }

    cursors = added;
    columnSelect = null;
    commitCursors();
    revealPrimary();
  }

  /**
   * Put new text in the editor after a multi-caret edit, replacing only the part that
   * changed. The carets must already hold their places in the new text. The input event it
   * sends records the undo step (typing in one run stays one step) and tells the studio.
   *
   * Parameters:
   *     Mandatory:
   *         - nextText (string): The whole text after the edit.
   *         - inputType (string): The edit's kind, as an InputEvent names it; "" for none.
   *         - data (string | null): Typed text, for insertText.
   */
  function applyMultiEdit(nextText, inputType, data) {
    const text = textarea.value;
    columnSelect = null;
    if (nextText === text) {
      commitCursors();
      return;
    }

    let prefix = 0;
    const shorterLength = Math.min(text.length, nextText.length);
    while (prefix < shorterLength && text[prefix] === nextText[prefix]) {
      prefix += 1;
    }
    let suffix = 0;
    while (suffix < shorterLength - prefix && text[text.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]) {
      suffix += 1;
    }

    const savedTop = textarea.scrollTop;
    const savedLeft = textarea.scrollLeft;
    isApplyingMultiEdit = true;
    try {
      textarea.setRangeText(nextText.slice(prefix, nextText.length - suffix), prefix, text.length - suffix);
      normalizeCursors();
      if (cursors) {
        syncNativeCaret();
      }
      textarea.scrollTop = savedTop;
      textarea.scrollLeft = savedLeft;
      textarea.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data }));
    } finally {
      isApplyingMultiEdit = false;
    }
    revealPrimary();
  }

  /**
   * Apply one edit per caret, in text order. Each edit names the old span it replaces and the
   * text that goes there; the caret then selects selectFrom..selectTo of that text (default:
   * just after it). An edit reaching back into the previous caret's starts after it instead.
   *
   * Parameters:
   *     Mandatory:
   *         - makeEdit (Function): (cursor, text, index) => { start, end, text, selectFrom?,
   *           selectTo? }, index counting carets in text order.
   *     Optional:
   *         - inputType (string): The edit's kind for the undo history.
   *         - data (string | null): Typed text, for insertText.
   *     Default:
   *         - inputType: "", data: null
   */
  function editCursors(
    makeEdit,

    inputType = "",
    data = null,
  ) {
    if (readOnly) {
      return;
    }
    const text = textarea.value;
    const sorted = sortCursors(cursors);
    let nextText = "";
    let copiedUpTo = 0;
    let shift = 0;

    for (const [index, eachCursor] of sorted.entries()) {
      const edit = makeEdit(eachCursor, text, index);
      const start = Math.max(edit.start, copiedUpTo);
      const end = Math.max(edit.end, start);
      let selectFrom = edit.text.length;
      let selectTo = edit.text.length;
      if (edit.selectFrom !== undefined) {
        selectFrom = edit.selectFrom;
        selectTo = edit.selectTo;
      }
      nextText += text.slice(copiedUpTo, start) + edit.text;
      eachCursor.anchor = start + shift + selectFrom;
      eachCursor.head = start + shift + selectTo;
      eachCursor.goalCol = null;
      shift += edit.text.length - (end - start);
      copiedUpTo = end;
    }
    nextText += text.slice(copiedUpTo);
    applyMultiEdit(nextText, inputType, data);
  }

  /**
   * Type text at every caret, replacing selections. A bracket or quote wraps a selection,
   * closes itself where the single caret would, and a typed closer steps over the same
   * closer instead of adding another.
   *
   * Parameters:
   *     Mandatory:
   *         - typed (string): The typed text.
   *     Optional:
   *         - canPair (boolean): Apply the bracket and quote rules; off for IME text.
   *     Default:
   *         - canPair: true
   */
  function typeIntoCursors(
    typed,

    canPair = true,
  ) {
    let closer;
    if (canPair) {
      closer = AUTO_PAIRS[typed];
    }
    editCursors((cursor, text) => {
      const start = getCursorStart(cursor);
      const end = getCursorEnd(cursor);
      if (closer !== undefined && start !== end) {
        return { start, end, text: typed + text.slice(start, end) + closer, selectFrom: 1, selectTo: 1 + end - start };
      }
      if (canPair && start === end && CLOSING_CHARS.has(typed) && text[start] === typed) {
        return { start, end, text: "", selectFrom: 1, selectTo: 1 };
      }
      if (closer !== undefined && shouldAutoClosePair(typed, text, start)) {
        return { start, end, text: typed + closer, selectFrom: 1, selectTo: 1 };
      }
      return { start, end, text: typed };
    }, "insertText", typed);
  }

  /**
   * Start a new line at every caret, keeping its indent, one level deeper after a ":", and
   * opening an indented line between a bracket pair, as Enter does for one caret.
   */
  function newlineIntoCursors() {
    const indentUnit = " ".repeat(getPreferences().tabSize || 4);
    editCursors((cursor, text) => {
      const start = getCursorStart(cursor);
      const end = getCursorEnd(cursor);
      const lineStart = text.lastIndexOf("\n", start - 1) + 1;
      const beforeCursor = text.slice(lineStart, start);
      let indent = LEADING_WHITESPACE_RE.exec(beforeCursor)[0];
      const prevChar = text[start - 1];
      if (OPENING_BRACKETS.has(prevChar) && AUTO_PAIRS[prevChar] === text[end]) {
        const opened = "\n" + indent + indentUnit;
        return { start, end, text: opened + "\n" + indent, selectFrom: opened.length, selectTo: opened.length };
      }
      if (/:\s*(#.*)?$/.test(beforeCursor)) {
        indent += indentUnit;
      }
      return { start, end, text: "\n" + indent };
    }, "insertLineBreak");
  }

  /**
   * Backspace at every caret: delete the selection, or the character before, both halves of
   * an empty bracket pair, back to the previous indent level in leading spaces, or with Ctrl
   * the word before.
   *
   * Parameters:
   *     Mandatory:
   *         - isByWord (boolean): Ctrl is held.
   */
  function backspaceCursors(isByWord) {
    const tabSize = getPreferences().tabSize || 4;
    editCursors((cursor, text) => {
      const start = getCursorStart(cursor);
      const end = getCursorEnd(cursor);
      if (start !== end || start === 0) {
        return { start, end, text: "" };
      }
      if (isByWord) {
        return { start: findWordStartLeft(text, start), end, text: "" };
      }
      const prevChar = text[start - 1];
      if (AUTO_PAIRS[prevChar] !== undefined && AUTO_PAIRS[prevChar] === text[start]) {
        return { start: start - 1, end: start + 1, text: "" };
      }
      const beforeCursor = text.slice(text.lastIndexOf("\n", start - 1) + 1, start);
      if (/^ +$/.test(beforeCursor)) {
        let dropCount = beforeCursor.length % tabSize;
        if (dropCount === 0) {
          dropCount = tabSize;
        }
        return { start: start - dropCount, end, text: "" };
      }
      return { start: start - 1, end, text: "" };
    }, "deleteContentBackward");
  }

  /**
   * Delete at every caret: the selection, or the character after, or with Ctrl the word after.
   *
   * Parameters:
   *     Mandatory:
   *         - isByWord (boolean): Ctrl is held.
   */
  function deleteCursors(isByWord) {
    editCursors((cursor, text) => {
      const start = getCursorStart(cursor);
      const end = getCursorEnd(cursor);
      if (start !== end) {
        return { start, end, text: "" };
      }
      if (isByWord) {
        return { start, end: findWordEndRight(text, start), text: "" };
      }
      return { start, end: Math.min(text.length, start + 1), text: "" };
    }, "deleteContentForward");
  }

  /**
   * Tab with several carets, as in VS Code: a caret, or a selection inside one line, becomes
   * spaces up to the next tab stop; when some caret holds whole lines, every caret's lines are
   * indented instead. Shift+Tab outdents every caret's lines.
   *
   * Parameters:
   *     Mandatory:
   *         - isOutdent (boolean): Shift is held.
   */
  function indentCursors(isOutdent) {
    const layout = readLayout();
    let hasWholeLines = false;
    for (const eachCursor of cursors) {
      const start = getCursorStart(eachCursor);
      const end = getCursorEnd(eachCursor);
      const line = getLineOfOffset(layout, start);
      const lineEnd = layout.lineStarts[line] + layout.lines[line].length;
      if (start !== end && (end > lineEnd || (start === layout.lineStarts[line] && end === lineEnd))) {
        hasWholeLines = true;
      }
    }
    if (isOutdent || hasWholeLines) {
      shiftCursorLines(layout, isOutdent);
      return;
    }

    editCursors((cursor) => {
      const start = getCursorStart(cursor);
      const col = offsetToPoint(layout, start).col;
      return { start, end: getCursorEnd(cursor), text: " ".repeat(layout.tabSize - (col % layout.tabSize)) };
    });
  }

  /**
   * Indent or outdent, by one level, every line a caret touches, each line once however many
   * carets it holds, and keep the carets on the same text.
   *
   * Parameters:
   *     Mandatory:
   *         - layout (object): From readLayout, for the text before the change.
   *         - isOutdent (boolean): Remove up to one level of leading spaces instead.
   */
  function shiftCursorLines(layout, isOutdent) {
    const indentUnit = " ".repeat(layout.tabSize);
    const outdentRe = new RegExp(`^ {1,${layout.tabSize}}`);
    const touchedLines = new Set();
    for (const eachCursor of cursors) {
      const lastLine = getLineOfOffset(layout, getCursorEnd(eachCursor));
      for (let line = getLineOfOffset(layout, getCursorStart(eachCursor)); line <= lastLine; line += 1) {
        touchedLines.add(line);
      }
    }

    const nextLines = [];
    // Characters each line gained at its start (negative when outdented), and where it now begins.
    const shifts = [];
    const nextLineStarts = [];
    let nextOffset = 0;
    for (const [index, eachLine] of layout.lines.entries()) {
      let nextLine = eachLine;
      if (touchedLines.has(index) && isOutdent) {
        nextLine = eachLine.replace(outdentRe, "");
      } else if (touchedLines.has(index) && eachLine.length > 0) {
        nextLine = indentUnit + eachLine;
      }
      nextLines.push(nextLine);
      shifts.push(nextLine.length - eachLine.length);
      nextLineStarts.push(nextOffset);
      nextOffset += nextLine.length + 1;
    }

    const mapOffset = (offset) => {
      const line = getLineOfOffset(layout, offset);
      return nextLineStarts[line] + Math.max(0, offset - layout.lineStarts[line] + shifts[line]);
    };
    for (const eachCursor of cursors) {
      eachCursor.anchor = mapOffset(eachCursor.anchor);
      eachCursor.head = mapOffset(eachCursor.head);
      eachCursor.goalCol = null;
    }
    applyMultiEdit(nextLines.join("\n"), "", null);
  }

  /**
   * The text Ctrl+C takes from several carets, as VS Code copies it: each caret's selection,
   * or its whole line when it selects nothing, a line each. Keeps the pieces, so pasting the
   * same text onto as many carets gives each caret its own piece back.
   *
   * Returns:
   *     string: Text for the clipboard; whole lines alone each end with a line break.
   */
  function copyFromCursors() {
    const layout = readLayout();
    const pieces = [];
    let hasSelection = false;
    let previousLine = -1;
    for (const eachCursor of sortCursors(cursors)) {
      const line = getLineOfOffset(layout, getCursorStart(eachCursor));
      if (eachCursor.anchor !== eachCursor.head) {
        pieces.push(layout.text.slice(getCursorStart(eachCursor), getCursorEnd(eachCursor)));
        hasSelection = true;
      } else if (line !== previousLine) {
        pieces.push(layout.lines[line]);
      }
      previousLine = line;
    }

    let copied = pieces.join("\n");
    if (!hasSelection) {
      copied += "\n";
    }
    multiClipboard = { text: copied, pieces };
    return copied;
  }

  /**
   * Ctrl+X with several carets: copy as copyFromCursors does, then delete each caret's
   * selection, or its whole line when it selects nothing.
   *
   * Returns:
   *     string: Text for the clipboard.
   */
  function cutFromCursors() {
    const copied = copyFromCursors();
    const layout = readLayout();

    editCursors((cursor) => {
      if (cursor.anchor !== cursor.head) {
        return { start: getCursorStart(cursor), end: getCursorEnd(cursor), text: "" };
      }
      // The line goes with one of its line breaks: the one after it, or before the last line.
      const line = getLineOfOffset(layout, cursor.head);
      let start = layout.lineStarts[line];
      let end = start + layout.lines[line].length;
      if (line < layout.lines.length - 1) {
        end += 1;
      } else if (line > 0) {
        start -= 1;
      }
      return { start, end, text: "" };
    }, "deleteByCut");
    return copied;
  }

  /**
   * Paste at every caret. Text copied from as many carets, or with one line per caret, is
   * shared out a line each, as VS Code does; anything else goes whole to every caret.
   *
   * Parameters:
   *     Mandatory:
   *         - pasted (string): Clipboard text with "\n" line breaks.
   */
  function pasteIntoCursors(pasted) {
    let pieces = null;
    if (multiClipboard && multiClipboard.text === pasted && multiClipboard.pieces.length === cursors.length) {
      pieces = multiClipboard.pieces;
    } else {
      const pastedLines = pasted.split("\n");
      if (pasted.endsWith("\n")) {
        pastedLines.pop();
      }
      if (pastedLines.length === cursors.length) {
        pieces = pastedLines;
      }
    }

    editCursors((cursor, text, index) => {
      let piece = pasted;
      if (pieces) {
        piece = pieces[index];
      }
      return { start: getCursorStart(cursor), end: getCursorEnd(cursor), text: piece };
    }, "insertFromPaste");
  }

  /**
   * Run a key on every caret. Keys it leaves alone go on to the editor's normal handling.
   *
   * Parameters:
   *     Mandatory:
   *         - event (KeyboardEvent): The keydown.
   * Returns:
   *     boolean: true when the key was used.
   */
  function handleMultiCursorKey(event) {
    // Alt+arrows belong to the studio; a key inside an IME composition belongs to the IME.
    if (event.altKey || event.isComposing || event.keyCode === 229) {
      return false;
    }
    const key = event.key;
    const isCtrl = event.ctrlKey || event.metaKey;

    if (key === "ArrowLeft" || key === "ArrowRight") {
      moveCursors(key, event.shiftKey, isCtrl);
      return true;
    }
    if (isCtrl) {
      if (readOnly) {
        return false;
      }
      if (key === "Backspace") {
        backspaceCursors(true);
        return true;
      }
      if (key === "Delete") {
        deleteCursors(true);
        return true;
      }
      return false;
    }
    if (ARROW_KEYS.has(key) || key === "Home" || key === "End") {
      moveCursors(key, event.shiftKey, false);
      return true;
    }
    if (readOnly) {
      return false;
    }

    if (key === "Backspace") {
      backspaceCursors(false);
    } else if (key === "Delete") {
      deleteCursors(false);
    } else if (key === "Enter") {
      newlineIntoCursors();
    } else if (key === "Tab") {
      indentCursors(event.shiftKey);
    } else if ([...key].length === 1) {
      typeIntoCursors(key);
    } else {
      return false;
    }
    return true;
  }

  /**
   * Run a beforeinput edit on every caret, for keyboards whose keydown says nothing usable
   * (phone keyboards send "Unidentified").
   *
   * Parameters:
   *     Mandatory:
   *         - event (InputEvent): The beforeinput.
   * Returns:
   *     boolean: true when the edit was made.
   */
  function handleMultiCursorInput(event) {
    if (readOnly) {
      return false;
    }
    const inputType = event.inputType;
    if (inputType === "insertText" && event.data) {
      typeIntoCursors(event.data);
      return true;
    }
    if (inputType === "insertLineBreak" || inputType === "insertParagraph") {
      newlineIntoCursors();
      return true;
    }
    if (inputType === "deleteContentBackward" || inputType === "deleteWordBackward") {
      backspaceCursors(inputType === "deleteWordBackward");
      return true;
    }
    if (inputType === "deleteContentForward" || inputType === "deleteWordForward") {
      deleteCursors(inputType === "deleteWordForward");
      return true;
    }
    return false;
  }

  /**
   * Synchronize scroll positions across textarea, syntax overlay, line marks, box layer, and gutter.
   */
  function syncScroll() {
    pre.scrollTop = textarea.scrollTop;
    pre.scrollLeft = textarea.scrollLeft;
    lineMarks.scrollTop = textarea.scrollTop;
    // The rows span the whole width, so only their indent guides follow horizontal scrolling.
    lineMarks.style.setProperty("--scroll-x", `${textarea.scrollLeft}px`);
    gutter.scrollTop = textarea.scrollTop;
    if (cursors) {
      renderCursors();
    }
    renderFindMatches();
  }

  /**
   * Draw the find matches in view behind the code, the selected one stronger. A match across
   * lines gets one block per line, plus one cell for each line break it takes in.
   */
  function renderFindMatches() {
    if (findBar.mode === "") {
      findLayer.replaceChildren();
      return;
    }
    const found = findBar.refresh();
    if (found.starts.length === 0) {
      findLayer.replaceChildren();
      return;
    }

    const lines = textarea.value.split("\n");
    const style = getComputedStyle(textarea);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;
    const lineHeight = getLineHeightPx();
    const charWidth = measureCharWidthPx();
    const tabSize = getPreferences().tabSize || 4;
    const firstVisibleLine = Math.floor((textarea.scrollTop - padTop) / lineHeight);
    const lastVisibleLine = Math.ceil((textarea.scrollTop + textarea.clientHeight - padTop) / lineHeight);
    const frag = document.createDocumentFragment();
    // Matches and lines both run in text order, so one forward walk finds each match's line.
    let lineIndex = 0;
    let lineStart = 0;

    for (const [matchIndex, matchStart] of found.starts.entries()) {
      while (lineStart + lines[lineIndex].length < matchStart) {
        lineStart += lines[lineIndex].length + 1;
        lineIndex += 1;
      }
      if (lineIndex > lastVisibleLine) {
        break;
      }
      let className = "find-match";
      if (matchIndex === found.activeIndex) {
        className = "find-match is-active";
      }

      const matchEnd = matchStart + found.length;
      let segmentLine = lineIndex;
      let segmentLineStart = lineStart;
      let segmentStart = matchStart;
      while (segmentStart < matchEnd) {
        const lineText = lines[segmentLine];
        const lineEnd = segmentLineStart + lineText.length;
        if (segmentLine >= firstVisibleLine && segmentLine <= lastVisibleLine) {
          const startX = measureLineX(lineText, segmentStart - segmentLineStart, charWidth, tabSize);
          let endX = measureLineX(lineText, Math.min(matchEnd, lineEnd) - segmentLineStart, charWidth, tabSize);
          if (matchEnd > lineEnd) {
            endX += charWidth;
          }
          frag.append(h("div", {
            class: className,
            style: {
              top: `${padTop + segmentLine * lineHeight - textarea.scrollTop}px`,
              left: `${padLeft + startX - textarea.scrollLeft}px`,
              width: `${endX - startX}px`,
              height: `${lineHeight}px`,
            },
          }));
        }
        segmentLine += 1;
        segmentLineStart = lineEnd + 1;
        segmentStart = segmentLineStart;
      }
    }

    findLayer.replaceChildren(frag);
  }

  /**
   * Scroll the editor so the text at offset is in view. The browser does this only for the
   * caret of a focused editor, and a find match is selected while the find box has focus.
   *
   * Parameters:
   *     Mandatory:
   *         - offset (number): Character offset into the editor text.
   */
  function revealOffset(offset) {
    const before = textarea.value.slice(0, offset);
    const lineStart = before.lastIndexOf("\n") + 1;
    scrollLineIntoView(textarea, before.split("\n").length, getLineHeightPx());

    const tabSize = getPreferences().tabSize || 4;
    const offsetX = measureLineX(before.slice(lineStart), offset - lineStart, measureCharWidthPx(), tabSize);
    const padLeft = parseFloat(getComputedStyle(textarea).paddingLeft) || 0;
    const visibleWidth = textarea.clientWidth - padLeft * 2;
    if (offsetX < textarea.scrollLeft || offsetX > textarea.scrollLeft + visibleWidth) {
      textarea.scrollLeft = Math.max(0, offsetX - visibleWidth / 2);
    }
  }

  /**
   * Compute 1-based line and 0-based column at textarea selectionStart.
   */
  function getCursorPosition() {
    const offset = textarea.selectionStart || 0;
    const before = textarea.value.slice(0, offset);
    const lastNewline = before.lastIndexOf("\n");
    let line = 1;
    for (let index = 0; index < before.length; index += 1) {
      if (before[index] === "\n") {
        line += 1;
      }
    }
    const column = offset - (lastNewline + 1);
    return { line, column, offset };
  }

  /**
   * Read the text, selection and extra carets as one undo state.
   *
   * Returns:
   *     object: { value, start, end, cursors }, cursors null for a single caret.
   */
  function captureState() {
    return {
      value: textarea.value,
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
      cursors: copyCursors(cursors),
    };
  }

  /**
   * Keep the current state's selection and carets up to date, so undo puts the carets back
   * where the edit began. A caret the user moved also ends the typing run: the next edit
   * starts a new step.
   */
  function rememberSelection() {
    if (textarea.value !== currentState.value) {
      return;
    }
    const isSameCaret = textarea.selectionStart === currentState.start && textarea.selectionEnd === currentState.end;
    if (isSameCaret && isSameCursorList(cursors, currentState.cursors)) {
      return;
    }
    currentState.start = textarea.selectionStart;
    currentState.end = textarea.selectionEnd;
    currentState.cursors = copyCursors(cursors);
    lastEditKind = "";
  }

  /**
   * Record the edit that just changed the text as an undo step. Typing or deleting in one run,
   * with no pause, caret move or typed space between, stays one step; so does an IME
   * composition however long the user takes to pick a character.
   *
   * Parameters:
   *     Mandatory:
   *         - event (Event): The edit's input event; the editor's own edits carry no inputType.
   */
  function recordHistory(event) {
    if (textarea.value === currentState.value) {
      return;
    }

    let editKind = "";
    if (event.inputType === "insertText" || event.inputType === "insertCompositionText") {
      editKind = "type";
    } else if (event.inputType === "deleteContentBackward" || event.inputType === "deleteContentForward") {
      editKind = "delete";
    }
    const now = performance.now();
    const isSameRun = editKind !== "" && editKind === lastEditKind
      && (event.isComposing || now - lastEditTime < HISTORY_GROUP_MS);
    if (!isSameRun) {
      undoStack.push(currentState);
      if (undoStack.length > HISTORY_LIMIT) {
        undoStack.shift();
      }
    }
    redoStack.length = 0;
    currentState = captureState();
    lastEditKind = editKind;
    lastEditTime = now;
    // A typed space or line break closes the word, so undo takes words back one at a time.
    if (editKind === "type" && /\s$/.test(event.data || "")) {
      lastEditKind = "";
    }
  }

  /**
   * Undo the last edit step.
   */
  function undo() {
    moveThroughHistory(undoStack, redoStack);
  }

  /**
   * Redo the last undone step.
   */
  function redo() {
    moveThroughHistory(redoStack, undoStack);
  }

  /**
   * Restore the newest state of one history stack and keep the current one on the other, so
   * undo and redo mirror each other.
   *
   * Parameters:
   *     Mandatory:
   *         - sourceStack (Array<object>): Stack to restore from.
   *         - targetStack (Array<object>): Stack that keeps the current state.
   */
  function moveThroughHistory(sourceStack, targetStack) {
    if (readOnly || sourceStack.length === 0) {
      return;
    }
    rememberSelection();
    targetStack.push(currentState);
    currentState = sourceStack.pop();
    lastEditKind = "";
    closePopups();

    const savedTop = textarea.scrollTop;
    const savedLeft = textarea.scrollLeft;
    textarea.value = currentState.value;
    textarea.setSelectionRange(currentState.start, currentState.end);
    textarea.scrollTop = savedTop;
    textarea.scrollLeft = savedLeft;
    // Undo puts back the carets the edit started from, as VS Code does.
    columnSelect = null;
    cursors = copyCursors(currentState.cursors);
    if (cursors) {
      syncNativeCaret();
    }
    revealPrimary();
    refreshAll();
    if (onChange) {
      onChange(textarea.value);
    }
  }

  /**
   * Re-render highlighted code, active bracket hint, gutter numbers, and line markers.
   */
  function refreshAll() {
    const code = textarea.value;
    pre.innerHTML = highlightPython(code, { padNewline: true, allowUnclosedStrings: true });

    if (areCursorsStale()) {
      clearCursors();
    }
    const pos = getCursorPosition();
    if (!cursors) {
      cursorText.textContent = `Ln ${pos.line}, Col ${pos.column + 1}`;
    }

    const bracketMatch = findMatchingBracket(code, pos.offset);
    if (bracketMatch !== null) {
      const openCh = code[bracketMatch.openIndex];
      const closeCh = code[bracketMatch.closeIndex];
      matchBadge.textContent = `${openCh} ${closeCh}`;
      matchBadge.hidden = false;
    } else {
      matchBadge.hidden = true;
    }

    refreshGutterAndMarks(pos.line);
    syncScroll();
  }

  /**
   * Update gutter rows (breakpoints + step arrows) and the backdrop rows behind the code:
   * line highlights, plus one indent guide per indentation level of each line.
   *
   * Parameters:
   *     Mandatory:
   *         - activeLine (number): Current 1-based cursor line number.
   */
  function refreshGutterAndMarks(activeLine) {
    const lines = textarea.value.split("\n");
    if (lines.length !== lastRenderedLineCount) {
      const gutterFrag = document.createDocumentFragment();
      const marksFrag = document.createDocumentFragment();

      for (let lineNum = 1; lineNum <= lines.length; lineNum += 1) {
        const gRow = h("div", { class: "gutter-row", "data-line": lineNum },
          h("span", { class: "gutter-bp" }),
          h("span", { class: "gutter-arrow" }),
          h("span", { class: "gutter-num" }, String(lineNum)));
        gutterFrag.append(gRow);
        marksFrag.append(h("div", { class: "line-mark-row", "data-line": lineNum }));
      }

      gutter.replaceChildren(gutterFrag);
      lineMarks.replaceChildren(marksFrag);
      lastRenderedLineCount = lines.length;
      renderedIndents = [];
    }

    const tabSize = getPreferences().tabSize || 4;
    const hasFocus = document.activeElement === textarea;
    const gutterRows = gutter.children;
    const markRows = lineMarks.children;
    for (let index = 0; index < gutterRows.length; index += 1) {
      const lineNum = index + 1;
      const gRow = gutterRows[index];
      const mRow = markRows[index];
      const hasBp = breakpoints.has(lineNum);
      const isCur = curStepLine === lineNum;
      const isPrev = prevStepLine === lineNum;
      const isErr = errorLine === lineNum;
      const isActive = hasFocus && activeLine === lineNum;

      gRow.classList.toggle("has-bp", hasBp);
      gRow.classList.toggle("is-cur", isCur && !isPrev);
      gRow.classList.toggle("is-prev", isPrev && !isCur);
      gRow.classList.toggle("is-both", isCur && isPrev);
      gRow.classList.toggle("is-error", isErr);
      gRow.classList.toggle("is-active", isActive);

      // A row can hold several states; app.css orders their colours so the error wins,
      // then the current step, then the previous step, then the caret line.
      mRow.classList.toggle("is-active", isActive);
      mRow.classList.toggle("is-prev", isPrev);
      mRow.classList.toggle("is-cur", isCur);
      mRow.classList.toggle("is-error", isErr);

      const lineText = lines[index];
      const leadingLength = LEADING_WHITESPACE_RE.exec(lineText)[0].length;
      const indentColumns = charIndexToVisualCol(lineText, leadingLength, tabSize);
      if (renderedIndents[index] !== indentColumns) {
        mRow.style.setProperty("--indent", String(indentColumns));
        renderedIndents[index] = indentColumns;
      }
    }
  }

  /**
   * Open the find bar in mode, or close it when it is already open in that mode.
   *
   * Parameters:
   *     Mandatory:
   *         - mode (string): "find" or "replace".
   */
  function toggleFindBar(mode) {
    if (findBar.mode === mode) {
      findBar.close();
      return;
    }
    findBar.open(mode);
  }

  /**
   * Close the autocomplete popup and cancel the lookup that is waiting or on its way, so a late
   * answer cannot reopen it.
   */
  function closeCompletionPopup() {
    clearTimeout(acTimer);
    acRequestId += 1;
    if (activeAcPopup) {
      removeWithExit(activeAcPopup);
      activeAcPopup = null;
    }
    acItems = [];
  }

  /**
   * Close autocomplete and docstring popups if open.
   */
  function closePopups() {
    closeCompletionPopup();
    if (activeDocPopup) {
      removeWithExit(activeDocPopup);
      activeDocPopup = null;
    }
  }

  /**
   * Read the word being typed at the caret.
   *
   * Returns:
   *     object: { prefix, wordStart, isAfterDot }; prefix is "" after a space, ":" or a dot,
   *         wordStart is the offset the prefix starts at.
   */
  function readCompletionContext() {
    const caret = textarea.selectionStart;
    const lineStart = textarea.value.lastIndexOf("\n", caret - 1) + 1;
    const beforeCursor = textarea.value.slice(lineStart, caret);
    const wordMatch = beforeCursor.match(WORD_BEFORE_CARET_RE);
    let prefix = "";
    if (wordMatch) {
      prefix = wordMatch[0];
    }
    return {
      prefix,
      wordStart: caret - prefix.length,
      isAfterDot: AFTER_DOT_RE.test(beforeCursor),
    };
  }

  /**
   * Whether the caret context should open suggestions without Ctrl+Space.
   *
   * Parameters:
   *     Mandatory:
   *         - context (object): From readCompletionContext.
   * Returns:
   *     boolean: true after a dot, or inside a word of MIN_AUTOCOMPLETE_PREFIX or more characters.
   */
  function wantsSuggestions(context) {
    return context.isAfterDot || context.prefix.length >= MIN_AUTOCOMPLETE_PREFIX;
  }

  /**
   * Compute viewport pixel coordinates roughly at the caret for popup anchoring.
   */
  function estimateCaretCoords() {
    const rect = textarea.getBoundingClientRect();
    const pos = getCursorPosition();
    const lineHeight = getLineHeightPx();
    const textareaStyle = getComputedStyle(textarea);
    const charWidth = parseFloat(textareaStyle.fontSize) * 0.6;
    const padLeft = parseFloat(textareaStyle.paddingLeft) || 0;
    const padTop = parseFloat(textareaStyle.paddingTop) || 0;
    const x = Math.min(rect.right - 220, Math.max(rect.left + 12, rect.left + padLeft + pos.column * charWidth - textarea.scrollLeft));
    const y = Math.min(window.innerHeight - 230, Math.max(rect.top + 16, rect.top + padTop + pos.line * lineHeight - textarea.scrollTop));
    return { left: x, top: y };
  }

  /**
   * Request autocomplete suggestions from onComplete and display popup.
   *
   * Parameters:
   *     Mandatory:
   *         - forceShow (boolean): Show completions even when prefix length is under threshold.
   */
  async function triggerAutocomplete(forceShow) {
    if (!onComplete || readOnly) {
      return;
    }
    const context = readCompletionContext();
    if (!forceShow && !wantsSuggestions(context)) {
      closeCompletionPopup();
      return;
    }

    acRequestId += 1;
    const requestId = acRequestId;
    const requestCode = textarea.value;
    const requestCaret = textarea.selectionStart;
    const pos = getCursorPosition();
    let suggestions = [];
    try {
      suggestions = await onComplete(requestCode, pos.line, pos.column);
    } catch {
      // A lookup that fails while typing is dropped; the next key asks again.
      return;
    }

    // Typing, a caret move or an accepted suggestion since the request makes this answer stale:
    // showing it is what let Enter or Tab insert into the wrong place.
    const isStale = requestId !== acRequestId
      || textarea.value !== requestCode
      || textarea.selectionStart !== requestCaret
      || document.activeElement !== textarea;
    if (isStale) {
      return;
    }
    showMatchingSuggestions(suggestions, context);
  }

  /**
   * Show the suggestions that still start with the typed word, or close the popup when none do.
   *
   * Parameters:
   *     Mandatory:
   *         - suggestions (Array<object>): Completion items ({ name, kind }).
   *         - context (object): From readCompletionContext.
   */
  function showMatchingSuggestions(suggestions, context) {
    const lowerPrefix = context.prefix.toLowerCase();
    const matching = [];
    for (const eachItem of suggestions) {
      // An item equal to the typed word would insert nothing and only sit in the way.
      if (eachItem.name !== context.prefix && eachItem.name.toLowerCase().startsWith(lowerPrefix)) {
        matching.push(eachItem);
      }
    }

    if (matching.length === 0) {
      closeCompletionPopup();
      return;
    }
    showAutocompletePopup(matching, context.wordStart);
  }

  /**
   * Re-filter the open popup as the word changes, without waiting for a new lookup; close it
   * once the caret has left the word it was opened for.
   */
  function refilterCompletionPopup() {
    if (!activeAcPopup) {
      return;
    }
    const context = readCompletionContext();
    if (context.wordStart !== acWordStart || !wantsSuggestions(context)) {
      closeCompletionPopup();
      return;
    }
    showMatchingSuggestions(acItems, context);
  }

  /**
   * Render autocomplete menu at the caret position. An open menu is refilled in place, so its
   * opening animation plays once rather than on every keystroke.
   *
   * Parameters:
   *     Mandatory:
   *         - suggestions (Array<object>): Completion items ({ name, kind }).
   *         - wordStart (number): Offset where the word they complete starts.
   */
  function showAutocompletePopup(suggestions, wordStart) {
    acItems = suggestions;
    acWordStart = wordStart;
    acSelectedIndex = 0;
    if (!activeAcPopup) {
      activeAcPopup = h("div", { class: "ac-popup", role: "listbox" });
      document.body.append(activeAcPopup);
    }
    const popup = activeAcPopup;
    const coords = estimateCaretCoords();
    popup.style.left = `${coords.left}px`;
    popup.style.top = `${coords.top}px`;
    popup.replaceChildren();
    // The first item is selected again, so show it.
    popup.scrollTop = 0;

    for (const [index, eachItem] of suggestions.entries()) {
      const btn = h("button", {
        type: "button",
        class: "ac-item",
        role: "option",
        "aria-selected": String(index === 0),
        onpointerdown: (event) => {
          event.preventDefault();
          applyCompletion(eachItem.name);
        },
      }, h("span", {}, eachItem.name), h("span", { class: "ac-kind" }, eachItem.kind));
      popup.append(btn);
    }
  }

  /**
   * Insert the selected completion name into the textarea.
   *
   * Parameters:
   *     Mandatory:
   *         - completionText (string): Symbol identifier to insert.
   */
  function applyCompletion(completionText) {
    // Replace the word as it is now, not as it was when the suggestions were looked up.
    const context = readCompletionContext();
    textarea.setSelectionRange(context.wordStart, textarea.selectionStart);
    replaceSelection(textarea, completionText);
    // Also cancels the lookup the insertion just scheduled, so the popup does not reopen.
    closePopups();
  }

  /**
   * Move selection inside an open autocomplete popup.
   *
   * Parameters:
   *     Mandatory:
   *         - delta (number): Relative index step (+1 or -1).
   */
  function moveAcSelection(delta) {
    if (!activeAcPopup || acItems.length === 0) {
      return;
    }
    acSelectedIndex = (acSelectedIndex + delta + acItems.length) % acItems.length;
    const buttons = activeAcPopup.querySelectorAll(".ac-item");
    for (let index = 0; index < buttons.length; index += 1) {
      buttons[index].setAttribute("aria-selected", String(index === acSelectedIndex));
      if (index === acSelectedIndex) {
        buttons[index].scrollIntoView({ block: "nearest" });
      }
    }
  }

  /**
   * Request docstring help for the symbol under the cursor.
   */
  async function triggerInspect() {
    if (!onInspect) {
      return;
    }
    const pos = getCursorPosition();
    try {
      const symbol = await onInspect(textarea.value, pos.line, pos.column);
      if (!symbol) {
        return;
      }
      closePopups();
      const coords = estimateCaretCoords();
      const popup = h("div", {
        class: "doc-popup",
        role: "dialog",
        "aria-label": `Documentation for ${symbol.name}`,
        style: { left: `${coords.left}px`, top: `${coords.top}px` },
      },
      h("div", { class: "doc-popup-head" },
        h("span", { class: "doc-sig" }, symbol.signature || symbol.name),
        h("button", {
          type: "button",
          class: "btn btn-sm btn-icon",
          "aria-label": "Close documentation",
          onclick: () => closePopups(),
        }, icon("close", 15))),
      h("pre", { class: "doc-body" }, symbol.doc || "No docstring available."));
      document.body.append(popup);
      activeDocPopup = popup;
    } catch {
      // Ignore inspect failure.
    }
  }

  /**
   * Jump to in-file symbol definition if defined elsewhere, or fall back to docstring inspector.
   */
  function revealSymbolDefinition() {
    const pos = getCursorPosition();
    const text = textarea.value;
    let startIdx = pos.offset;
    let endIdx = pos.offset;
    while (startIdx > 0 && /[A-Za-z0-9_]/.test(text[startIdx - 1])) {
      startIdx -= 1;
    }
    while (endIdx < text.length && /[A-Za-z0-9_]/.test(text[endIdx])) {
      endIdx += 1;
    }
    const word = text.slice(startIdx, endIdx);
    if (!word) {
      triggerInspect();
      return;
    }
    const defLine = findSymbolDefinitionLine(text, word, pos.line);
    if (defLine !== null) {
      const lines = text.split("\n");
      let offset = 0;
      for (let index = 0; index < defLine - 1; index += 1) {
        offset += lines[index].length + 1;
      }
      textarea.focus();
      textarea.setSelectionRange(offset, offset);
      scrollLineIntoView(textarea, defLine, getLineHeightPx());
      refreshAll();
      toast(`Definition: ${word} (line ${defLine})`);
      return;
    }
    triggerInspect();
  }

  /**
   * Format editor Python code safely while preserving cursor line and column.
   */
  function formatDocument() {
    const tabSize = getPreferences().tabSize || 4;
    const before = textarea.value;
    const formatted = formatPythonCode(before, tabSize);
    if (formatted === before) {
      return false;
    }
    const pos = getCursorPosition();
    textarea.select();
    textarea.setRangeText(formatted, 0, textarea.value.length, "start");
    const nextLines = formatted.split("\n");
    const targetLine = Math.min(pos.line, nextLines.length);
    let offset = 0;
    for (let index = 0; index < targetLine - 1; index += 1) {
      offset += nextLines[index].length + 1;
    }
    const maxCol = (nextLines[targetLine - 1] || "").length;
    const targetCol = Math.min(pos.column, maxCol);
    textarea.setSelectionRange(offset + targetCol, offset + targetCol);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    refreshAll();
    return true;
  }

  gutter.addEventListener("click", (event) => {
    const row = event.target.closest(".gutter-row");
    if (!row) {
      return;
    }
    const lineNum = Number(row.dataset.line);
    if (!lineNum) {
      return;
    }
    const isAdding = !breakpoints.has(lineNum);
    if (isAdding) {
      breakpoints.add(lineNum);
    } else {
      breakpoints.delete(lineNum);
    }
    refreshGutterAndMarks(getCursorPosition().line);
    if (isAdding && !REDUCED_MOTION.matches) {
      // The dot keeps app.css's translateY(-50%), which centres it on the row, while it grows.
      row.querySelector(".gutter-bp").animate(
        [{ transform: "translateY(-50%) scale(0.2)" }, { transform: "translateY(-50%)" }],
        { duration: BREAKPOINT_POP_MS, easing: EASE_OUT },
      );
    }
    if (onBreakpointsChange) {
      onBreakpointsChange(new Set(breakpoints));
    }
  });

  textarea.addEventListener("keypress", (event) => {
    if ((event.key === "Enter" || event.charCode === 13) && enterSuppressUntil > performance.now()) {
      event.preventDefault();
    }
  });

  textarea.addEventListener("beforeinput", (event) => {
    // Undo and Redo from the context menu use the editor's history, as the keys do.
    if (event.inputType === "historyUndo") {
      event.preventDefault();
      undo();
      return;
    }
    if (event.inputType === "historyRedo") {
      event.preventDefault();
      redo();
      return;
    }
    // Keyboards that send no usable keydown (phones, some IMEs outside a composition) still
    // type at every caret.
    if (cursors && !event.isComposing && !isApplyingMultiEdit) {
      if (handleMultiCursorInput(event)) {
        event.preventDefault();
        return;
      }
    }
    if (enterSuppressUntil > performance.now() && isNativeNewlineInput(event)) {
      event.preventDefault();
    }
  });

  textarea.addEventListener("compositionstart", () => {
    if (cursors) {
      compositionBase = { value: textarea.value, cursors: copyCursors(cursors) };
    }
  });

  textarea.addEventListener("compositionend", (event) => {
    if (!compositionBase) {
      return;
    }
    // The composed text went in at the primary caret only: put the text back as it was and
    // type the result at every caret, as one undo step.
    const base = compositionBase;
    compositionBase = null;
    const savedTop = textarea.scrollTop;
    const savedLeft = textarea.scrollLeft;
    textarea.value = base.value;
    textarea.scrollTop = savedTop;
    textarea.scrollLeft = savedLeft;
    cursors = base.cursors;
    if (event.data) {
      typeIntoCursors(event.data, false);
      return;
    }
    commitCursors();
  });

  textarea.addEventListener("input", (event) => {
    if (cursors && !isApplyingMultiEdit) {
      // While composing, the text shows at the primary caret until compositionend spreads it;
      // an input event echoing an edit already spread (Firefox sends one) changes nothing.
      if (compositionBase || textarea.value === cursorsValue) {
        refreshAll();
        return;
      }
      clearCursors();
    }
    if (!isApplyingMultiEdit) {
      columnSelect = null;
    }
    if (enterSuppressUntil > performance.now() && isNativeNewlineInput(event)) {
      const pos = textarea.selectionStart;
      if (pos > 0 && textarea.value[pos - 1] === "\n") {
        textarea.setRangeText("", pos - 1, pos, "end");
      }
      enterSuppressUntil = 0;
    }
    recordHistory(event);
    refreshAll();
    if (onChange) {
      onChange(textarea.value);
    }
    clearTimeout(acTimer);
    if (!isApplyingMultiEdit) {
      refilterCompletionPopup();
      acTimer = setTimeout(() => triggerAutocomplete(false), AUTOCOMPLETE_DELAY_MS);
    }
  });

  textarea.addEventListener("pointerdown", (event) => {
    closePopups();
    const isAltPress = event.button === 0 && event.altKey && !event.ctrlKey && !event.metaKey;
    if (!isAltPress && event.button !== 1) {
      // A plain click puts the one caret where it lands; Shift+click grows the primary's selection.
      if (cursors) {
        keepPrimaryCursor();
      }
      columnSelect = null;
      return;
    }

    // The middle button's mousedown is cancelled instead (below): that is what stops autoscroll.
    if (isAltPress) {
      event.preventDefault();
    }
    textarea.focus({ preventScroll: true });
    const point = clientPointToGrid(event.clientX, event.clientY);
    isColumnDragging = true;
    editorBox.classList.add("is-column-dragging");
    if (isAltPress && event.shiftKey) {
      // Shift+Alt+click: a column from the selection's anchor to the click, as in VS Code.
      // After Ctrl+A the anchor is the top of the file, so clicking at the start of the last
      // line puts a caret at the start of every line.
      if (!columnSelect) {
        columnSelect = startColumnSelect();
      }
      columnSelect.toLine = point.line;
      columnSelect.toCol = point.col;
      applyColumnSelect();
      return;
    }
    // Alt or the middle button alone: a click adds a caret (Alt) or moves it (middle button),
    // a drag selects a column.
    pressPoint = point;
    pressOffset = getOffsetAtClientPoint(event.clientX, event.clientY);
    isMiddlePress = event.button === 1;
  });

  // The middle button selects a column, so it must not start the browser's autoscroll.
  textarea.addEventListener("mousedown", (event) => {
    if (event.button === 1) {
      event.preventDefault();
    }
  });

  const onColumnPointerMove = (event) => {
    if (!isColumnDragging) {
      return;
    }
    event.preventDefault();
    const boxRect = textarea.getBoundingClientRect();
    const edgeMargin = 18;
    if (event.clientY < boxRect.top + edgeMargin) {
      textarea.scrollTop = Math.max(0, textarea.scrollTop - 16);
    } else if (event.clientY > boxRect.bottom - edgeMargin) {
      textarea.scrollTop += 16;
    }
    if (event.clientX < boxRect.left + edgeMargin) {
      textarea.scrollLeft = Math.max(0, textarea.scrollLeft - 16);
    } else if (event.clientX > boxRect.right - edgeMargin) {
      textarea.scrollLeft += 16;
    }

    const point = clientPointToGrid(event.clientX, event.clientY);
    if (pressPoint) {
      if (point.line === pressPoint.line && point.col === pressPoint.col) {
        return;
      }
      columnSelect = { fromLine: pressPoint.line, fromCol: pressPoint.col, toLine: point.line, toCol: point.col };
      pressPoint = null;
    } else if (!columnSelect || (point.line === columnSelect.toLine && point.col === columnSelect.toCol)) {
      return;
    }
    columnSelect.toLine = point.line;
    columnSelect.toCol = point.col;
    applyColumnSelect();
  };

  const onColumnPointerUp = () => {
    if (!isColumnDragging) {
      return;
    }
    isColumnDragging = false;
    editorBox.classList.remove("is-column-dragging");
    if (!pressPoint) {
      return;
    }
    pressPoint = null;
    if (!isMiddlePress) {
      toggleCursorAt(pressOffset);
      return;
    }
    if (cursors) {
      clearCursors();
    }
    setNativeSelection({ anchor: pressOffset, head: pressOffset });
    showCaretStatus();
    refreshGutterAndMarks(getCursorPosition().line);
    rememberSelection();
  };

  window.addEventListener("pointermove", onColumnPointerMove);
  window.addEventListener("pointerup", onColumnPointerUp);
  window.addEventListener("pointercancel", onColumnPointerUp);

  textarea.addEventListener("copy", (event) => {
    if (!cursors) {
      return;
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", copyFromCursors());
  });

  textarea.addEventListener("cut", (event) => {
    if (!cursors || readOnly) {
      return;
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", cutFromCursors());
  });

  textarea.addEventListener("paste", (event) => {
    if (!cursors || readOnly) {
      return;
    }
    event.preventDefault();
    pasteIntoCursors((event.clipboardData.getData("text/plain") || "").replace(/\r\n?/g, "\n"));
  });

  textarea.addEventListener("scroll", syncScroll);
  textarea.addEventListener("click", () => {
    rememberSelection();
    closePopups();
    refreshAll();
  });
  textarea.addEventListener("keyup", (event) => {
    if (event.key === "Enter") {
      enterSuppressUntil = 0;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
      refreshAll();
    }
  });
  textarea.addEventListener("focus", () => {
    editorBox.classList.add("focus");
    refreshAll();
  });
  textarea.addEventListener("blur", () => {
    enterSuppressUntil = 0;
    editorBox.classList.remove("focus");
    refreshAll();
  });

  textarea.addEventListener("keydown", (event) => {
    rememberSelection();
    // Only Shift+Alt+arrows go on growing a column selection; any other key ends it, except a
    // modifier pressed on the way to one.
    const isColumnKey = event.altKey && event.shiftKey && ARROW_KEYS.has(event.key);
    if (!isColumnKey && !MODIFIER_KEYS.has(event.key)) {
      columnSelect = null;
    }
    // event.key, not event.code, so Ctrl+Z follows the letter printed on the key on any layout.
    const letterKey = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && letterKey === "z") {
      event.preventDefault();
      undo();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && letterKey === "y") {
      event.preventDefault();
      redo();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      closePopups();
      if (onRun) {
        onRun();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.code === "KeyF") {
      event.preventDefault();
      if (!readOnly) {
        const changed = formatDocument();
        if (changed) {
          toast("Formatted document");
        } else {
          toast("Document already clean");
        }
      }
      return;
    }

    if (event.key === "F3" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      if (findBar.hasQuery()) {
        if (event.shiftKey) {
          findBar.findPrev();
        } else {
          findBar.findNext();
        }
      } else {
        findBar.open("find");
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === "KeyF") {
      event.preventDefault();
      findBar.open("find");
      return;
    }

    // Also keeps Chrome's Ctrl+H from opening the browser history over the editor.
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === "KeyH") {
      event.preventDefault();
      findBar.open("replace");
      return;
    }

    if (event.key === "Escape" && !event.isComposing) {
      if (cursors) {
        event.preventDefault();
        keepPrimaryCursor();
        return;
      }
      if (activeAcPopup || activeDocPopup) {
        event.preventDefault();
        closePopups();
        return;
      }
      if (findBar.mode !== "") {
        event.preventDefault();
        findBar.close();
        return;
      }
    }

    // Shift+Alt+arrows select a column, growing from the selection's anchor; VS Code's own
    // Ctrl+Shift+Alt+arrows do the same.
    if (isColumnKey) {
      event.preventDefault();
      stepColumnSelect(event.key);
      return;
    }

    // Ctrl+Alt+Up / Down add a caret on the line above / below every caret, as in VS Code.
    if ((event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      let lineDelta = -1;
      if (event.key === "ArrowDown") {
        lineDelta = 1;
      }
      addCursorsVertically(lineDelta);
      return;
    }

    // Shift+Alt+I: a caret at the end of every selected line, as in VS Code.
    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === "KeyI") {
      event.preventDefault();
      addCursorsToLineEnds();
      return;
    }

    if (cursors) {
      if (handleMultiCursorKey(event)) {
        event.preventDefault();
        return;
      }
      // Page moves, Ctrl+Home / End, Ctrl+Up / Down and Ctrl+A act on the primary caret alone,
      // as the textarea does them.
      const isCtrl = event.ctrlKey || event.metaKey;
      const isPageKey = event.key === "PageUp" || event.key === "PageDown";
      const isCtrlJump = isCtrl && !event.altKey
        && (event.key === "Home" || event.key === "End" || event.key === "ArrowUp" || event.key === "ArrowDown" || letterKey === "a");
      if (isPageKey || isCtrlJump) {
        keepPrimaryCursor();
      }
    }

    if (activeAcPopup) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        moveAcSelection(1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        moveAcSelection(-1);
        return;
      }
      if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault();
        const picked = acItems[acSelectedIndex];
        if (picked) {
          applyCompletion(picked.name);
        }
        return;
      }
      // Enter always starts a new line (only Tab inserts a suggestion); caret moves leave the word.
      if (event.key === "Enter" || CARET_MOVE_KEYS.has(event.key)) {
        closeCompletionPopup();
      }
    }

    if (readOnly) {
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === " ") {
      event.preventDefault();
      triggerAutocomplete(true);
      return;
    }

    const activePrefs = getPreferences();
    if (activePrefs.customKeymap) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === "KeyQ") {
        event.preventDefault();
        revealSymbolDefinition();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === "BracketLeft") {
        event.preventDefault();
        jumpToMatchingBracket(textarea, "left");
        refreshAll();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === "BracketRight") {
        event.preventDefault();
        jumpToMatchingBracket(textarea, "right");
        refreshAll();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === "KeyJ") {
        event.preventDefault();
        deleteSelectedLines(textarea);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === "KeyK") {
        event.preventDefault();
        if (event.shiftKey) {
          copySelectedLines(textarea, "up");
        } else {
          copySelectedLines(textarea, "down");
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key === "ArrowUp") {
        event.preventDefault();
        moveSelectedLines(textarea, -1);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && !event.altKey && event.key === "ArrowDown") {
        event.preventDefault();
        moveSelectedLines(textarea, 1);
        return;
      }
    }

    if (event.key === "Tab" && event.shiftKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const pos = getCursorPosition();
      const lineStart = textarea.value.lastIndexOf("\n", pos.offset - 1) + 1;
      const beforeCursor = textarea.value.slice(lineStart, pos.offset);
      const hasWord = /[A-Za-z0-9_]$/.test(beforeCursor) && /\S/.test(beforeCursor);
      if (hasWord && textarea.selectionStart === textarea.selectionEnd && onInspect) {
        triggerInspect();
      } else {
        outdentSelectedLines(textarea, activePrefs.tabSize || 4);
      }
      return;
    }

    if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (!event.repeat && enterSuppressUntil > performance.now()) {
        event.preventDefault();
        return;
      }
    }

    const handledAction = handlePythonKeydown(textarea, event);
    if (handledAction === "enter") {
      enterSuppressUntil = performance.now() + 80;
    }
    // Auto-pairs, Enter between brackets and Tab place the caret after their edit, so the input
    // event's refresh drew the caret line and Ln/Col one step early. The undo state takes that
    // caret too, without counting it as a move that ends the typing run.
    if (event.defaultPrevented) {
      if (textarea.value === currentState.value) {
        currentState = captureState();
      }
      refreshAll();
    }
  });

  const onDocPointerDown = (event) => {
    if (activeAcPopup && !activeAcPopup.contains(event.target)) {
      closeCompletionPopup();
    }
    if (activeDocPopup && !activeDocPopup.contains(event.target)) {
      removeWithExit(activeDocPopup);
      activeDocPopup = null;
    }
  };
  document.addEventListener("pointerdown", onDocPointerDown);

  let cursorResizeObserver = null;
  if (typeof ResizeObserver !== "undefined") {
    cursorResizeObserver = new ResizeObserver(() => {
      if (cursors) {
        renderCursors();
      }
    });
    cursorResizeObserver.observe(editorBox);
  }

  let cleanupViewport = null;
  if (mobileBar && window.visualViewport) {
    const syncViewportOffset = () => {
      const vv = window.visualViewport;
      const hiddenHeight = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      if (hiddenHeight > 80 && document.activeElement === textarea) {
        mobileBar.style.transform = `translateY(-${hiddenHeight}px)`;
      } else {
        mobileBar.style.transform = "";
      }
    };
    window.visualViewport.addEventListener("resize", syncViewportOffset);
    window.visualViewport.addEventListener("scroll", syncViewportOffset);
    cleanupViewport = () => {
      window.visualViewport.removeEventListener("resize", syncViewportOffset);
      window.visualViewport.removeEventListener("scroll", syncViewportOffset);
    };
  }

  refreshAll();

  return {
    el: shell,
    textarea,
    get value() {
      return textarea.value;
    },
    set value(nextValue) {
      clearCursors();
      textarea.value = nextValue;
      // Another document: its undo steps start fresh.
      undoStack.length = 0;
      redoStack.length = 0;
      currentState = captureState();
      lastEditKind = "";
      curStepLine = null;
      prevStepLine = null;
      errorLine = null;
      refreshAll();
    },
    setStepLines(nextCurLine, nextPrevLine) {
      curStepLine = nextCurLine;
      prevStepLine = nextPrevLine;
      refreshGutterAndMarks(getCursorPosition().line);
      if (nextCurLine) {
        scrollLineIntoView(textarea, nextCurLine, getLineHeightPx());
      }
    },
    setErrorLine(nextErrorLine) {
      errorLine = nextErrorLine;
      refreshGutterAndMarks(getCursorPosition().line);
    },
    setBreakpoints(nextSet) {
      breakpoints.clear();
      for (const eachLine of nextSet) {
        breakpoints.add(eachLine);
      }
      refreshGutterAndMarks(getCursorPosition().line);
    },
    getBreakpoints() {
      return new Set(breakpoints);
    },
    jumpToLine(lineNum) {
      const lines = textarea.value.split("\n");
      const bounded = Math.min(Math.max(1, lineNum), lines.length);
      let offset = 0;
      for (let index = 0; index < bounded - 1; index += 1) {
        offset += lines[index].length + 1;
      }
      textarea.focus();
      textarea.setSelectionRange(offset, offset);
      scrollLineIntoView(textarea, bounded, getLineHeightPx());
      refreshAll();
    },
    setTypography(typography) {
      // Font, size and line height arrive as CSS variables on <html>; only these need the DOM.
      editorBox.classList.toggle("no-gutter", typography.showLineNumbers === false);
      spacesLabel.textContent = `Spaces: ${typography.tabSize}`;
      refreshAll();
    },
    formatCode() {
      return formatDocument();
    },
    openFindBar(mode = "find") {
      findBar.open(mode);
    },
    focus() {
      textarea.focus();
    },
    destroy() {
      clearTimeout(acTimer);
      closePopups();
      clearCursors();
      document.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("pointermove", onColumnPointerMove);
      window.removeEventListener("pointerup", onColumnPointerUp);
      window.removeEventListener("pointercancel", onColumnPointerUp);
      if (cursorResizeObserver) {
        cursorResizeObserver.disconnect();
      }
      if (cleanupViewport) {
        cleanupViewport();
      }
    },
  };
}

/**
 * Create the mobile Python quick-key accessory bar for fast symbol entry on touch devices.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Controlled editor textarea.
 *         - undo (Function): The editor's undo.
 *         - redo (Function): The editor's redo.
 * Returns:
 *     HTMLElement: Accessory bar element.
 */
function createMobileKeybar(textarea, undo, redo) {
  const bar = h("div", { class: "mobile-keybar", role: "toolbar", "aria-label": "Python quick keys" });

  for (const eachKey of QUICK_KEYS) {
    let className = "keycap";
    if (eachKey.word) {
      className = "keycap keycap-word";
    }
    const btn = h("button", {
      type: "button",
      class: className,
      "aria-label": eachKey.title || eachKey.label,
      onpointerdown: (event) => {
        event.preventDefault();
        if (eachKey.action === "tab") {
          handleTabIndent(textarea, false);
        } else if (eachKey.action === "outdent") {
          handleTabIndent(textarea, true);
        } else if (eachKey.action === "undo") {
          undo();
        } else if (eachKey.action === "redo") {
          redo();
        } else if (eachKey.insert) {
          replaceSelection(textarea, eachKey.insert);
          if (eachKey.cursorOffset) {
            const nextPos = textarea.selectionStart + eachKey.cursorOffset;
            textarea.setSelectionRange(nextPos, nextPos);
          }
        }
      },
    }, eachKey.label);
    bar.append(btn);
  }

  return bar;
}

/**
 * Create the inline Find & Replace bar. Matches are counted on the editor's text each time the
 * editor redraws, and the editor's selection marks the current match, so the count and the
 * highlights never go stale while the code changes. The bar never moves focus into the code:
 * typing or Backspace in its boxes stays there.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea.
 *         - readOnly (boolean): A read-only editor can find but not replace.
 *         - onUpdated (Function): Redraws the editor, match highlights included.
 *         - revealOffset (Function): Scrolls the editor so a text offset is in view.
 * Returns:
 *     object: { el, mode, open, close, findNext, findPrev, hasQuery, refresh }; mode is "find",
 *         "replace", or "" while the bar is closed.
 */
function createFindBar(textarea, readOnly, onUpdated, revealOffset) {
  const findInput = createFindField("Find", "Find text; Shift+Enter adds a line break");
  const replaceInput = createFindField("Replace", "Replace with; Shift+Enter adds a line break");
  const countLabel = h("span", { class: "find-count", "aria-live": "polite" });
  // display: contents, so both rows share one grid and the two boxes line up.
  const replaceRow = h("div", { class: "find-replace-row", hidden: true },
    replaceInput,
    h("div", { class: "find-controls" },
      h("button", { type: "button", class: "btn btn-sm", title: "Replace (Enter)", onclick: replaceOne }, "Replace"),
      h("button", { type: "button", class: "btn btn-sm", title: "Replace all (Ctrl+Alt+Enter)", onclick: replaceAll }, "All")));
  const bar = h("div", { class: "find-bar", hidden: true },
    findInput,
    h("div", { class: "find-controls" },
      countLabel,
      h("button", {
        type: "button",
        class: "btn btn-sm btn-icon",
        "aria-label": "Previous match (Shift+F3)",
        title: "Previous match (Shift+F3)",
        onclick: findPrev,
      }, icon("up", 15)),
      h("button", {
        type: "button",
        class: "btn btn-sm btn-icon",
        "aria-label": "Next match (Enter)",
        title: "Next match (Enter)",
        onclick: findNext,
      }, icon("down", 15)),
      h("button", {
        type: "button",
        class: "btn btn-sm btn-icon",
        "aria-label": "Close find bar (Escape)",
        title: "Close (Escape)",
        onclick: close,
      }, icon("close", 15))),
    replaceRow);

  let cachedText = null;
  let cachedQuery = "";
  let cachedStarts = [];

  /**
   * Offsets of every match of the find text in the editor, in order and not overlapping.
   * Counted again only when the text or the query changed since the last call.
   *
   * Returns:
   *     Array<number>: Start offsets; empty for an empty query.
   */
  function getMatchStarts() {
    const text = textarea.value;
    const query = findInput.value;
    if (text === cachedText && query === cachedQuery) {
      return cachedStarts;
    }
    cachedText = text;
    cachedQuery = query;
    cachedStarts = [];
    if (!query) {
      return cachedStarts;
    }

    let position = text.indexOf(query);
    while (position !== -1) {
      cachedStarts.push(position);
      position = text.indexOf(query, position + query.length);
    }
    return cachedStarts;
  }

  /**
   * Count the matches on the current text, update the count label, and say which match the
   * editor's selection is on.
   *
   * Returns:
   *     object: { starts, length, activeIndex }; activeIndex is -1 when no match is selected.
   */
  function refresh() {
    const starts = getMatchStarts();
    const length = findInput.value.length;
    let activeIndex = -1;
    if (length > 0 && textarea.selectionEnd - textarea.selectionStart === length) {
      activeIndex = starts.indexOf(textarea.selectionStart);
    }

    let label = "";
    if (length > 0 && starts.length === 0) {
      label = "No results";
    } else if (activeIndex >= 0) {
      label = `${activeIndex + 1} of ${starts.length}`;
    } else if (starts.length === 1) {
      label = "1 result";
    } else if (starts.length > 1) {
      label = `${starts.length} results`;
    }
    countLabel.textContent = label;
    return { starts, length, activeIndex };
  }

  /**
   * Select one match in the editor and scroll it into view, leaving focus where it is.
   *
   * Parameters:
   *     Mandatory:
   *         - start (number): Offset of the match.
   */
  function selectMatch(start) {
    textarea.setSelectionRange(start, start + findInput.value.length);
    revealOffset(start);
    onUpdated();
  }

  /**
   * Select the first match at or after offset, wrapping to the top of the file.
   *
   * Parameters:
   *     Mandatory:
   *         - offset (number): Text offset to search from.
   */
  function selectFirstMatchFrom(offset) {
    const starts = getMatchStarts();
    let target = starts.find((eachStart) => eachStart >= offset);
    if (target === undefined) {
      target = starts[0];
    }
    if (target === undefined) {
      onUpdated();
      return;
    }
    selectMatch(target);
  }

  /**
   * Select the match after the editor's selection.
   */
  function findNext() {
    selectFirstMatchFrom(textarea.selectionEnd);
  }

  /**
   * Select the match before the editor's selection, wrapping to the end of the file.
   */
  function findPrev() {
    const starts = getMatchStarts();
    let target = starts.findLast((eachStart) => eachStart < textarea.selectionStart);
    if (target === undefined) {
      target = starts.at(-1);
    }
    if (target === undefined) {
      onUpdated();
      return;
    }
    selectMatch(target);
  }

  /**
   * Replace the selected match, then select the next one.
   */
  function replaceOne() {
    const query = findInput.value;
    if (!query) {
      return;
    }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    if (textarea.value.slice(start, end) === query) {
      replaceTextRange(textarea, start, end, replaceInput.value);
    }
    findNext();
  }

  /**
   * Replace every match as one undo step.
   */
  function replaceAll() {
    const total = getMatchStarts().length;
    if (total === 0) {
      onUpdated();
      return;
    }

    const caret = textarea.selectionStart;
    const nextValue = textarea.value.split(findInput.value).join(replaceInput.value);
    replaceTextRange(textarea, 0, textarea.value.length, nextValue);
    const nextCaret = Math.min(caret, textarea.value.length);
    textarea.setSelectionRange(nextCaret, nextCaret);
    onUpdated();
    let message = `Replaced ${total} matches`;
    if (total === 1) {
      message = "Replaced 1 match";
    }
    toast(message);
  }

  /**
   * Show the bar, with the replace row only in "replace" mode.
   *
   * Parameters:
   *     Mandatory:
   *         - mode (string): "find" or "replace".
   */
  function showMode(mode) {
    bar.hidden = false;
    replaceRow.hidden = readOnly || mode !== "replace";
  }

  /**
   * Open the bar from the editor, starting the search from the selected text.
   *
   * Parameters:
   *     Mandatory:
   *         - mode (string): "find" or "replace".
   */
  function open(mode) {
    const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    if (selected && selected.length <= FIND_SEED_MAX_LENGTH) {
      findInput.value = selected;
      fitRows(findInput);
    }
    showMode(mode);
    findInput.focus();
    findInput.select();
    onUpdated();
  }

  /**
   * Close the bar and return to the code, with the last match selected.
   */
  function close() {
    bar.hidden = true;
    textarea.focus();
    onUpdated();
  }

  findInput.addEventListener("input", () => {
    fitRows(findInput);
    // From the selection's start, so a match still fits as the query grows or shrinks.
    selectFirstMatchFrom(textarea.selectionStart);
  });
  replaceInput.addEventListener("input", () => fitRows(replaceInput));

  bar.addEventListener("keydown", (event) => {
    // Enter while an IME is composing picks a character; it is not a search.
    if (event.isComposing) {
      return;
    }
    const isModifier = event.ctrlKey || event.metaKey;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === "F3") {
      event.preventDefault();
      if (event.shiftKey) {
        findPrev();
      } else {
        findNext();
      }
      return;
    }
    if (isModifier && !event.altKey && !event.shiftKey && event.code === "KeyF") {
      event.preventDefault();
      showMode("find");
      findInput.focus();
      findInput.select();
      return;
    }
    if (isModifier && !event.altKey && !event.shiftKey && event.code === "KeyH") {
      event.preventDefault();
      showMode("replace");
      replaceInput.focus();
      replaceInput.select();
      return;
    }

    // Shift+Enter is left to the box, which types a line break into the search.
    if (event.key !== "Enter" || event.shiftKey) {
      return;
    }
    if (event.target === findInput) {
      event.preventDefault();
      findNext();
    } else if (event.target === replaceInput) {
      event.preventDefault();
      if (isModifier && event.altKey) {
        replaceAll();
      } else {
        replaceOne();
      }
    }
  });

  return {
    el: bar,
    get mode() {
      if (bar.hidden) {
        return "";
      }
      if (replaceRow.hidden) {
        return "find";
      }
      return "replace";
    },
    open,
    close,
    findNext,
    findPrev,
    hasQuery() {
      return Boolean(findInput.value);
    },
    refresh,
  };
}

/**
 * Create a find or replace box: a one-row textarea, so a search can hold line breaks.
 *
 * Parameters:
 *     Mandatory:
 *         - placeholder (string): Hint shown while empty.
 *         - label (string): Accessible name.
 * Returns:
 *     HTMLTextAreaElement: The box.
 */
function createFindField(placeholder, label) {
  return h("textarea", {
    class: "find-field",
    rows: 1,
    wrap: "off",
    spellcheck: "false",
    autocapitalize: "off",
    autocomplete: "off",
    placeholder,
    "aria-label": label,
  });
}

/**
 * Give a find or replace box one row per line of its text, up to FIND_MAX_ROWS.
 *
 * Parameters:
 *     Mandatory:
 *         - field (HTMLTextAreaElement): The box to resize.
 */
function fitRows(field) {
  field.rows = Math.min(field.value.split("\n").length, FIND_MAX_ROWS);
}

/**
 * Replace a range of the editor text without moving focus or scrolling, as one undo step.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea.
 *         - start (number): First offset to replace.
 *         - end (number): Offset after the last one to replace.
 *         - text (string): Replacement; it may hold line breaks.
 */
function replaceTextRange(textarea, start, end, text) {
  const savedTop = textarea.scrollTop;
  const savedLeft = textarea.scrollLeft;
  textarea.setRangeText(text, start, end, "end");
  textarea.scrollTop = savedTop;
  textarea.scrollLeft = savedLeft;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Start of a caret's selection: the smaller of its anchor and head.
 *
 * Parameters:
 *     Mandatory:
 *         - cursor (object): { anchor, head }.
 * Returns:
 *     number: Text offset.
 */
function getCursorStart(cursor) {
  return Math.min(cursor.anchor, cursor.head);
}

/**
 * End of a caret's selection: the larger of its anchor and head.
 *
 * Parameters:
 *     Mandatory:
 *         - cursor (object): { anchor, head }.
 * Returns:
 *     number: Text offset.
 */
function getCursorEnd(cursor) {
  return Math.max(cursor.anchor, cursor.head);
}

/**
 * Visual column after one character, counted as VS Code counts them: a tab runs to the next
 * tab stop, a wide character (Chinese, Japanese, Korean, full-width forms) takes two.
 *
 * Parameters:
 *     Mandatory:
 *         - charCode (number): The character's UTF-16 code.
 *         - col (number): Visual column before it.
 *         - tabSize (number): Tab stop width in spaces.
 * Returns:
 *     number: Visual column after it.
 */
function getNextVisualCol(charCode, col, tabSize) {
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
 * Carets in text order, as a new list; the one given keeps its order (the primary first).
 *
 * Parameters:
 *     Mandatory:
 *         - cursorList (Array<object>): Carets as { anchor, head }.
 * Returns:
 *     Array<object>: The same caret objects, sorted by where their selections start.
 */
function sortCursors(cursorList) {
  return cursorList.toSorted((first, second) => getCursorStart(first) - getCursorStart(second));
}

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
  if (/[\p{L}\p{N}_]/u.test(char)) {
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
function findWordStartLeft(text, offset) {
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
function findWordEndRight(text, offset) {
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

/**
 * Scroll textarea vertically so lineNum stays comfortably inside the viewport.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - lineNum (number): Target 1-based line number.
 *         - lineHeight (number): Line height in pixels.
 */
function scrollLineIntoView(textarea, lineNum, lineHeight) {
  const targetTop = Math.max(0, (lineNum - 1) * lineHeight - textarea.clientHeight * 0.35);
  const currentTop = textarea.scrollTop;
  const lineY = (lineNum - 1) * lineHeight;
  if (lineY < currentTop + lineHeight || lineY > currentTop + textarea.clientHeight - lineHeight * 2) {
    textarea.scrollTop = targetTop;
  }
}

/**
 * Handle Python indentation, smart Enter, smart Backspace, auto-pairs, and Ctrl+/ comments.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - event (KeyboardEvent): Keydown event.
 * Returns:
 *     string | undefined: Action marker such as "enter" when special suppression applies.
 */
function handlePythonKeydown(textarea, event) {
  const value = textarea.value;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const tabSize = getPreferences().tabSize || 4;

  if (event.key === "Tab" && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    handleTabIndent(textarea, event.shiftKey);
    return;
  }

  if (event.key === "Enter" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    const indentUnit = " ".repeat(tabSize);
    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const beforeCursor = value.slice(lineStart, start);
    const indentMatch = beforeCursor.match(/^ */);
    let indent = "";
    if (indentMatch) {
      indent = indentMatch[0];
    }

    const prevChar = value[start - 1];
    const nextChar = value[end];
    if (
      (prevChar === "(" && nextChar === ")")
      || (prevChar === "[" && nextChar === "]")
      || (prevChar === "{" && nextChar === "}")
    ) {
      const inner = "\n" + indent + indentUnit + "\n" + indent;
      replaceSelection(textarea, inner);
      const cursorTarget = start + 1 + indent.length + tabSize;
      textarea.setSelectionRange(cursorTarget, cursorTarget);
      return "enter";
    }

    if (/:\s*(#.*)?$/.test(beforeCursor)) {
      indent += indentUnit;
    }
    replaceSelection(textarea, "\n" + indent);
    return "enter";
  }

  if (event.key === "Backspace" && start === end && start > 0) {
    const prevChar = value[start - 1];
    const nextChar = value[start];
    // At the end of the file nextChar is undefined, and so is AUTO_PAIRS of any non-bracket:
    // without the first check every Backspace there took this one-character path and skipped
    // the indent-level deletion below.
    if (AUTO_PAIRS[prevChar] !== undefined && AUTO_PAIRS[prevChar] === nextChar) {
      event.preventDefault();
      textarea.setSelectionRange(start - 1, start + 1);
      replaceSelection(textarea, "");
      return;
    }

    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const beforeCursor = value.slice(lineStart, start);
    if (beforeCursor.length > 0 && /^ +$/.test(beforeCursor)) {
      // In leading spaces, delete back to the previous indent level instead of one space.
      event.preventDefault();
      let dropCount = beforeCursor.length % tabSize;
      if (dropCount === 0) {
        dropCount = tabSize;
      }
      textarea.setSelectionRange(start - dropCount, start);
      replaceSelection(textarea, "");
      return;
    }
  }

  if ((event.key === "/" && (event.ctrlKey || event.metaKey)) && !event.altKey) {
    event.preventDefault();
    toggleLineComments(textarea);
    return;
  }

  if (!event.ctrlKey && !event.metaKey && !event.altKey) {
    if (start === end && CLOSING_CHARS.has(event.key) && value[start] === event.key) {
      event.preventDefault();
      textarea.setSelectionRange(start + 1, start + 1);
      return;
    }
    const pair = AUTO_PAIRS[event.key];
    if (pair) {
      if (start !== end) {
        event.preventDefault();
        const selected = value.slice(start, end);
        replaceSelection(textarea, event.key + selected + pair);
        textarea.setSelectionRange(start + 1, end + 1);
      } else if (shouldAutoClosePair(event.key, value, start)) {
        event.preventDefault();
        replaceSelection(textarea, event.key + pair);
        textarea.setSelectionRange(start + 1, start + 1);
      }
    }
  }
}

/**
 * Determine whether typing an opening bracket or quote at caret should auto-insert its closing pair.
 *
 * Parameters:
 *     Mandatory:
 *         - openKey (string): Typed opening character, e.g. "(" or '"'.
 *         - value (string): Full editor text.
 *         - caret (number): Current caret offset.
 * Returns:
 *     boolean: True when the following character and prefix permit auto-closing.
 */
function shouldAutoClosePair(openKey, value, caret) {
  const nextChar = value[caret] || "";
  if (!AUTO_CLOSE_NEXT_CHARS.has(nextChar)) {
    return false;
  }

  if (QUOTE_CHARS.has(openKey)) {
    const prevChar = value[caret - 1] || "";
    if (prevChar === openKey) {
      return false;
    }
    if (/[A-Za-z0-9_]/.test(prevChar)) {
      let scan = caret - 1;
      while (scan >= 0 && /[A-Za-z0-9_]/.test(value[scan])) {
        scan -= 1;
      }
      const prefixToken = value.slice(scan + 1, caret);
      if (!STRING_PREFIX_RE.test(prefixToken)) {
        return false;
      }
    }
  }

  return true;
}

/**
 * Indent or outdent current line/selection by configured tabSize spaces.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - isOutdent (boolean): Outdent when true, indent otherwise.
 */
function handleTabIndent(textarea, isOutdent) {
  const value = textarea.value;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const isMultiline = value.slice(start, end).includes("\n");
  const tabSize = getPreferences().tabSize || 4;
  const indentSpaces = " ".repeat(tabSize);

  if (isOutdent) {
    outdentSelectedLines(textarea, tabSize);
    return;
  }

  if (isMultiline) {
    replaceSelectedLines(textarea, (eachLine) => {
      if (eachLine.length > 0) {
        return indentSpaces + eachLine;
      }
      return eachLine;
    });
    return;
  }

  const col = start - (value.lastIndexOf("\n", start - 1) + 1);
  replaceSelection(textarea, " ".repeat(tabSize - (col % tabSize)));
}

/**
 * Outdent selected lines by up to tabSize leading spaces.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - tabSize (number): Number of spaces per indentation level.
 */
function outdentSelectedLines(textarea, tabSize) {
  const outdentRe = new RegExp(`^ {1,${tabSize}}`);
  replaceSelectedLines(textarea, (eachLine) => eachLine.replace(outdentRe, ""));
}

/**
 * Delete all lines intersecting the current cursor or selection.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 */
function deleteSelectedLines(textarea) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  let delStart = lineStart;
  let delEnd = lineEnd;

  if (lineEnd < value.length) {
    delEnd = lineEnd + 1;
  } else if (lineStart > 0) {
    delStart = lineStart - 1;
  }

  textarea.focus();
  textarea.setRangeText("", delStart, delEnd, "start");
  const nextCaret = Math.min(delStart, textarea.value.length);
  textarea.setSelectionRange(nextCaret, nextCaret);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Duplicate lines intersecting the current selection upward or downward.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - direction (string): "up" or "down".
 */
function copySelectedLines(textarea, direction) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  const block = value.slice(lineStart, lineEnd);

  textarea.focus();
  if (direction === "up") {
    const insertText = `${block}\n`;
    textarea.setRangeText(insertText, lineStart, lineStart, "start");
    textarea.setSelectionRange(selectionStart, selectionEnd);
  } else {
    const insertText = `\n${block}`;
    textarea.setRangeText(insertText, lineEnd, lineEnd, "end");
    const shift = block.length + 1;
    textarea.setSelectionRange(selectionStart + shift, selectionEnd + shift);
  }
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Swap the selected line block with the adjacent line above (delta=-1) or below (delta=+1).
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - delta (number): Line movement offset (-1 for up, +1 for down).
 */
function moveSelectedLines(textarea, delta) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  const block = value.slice(lineStart, lineEnd);

  if (delta < 0) {
    if (lineStart === 0) {
      return;
    }
    const prevLineStart = value.lastIndexOf("\n", lineStart - 2) + 1;
    const prevLine = value.slice(prevLineStart, lineStart - 1);
    const shift = prevLine.length + 1;
    textarea.focus();
    textarea.setRangeText(`${block}\n${prevLine}`, prevLineStart, lineEnd, "start");
    textarea.setSelectionRange(selectionStart - shift, selectionEnd - shift);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }

  if (lineEnd >= value.length) {
    return;
  }
  let nextLineEnd = value.indexOf("\n", lineEnd + 1);
  if (nextLineEnd === -1) {
    nextLineEnd = value.length;
  }
  const nextLine = value.slice(lineEnd + 1, nextLineEnd);
  const shift = nextLine.length + 1;
  textarea.focus();
  textarea.setRangeText(`${nextLine}\n${block}`, lineStart, nextLineEnd, "start");
  textarea.setSelectionRange(selectionStart + shift, selectionEnd + shift);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Jump cursor to matching opening/closing bracket, or nearest enclosing bracket.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - direction (string): Fallback direction ("left" or "right") when seeking enclosing opener/closer.
 */
function jumpToMatchingBracket(textarea, direction) {
  const value = textarea.value;
  const caret = textarea.selectionStart;
  const matched = findMatchingBracket(value, caret);
  if (matched !== null) {
    if (caret === matched.openIndex || caret === matched.openIndex + 1) {
      textarea.setSelectionRange(matched.closeIndex, matched.closeIndex);
    } else {
      textarea.setSelectionRange(matched.openIndex, matched.openIndex);
    }
    return;
  }

  let balance = 0;
  for (let probe = caret - 1; probe >= 0; probe -= 1) {
    const ch = value[probe];
    if (ch === ")" || ch === "]" || ch === "}") {
      balance += 1;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      if (balance === 0) {
        const pair = findMatchingBracket(value, probe);
        if (pair !== null) {
          if (direction === "left") {
            textarea.setSelectionRange(pair.openIndex, pair.openIndex);
          } else {
            textarea.setSelectionRange(pair.closeIndex, pair.closeIndex);
          }
          return;
        }
      }
      balance -= 1;
    }
  }
}

/**
 * Find the 1-based line number defining symbolName in source code, excluding currentLine.
 *
 * Parameters:
 *     Mandatory:
 *         - code (string): Full Python source string.
 *         - symbolName (string): Identifier name to locate.
 *         - currentLine (number): Active 1-based line number to skip.
 * Returns:
 *     number | null: Matching definition line number or null when not found.
 */
function findSymbolDefinitionLine(code, symbolName, currentLine) {
  const escaped = symbolName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const defClassRe = new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${escaped}\\b`);
  const assignRe = new RegExp(`^\\s*${escaped}\\s*=(?!=)`);
  const lines = code.split("\n");

  for (let index = 0; index < lines.length; index += 1) {
    const lineNum = index + 1;
    if (lineNum !== currentLine && defClassRe.test(lines[index])) {
      return lineNum;
    }
  }
  for (let index = 0; index < lines.length; index += 1) {
    const lineNum = index + 1;
    if (lineNum !== currentLine && assignRe.test(lines[index])) {
      return lineNum;
    }
  }
  return null;
}

/**
 * Toggle leading '# ' comments across all lines overlapping the selection.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 */
function toggleLineComments(textarea) {
  const [lineStart, lineEnd] = getLineBounds(textarea.value, textarea.selectionStart, textarea.selectionEnd);
  const selectedLines = textarea.value.slice(lineStart, lineEnd).split("\n");
  let allCommented = true;
  for (const eachLine of selectedLines) {
    if (eachLine.trim() && !/^\s*#/.test(eachLine)) {
      allCommented = false;
      break;
    }
  }

  replaceSelectedLines(textarea, (eachLine) => {
    if (!eachLine.trim()) {
      return eachLine;
    }
    if (allCommented) {
      return eachLine.replace(/^(\s*)# ?/, "$1");
    }
    const indentMatch = eachLine.match(/^ */);
    let indent = "";
    if (indentMatch) {
      indent = indentMatch[0];
    }
    return indent + "# " + eachLine.slice(indent.length);
  });
}

/**
 * Replace the selection with text, the way typing would: execCommand fires the same input
 * events and scrolls the caret into view. Text with a line break, or a browser that refuses
 * execCommand, goes through setRangeText instead. An empty text deletes the selection.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - text (string): Replacement text string.
 */
function replaceSelection(textarea, text) {
  textarea.focus();
  let command = "insertText";
  // Chrome's insertText with "" leaves the caret before the final newline when it empties the
  // last line, so the caret seemed to jump up a line; "delete" keeps it on the emptied line.
  if (text === "" && textarea.selectionStart !== textarea.selectionEnd) {
    command = "delete";
  }
  if (text.includes("\n") || !document.execCommand(command, false, text)) {
    textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, "end");
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

/**
 * Return true when an InputEvent represents a native browser/IME newline insertion.
 *
 * Parameters:
 *     Mandatory:
 *         - event (Event): Browser input or beforeinput event object.
 * Returns:
 *     boolean: True when inputType inserts a line break or newline character.
 */
function isNativeNewlineInput(event) {
  if (!event || !event.inputType) {
    return false;
  }
  if (event.inputType === "insertLineBreak" || event.inputType === "insertParagraph") {
    return true;
  }
  if (event.inputType === "insertText" && (event.data === "\n" || event.data === "\r")) {
    return true;
  }
  return false;
}

/**
 * Return [lineStart, lineEnd] character offsets spanning the selection.
 *
 * Parameters:
 *     Mandatory:
 *         - value (string): Full text string.
 *         - start (number): Selection start offset.
 *         - end (number): Selection end offset.
 * Returns:
 *     Array<number>: Two-element tuple [lineStart, lineEnd].
 */
function getLineBounds(value, start, end) {
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  let searchFrom = end;
  if (end > start && value[end - 1] === "\n") {
    searchFrom = end - 1;
  }
  let lineEnd = value.indexOf("\n", searchFrom);
  if (lineEnd === -1) {
    lineEnd = value.length;
  }
  return [lineStart, lineEnd];
}

/**
 * Apply a line transformation callback across every line in the current selection.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - transformLine (Function): Mapper function receiving one line string.
 */
function replaceSelectedLines(textarea, transformLine) {
  const { value, selectionStart, selectionEnd } = textarea;
  const [lineStart, lineEnd] = getLineBounds(value, selectionStart, selectionEnd);
  const lines = value.slice(lineStart, lineEnd).split("\n");
  const updated = [];
  for (const eachLine of lines) {
    updated.push(transformLine(eachLine));
  }
  const replacement = updated.join("\n");
  textarea.setSelectionRange(lineStart, lineEnd);
  replaceSelection(textarea, replacement);
  textarea.setSelectionRange(lineStart, lineStart + replacement.length);
}
