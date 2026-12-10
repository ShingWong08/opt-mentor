// Drawing the extra carets and their selections over the code, and the caret status text.

import { createLineBlock, readBlockMetrics } from "../../editor/blockLayer.js";
import { getLineOfOffset, readCaretPosition, readLayout } from "../../utils/textLayout.js";
import { getCursorEnd, getCursorStart } from "./cursorModel.js";

/**
 * Draw every caret and selection in view, and sum them up in the status bar. Without extra
 * carets it only empties the layer.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function renderCursors(editor) {
  const { cursors, boxLayer, editorBox } = editor;
  if (!cursors) {
    boxLayer.replaceChildren();
    editorBox.classList.remove("has-multi-cursor");
    return;
  }
  editorBox.classList.add("has-multi-cursor");

  const layout = readLayout(editor.textarea);
  const metrics = readBlockMetrics(editor);
  const frag = document.createDocumentFragment();
  let selectedCount = 0;

  for (const eachCursor of getDrawnCursors(editor, layout)) {
    const start = getCursorStart(eachCursor);
    const end = getCursorEnd(eachCursor);
    selectedCount += end - start;
    if (end > start) {
      const startLine = getLineOfOffset(layout, start);
      const endLine = getLineOfOffset(layout, end);
      const lastLine = Math.min(endLine, metrics.lastVisibleLine);
      for (let line = Math.max(startLine, metrics.firstVisibleLine); line <= lastLine; line += 1) {
        let startIndex = 0;
        if (line === startLine) {
          startIndex = start - layout.lineStarts[line];
        }
        // A selection running on past this line takes in its line break: one cell more.
        let endIndex = layout.lines[line].length;
        let breakWidth = metrics.charWidth;
        if (line === endLine) {
          endIndex = end - layout.lineStarts[line];
          breakWidth = 0;
        }
        frag.append(createLineBlock(editor, metrics, "multi-sel", line, layout.lines[line], startIndex, endIndex, breakWidth));
      }
    }
    const headLine = getLineOfOffset(layout, eachCursor.head);
    if (headLine >= metrics.firstVisibleLine && headLine <= metrics.lastVisibleLine) {
      const headIndex = eachCursor.head - layout.lineStarts[headLine];
      frag.append(createLineBlock(editor, metrics, "multi-caret", headLine, layout.lines[headLine], headIndex, headIndex, 0));
    }
  }
  boxLayer.replaceChildren(frag);

  // VS Code's status bar words for several carets.
  if (selectedCount > 0) {
    editor.cursorText.textContent = `${cursors.length} selections (${selectedCount} characters selected)`;
    return;
  }
  editor.cursorText.textContent = `${cursors.length} selections`;
}

/**
 * The carets where they stand in the text on screen. While an IME composes over several
 * carets its text sits at the primary caret only, so the carets after it move along by its
 * length until compositionend types it at every caret.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - layout (object): From readLayout, for the text on screen.
 * Returns:
 *     Array<object>: The carets to draw, the primary first.
 */
function getDrawnCursors(editor, layout) {
  const { cursors, compositionBase } = editor;
  if (!compositionBase) {
    return cursors;
  }
  const growth = layout.text.length - compositionBase.value.length;
  const composeAt = cursors[0].head;
  const composedEnd = editor.textarea.selectionEnd;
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
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function showCaretStatus(editor) {
  const position = readCaretPosition(editor.textarea);
  editor.cursorText.textContent = `Ln ${position.line}, Col ${position.column + 1}`;
}
