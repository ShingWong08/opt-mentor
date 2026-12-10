// Moving every caret with the arrow keys, Home and End, as VS Code moves multiple cursors.

import { keepOffsetInView } from "../../editor/scrolling.js";
import { readLayout } from "../../utils/textLayout.js";
import { findLineEdge, findLineStep, findSideStep } from "./caretSteps.js";
import { commitCursors, readNativeCursor } from "./cursorSync.js";

/**
 * Scroll the primary caret, or the textarea's own, into view after a move.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function revealPrimary(editor) {
  if (editor.cursors) {
    keepOffsetInView(editor, editor.cursors[0].head);
    return;
  }
  keepOffsetInView(editor, readNativeCursor(editor.textarea).head);
}

/**
 * Move every caret. Left and Right first collapse a selection to that edge; Up and Down keep
 * aiming at the column they started from across shorter lines; Home goes to the first
 * non-blank character, then to the line start.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - key (string): An arrow key, Home or End.
 *         - isExtending (boolean): Shift is held, so the selections grow instead.
 *         - isByWord (boolean): Ctrl is held, so Left and Right move a word.
 */
export function moveCursors(editor, key, isExtending, isByWord) {
  const layout = readLayout(editor.textarea);
  for (const eachCursor of editor.cursors) {
    const isCollapsing = eachCursor.anchor !== eachCursor.head && !isExtending;
    let move;
    if (key === "ArrowLeft" || key === "ArrowRight") {
      move = { head: findSideStep(layout, eachCursor, key, isCollapsing, isByWord), goalCol: null };
    } else if (key === "ArrowUp" || key === "ArrowDown") {
      move = findLineStep(layout, eachCursor, key, isCollapsing);
    } else {
      move = { head: findLineEdge(layout, eachCursor, key), goalCol: null };
    }

    eachCursor.head = move.head;
    if (!isExtending) {
      eachCursor.anchor = move.head;
    }
    eachCursor.goalCol = move.goalCol;
  }

  editor.columnSelect = null;
  commitCursors(editor);
  revealPrimary(editor);
}
