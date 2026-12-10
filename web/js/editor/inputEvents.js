// What the editor does when text goes in: undo history, extra carets, IME composition, the
// smart-Enter line break some IMEs repeat, and telling completion and the studio.

import { copyCursors } from "../features/multiCursor/cursorModel.js";
import { handleMultiCursorInput } from "../features/multiCursor/cursorKeys.js";
import { clearCursors, commitCursors } from "../features/multiCursor/cursorSync.js";
import { typeIntoCursors } from "../features/multiCursor/typingEdits.js";
import { isNativeNewlineInput } from "../utils/textareaEdits.js";
import { recordHistory } from "./historyState.js";
import { refreshAll } from "./render.js";
import { redo, undo } from "./undoRedo.js";

/**
 * Listen for text going into the editor.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 */
export function installInputEvents(editor) {
  const { textarea } = editor;
  const isEnterSuppressed = () => editor.enterSuppressUntil > performance.now();

  textarea.addEventListener("keypress", (event) => {
    if ((event.key === "Enter" || event.charCode === 13) && isEnterSuppressed()) {
      event.preventDefault();
    }
  });

  textarea.addEventListener("beforeinput", (event) => {
    // Undo and Redo from the context menu use the editor's history, as the keys do.
    if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
      event.preventDefault();
      if (event.inputType === "historyUndo") {
        undo(editor);
      } else {
        redo(editor);
      }
      return;
    }
    // Keyboards that send no usable keydown (phones, some IMEs outside a composition) still
    // type at every caret.
    const isMultiInput = editor.cursors && !event.isComposing && !editor.isApplyingMultiEdit;
    if (isMultiInput && handleMultiCursorInput(editor, event)) {
      event.preventDefault();
      return;
    }
    if (isEnterSuppressed() && isNativeNewlineInput(event)) {
      event.preventDefault();
    }
  });

  textarea.addEventListener("compositionstart", () => {
    if (editor.cursors) {
      editor.compositionBase = { value: textarea.value, cursors: copyCursors(editor.cursors) };
    }
  });

  textarea.addEventListener("compositionend", (event) => {
    const base = editor.compositionBase;
    if (!base) {
      return;
    }
    // The composed text went in at the primary caret only: put the text back as it was and
    // type the result at every caret, as one undo step.
    editor.compositionBase = null;
    const savedTop = textarea.scrollTop;
    const savedLeft = textarea.scrollLeft;
    textarea.value = base.value;
    textarea.scrollTop = savedTop;
    textarea.scrollLeft = savedLeft;
    editor.cursors = base.cursors;
    if (event.data) {
      typeIntoCursors(editor, event.data, false);
      return;
    }
    commitCursors(editor);
  });

  textarea.addEventListener("input", (event) => handleInput(editor, event));
}

/**
 * After the text changed: drop carets someone else's edit made stale, drop a repeated line
 * break, record the undo step, redraw, and tell the studio, completion and Quick Doc.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - event (Event): The input event.
 */
function handleInput(editor, event) {
  const { textarea } = editor;
  if (editor.cursors && !editor.isApplyingMultiEdit) {
    // While composing, the text shows at the primary caret until compositionend spreads it;
    // an input event echoing an edit already spread (Firefox sends one) changes nothing.
    if (editor.compositionBase || textarea.value === editor.cursorsValue) {
      refreshAll(editor);
      return;
    }
    clearCursors(editor);
  }
  if (!editor.isApplyingMultiEdit) {
    editor.columnSelect = null;
  }
  if (editor.enterSuppressUntil > performance.now() && isNativeNewlineInput(event)) {
    const caret = textarea.selectionStart;
    if (caret > 0 && textarea.value[caret - 1] === "\n") {
      textarea.setRangeText("", caret - 1, caret, "end");
    }
    editor.enterSuppressUntil = 0;
  }

  recordHistory(editor, event);
  refreshAll(editor);
  if (editor.options.onChange) {
    editor.options.onChange(textarea.value);
  }
  editor.quickDoc.close();
  editor.completion.onTextInput(event);
}
