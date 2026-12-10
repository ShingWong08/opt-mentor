// The keyboard shortcuts sheet (More › Keyboard shortcuts, or Customize › Keyboard).

import { h, modal } from "../dom.js";
import { getPreferences } from "../preferences.js";

// The sheet: [what it does, key combos, separator]. Combos are alternatives ("or") unless the
// separator is "/", which pairs them with the slash-separated parts of the label, as in
// "Previous / next tab". The editor's own bindings are in editorKeymap.js.
const SHORTCUT_SECTIONS = [
  {
    heading: "Live preview",
    rows: [
      ["Refresh the preview", ["Ctrl+R", "Ctrl+Enter"]],
      ["Stop the running program", ["Ctrl+E"]],
      ["Previous / next step", ["Alt+,", "Alt+."], "/"],
      ["First / last step", ["Home", "End"], "/"],
      ["Show print output", ["Ctrl+Shift+Z"]],
    ],
  },
  {
    heading: "Files & tabs",
    rows: [
      ["New tab", ["Ctrl+T", "Ctrl+N"]],
      ["Open file", ["Ctrl+O"]],
      ["Open folder", ["Ctrl+Shift+O"]],
      ["Open recent", ["Ctrl+Shift+M"]],
      ["Save to library", ["Ctrl+S"]],
      ["Rename tab", ["F2"]],
      ["Previous / next tab", ["Ctrl+PgUp", "Ctrl+PgDn"], "/"],
      ["Close all tabs", ["Ctrl+Shift+W"]],
    ],
  },
  {
    heading: "Editing",
    rows: [
      ["Undo / redo", ["Ctrl+Z", "Ctrl+Y"], "/"],
      ["Indent / outdent", ["Tab", "Shift+Tab"], "/"],
      ["Add or remove a caret", ["Alt+click"]],
      ["Column selection (with Shift, it starts at the current caret)", ["Alt+drag", "Shift+Alt+drag", "Middle drag"]],
      ["Column selection with the keyboard", ["Shift+Alt+Arrows"]],
      ["Add a caret above / below", ["Ctrl+Alt+Up", "Ctrl+Alt+Down"], "/"],
      ["Caret at the end of each selected line", ["Shift+Alt+I"]],
      ["Back to one caret", ["Esc"]],
      ["Format document", ["Ctrl+Shift+F"]],
      ["Toggle comment", ["Ctrl+/"]],
      ["Delete line", ["Ctrl+J"]],
      ["Copy line down / up", ["Ctrl+K", "Ctrl+Shift+K"], "/"],
      ["Move line up / down", ["Ctrl+Shift+↑", "Ctrl+Shift+↓"], "/"],
      ["Jump to matching bracket", ["Ctrl+[", "Ctrl+]"]],
    ],
  },
  {
    heading: "Code insight",
    rows: [
      ["Suggest completions", ["Ctrl+Space"]],
      ["Insert the highlighted suggestion, at every caret (Enter starts a new line)", ["Tab"]],
      ["Close the suggestions", ["Esc"]],
      ["Quick documentation of the name at the caret (again to close)", ["Ctrl+Q"]],
      ["Go to definition", ["Ctrl+B", "Ctrl+click"]],
    ],
  },
  {
    heading: "Find",
    rows: [
      ["Find in file", ["Ctrl+F"]],
      ["Replace in file", ["Ctrl+H"]],
      ["Next / previous match", ["F3", "Shift+F3"], "/"],
      ["Line break in the find or replace box", ["Shift+Enter"]],
      ["Replace all (in the replace box)", ["Ctrl+Alt+Enter"]],
      ["Find in open tabs", ["Ctrl+Alt+F"]],
    ],
  },
  {
    heading: "Layout & view",
    rows: [
      ["Preview right / left", ["Alt+→", "Alt+←"], "/"],
      ["Preview below / above", ["Alt+↓", "Alt+↑"], "/"],
      ["Code font larger / smaller", ["Ctrl+=", "Ctrl+-"], "/"],
      ["Interface zoom in / out", ["Ctrl+Shift+=", "Ctrl+Shift+-"], "/"],
      ["Reset zoom", ["Ctrl+0"]],
      ["Color theme", ["Ctrl+`"]],
      ["Customize", ["Ctrl+Shift+Alt+S"]],
    ],
  },
  {
    heading: "Event log (always on)",
    rows: [
      ["Mark a bug, with the current code", ["Ctrl+Alt+B"]],
      ["Download the event log", ["Ctrl+Alt+L"]],
    ],
  },
];

/**
 * Show the keyboard shortcuts sheet, grouped like the Customize drawer.
 */
export function openShortcutsModal() {
  const body = h("div", {});
  if (!getPreferences().customKeymap) {
    body.append(h("p", { class: "shortcut-note" },
      "The custom keymap is off, so the preview, tab and line keys do nothing. Turn it on in Customize › Keyboard."));
  }

  const sectionsEl = h("div", { class: "shortcut-sections" });
  for (const eachSection of SHORTCUT_SECTIONS) {
    const tbody = h("tbody", {});
    for (const [action, combos, separator = "or"] of eachSection.rows) {
      tbody.append(h("tr", {}, h("td", {}, action), h("td", {}, renderKeyCombos(combos, separator))));
    }
    sectionsEl.append(
      h("section", { class: "shortcut-group" },
        h("h3", {}, eachSection.heading),
        h("table", { class: "shortcut-table" }, tbody)),
    );
  }
  body.append(sectionsEl,
    h("p", { class: "shortcut-note" },
      "On a Mac, Ctrl is Cmd, except in Ctrl+Q: Cmd+Q quits the browser, so Quick documentation is Control+Q."),
    h("p", { class: "shortcut-note" },
      "In a normal Chrome tab, Ctrl+T, Ctrl+N and Ctrl+Shift+W stay with the browser; the + button and the More menu do the same jobs."));

  modal({
    title: "Keyboard shortcuts",
    body,
    actions: [{ label: "Close", value: true, primary: true }],
    wide: true,
  });
}

/**
 * Render key combos as keycaps with a separator word between them.
 *
 * Parameters:
 *     Mandatory:
 *         - combos (Array<string>): e.g. ["Ctrl+R", "Ctrl+Enter"].
 *         - separator (string): "or" for alternatives, "/" for paired actions.
 * Returns:
 *     HTMLElement: A .shortcut-keys span.
 */
function renderKeyCombos(combos, separator) {
  const keysEl = h("span", { class: "shortcut-keys" });
  for (const [index, eachCombo] of combos.entries()) {
    if (index > 0) {
      keysEl.append(h("span", { class: "shortcut-or" }, separator));
    }
    keysEl.append(h("kbd", { class: "kbd" }, eachCombo));
  }
  return keysEl;
}
