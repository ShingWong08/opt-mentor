// Keys and phone-keyboard input acting on every caret at once.

import { moveCursors } from "./moveCursors.js";
import { indentCursors } from "./indentEdits.js";
import { backspaceCursors, deleteCursors, newlineIntoCursors, typeIntoCursors } from "./typingEdits.js";

const ARROW_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
// The keyCode an IME reports while it owns the keyboard.
const IME_KEY_CODE = 229;

/**
 * Run a key on every caret. Keys it leaves alone go on to the editor's normal handling.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - event (KeyboardEvent): The keydown.
 * Returns:
 *     boolean: true when the key was used.
 */
export function handleMultiCursorKey(editor, event) {
  // Alt+arrows belong to the studio; a key inside an IME composition belongs to the IME.
  if (event.altKey || event.isComposing || event.keyCode === IME_KEY_CODE) {
    return false;
  }
  const key = event.key;
  const isCtrl = event.ctrlKey || event.metaKey;

  if (key === "ArrowLeft" || key === "ArrowRight") {
    moveCursors(editor, key, event.shiftKey, isCtrl);
    return true;
  }
  if (isCtrl) {
    if (editor.readOnly || (key !== "Backspace" && key !== "Delete")) {
      return false;
    }
    if (key === "Backspace") {
      backspaceCursors(editor, true);
    } else {
      deleteCursors(editor, true);
    }
    return true;
  }
  if (ARROW_KEYS.has(key) || key === "Home" || key === "End") {
    moveCursors(editor, key, event.shiftKey, false);
    return true;
  }
  if (editor.readOnly) {
    return false;
  }

  if (key === "Backspace") {
    backspaceCursors(editor, false);
  } else if (key === "Delete") {
    deleteCursors(editor, false);
  } else if (key === "Enter") {
    newlineIntoCursors(editor);
  } else if (key === "Tab") {
    indentCursors(editor, event.shiftKey);
  } else if ([...key].length === 1) {
    typeIntoCursors(editor, key);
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
 *         - editor (object): The editor state.
 *         - event (InputEvent): The beforeinput.
 * Returns:
 *     boolean: true when the edit was made.
 */
export function handleMultiCursorInput(editor, event) {
  if (editor.readOnly) {
    return false;
  }
  const inputType = event.inputType;
  if (inputType === "insertText" && event.data) {
    typeIntoCursors(editor, event.data);
    return true;
  }
  if (inputType === "insertLineBreak" || inputType === "insertParagraph") {
    newlineIntoCursors(editor);
    return true;
  }
  if (inputType === "deleteContentBackward" || inputType === "deleteWordBackward") {
    backspaceCursors(editor, inputType === "deleteWordBackward");
    return true;
  }
  if (inputType === "deleteContentForward" || inputType === "deleteWordForward") {
    deleteCursors(editor, inputType === "deleteWordForward");
    return true;
  }
  return false;
}
