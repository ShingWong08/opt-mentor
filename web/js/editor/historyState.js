// The editor's own undo history. Multi-caret edits, Enter, formatting and line moves set the
// text directly, which the browser's own undo either skips or loses track of.
// State lives on the editor: undoStack, redoStack, currentState, lastEditKind, lastEditTime.

import { copyCursors, isSameCursorList } from "../features/multiCursor/cursorModel.js";

// Most undo steps kept per document; each step holds the whole text, and a script is a few KB.
const HISTORY_LIMIT = 500;
// Typing or deleting with pauses shorter than this undoes as one step.
const HISTORY_GROUP_MS = 1000;

/**
 * Read the text, selection and extra carets as one undo state.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     object: { value, start, end, cursors }, cursors null for a single caret.
 */
export function captureState(editor) {
  const { textarea } = editor;
  return {
    value: textarea.value,
    start: textarea.selectionStart,
    end: textarea.selectionEnd,
    cursors: copyCursors(editor.cursors),
  };
}

/**
 * Forget every step, for a new document.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function resetHistory(editor) {
  editor.undoStack.length = 0;
  editor.redoStack.length = 0;
  editor.currentState = captureState(editor);
  editor.lastEditKind = "";
}

/**
 * Keep the current state's selection and carets up to date, so undo puts the carets back
 * where the edit began. A caret the user moved also ends the typing run: the next edit
 * starts a new step.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function rememberSelection(editor) {
  const { textarea, currentState } = editor;
  if (textarea.value !== currentState.value) {
    return;
  }
  const isSameCaret = textarea.selectionStart === currentState.start && textarea.selectionEnd === currentState.end;
  if (isSameCaret && isSameCursorList(editor.cursors, currentState.cursors)) {
    return;
  }
  currentState.start = textarea.selectionStart;
  currentState.end = textarea.selectionEnd;
  currentState.cursors = copyCursors(editor.cursors);
  editor.lastEditKind = "";
}

/**
 * Take the caret a key just placed after its own edit into the current state, without
 * counting it as a move that ends the typing run.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function keepCaretInState(editor) {
  if (editor.textarea.value === editor.currentState.value) {
    editor.currentState = captureState(editor);
  }
}

/**
 * Record the edit that just changed the text as an undo step. Typing or deleting in one run,
 * with no pause, caret move or typed space between, stays one step; so does an IME
 * composition however long the user takes to pick a character.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - event (Event): The edit's input event; the editor's own edits carry no inputType.
 */
export function recordHistory(editor, event) {
  if (editor.textarea.value === editor.currentState.value) {
    return;
  }

  let editKind = "";
  if (event.inputType === "insertText" || event.inputType === "insertCompositionText") {
    editKind = "type";
  } else if (event.inputType === "deleteContentBackward" || event.inputType === "deleteContentForward") {
    editKind = "delete";
  }
  const now = performance.now();
  const isSameRun = editKind !== "" && editKind === editor.lastEditKind
    && (event.isComposing || now - editor.lastEditTime < HISTORY_GROUP_MS);
  if (!isSameRun) {
    editor.undoStack.push(editor.currentState);
    if (editor.undoStack.length > HISTORY_LIMIT) {
      editor.undoStack.shift();
    }
  }
  editor.redoStack.length = 0;
  editor.currentState = captureState(editor);
  editor.lastEditKind = editKind;
  editor.lastEditTime = now;
  // A typed space or line break closes the word, so undo takes words back one at a time.
  if (editKind === "type" && /\s$/.test(event.data || "")) {
    editor.lastEditKind = "";
  }
}
