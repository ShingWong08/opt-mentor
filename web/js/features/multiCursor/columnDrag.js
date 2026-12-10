// Alt+click, Alt+drag, Shift+Alt+click and middle-button drag: carets and column selections
// made with the pointer, as in VS Code.

import { refreshGutterAndMarks } from "../../editor/gutter.js";
import { rememberSelection } from "../../editor/historyState.js";
import { clientPointToGrid, getOffsetAtClientPoint } from "../../editor/pointerPosition.js";
import { readCaretPosition } from "../../utils/textLayout.js";
import { toggleCursorAt } from "./addCursors.js";
import { applyColumnSelect, startColumnSelect } from "./columnSelect.js";
import { clearCursors, setNativeSelection } from "./cursorSync.js";
import { showCaretStatus } from "./renderCursors.js";

// Near an edge of the code, a drag scrolls this many pixels per move.
const EDGE_MARGIN = 18;
const EDGE_SCROLL_STEP = 16;

/**
 * Start a column gesture from a pointerdown, when it is one.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - event (PointerEvent): The pointerdown on the textarea.
 * Returns:
 *     boolean: true when the press belongs to a column gesture (Alt or the middle button).
 */
export function startColumnPress(editor, event) {
  const isAltPress = event.button === 0 && event.altKey && !event.ctrlKey && !event.metaKey;
  if (!isAltPress && event.button !== 1) {
    return false;
  }
  // The middle button's mousedown is cancelled instead: that is what stops autoscroll.
  if (isAltPress) {
    event.preventDefault();
  }
  editor.textarea.focus({ preventScroll: true });
  const point = clientPointToGrid(editor, event.clientX, event.clientY);
  editor.isColumnDragging = true;
  editor.editorBox.classList.add("is-column-dragging");
  if (isAltPress && event.shiftKey) {
    // From the selection's anchor to the click. After Ctrl+A the anchor is the top of the
    // file, so clicking at the start of the last line puts a caret at every line start.
    if (!editor.columnSelect) {
      editor.columnSelect = startColumnSelect(editor);
    }
    editor.columnSelect.toLine = point.line;
    editor.columnSelect.toCol = point.col;
    applyColumnSelect(editor);
    return true;
  }
  // Alt or the middle button alone: a click adds a caret (Alt) or moves it (middle button),
  // a drag selects a column.
  editor.press = {
    point,
    offset: getOffsetAtClientPoint(editor, event.clientX, event.clientY),
    isMiddle: event.button === 1,
  };
  return true;
}

/**
 * Grow the column selection as the pointer moves, scrolling near the edges.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - event (PointerEvent): A pointermove anywhere in the window.
 */
export function moveColumnPress(editor, event) {
  if (!editor.isColumnDragging) {
    return;
  }
  event.preventDefault();
  const { textarea } = editor;
  const boxRect = textarea.getBoundingClientRect();
  if (event.clientY < boxRect.top + EDGE_MARGIN) {
    textarea.scrollTop = Math.max(0, textarea.scrollTop - EDGE_SCROLL_STEP);
  } else if (event.clientY > boxRect.bottom - EDGE_MARGIN) {
    textarea.scrollTop += EDGE_SCROLL_STEP;
  }
  if (event.clientX < boxRect.left + EDGE_MARGIN) {
    textarea.scrollLeft = Math.max(0, textarea.scrollLeft - EDGE_SCROLL_STEP);
  } else if (event.clientX > boxRect.right - EDGE_MARGIN) {
    textarea.scrollLeft += EDGE_SCROLL_STEP;
  }

  const point = clientPointToGrid(editor, event.clientX, event.clientY);
  const corners = editor.columnSelect;
  if (editor.press) {
    if (point.line === editor.press.point.line && point.col === editor.press.point.col) {
      return;
    }
    editor.columnSelect = { fromLine: editor.press.point.line, fromCol: editor.press.point.col, toLine: point.line, toCol: point.col };
    editor.press = null;
  } else if (!corners || (point.line === corners.toLine && point.col === corners.toCol)) {
    return;
  }
  editor.columnSelect.toLine = point.line;
  editor.columnSelect.toCol = point.col;
  applyColumnSelect(editor);
}

/**
 * End a column gesture. A press that never moved was a click: Alt adds or removes a caret,
 * the middle button puts the one caret there.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function endColumnPress(editor) {
  if (!editor.isColumnDragging) {
    return;
  }
  editor.isColumnDragging = false;
  editor.editorBox.classList.remove("is-column-dragging");
  const press = editor.press;
  if (!press) {
    return;
  }
  editor.press = null;
  if (!press.isMiddle) {
    toggleCursorAt(editor, press.offset);
    return;
  }
  if (editor.cursors) {
    clearCursors(editor);
  }
  setNativeSelection(editor.textarea, { anchor: press.offset, head: press.offset });
  showCaretStatus(editor);
  refreshGutterAndMarks(editor, readCaretPosition(editor.textarea).line);
  rememberSelection(editor);
}
