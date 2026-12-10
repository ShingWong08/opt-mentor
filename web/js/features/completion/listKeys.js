// What a key does while the suggestion list is open.

// How far plain Up / Down and PageUp / PageDown move the selection.
const LIST_STEPS = new Map([["ArrowDown", 1], ["ArrowUp", -1]]);
const LIST_PAGES = new Map([["PageDown", 1], ["PageUp", -1]]);
// Keys that take the caret off the name (with a modifier too), so the list closes and the key
// does its usual job. Enter is one: it always starts a new line, as in PyCharm with Tab to accept.
const LEAVING_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", "Enter"]);

/**
 * Read what a keydown does to the open list.
 *
 * Parameters:
 *     Mandatory:
 *         - event (KeyboardEvent): The keydown.
 * Returns:
 *     object: { action, amount }. action is "move" or "page" (amount: the step), "accept"
 *         (Tab), "close" (Esc, used up), "leave" (close, and the key goes on to the editor),
 *         or "" (the key goes on and the list stays: typing).
 */
export function readListKey(event) {
  const isPlain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  if (isPlain && LIST_STEPS.has(event.key)) {
    return { action: "move", amount: LIST_STEPS.get(event.key) };
  }
  if (isPlain && LIST_PAGES.has(event.key)) {
    return { action: "page", amount: LIST_PAGES.get(event.key) };
  }
  if (isPlain && event.key === "Tab") {
    return { action: "accept", amount: 0 };
  }
  if (event.key === "Escape") {
    return { action: "close", amount: 0 };
  }
  if (LEAVING_KEYS.has(event.key)) {
    return { action: "leave", amount: 0 };
  }
  return { action: "", amount: 0 };
}
