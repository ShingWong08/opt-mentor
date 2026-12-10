// Key combos written as text ("Mod+Shift+F", "Ctrl+Q", "Shift+Alt+ArrowUp") and matched
// against keydown events.
//
// "Mod" is Ctrl, or Cmd on a Mac (either key works, as everywhere else in the app).
// "Ctrl" is the Control key alone: on a Mac, Cmd+Q quits the browser before a page sees it,
// so Quick Documentation stays on Control+Q there, as in PyCharm.

const MODIFIERS = new Set(["Mod", "Ctrl", "Shift", "Alt"]);
// Punctuation keys also matched by their place on the keyboard, for layouts that put the
// character elsewhere.
const CODE_BY_KEY = {
  "/": "Slash",
  "[": "BracketLeft",
  "]": "BracketRight",
  "`": "Backquote",
};
const LATIN_LETTER_RE = /^[a-z]$/;

/**
 * Read a combo written as text.
 *
 * Parameters:
 *     Mandatory:
 *         - text (string): Modifiers then a key, joined by "+", e.g. "Mod+Shift+F", "F3".
 * Returns:
 *     object: { text, mod, ctrl, shift, alt, key }.
 * Raises:
 *     Error: A modifier the table does not know, so a typo fails at load, not silently.
 */
export function parseCombo(text) {
  const parts = text.split("+");
  const combo = { text, mod: false, ctrl: false, shift: false, alt: false, key: parts.pop() };
  for (const eachPart of parts) {
    if (!MODIFIERS.has(eachPart)) {
      throw new Error(`Unknown modifier "${eachPart}" in the key combo "${text}".`);
    }
    combo[eachPart.toLowerCase()] = true;
  }
  return combo;
}

/**
 * Whether a keydown is exactly this combo: the same key, and no modifier more or less.
 *
 * Parameters:
 *     Mandatory:
 *         - event (KeyboardEvent): The keydown.
 *         - combo (object): From parseCombo.
 * Returns:
 *     boolean: true on a match.
 */
export function matchesCombo(event, combo) {
  if (combo.ctrl) {
    if (!event.ctrlKey || event.metaKey) {
      return false;
    }
  } else if ((event.ctrlKey || event.metaKey) !== combo.mod) {
    return false;
  }
  if (event.shiftKey !== combo.shift || event.altKey !== combo.alt) {
    return false;
  }
  return matchesKey(event, combo.key);
}

/**
 * Whether the pressed key is the combo's key. A letter follows what is printed on the key
 * (Ctrl+Z on an AZERTY keyboard is the key marked Z); on a layout without Latin letters, or
 * with Alt turning the letter into a symbol on a Mac, it goes by the key's place instead.
 *
 * Parameters:
 *     Mandatory:
 *         - event (KeyboardEvent): The keydown.
 *         - key (string): The combo's key: a letter, "Space", a punctuation mark, or a
 *           KeyboardEvent.key name such as "ArrowUp", "Enter", "F3".
 * Returns:
 *     boolean: true when it is that key.
 */
function matchesKey(event, key) {
  if (key === "Space") {
    return event.key === " " || event.code === "Space";
  }
  const lowerKey = key.toLowerCase();
  if (LATIN_LETTER_RE.test(lowerKey)) {
    const pressed = event.key.toLowerCase();
    if (pressed === lowerKey) {
      return true;
    }
    return !LATIN_LETTER_RE.test(pressed) && event.code === `Key${key.toUpperCase()}`;
  }
  if (key in CODE_BY_KEY) {
    return event.key === key || event.code === CODE_BY_KEY[key];
  }
  return event.key === key;
}
