// Ctrl+[ and Ctrl+]: jump to the matching bracket, or to the edge of the enclosing pair.

import { findMatchingBracket } from "../../lexer.js";

/**
 * Jump to the bracket matching the one at the caret; away from a bracket, to the start
 * (direction "left") or end ("right") of the innermost pair around the caret.
 *
 * Parameters:
 *     Mandatory:
 *         - textarea (HTMLTextAreaElement): Editor textarea element.
 *         - direction (string): "left" or "right".
 */
export function jumpToMatchingBracket(textarea, direction) {
  const value = textarea.value;
  const caret = textarea.selectionStart;
  const matched = findMatchingBracket(value, caret);
  if (matched !== null) {
    let target = matched.openIndex;
    if (caret === matched.openIndex || caret === matched.openIndex + 1) {
      target = matched.closeIndex;
    }
    textarea.setSelectionRange(target, target);
    return;
  }

  let balance = 0;
  for (let probe = caret - 1; probe >= 0; probe -= 1) {
    const char = value[probe];
    if (char === ")" || char === "]" || char === "}") {
      balance += 1;
      continue;
    }
    if (char !== "(" && char !== "[" && char !== "{") {
      continue;
    }
    if (balance === 0) {
      const pair = findMatchingBracket(value, probe);
      if (pair !== null) {
        let target = pair.closeIndex;
        if (direction === "left") {
          target = pair.openIndex;
        }
        textarea.setSelectionRange(target, target);
        return;
      }
    }
    balance -= 1;
  }
}
