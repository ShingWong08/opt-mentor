// The find and replace boxes: one-row textareas that grow with a multi-line search.

import { h } from "../../dom.js";

// The boxes grow one row per line of a multi-line search, up to this many.
const FIND_MAX_ROWS = 4;

/**
 * Create a find or replace box: a textarea, so a search can hold line breaks (Shift+Enter).
 *
 * Parameters:
 *     Mandatory:
 *         - placeholder (string): Hint shown while empty.
 *         - label (string): Accessible name.
 * Returns:
 *     HTMLTextAreaElement: The box; it fits its rows to its text as you type.
 */
export function createFindField(placeholder, label) {
  const field = h("textarea", {
    class: "find-field",
    rows: 1,
    wrap: "off",
    spellcheck: "false",
    autocapitalize: "off",
    autocomplete: "off",
    placeholder,
    "aria-label": label,
  });
  field.addEventListener("input", () => fitRows(field));
  return field;
}

/**
 * Give a find or replace box one row per line of its text, up to FIND_MAX_ROWS.
 *
 * Parameters:
 *     Mandatory:
 *         - field (HTMLTextAreaElement): The box to resize.
 */
export function fitRows(field) {
  field.rows = Math.min(field.value.split("\n").length, FIND_MAX_ROWS);
}
