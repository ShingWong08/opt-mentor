// Interactive Python code editor with full syntax highlighting, line-number breakpoints,
// step execution gutter markers, autocomplete, docstring inspect, find/replace, and mobile quick-keys.

import { clear, h, icon, removeWithExit, toast } from "./dom.js";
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
 *         getBreakpoints, jumpToLine, setTypography, formatCode, focus, destroy }.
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

  const boxLayer = h("div", { class: "box-selection-layer", "aria-hidden": "true" });
  const body = h("div", { class: "body" }, lineMarks, boxLayer, pre, textarea);
  const editorBox = h("div", { class: "code-editor" }, gutter, body);
  if (readOnly) {
    editorBox.classList.add("readonly");
  }

  const findBar = createFindBar(textarea, () => refreshAll());
  const cursorText = h("span", {}, "Ln 1, Col 1");
  const matchBadge = h("span", { class: "bracket-badge", hidden: true });
  const initialTabSize = getPreferences().tabSize || 4;
  const spacesLabel = h("span", {}, `Spaces: ${initialTabSize}`);
  const statusRight = h("div", { class: "editor-status-right" },
    h("button", {
      type: "button",
      class: "btn-link",
      "aria-label": "Find and replace",
      onclick: () => toggleFindBar(),
    }, "Find"),
    spacesLabel);
  const statusBar = h("div", { class: "editor-status" },
    h("div", { class: "editor-status-left" }, cursorText, matchBadge),
    statusRight);

  const shell = h("div", { class: "editor-shell" }, findBar.el, editorBox);

  let mobileBar = null;
  if (showMobileBar && !readOnly) {
    mobileBar = createMobileKeybar(textarea);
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
  let boxSel = null;
  let isBoxDragging = false;
  let isApplyingBoxEdit = false;
  let boxEditSuppressUntil = 0;
  let boxExpectedValue = "";
  const measureCanvas = document.createElement("canvas");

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
      if (lineText[index] === "\t") {
        col += tabSize - (col % tabSize);
      } else {
        col += 1;
      }
    }
    return col;
  }

  /**
   * Convert a visual column index on one line into the nearest character index in that line.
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
      if (col >= targetCol) {
        return index;
      }
      if (lineText[index] === "\t") {
        col += tabSize - (col % tabSize);
      } else {
        col += 1;
      }
    }
    return lineText.length;
  }

  /**
   * Compute ordered 0-based rectangular selection bounds from the active box selection.
   *
   * Parameters:
   *     Mandatory:
   *         - selection (object): { anchorLine, anchorCol, focusLine, focusCol }.
   * Returns:
   *     object: { startLine, endLine, startCol, endCol }.
   */
  function getBoxRect(selection) {
    return {
      startLine: Math.min(selection.anchorLine, selection.focusLine),
      endLine: Math.max(selection.anchorLine, selection.focusLine),
      startCol: Math.min(selection.anchorCol, selection.focusCol),
      endCol: Math.max(selection.anchorCol, selection.focusCol),
    };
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
   * Convert a 0-based (lineIndex, visualCol) grid coordinate to a linear textarea character offset.
   *
   * Parameters:
   *     Mandatory:
   *         - text (string): Full editor text.
   *         - lineIndex (number): Zero-based line index.
   *         - visualCol (number): Zero-based visual column.
   *         - tabSize (number): Tab stop width in spaces.
   * Returns:
   *     number: Character offset into text.
   */
  function lineColToOffset(text, lineIndex, visualCol, tabSize) {
    const lines = text.split("\n");
    const boundedLine = Math.min(Math.max(0, lineIndex), lines.length - 1);
    let offset = 0;
    for (let index = 0; index < boundedLine; index += 1) {
      offset += lines[index].length + 1;
    }
    return offset + visualColToCharIndex(lines[boundedLine], visualCol, tabSize);
  }

  /**
   * Render visual selection rectangles, multi-line carets, and status readout for boxSel.
   */
  function renderBoxSelection() {
    clear(boxLayer);
    if (!boxSel) {
      editorBox.classList.remove("has-box-selection", "is-box-dragging");
      return;
    }

    editorBox.classList.add("has-box-selection");
    editorBox.classList.toggle("is-box-dragging", isBoxDragging);

    const rect = getBoxRect(boxSel);
    const lineCount = textarea.value.split("\n").length;
    const startLine = Math.min(Math.max(0, rect.startLine), lineCount - 1);
    const endLine = Math.min(Math.max(0, rect.endLine), lineCount - 1);
    const style = getComputedStyle(textarea);
    const padLeft = parseFloat(style.paddingLeft) || 0;
    const padTop = parseFloat(style.paddingTop) || 0;
    const lineHeight = getLineHeightPx();
    const charWidth = measureCharWidthPx();
    const frag = document.createDocumentFragment();
    const selWidth = (rect.endCol - rect.startCol) * charWidth;
    const caretLeft = padLeft + boxSel.focusCol * charWidth - textarea.scrollLeft;

    for (let lineIdx = startLine; lineIdx <= endLine; lineIdx += 1) {
      const topPx = padTop + lineIdx * lineHeight - textarea.scrollTop;
      if (rect.endCol > rect.startCol) {
        const block = h("div", {
          class: "box-sel-rect",
          style: {
            top: `${topPx}px`,
            left: `${padLeft + rect.startCol * charWidth - textarea.scrollLeft}px`,
            width: `${selWidth}px`,
            height: `${lineHeight}px`,
          },
        });
        frag.append(block);
      }
      const caretEl = h("div", {
        class: "box-sel-caret",
        style: {
          top: `${topPx}px`,
          left: `${caretLeft}px`,
          height: `${lineHeight}px`,
        },
      });
      frag.append(caretEl);
    }

    boxLayer.append(frag);
    const selectedLineCount = endLine - startLine + 1;
    if (rect.endCol > rect.startCol) {
      cursorText.textContent = `Ln ${startLine + 1}–${endLine + 1}, Col ${rect.startCol + 1}–${rect.endCol + 1} (${selectedLineCount} lines)`;
    } else {
      cursorText.textContent = `Ln ${startLine + 1}–${endLine + 1}, Col ${boxSel.focusCol + 1} (${selectedLineCount} cursors)`;
    }
  }

  /**
   * Dismiss rectangular selection, optionally moving the standard caret to its focus point.
   *
   * Parameters:
   *     Optional:
   *         - restoreCaret (boolean): Whether to place the textarea caret at focusLine/focusCol.
   *     Default:
   *         - restoreCaret: false
   */
  function clearBoxSelection(restoreCaret = false) {
    if (!boxSel && !isBoxDragging) {
      return;
    }
    const prevSel = boxSel;
    boxSel = null;
    isBoxDragging = false;
    editorBox.classList.remove("has-box-selection", "is-box-dragging");
    clear(boxLayer);
    if (restoreCaret && prevSel) {
      const tabSize = getPreferences().tabSize || 4;
      const targetOffset = lineColToOffset(textarea.value, prevSel.focusLine, prevSel.focusCol, tabSize);
      textarea.setSelectionRange(targetOffset, targetOffset);
    }
    const pos = getCursorPosition();
    cursorText.textContent = `Ln ${pos.line}, Col ${pos.column + 1}`;
  }

  /**
   * Extract the newline-joined text inside the active rectangular selection.
   *
   * Returns:
   *     string: Selected rectangular block across startLine..endLine.
   */
  function getBoxSelectedText() {
    if (!boxSel) {
      return "";
    }
    const rect = getBoxRect(boxSel);
    const tabSize = getPreferences().tabSize || 4;
    const lines = textarea.value.split("\n");
    const out = [];
    for (let lineIdx = rect.startLine; lineIdx <= rect.endLine && lineIdx < lines.length; lineIdx += 1) {
      const lineText = lines[lineIdx];
      const charStart = visualColToCharIndex(lineText, rect.startCol, tabSize);
      const charEnd = visualColToCharIndex(lineText, rect.endCol, tabSize);
      out.push(lineText.slice(charStart, charEnd));
    }
    return out.join("\n");
  }

  /**
   * Apply a per-line edit across the rectangular selection while keeping scroll position stable.
   *
   * Parameters:
   *     Mandatory:
   *         - transformLine (Function): Receives (lineText, charStart, charEnd, startCol, endCol, relIdx)
   *           and returns the updated line string.
   *         - nextFocusCol (number): Resulting visual column for all carets after the edit.
   */
  function applyBoxEdit(transformLine, nextFocusCol) {
    if (!boxSel || readOnly) {
      return;
    }
    const rect = getBoxRect(boxSel);
    const tabSize = getPreferences().tabSize || 4;
    const lines = textarea.value.split("\n");
    const endLine = Math.min(rect.endLine, lines.length - 1);

    let rangeStart = 0;
    for (let index = 0; index < rect.startLine; index += 1) {
      rangeStart += lines[index].length + 1;
    }
    let rangeEnd = rangeStart;
    const replacedLines = [];

    for (let lineIdx = rect.startLine; lineIdx <= endLine; lineIdx += 1) {
      const lineText = lines[lineIdx];
      rangeEnd += lineText.length;
      if (lineIdx < endLine) {
        rangeEnd += 1;
      }
      const charStart = visualColToCharIndex(lineText, rect.startCol, tabSize);
      const charEnd = visualColToCharIndex(lineText, rect.endCol, tabSize);
      replacedLines.push(transformLine(lineText, charStart, charEnd, rect.startCol, rect.endCol, lineIdx - rect.startLine));
    }

    const savedTop = textarea.scrollTop;
    const savedLeft = textarea.scrollLeft;
    const replacementBlock = replacedLines.join("\n");
    isApplyingBoxEdit = true;
    boxEditSuppressUntil = performance.now() + 80;
    try {
      textarea.setRangeText(replacementBlock, rangeStart, rangeEnd, "end");
      boxExpectedValue = textarea.value;
      const boundedCol = Math.max(0, nextFocusCol);
      boxSel = {
        anchorLine: rect.startLine,
        anchorCol: boundedCol,
        focusLine: endLine,
        focusCol: boundedCol,
      };
      const caretOffset = lineColToOffset(textarea.value, endLine, boundedCol, tabSize);
      textarea.setSelectionRange(caretOffset, caretOffset);
      textarea.scrollTop = savedTop;
      textarea.scrollLeft = savedLeft;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    } finally {
      isApplyingBoxEdit = false;
    }
    refreshAll();
  }

  /**
   * Extend or initialize a rectangular selection via Alt+Shift+Arrow keys.
   *
   * Parameters:
   *     Mandatory:
   *         - key (string): ArrowUp, ArrowDown, ArrowLeft, or ArrowRight.
   */
  function stepBoxSelectionWithKey(key) {
    const lines = textarea.value.split("\n");
    const tabSize = getPreferences().tabSize || 4;
    if (!boxSel) {
      const pos = getCursorPosition();
      const lineIdx = pos.line - 1;
      const curCol = charIndexToVisualCol(lines[lineIdx] || "", pos.column, tabSize);
      boxSel = {
        anchorLine: lineIdx,
        anchorCol: curCol,
        focusLine: lineIdx,
        focusCol: curCol,
      };
    }

    if (key === "ArrowUp") {
      boxSel.focusLine = Math.max(0, boxSel.focusLine - 1);
    } else if (key === "ArrowDown") {
      boxSel.focusLine = Math.min(lines.length - 1, boxSel.focusLine + 1);
    } else if (key === "ArrowLeft") {
      boxSel.focusCol = Math.max(0, boxSel.focusCol - 1);
    } else if (key === "ArrowRight") {
      boxSel.focusCol += 1;
    }
    renderBoxSelection();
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
    if (boxSel) {
      renderBoxSelection();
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
   * Re-render highlighted code, active bracket hint, gutter numbers, and line markers.
   */
  function refreshAll() {
    const code = textarea.value;
    pre.innerHTML = highlightPython(code, { padNewline: true, allowUnclosedStrings: true });

    const pos = getCursorPosition();
    if (!boxSel) {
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
   * Toggle the inline Find & Replace strip.
   */
  function toggleFindBar() {
    findBar.el.hidden = !findBar.el.hidden;
    if (!findBar.el.hidden) {
      findBar.focusInput();
    } else {
      textarea.focus();
    }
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
    insertTextPreservingUndo(textarea, completionText);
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
    if (breakpoints.has(lineNum)) {
      breakpoints.delete(lineNum);
    } else {
      breakpoints.add(lineNum);
    }
    refreshGutterAndMarks(getCursorPosition().line);
    if (onBreakpointsChange) {
      onBreakpointsChange(new Set(breakpoints));
    }
  });

  textarea.addEventListener("keypress", (event) => {
    if (boxEditSuppressUntil > performance.now()) {
      event.preventDefault();
      return;
    }
    if ((event.key === "Enter" || event.charCode === 13) && enterSuppressUntil > performance.now()) {
      event.preventDefault();
    }
  });

  textarea.addEventListener("beforeinput", (event) => {
    if (boxEditSuppressUntil > performance.now()) {
      event.preventDefault();
      return;
    }
    if (enterSuppressUntil > performance.now() && isNativeNewlineInput(event)) {
      event.preventDefault();
    }
  });

  textarea.addEventListener("input", (event) => {
    if (!isApplyingBoxEdit && boxEditSuppressUntil > performance.now() && boxSel) {
      boxEditSuppressUntil = 0;
      if (textarea.value !== boxExpectedValue) {
        const savedTop = textarea.scrollTop;
        const savedLeft = textarea.scrollLeft;
        textarea.value = boxExpectedValue;
        const tabSize = getPreferences().tabSize || 4;
        const caretOffset = lineColToOffset(textarea.value, boxSel.focusLine, boxSel.focusCol, tabSize);
        textarea.setSelectionRange(caretOffset, caretOffset);
        textarea.scrollTop = savedTop;
        textarea.scrollLeft = savedLeft;
      }
      refreshAll();
      return;
    }
    if (!isApplyingBoxEdit && boxSel) {
      clearBoxSelection(false);
    }
    if (enterSuppressUntil > performance.now() && isNativeNewlineInput(event)) {
      const pos = textarea.selectionStart;
      if (pos > 0 && textarea.value[pos - 1] === "\n") {
        textarea.setRangeText("", pos - 1, pos, "end");
      }
      enterSuppressUntil = 0;
    }
    refreshAll();
    if (onChange) {
      onChange(textarea.value);
    }
    clearTimeout(acTimer);
    if (!isApplyingBoxEdit) {
      refilterCompletionPopup();
      acTimer = setTimeout(() => triggerAutocomplete(false), AUTOCOMPLETE_DELAY_MS);
    }
  });

  textarea.addEventListener("pointerdown", (event) => {
    closePopups();
    if (event.button === 0 && event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      textarea.focus({ preventScroll: true });
      const pt = clientPointToGrid(event.clientX, event.clientY);
      boxSel = {
        anchorLine: pt.line,
        anchorCol: pt.col,
        focusLine: pt.line,
        focusCol: pt.col,
      };
      isBoxDragging = true;
      renderBoxSelection();
      return;
    }
    if (boxSel) {
      clearBoxSelection(false);
    }
  });

  const onBoxPointerMove = (event) => {
    if (!isBoxDragging || !boxSel) {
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
    const pt = clientPointToGrid(event.clientX, event.clientY);
    boxSel.focusLine = pt.line;
    boxSel.focusCol = pt.col;
    renderBoxSelection();
  };

  const onBoxPointerUp = () => {
    if (!isBoxDragging) {
      return;
    }
    isBoxDragging = false;
    editorBox.classList.remove("is-box-dragging");
    if (boxSel && boxSel.anchorLine === boxSel.focusLine && boxSel.anchorCol === boxSel.focusCol) {
      clearBoxSelection(true);
      return;
    }
    renderBoxSelection();
  };

  window.addEventListener("pointermove", onBoxPointerMove);
  window.addEventListener("pointerup", onBoxPointerUp);
  window.addEventListener("pointercancel", onBoxPointerUp);

  textarea.addEventListener("copy", (event) => {
    if (!boxSel) {
      return;
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", getBoxSelectedText());
  });

  textarea.addEventListener("cut", (event) => {
    if (!boxSel || readOnly) {
      return;
    }
    event.preventDefault();
    event.clipboardData.setData("text/plain", getBoxSelectedText());
    const rect = getBoxRect(boxSel);
    if (rect.endCol > rect.startCol) {
      applyBoxEdit((lineText, charStart, charEnd) => {
        return lineText.slice(0, charStart) + lineText.slice(charEnd);
      }, rect.startCol);
    }
  });

  textarea.addEventListener("paste", (event) => {
    if (!boxSel || readOnly) {
      return;
    }
    event.preventDefault();
    const rawPaste = (event.clipboardData.getData("text/plain") || "").replace(/\r\n/g, "\n");
    const pasteLines = rawPaste.split("\n");
    const rect = getBoxRect(boxSel);
    const tabSize = getPreferences().tabSize || 4;
    const isSingleLinePaste = pasteLines.length === 1;
    let nextCol = rect.startCol;
    if (isSingleLinePaste) {
      nextCol = rect.startCol + pasteLines[0].length;
    }
    applyBoxEdit((lineText, charStart, charEnd, startCol, _endCol, relIdx) => {
      let piece = "";
      if (isSingleLinePaste) {
        piece = pasteLines[0];
      } else if (relIdx < pasteLines.length) {
        piece = pasteLines[relIdx];
      }
      const lineVisualEnd = charIndexToVisualCol(lineText, charStart, tabSize);
      let padding = "";
      if (lineVisualEnd < startCol) {
        padding = " ".repeat(startCol - lineVisualEnd);
      }
      return lineText.slice(0, charStart) + padding + piece + lineText.slice(charEnd);
    }, nextCol);
  });

  textarea.addEventListener("scroll", syncScroll);
  textarea.addEventListener("click", () => {
    closePopups();
    refreshAll();
  });
  textarea.addEventListener("keyup", (event) => {
    boxEditSuppressUntil = 0;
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
    boxEditSuppressUntil = 0;
    editorBox.classList.remove("focus");
    refreshAll();
  });

  textarea.addEventListener("keydown", (event) => {
    boxEditSuppressUntil = 0;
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
        toggleFindBar();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === "KeyF") {
      event.preventDefault();
      toggleFindBar();
      return;
    }

    if (event.key === "Escape") {
      if (boxSel) {
        event.preventDefault();
        clearBoxSelection(true);
        return;
      }
      if (activeAcPopup || activeDocPopup) {
        event.preventDefault();
        closePopups();
        return;
      }
      if (!findBar.el.hidden) {
        event.preventDefault();
        findBar.el.hidden = true;
        return;
      }
    }

    if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && !readOnly) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        stepBoxSelectionWithKey(event.key);
        return;
      }
    }

    if (boxSel && !readOnly) {
      const rect = getBoxRect(boxSel);
      const tabSize = getPreferences().tabSize || 4;
      if (event.key === "Backspace") {
        event.preventDefault();
        if (rect.endCol > rect.startCol) {
          applyBoxEdit((lineText, charStart, charEnd) => {
            return lineText.slice(0, charStart) + lineText.slice(charEnd);
          }, rect.startCol);
        } else if (rect.startCol > 0) {
          applyBoxEdit((lineText, charStart, _charEnd, startCol) => {
            const curVisual = charIndexToVisualCol(lineText, charStart, tabSize);
            if (curVisual < startCol || charStart === 0) {
              return lineText;
            }
            return lineText.slice(0, charStart - 1) + lineText.slice(charStart);
          }, rect.startCol - 1);
        }
        return;
      }

      if (event.key === "Delete") {
        event.preventDefault();
        if (rect.endCol > rect.startCol) {
          applyBoxEdit((lineText, charStart, charEnd) => {
            return lineText.slice(0, charStart) + lineText.slice(charEnd);
          }, rect.startCol);
        } else {
          applyBoxEdit((lineText, charStart) => {
            if (charStart >= lineText.length) {
              return lineText;
            }
            return lineText.slice(0, charStart) + lineText.slice(charStart + 1);
          }, rect.startCol);
        }
        return;
      }

      if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        const spaces = " ".repeat(tabSize);
        applyBoxEdit((lineText, charStart, charEnd, startCol) => {
          const curVisual = charIndexToVisualCol(lineText, charStart, tabSize);
          let padding = "";
          if (curVisual < startCol) {
            padding = " ".repeat(startCol - curVisual);
          }
          return lineText.slice(0, charStart) + padding + spaces + lineText.slice(charEnd);
        }, rect.startCol + tabSize);
        return;
      }

      if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing && event.key.length === 1) {
        event.preventDefault();
        const typedChar = event.key;
        applyBoxEdit((lineText, charStart, charEnd, startCol) => {
          const curVisual = charIndexToVisualCol(lineText, charStart, tabSize);
          let padding = "";
          if (curVisual < startCol) {
            padding = " ".repeat(startCol - curVisual);
          }
          return lineText.slice(0, charStart) + padding + typedChar + lineText.slice(charEnd);
        }, rect.startCol + 1);
        return;
      }

      if (!event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
        if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Home" || event.key === "End") {
          clearBoxSelection(true);
        }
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
    // event's refresh drew the caret line and Ln/Col one step early.
    if (event.defaultPrevented) {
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

  let boxResizeObserver = null;
  if (typeof ResizeObserver !== "undefined") {
    boxResizeObserver = new ResizeObserver(() => {
      if (boxSel) {
        renderBoxSelection();
      }
    });
    boxResizeObserver.observe(editorBox);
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
      clearBoxSelection(false);
      textarea.value = nextValue;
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
    openFindBar() {
      findBar.el.hidden = false;
      findBar.focusInput();
    },
    focus() {
      textarea.focus();
    },
    destroy() {
      clearTimeout(acTimer);
      closePopups();
      clearBoxSelection(false);
      document.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("pointermove", onBoxPointerMove);
      window.removeEventListener("pointerup", onBoxPointerUp);
      window.removeEventListener("pointercancel", onBoxPointerUp);
      if (boxResizeObserver) {
        boxResizeObserver.disconnect();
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
 * Returns:
 *     HTMLElement: Accessory bar element.
 */
function createMobileKeybar(textarea) {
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
          document.execCommand("undo");
        } else if (eachKey.action === "redo") {
          document.execCommand("redo");
        } else if (eachKey.insert) {
          insertTextPreservingUndo(textarea, eachKey.insert);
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
 * Create the collapsible inline Find & Replace toolbar.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea.
 *         - onUpdated (Function): Refresh callback after text replacement.
 * Returns:
 *     object: { el, focusInput }.
 */
function createFindBar(textarea, onUpdated) {
  const findInput = h("input", { type: "text", placeholder: "Find...", "aria-label": "Find text" });
  const replaceInput = h("input", { type: "text", placeholder: "Replace...", "aria-label": "Replace text" });
  const countLabel = h("span", { class: "find-count" }, "");

  const findNext = () => {
    const query = findInput.value;
    if (!query) {
      countLabel.textContent = "";
      return;
    }
    const text = textarea.value;
    let total = 0;
    let searchPos = text.indexOf(query);
    while (searchPos !== -1) {
      total += 1;
      searchPos = text.indexOf(query, searchPos + query.length);
    }
    countLabel.textContent = `${total} matches`;
    if (total === 0) {
      return;
    }
    let nextPos = text.indexOf(query, textarea.selectionEnd);
    if (nextPos === -1) {
      nextPos = text.indexOf(query, 0);
    }
    if (nextPos !== -1) {
      textarea.focus();
      textarea.setSelectionRange(nextPos, nextPos + query.length);
    }
  };

  const replaceOne = () => {
    const query = findInput.value;
    if (!query) {
      return;
    }
    const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    if (selected === query) {
      insertTextPreservingUndo(textarea, replaceInput.value);
      onUpdated();
    }
    findNext();
  };

  const replaceAll = () => {
    const query = findInput.value;
    if (!query) {
      return;
    }
    const nextValue = textarea.value.split(query).join(replaceInput.value);
    textarea.select();
    insertTextPreservingUndo(textarea, nextValue);
    onUpdated();
    countLabel.textContent = "Replaced all";
  };

  const bar = h("div", { class: "find-bar", hidden: true },
    findInput,
    replaceInput,
    countLabel,
    h("button", { type: "button", class: "btn btn-sm", onclick: findNext }, "Next"),
    h("button", { type: "button", class: "btn btn-sm", onclick: replaceOne }, "Replace"),
    h("button", { type: "button", class: "btn btn-sm", onclick: replaceAll }, "All"),
    h("button", {
      type: "button",
      class: "btn btn-sm btn-icon",
      "aria-label": "Close find bar",
      onclick: () => {
        bar.hidden = true;
        textarea.focus();
      },
    }, icon("close", 15)));

  const findPrev = () => {
    const query = findInput.value;
    if (!query) {
      countLabel.textContent = "";
      return;
    }
    const text = textarea.value;
    let total = 0;
    let searchPos = text.indexOf(query);
    while (searchPos !== -1) {
      total += 1;
      searchPos = text.indexOf(query, searchPos + query.length);
    }
    countLabel.textContent = `${total} matches`;
    if (total === 0) {
      return;
    }
    let searchFrom = textarea.selectionStart - 1;
    let prevPos = -1;
    if (searchFrom >= 0) {
      prevPos = text.lastIndexOf(query, searchFrom);
    }
    if (prevPos === -1) {
      prevPos = text.lastIndexOf(query);
    }
    if (prevPos !== -1) {
      textarea.focus();
      textarea.setSelectionRange(prevPos, prevPos + query.length);
    }
  };

  findInput.addEventListener("input", findNext);
  findInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) {
        findPrev();
      } else {
        findNext();
      }
    }
  });

  return {
    el: bar,
    focusInput() {
      findInput.focus();
      findInput.select();
    },
    findNext,
    findPrev,
    hasQuery() {
      return Boolean(findInput.value);
    },
  };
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
      insertTextPreservingUndo(textarea, inner);
      const cursorTarget = start + 1 + indent.length + tabSize;
      textarea.setSelectionRange(cursorTarget, cursorTarget);
      return "enter";
    }

    if (/:\s*(#.*)?$/.test(beforeCursor)) {
      indent += indentUnit;
    }
    insertTextPreservingUndo(textarea, "\n" + indent);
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
      insertTextPreservingUndo(textarea, "");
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
      insertTextPreservingUndo(textarea, "");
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
        insertTextPreservingUndo(textarea, event.key + selected + pair);
        textarea.setSelectionRange(start + 1, end + 1);
      } else if (shouldAutoClosePair(event.key, value, start)) {
        event.preventDefault();
        insertTextPreservingUndo(textarea, event.key + pair);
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
  insertTextPreservingUndo(textarea, " ".repeat(tabSize - (col % tabSize)));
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
 * Insert replacement text while keeping native browser undo stack intact when supported.
 * An empty text deletes the selection.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - text (string): Replacement text string.
 */
function insertTextPreservingUndo(textarea, text) {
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
  insertTextPreservingUndo(textarea, replacement);
  textarea.setSelectionRange(lineStart, lineStart + replacement.length);
}
