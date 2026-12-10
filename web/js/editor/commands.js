// What each command in shortcuts/editorKeymap.js does.

import { toast } from "../dom.js";
import { goToDefinition } from "../features/goToDefinition.js";
import { addCursorsToLineEnds, addCursorsVertically } from "../features/multiCursor/addCursors.js";
import { stepColumnSelect } from "../features/multiCursor/columnSelect.js";
import { jumpToMatchingBracket } from "../features/pythonKeys/brackets.js";
import { deleteSelectedLines, toggleLineComments } from "../features/pythonKeys/lineEdits.js";
import { copySelectedLines, moveSelectedLines } from "../features/pythonKeys/lineMoves.js";
import { closePopups } from "./editorState.js";
import { formatDocument } from "./formatDocument.js";
import { refreshAll } from "./render.js";
import { redo, undo } from "./undoRedo.js";

const COMMANDS = {
  undo,
  redo,
  run(editor) {
    closePopups(editor);
    if (editor.options.onRun) {
      editor.options.onRun();
    }
  },
  openFind(editor) {
    editor.findBar.open("find");
  },
  openReplace(editor) {
    editor.findBar.open("replace");
  },
  findNext(editor) {
    if (!editor.findBar.hasQuery()) {
      editor.findBar.open("find");
      return;
    }
    editor.findBar.findNext();
  },
  findPrevious(editor) {
    if (!editor.findBar.hasQuery()) {
      editor.findBar.open("find");
      return;
    }
    editor.findBar.findPrev();
  },
  quickDocumentation(editor) {
    editor.completion.close();
    editor.quickDoc.toggle();
  },
  goToDefinition(editor) {
    goToDefinition(editor, editor.textarea.selectionStart);
  },
  columnSelect(editor, event) {
    stepColumnSelect(editor, event.key);
  },
  addCaretAbove(editor) {
    addCursorsVertically(editor, -1);
  },
  addCaretBelow(editor) {
    addCursorsVertically(editor, 1);
  },
  caretsAtLineEnds: addCursorsToLineEnds,
  formatDocument(editor) {
    if (formatDocument(editor)) {
      toast("Formatted document");
      return;
    }
    toast("Document already clean");
  },
  suggest(editor) {
    editor.completion.trigger(true);
  },
  toggleComment(editor) {
    toggleLineComments(editor.textarea);
  },
  bracketStart(editor) {
    jumpToMatchingBracket(editor.textarea, "left");
    refreshAll(editor);
  },
  bracketEnd(editor) {
    jumpToMatchingBracket(editor.textarea, "right");
    refreshAll(editor);
  },
  deleteLines(editor) {
    deleteSelectedLines(editor.textarea);
  },
  copyLinesDown(editor) {
    copySelectedLines(editor.textarea, "down");
  },
  copyLinesUp(editor) {
    copySelectedLines(editor.textarea, "up");
  },
  moveLinesUp(editor) {
    moveSelectedLines(editor.textarea, -1);
  },
  moveLinesDown(editor) {
    moveSelectedLines(editor.textarea, 1);
  },
};

/**
 * Run a command of the keymap.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - command (string): A command name from shortcuts/editorKeymap.js.
 *         - event (KeyboardEvent): The keydown that asked for it.
 * Raises:
 *     Error: The keymap names a command this file lacks, a mistake to see at once.
 */
export function runEditorCommand(editor, command, event) {
  if (!(command in COMMANDS)) {
    throw new Error(`The editor keymap names an unknown command "${command}".`);
  }
  COMMANDS[command](editor, event);
}
