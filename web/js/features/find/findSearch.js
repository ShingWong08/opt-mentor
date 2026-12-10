// Finding and replacing in the editor text. Matches are counted on the text each time the
// editor redraws, and the editor's selection marks the current match, so the count and the
// highlights never go stale while the code changes.

import { toast } from "../../dom.js";
import { refreshAll } from "../../editor/render.js";
import { revealOffset } from "../../editor/scrolling.js";
import { replaceTextRange } from "../../utils/textareaEdits.js";

/**
 * Create the search over the editor text for the find bar's boxes.
 *
 * Parameters:
 *     Mandatory:
 *         - editor (object): The editor state.
 *         - findInput (HTMLTextAreaElement): The find box.
 *         - replaceInput (HTMLTextAreaElement): The replace box.
 *         - countLabel (HTMLElement): Where "3 of 7" goes.
 * Returns:
 *     object: { refresh, findNext, findPrev, selectFirstMatchFrom, replaceOne, replaceAll }.
 */
export function createFindSearch(editor, findInput, replaceInput, countLabel) {
  const { textarea } = editor;
  let cachedText = null;
  let cachedQuery = "";
  let cachedStarts = [];

  // Offsets of every match, in order and not overlapping; counted again only when the text
  // or the query changed since the last call.
  const getMatchStarts = () => {
    const text = textarea.value;
    const query = findInput.value;
    if (text === cachedText && query === cachedQuery) {
      return cachedStarts;
    }
    cachedText = text;
    cachedQuery = query;
    cachedStarts = [];
    let position = text.indexOf(query);
    while (query && position !== -1) {
      cachedStarts.push(position);
      position = text.indexOf(query, position + query.length);
    }
    return cachedStarts;
  };

  const selectMatch = (start) => {
    textarea.setSelectionRange(start, start + findInput.value.length);
    revealOffset(editor, start);
    refreshAll(editor);
  };

  const search = {
    /**
     * Count the matches, update the count label, and say which one the selection is on.
     *
     * Returns:
     *     object: { starts, length, activeIndex }; activeIndex is -1 when none is selected.
     */
    refresh() {
      const starts = getMatchStarts();
      const length = findInput.value.length;
      let activeIndex = -1;
      if (length > 0 && textarea.selectionEnd - textarea.selectionStart === length) {
        activeIndex = starts.indexOf(textarea.selectionStart);
      }
      let label = "";
      if (length > 0 && starts.length === 0) {
        label = "No results";
      } else if (activeIndex >= 0) {
        label = `${activeIndex + 1} of ${starts.length}`;
      } else if (starts.length === 1) {
        label = "1 result";
      } else if (starts.length > 1) {
        label = `${starts.length} results`;
      }
      countLabel.textContent = label;
      return { starts, length, activeIndex };
    },
    // Select the first match at or after offset, wrapping to the top of the file.
    selectFirstMatchFrom(offset) {
      const starts = getMatchStarts();
      let target = starts.find((eachStart) => eachStart >= offset);
      if (target === undefined) {
        target = starts[0];
      }
      if (target === undefined) {
        refreshAll(editor);
        return;
      }
      selectMatch(target);
    },
    findNext() {
      search.selectFirstMatchFrom(textarea.selectionEnd);
    },
    // Select the match before the selection, wrapping to the end of the file.
    findPrev() {
      const starts = getMatchStarts();
      let target = starts.findLast((eachStart) => eachStart < textarea.selectionStart);
      if (target === undefined) {
        target = starts.at(-1);
      }
      if (target === undefined) {
        refreshAll(editor);
        return;
      }
      selectMatch(target);
    },
    // Replace the selected match, then select the next one.
    replaceOne() {
      const query = findInput.value;
      if (!query) {
        return;
      }
      const { selectionStart, selectionEnd } = textarea;
      if (textarea.value.slice(selectionStart, selectionEnd) === query) {
        replaceTextRange(textarea, selectionStart, selectionEnd, replaceInput.value);
      }
      search.findNext();
    },
    // Replace every match as one undo step.
    replaceAll() {
      const total = getMatchStarts().length;
      if (total === 0) {
        refreshAll(editor);
        return;
      }
      const caret = textarea.selectionStart;
      replaceTextRange(textarea, 0, textarea.value.length, textarea.value.split(findInput.value).join(replaceInput.value));
      const nextCaret = Math.min(caret, textarea.value.length);
      textarea.setSelectionRange(nextCaret, nextCaret);
      refreshAll(editor);
      let message = `Replaced ${total} matches`;
      if (total === 1) {
        message = "Replaced 1 match";
      }
      toast(message);
    },
  };

  return search;
}
