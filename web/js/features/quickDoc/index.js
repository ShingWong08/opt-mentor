// Quick Documentation (Ctrl+Q, as in PyCharm): a card at the caret with the name's signature
// and docstring. It answers at once with "Looking up", then with the result or "No
// documentation". Ctrl+Q again, Esc, typing, a caret move or a click elsewhere closes it.

import { removeWithExit } from "../../dom.js";
import { measureCaretAnchor, placeAtAnchor } from "../../ui/caretAnchor.js";
import { createDocCard } from "../../ui/docCard.js";
import { createLatestRequest } from "../../utils/latestRequest.js";
import { readWordAt } from "../../utils/wordAtCaret.js";
import { lookupSymbol } from "./lookup.js";

/**
 * Create the Quick Documentation of an editor.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state; editor.options.onInspect looks names up.
 * Returns:
 *     object: { toggle, close, isOpen, contains, reposition }.
 */
export function createQuickDoc(editor) {
  const { textarea } = editor;
  const latest = createLatestRequest();
  let card = null;
  // Where the card points: the start of the name it describes, or the caret.
  let anchorOffset = 0;

  const close = () => {
    latest.cancel();
    if (card) {
      removeWithExit(card.el);
      card = null;
    }
  };

  const reposition = () => {
    if (card) {
      placeAtAnchor(card.el, measureCaretAnchor(editor, anchorOffset));
    }
  };

  const open = async () => {
    const word = readWordAt(textarea.value, textarea.selectionStart);
    anchorOffset = word.start;
    const openedCard = createDocCard(close);
    card = openedCard;
    document.body.append(openedCard.el);
    openedCard.showLoading(word.name);
    reposition();

    const result = await lookupSymbol(editor, latest);
    if (result.isStale || card !== openedCard) {
      return;
    }
    if (result.symbol) {
      openedCard.showSymbol(result.symbol);
    } else {
      openedCard.showNotFound(word.name);
    }
    // The answer changes the card's height, which decides whether it fits below the line.
    reposition();
  };

  return {
    // Ctrl+Q: open the card for the name at the caret, or close the open one.
    toggle() {
      if (card) {
        close();
        return;
      }
      if (editor.options.onInspect) {
        open();
      }
    },
    close,
    isOpen() {
      return card !== null;
    },
    // Whether a click landed inside the card, which keeps it open.
    contains(target) {
      return card !== null && card.el.contains(target);
    },
    reposition,
  };
}
