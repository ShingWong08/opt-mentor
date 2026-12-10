// The gutter (line numbers, breakpoints, step arrows) and the rows behind the code (line
// highlights and indent guides).

import { EASE_OUT, REDUCED_MOTION, h } from "../dom.js";
import { charIndexToVisualCol } from "../utils/charColumns.js";
import { readCaretPosition, readTabSize } from "../utils/textLayout.js";

// Python indents with spaces and tabs only, so the indent guides measure just those.
const LEADING_WHITESPACE_RE = /^[ \t]*/;
// A new breakpoint dot grows out of the click; quick, so a row of clicks never waits on it.
const BREAKPOINT_POP_MS = 180;

/**
 * Update the gutter rows and the rows behind the code for the current text and markers.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - activeLine (number): 1-based line the caret is on.
 */
export function refreshGutterAndMarks(editor, activeLine) {
  const { textarea, gutter, lineMarks } = editor;
  const lines = textarea.value.split("\n");
  if (lines.length !== editor.lastRenderedLineCount) {
    rebuildRows(editor, lines.length);
  }

  const tabSize = readTabSize();
  const hasFocus = document.activeElement === textarea;
  const gutterRows = gutter.children;
  const markRows = lineMarks.children;
  for (let index = 0; index < gutterRows.length; index += 1) {
    const lineNum = index + 1;
    const isCur = editor.curStepLine === lineNum;
    const isPrev = editor.prevStepLine === lineNum;
    const isErr = editor.errorLine === lineNum;
    const isActive = hasFocus && activeLine === lineNum;

    const gutterRow = gutterRows[index];
    gutterRow.classList.toggle("has-bp", editor.breakpoints.has(lineNum));
    gutterRow.classList.toggle("is-cur", isCur && !isPrev);
    gutterRow.classList.toggle("is-prev", isPrev && !isCur);
    gutterRow.classList.toggle("is-both", isCur && isPrev);
    gutterRow.classList.toggle("is-error", isErr);
    gutterRow.classList.toggle("is-active", isActive);

    // A row can hold several states; app.css orders their colours so the error wins,
    // then the current step, then the previous step, then the caret line.
    const markRow = markRows[index];
    markRow.classList.toggle("is-active", isActive);
    markRow.classList.toggle("is-prev", isPrev);
    markRow.classList.toggle("is-cur", isCur);
    markRow.classList.toggle("is-error", isErr);

    const lineText = lines[index];
    const indentColumns = charIndexToVisualCol(lineText, LEADING_WHITESPACE_RE.exec(lineText)[0].length, tabSize);
    if (editor.renderedIndents[index] !== indentColumns) {
      markRow.style.setProperty("--indent", String(indentColumns));
      editor.renderedIndents[index] = indentColumns;
    }
  }
}

/**
 * Build one gutter row and one mark row per line, after the line count changed.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - lineCount (number): Lines in the text.
 */
function rebuildRows(editor, lineCount) {
  const gutterFrag = document.createDocumentFragment();
  const marksFrag = document.createDocumentFragment();
  for (let lineNum = 1; lineNum <= lineCount; lineNum += 1) {
    gutterFrag.append(h("div", { class: "gutter-row", "data-line": lineNum },
      h("span", { class: "gutter-bp" }),
      h("span", { class: "gutter-arrow" }),
      h("span", { class: "gutter-num" }, String(lineNum))));
    marksFrag.append(h("div", { class: "line-mark-row", "data-line": lineNum }));
  }
  editor.gutter.replaceChildren(gutterFrag);
  editor.lineMarks.replaceChildren(marksFrag);
  editor.lastRenderedLineCount = lineCount;
  // The new mark rows have no --indent yet.
  editor.renderedIndents = [];
}

/**
 * Toggle a breakpoint when a gutter row is clicked, and tell the studio.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function installBreakpointClicks(editor) {
  editor.gutter.addEventListener("click", (event) => {
    const row = event.target.closest(".gutter-row");
    const lineNum = Number(row && row.dataset.line);
    if (!lineNum) {
      return;
    }
    const isAdding = !editor.breakpoints.has(lineNum);
    if (isAdding) {
      editor.breakpoints.add(lineNum);
    } else {
      editor.breakpoints.delete(lineNum);
    }
    refreshGutterAndMarks(editor, readCaretPosition(editor.textarea).line);
    if (isAdding && !REDUCED_MOTION.matches) {
      // The dot keeps app.css's translateY(-50%), which centres it on the row, while it grows.
      row.querySelector(".gutter-bp").animate(
        [{ transform: "translateY(-50%) scale(0.2)" }, { transform: "translateY(-50%)" }],
        { duration: BREAKPOINT_POP_MS, easing: EASE_OUT },
      );
    }
    if (editor.options.onBreakpointsChange) {
      editor.options.onBreakpointsChange(new Set(editor.breakpoints));
    }
  });
}
