// Every editor shortcut in one table: which combo runs which command, and when it is on.
// The commands themselves are in editor/commands.js.

import { getPreferences } from "../preferences.js";
import { matchesCombo, parseCombo } from "./keyCombo.js";

// When a binding is on:
//   "always": in every editor, read-only included.
//   "editable": only where the code can be changed.
//   "customKeymap": editable, and Customize › Keyboard › Custom keymap is on (PyCharm keys).
const EDITOR_KEYMAP = [
  { combo: "Mod+Z", command: "undo", when: "always" },
  { combo: "Mod+Y", command: "redo", when: "always" },
  { combo: "Mod+Enter", command: "run", when: "always" },
  { combo: "Mod+F", command: "openFind", when: "always" },
  { combo: "Mod+H", command: "openReplace", when: "always" },
  { combo: "F3", command: "findNext", when: "always" },
  { combo: "Shift+F3", command: "findPrevious", when: "always" },
  { combo: "Ctrl+Q", command: "quickDocumentation", when: "always" },
  { combo: "Mod+B", command: "goToDefinition", when: "always" },
  { combo: "Shift+Alt+ArrowUp", command: "columnSelect", when: "always" },
  { combo: "Shift+Alt+ArrowDown", command: "columnSelect", when: "always" },
  { combo: "Shift+Alt+ArrowLeft", command: "columnSelect", when: "always" },
  { combo: "Shift+Alt+ArrowRight", command: "columnSelect", when: "always" },
  { combo: "Mod+Alt+ArrowUp", command: "addCaretAbove", when: "always" },
  { combo: "Mod+Alt+ArrowDown", command: "addCaretBelow", when: "always" },
  { combo: "Shift+Alt+I", command: "caretsAtLineEnds", when: "always" },
  { combo: "Mod+Shift+F", command: "formatDocument", when: "editable" },
  { combo: "Mod+Space", command: "suggest", when: "editable" },
  { combo: "Mod+/", command: "toggleComment", when: "editable" },
  { combo: "Mod+[", command: "bracketStart", when: "customKeymap" },
  { combo: "Mod+]", command: "bracketEnd", when: "customKeymap" },
  { combo: "Mod+J", command: "deleteLines", when: "customKeymap" },
  { combo: "Mod+K", command: "copyLinesDown", when: "customKeymap" },
  { combo: "Mod+Shift+K", command: "copyLinesUp", when: "customKeymap" },
  { combo: "Mod+Shift+ArrowUp", command: "moveLinesUp", when: "customKeymap" },
  { combo: "Mod+Shift+ArrowDown", command: "moveLinesDown", when: "customKeymap" },
];

const BINDINGS = parseBindings(EDITOR_KEYMAP);

/**
 * Parse the table once, and say in the console when two rows share a combo: only the first
 * would ever run.
 *
 * Parameters:
 *     Mandatory:
 *         - keymap (Array<object>): Rows { combo, command, when }.
 * Returns:
 *     Array<object>: The rows with their parsed combo.
 */
function parseBindings(keymap) {
  const bindings = [];
  const seenCombos = new Set();
  for (const eachRow of keymap) {
    if (seenCombos.has(eachRow.combo)) {
      console.warn(`editorKeymap: "${eachRow.combo}" is bound twice; "${eachRow.command}" never runs.`);
    }
    seenCombos.add(eachRow.combo);
    bindings.push({ ...eachRow, parsed: parseCombo(eachRow.combo) });
  }
  return bindings;
}

/**
 * The command a keydown runs in this editor, if any.
 *
 * Parameters:
 *     Mandatory:
 *         - event (KeyboardEvent): The keydown.
 *         - isReadOnly (boolean): The editor cannot be changed.
 * Returns:
 *     string: The command name, or "" when the keys are not bound or the binding is off.
 */
export function findEditorCommand(event, isReadOnly) {
  for (const eachBinding of BINDINGS) {
    if (!matchesCombo(event, eachBinding.parsed)) {
      continue;
    }
    if (eachBinding.when !== "always" && isReadOnly) {
      return "";
    }
    if (eachBinding.when === "customKeymap" && !getPreferences().customKeymap) {
      return "";
    }
    return eachBinding.command;
  }
  return "";
}
