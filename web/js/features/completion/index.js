// Completion: suggestions open as you type a name (or after "."), Tab inserts the selected
// one at every caret, Esc closes them, Enter always starts a new line.

import { removeWithExit } from "../../dom.js";
import { measureCaretAnchor } from "../../ui/caretAnchor.js";
import { createCompletionList } from "../../ui/completionList.js";
import { createLatestRequest } from "../../utils/latestRequest.js";
import { readWordAt } from "../../utils/wordAtCaret.js";
import { acceptCompletion } from "./accept.js";
import { filterSuggestions } from "./filter.js";
import { readListKey } from "./listKeys.js";
import { requestSuggestions } from "./request.js";

// Pause after the last key before asking for suggestions. An open list is re-filtered on every
// key, so this only decides how soon new names appear; a lookup takes a few ms.
const AUTOCOMPLETE_DELAY_MS = 50;
// Shortest name that opens suggestions by itself; Ctrl+Space and "." open them at any length.
const MIN_AUTOCOMPLETE_PREFIX = 2;
// Edits that type or delete inside a name; any other edit (paste, format, undo) closes the list.
const TYPING_INPUTS = new Set(["insertText", "deleteContentBackward", "deleteContentForward"]);

/**
 * Create the completion of an editor.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state; editor.options.onComplete looks names up.
 * Returns:
 *     object: { trigger, onTextInput, handleKey, reposition, close, contains }.
 */
export function createCompletion(editor) {
  const { textarea } = editor;
  const latest = createLatestRequest();
  let timer = 0;
  let list = null;
  // The last answer, narrowed again on every key, and the name start it was asked for.
  let suggestions = [];
  let wordStart = -1;

  const close = () => {
    clearTimeout(timer);
    latest.cancel();
    suggestions = [];
    textarea.removeAttribute("aria-activedescendant");
    if (list) {
      removeWithExit(list.el);
      list = null;
    }
  };

  const accept = (item) => {
    if (item) {
      acceptCompletion(editor, item.name);
    }
    // Also cancels the lookup the insertion just scheduled, so the list does not reopen.
    close();
  };

  const show = (items, word) => {
    const matching = filterSuggestions(items, word.prefix);
    if (matching.length === 0) {
      close();
      return;
    }
    suggestions = items;
    wordStart = word.start;
    if (!list) {
      list = createCompletionList(accept);
      document.body.append(list.el);
      textarea.setAttribute("aria-controls", list.el.id);
    }
    list.render(matching);
    completion.reposition();
    textarea.setAttribute("aria-activedescendant", list.getSelectedId());
  };

  const completion = {
    // Look suggestions up now. Unless forced (Ctrl+Space) or already open, only after "." or
    // inside a name of MIN_AUTOCOMPLETE_PREFIX characters.
    async trigger(isForced) {
      if (!editor.options.onComplete || editor.readOnly) {
        return;
      }
      const word = readWordAt(textarea.value, textarea.selectionStart);
      const wantsSuggestions = word.isAfterDot || word.prefix.length >= MIN_AUTOCOMPLETE_PREFIX;
      if (!isForced && !wantsSuggestions) {
        close();
        return;
      }
      const items = await requestSuggestions(editor, latest);
      if (items !== null) {
        show(items, word);
      }
    },
    // After an edit: narrow the open list at once, and ask again once typing pauses.
    onTextInput(event) {
      clearTimeout(timer);
      if (!TYPING_INPUTS.has(event.inputType) || event.isComposing) {
        close();
        return;
      }
      if (list) {
        const word = readWordAt(textarea.value, textarea.selectionStart);
        // The caret left the name, or Backspace took the whole name away.
        if (word.start !== wordStart || (word.prefix === "" && !word.isAfterDot)) {
          close();
        } else {
          show(suggestions, word);
        }
      }
      const isOpen = list !== null;
      timer = setTimeout(() => completion.trigger(isOpen), AUTOCOMPLETE_DELAY_MS);
    },
    // A key while the list is open (listKeys.js); returns true when the key was used up.
    handleKey(event) {
      if (!list) {
        return false;
      }
      const listKey = readListKey(event);
      if (listKey.action === "move") {
        list.move(listKey.amount);
      } else if (listKey.action === "page") {
        list.movePage(listKey.amount);
      } else if (listKey.action === "accept") {
        accept(list.getSelected());
        return true;
      } else {
        if (listKey.action !== "") {
          close();
        }
        return listKey.action === "close";
      }
      textarea.setAttribute("aria-activedescendant", list.getSelectedId());
      return true;
    },
    // Follow the typed word after a scroll or a resize.
    reposition() {
      if (list) {
        list.placeAt(measureCaretAnchor(editor, wordStart));
      }
    },
    close,
    // Whether a click landed inside the list, which keeps it open.
    contains(target) {
      return list !== null && list.el.contains(target);
    },
  };

  return completion;
}
