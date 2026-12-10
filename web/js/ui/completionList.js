// The suggestion list: kind mark, name and where it comes from, with one item selected.
// Keeps the .ac-popup / .ac-item class names and the name as each item's first span, which
// the event log reads.

import { h } from "../dom.js";
import { placeAtAnchor } from "./caretAnchor.js";

// One mark per kind of name, as editors label suggestions; the kind itself is the tooltip.
const KIND_MARKS = {
  function: "ƒ",
  class: "C",
  module: "M",
  variable: "v",
  param: "p",
  property: "•",
  keyword: "k",
};
// Items PageUp / PageDown move by: about one popup's height.
const PAGE_STEP = 6;

let nextListId = 1;

/**
 * Create the suggestion list. It is not in the page until the caller adds list.el.
 *
 * Parameters:
 *     Mandatory:
 *         - onPick (Function): (item) => void, when an item is clicked.
 * Returns:
 *     object: { el, render, move, movePage, placeAt, getSelected, getSelectedId }.
 */
export function createCompletionList(onPick) {
  const listId = `ac-list-${nextListId}`;
  nextListId += 1;
  const el = h("div", { class: "ac-popup", role: "listbox", id: listId, "aria-label": "Suggestions" });
  let items = [];
  let selectedIndex = 0;

  const select = (index) => {
    const options = el.children;
    if (options.length === 0) {
      return;
    }
    options[selectedIndex].setAttribute("aria-selected", "false");
    selectedIndex = index;
    options[selectedIndex].setAttribute("aria-selected", "true");
    options[selectedIndex].scrollIntoView({ block: "nearest" });
  };

  return {
    el,
    // Show these items, the first selected. The list is refilled in place while it is open,
    // so its opening animation plays once, not on every key.
    render(nextItems) {
      items = nextItems;
      selectedIndex = 0;
      const frag = document.createDocumentFragment();
      for (const [index, eachItem] of items.entries()) {
        frag.append(createItem(eachItem, `${listId}-${index}`, index === 0, () => onPick(eachItem)));
      }
      el.replaceChildren(frag);
      el.scrollTop = 0;
    },
    // Move the selection by delta, wrapping at either end.
    move(delta) {
      if (items.length > 0) {
        select((selectedIndex + delta + items.length) % items.length);
      }
    },
    // Move a page, stopping at either end.
    movePage(direction) {
      if (items.length > 0) {
        select(Math.min(items.length - 1, Math.max(0, selectedIndex + direction * PAGE_STEP)));
      }
    },
    // Put the list by the typed word, from measureCaretAnchor, with the names lined up under
    // it as VS Code does: the kind marks sit to its left.
    placeAt(anchor) {
      let left = anchor.left;
      const firstName = el.querySelector(".ac-name");
      if (firstName) {
        left -= firstName.offsetLeft;
      }
      placeAtAnchor(el, { left, top: anchor.top, bottom: anchor.bottom });
    },
    getSelected() {
      return items[selectedIndex];
    },
    getSelectedId() {
      return `${listId}-${selectedIndex}`;
    },
  };
}

/**
 * One suggestion: its name first (the event log reads it there), then where it comes from;
 * app.css draws the kind mark before both.
 *
 * Parameters:
 *     Mandatory:
 *         - item (object): { name, kind, detail }.
 *         - id (string): The option's element id, for aria-activedescendant.
 *         - isSelected (boolean): The item starts selected.
 *         - onPick (Function): Called when it is clicked.
 * Returns:
 *     HTMLElement: The option button.
 */
function createItem(item, id, isSelected, onPick) {
  let mark = KIND_MARKS[item.kind];
  if (!mark) {
    mark = (item.kind || "?").charAt(0);
  }
  let detail = null;
  if (item.detail && item.detail !== item.name) {
    detail = h("span", { class: "ac-detail" }, item.detail);
  }
  return h("button", {
    type: "button",
    class: "ac-item",
    role: "option",
    id,
    tabindex: "-1",
    "data-kind": item.kind,
    "aria-selected": String(isSelected),
    onpointerdown: (event) => {
      // Keep focus in the code: the pick must land where the caret is.
      event.preventDefault();
      onPick();
    },
  },
  h("span", { class: "ac-name" }, item.name),
  detail,
  h("span", { class: "ac-kind", title: item.kind, "aria-hidden": "true" }, mark));
}
