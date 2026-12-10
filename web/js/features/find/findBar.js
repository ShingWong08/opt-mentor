// The inline Find & Replace bar. It never moves focus into the code: typing or Backspace in
// its boxes stays there.

import { h, icon } from "../../dom.js";
import { refreshAll } from "../../editor/render.js";
import { createFindField, fitRows } from "./findField.js";
import { createFindSearch } from "./findSearch.js";

// A longer selection is not copied into the find box when it opens (Ctrl+A, then Ctrl+F).
const FIND_SEED_MAX_LENGTH = 1000;

/**
 * Create the find bar of an editor.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 * Returns:
 *     object: { el, mode, open, close, findNext, findPrev, hasQuery, refresh }; mode is "find",
 *         "replace", or "" while the bar is closed.
 */
export function createFindBar(editor) {
  const { textarea } = editor;
  const findInput = createFindField("Find", "Find text; Shift+Enter adds a line break");
  const replaceInput = createFindField("Replace", "Replace with; Shift+Enter adds a line break");
  const countLabel = h("span", { class: "find-count", "aria-live": "polite" });
  const search = createFindSearch(editor, findInput, replaceInput, countLabel);
  const iconButton = (label, iconName, onclick) => h("button", {
    type: "button", class: "btn btn-sm btn-icon", "aria-label": label, title: label, onclick,
  }, icon(iconName, 15));

  // display: contents, so both rows share one grid and the two boxes line up.
  const replaceRow = h("div", { class: "find-replace-row", hidden: true },
    replaceInput,
    h("div", { class: "find-controls" },
      h("button", { type: "button", class: "btn btn-sm", title: "Replace (Enter)", onclick: search.replaceOne }, "Replace"),
      h("button", { type: "button", class: "btn btn-sm", title: "Replace all (Ctrl+Alt+Enter)", onclick: search.replaceAll }, "All")));
  const bar = h("div", { class: "find-bar", hidden: true },
    findInput,
    h("div", { class: "find-controls" },
      countLabel,
      iconButton("Previous match (Shift+F3)", "up", search.findPrev),
      iconButton("Next match (Enter)", "down", search.findNext),
      iconButton("Close (Escape)", "close", () => close())),
    replaceRow);

  const showMode = (mode, field) => {
    bar.hidden = false;
    replaceRow.hidden = editor.readOnly || mode !== "replace";
    field.focus();
    field.select();
  };

  // Open from the editor, starting the search from the selected text.
  const open = (mode) => {
    const selected = textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    if (selected && selected.length <= FIND_SEED_MAX_LENGTH) {
      findInput.value = selected;
      fitRows(findInput);
    }
    showMode(mode, findInput);
    refreshAll(editor);
  };

  // Close and return to the code, with the last match selected.
  const close = () => {
    bar.hidden = true;
    textarea.focus();
    refreshAll(editor);
  };

  // From the selection's start, so a match still fits as the query grows or shrinks.
  findInput.addEventListener("input", () => search.selectFirstMatchFrom(textarea.selectionStart));

  bar.addEventListener("keydown", (event) => {
    // Enter while an IME is composing picks a character; it is not a search.
    if (event.isComposing) {
      return;
    }
    const isModifier = event.ctrlKey || event.metaKey;
    const isPlainModifier = isModifier && !event.altKey && !event.shiftKey;
    if (event.key === "Escape") {
      close();
    } else if (event.key === "F3" && event.shiftKey) {
      search.findPrev();
    } else if (event.key === "F3") {
      search.findNext();
    } else if (isPlainModifier && event.code === "KeyF") {
      showMode("find", findInput);
    } else if (isPlainModifier && event.code === "KeyH") {
      showMode("replace", replaceInput);
    } else if (event.key !== "Enter" || event.shiftKey) {
      // Shift+Enter is left to the box, which types a line break into the search.
      return;
    } else if (event.target === findInput) {
      search.findNext();
    } else if (event.target === replaceInput && isModifier && event.altKey) {
      search.replaceAll();
    } else if (event.target === replaceInput) {
      search.replaceOne();
    } else {
      return;
    }
    event.preventDefault();
  });

  return {
    el: bar,
    get mode() {
      if (bar.hidden) {
        return "";
      }
      if (replaceRow.hidden) {
        return "find";
      }
      return "replace";
    },
    open,
    close,
    findNext: search.findNext,
    findPrev: search.findPrev,
    hasQuery() {
      return Boolean(findInput.value);
    },
    refresh: search.refresh,
  };
}

