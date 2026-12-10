// Carets as data: { anchor, head, goalCol }. anchor and head are text offsets, head being the
// end a selection grows from; goalCol is the visual column Up and Down aim for across shorter
// lines, null after other moves. Nothing here touches the page.

/**
 * Start of a caret's selection: the smaller of its anchor and head.
 *
 * Parameters:
 *     Mandatory:
 *         - cursor (object): { anchor, head }.
 * Returns:
 *     number: Text offset.
 */
export function getCursorStart(cursor) {
  return Math.min(cursor.anchor, cursor.head);
}

/**
 * End of a caret's selection: the larger of its anchor and head.
 *
 * Parameters:
 *     Mandatory:
 *         - cursor (object): { anchor, head }.
 * Returns:
 *     number: Text offset.
 */
export function getCursorEnd(cursor) {
  return Math.max(cursor.anchor, cursor.head);
}

/**
 * Carets in text order, as a new list; the one given keeps its order (the primary first).
 *
 * Parameters:
 *     Mandatory:
 *         - cursorList (Array<object>): Carets.
 * Returns:
 *     Array<object>: The same caret objects, sorted by where their selections start.
 */
export function sortCursors(cursorList) {
  return cursorList.toSorted((first, second) => getCursorStart(first) - getCursorStart(second));
}

/**
 * Copy a caret list for the undo history, so later moves do not change the saved one.
 *
 * Parameters:
 *     Mandatory:
 *         - cursorList (Array<object> | null): Carets, or null for the textarea's own.
 * Returns:
 *     Array<object> | null: An independent copy.
 */
export function copyCursors(cursorList) {
  if (!cursorList) {
    return null;
  }
  const copied = [];
  for (const eachCursor of cursorList) {
    copied.push({ anchor: eachCursor.anchor, head: eachCursor.head, goalCol: eachCursor.goalCol });
  }
  return copied;
}

/**
 * Whether two caret lists put the carets in the same places.
 *
 * Parameters:
 *     Mandatory:
 *         - first (Array<object> | null): A caret list.
 *         - second (Array<object> | null): Another caret list.
 * Returns:
 *     boolean: true when both are null or hold equal carets in the same order.
 */
export function isSameCursorList(first, second) {
  if (!first || !second) {
    return first === second;
  }
  if (first.length !== second.length) {
    return false;
  }
  for (const [index, eachCursor] of first.entries()) {
    if (eachCursor.anchor !== second[index].anchor || eachCursor.head !== second[index].head) {
      return false;
    }
  }
  return true;
}

/**
 * Merge carets that overlap, or touch where one has no selection, as VS Code does.
 *
 * Parameters:
 *     Mandatory:
 *         - cursorList (Array<object>): Carets, the primary first; they are changed in place.
 * Returns:
 *     Array<object>: The carets left, the primary (or the caret it merged into) first.
 */
export function mergeCursors(cursorList) {
  const primary = cursorList[0];
  const merged = [];
  let nextPrimary = primary;

  for (const eachCursor of sortCursors(cursorList)) {
    const previous = merged.at(-1);
    if (!previous || !shouldMergeCursors(previous, eachCursor)) {
      merged.push(eachCursor);
      continue;
    }
    const start = Math.min(getCursorStart(previous), getCursorStart(eachCursor));
    const end = Math.max(getCursorEnd(previous), getCursorEnd(eachCursor));
    // Two carets on the same spot keep their goal column; a merged selection starts afresh.
    if (start !== getCursorStart(previous) || end !== getCursorEnd(previous)) {
      previous.goalCol = null;
    }
    if (previous.head < previous.anchor) {
      previous.anchor = end;
      previous.head = start;
    } else {
      previous.anchor = start;
      previous.head = end;
    }
    if (eachCursor === primary) {
      nextPrimary = previous;
    }
  }

  const ordered = [nextPrimary];
  for (const eachCursor of merged) {
    if (eachCursor !== nextPrimary) {
      ordered.push(eachCursor);
    }
  }
  return ordered;
}

/**
 * Whether the next caret in text order runs into the previous one.
 *
 * Parameters:
 *     Mandatory:
 *         - previous (object): The earlier caret.
 *         - next (object): The caret after it.
 * Returns:
 *     boolean: true when they should become one.
 */
function shouldMergeCursors(previous, next) {
  if (previous.anchor === previous.head || next.anchor === next.head) {
    return getCursorStart(next) <= getCursorEnd(previous);
  }
  return getCursorStart(next) < getCursorEnd(previous);
}
