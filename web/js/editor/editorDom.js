// The editor's elements: gutter, highlighted code under a transparent textarea, the layers
// for carets and find matches, and the status bar.

import { h } from "../dom.js";
import { readTabSize } from "../utils/textLayout.js";

/**
 * Build the editor's elements.
 *
 * Parameters:
 *     Mandatory:
 *         - value (string): Initial code.
 *         - readOnly (boolean): The code cannot be changed.
 *         - label (string): Accessible name of the textarea.
 *         - onFindButton (Function): (mode) => void, for the status bar's Find and Replace.
 * Returns:
 *     object: { editorBox, textarea, gutter, lineMarks, pre, boxLayer, findLayer, statusBar,
 *         cursorText, matchBadge, spacesLabel }.
 */
export function buildEditorDom(value, readOnly, label, onFindButton) {
  const gutter = h("div", { class: "gutter", "aria-hidden": "true" });
  const lineMarks = h("div", { class: "line-marks", "aria-hidden": "true" });
  const pre = h("pre", { class: "hl", "aria-hidden": "true" });
  const textarea = h("textarea", {
    spellcheck: "false",
    autocapitalize: "off",
    autocomplete: "off",
    autocorrect: "off",
    wrap: "off",
    "aria-label": label,
    // Suggestions show as a list tied to the caret (aria-activedescendant while open).
    "aria-autocomplete": "list",
    readonly: readOnly,
  });
  textarea.value = value;

  const boxLayer = h("div", { class: "cursor-layer", "aria-hidden": "true" });
  const findLayer = h("div", { class: "find-layer", "aria-hidden": "true" });
  const body = h("div", { class: "body" }, lineMarks, findLayer, boxLayer, pre, textarea);
  const editorBox = h("div", { class: "code-editor" }, gutter, body);
  editorBox.classList.toggle("readonly", readOnly);

  const cursorText = h("span", {}, "Ln 1, Col 1");
  const matchBadge = h("span", { class: "bracket-badge", hidden: true });
  const spacesLabel = h("span", {}, `Spaces: ${readTabSize()}`);
  let replaceButton = null;
  if (!readOnly) {
    replaceButton = h("button", {
      type: "button",
      class: "btn-link",
      title: "Replace (Ctrl+H)",
      onclick: () => onFindButton("replace"),
    }, "Replace");
  }
  const statusBar = h("div", { class: "editor-status" },
    h("div", { class: "editor-status-left" }, cursorText, matchBadge),
    h("div", { class: "editor-status-right" },
      h("button", { type: "button", class: "btn-link", title: "Find (Ctrl+F)", onclick: () => onFindButton("find") }, "Find"),
      replaceButton,
      spacesLabel));

  return { editorBox, textarea, gutter, lineMarks, pre, boxLayer, findLayer, statusBar, cursorText, matchBadge, spacesLabel };
}
