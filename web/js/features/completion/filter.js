// Narrow an open suggestion list as the word grows, with the same match rules as
// web/py/analysis/ranking.py, so the list does not jump when the next answer arrives.

// Where a name splits into words: "_" and a lower-to-upper change, as in grand_total, maxValue.
const WORD_PART_RE = /_+|(?<=[a-z0-9])(?=[A-Z])/;

/**
 * Grade how a name matches the typed word; lower is better.
 *
 * Parameters:
 *     Mandatory:
 *         - name (string): A candidate, e.g. "grand_total".
 *         - query (string): The word typed so far.
 * Returns:
 *     number: 0 starts with it, 1 starts with it ignoring case, 2 a word part starts with it
 *         ("tot" in grand_total), 3 its letters appear in order from the first ("pnt" in
 *         print); -1 for no match.
 */
export function readMatchRank(name, query) {
  if (name.startsWith(query)) {
    return 0;
  }
  const lowerName = name.toLowerCase();
  const lowerQuery = query.toLowerCase();
  if (lowerName.startsWith(lowerQuery)) {
    return 1;
  }
  for (const eachPart of name.split(WORD_PART_RE)) {
    if (eachPart.toLowerCase().startsWith(lowerQuery)) {
      return 2;
    }
  }
  if (lowerName[0] === lowerQuery[0] && isSubsequence(lowerQuery, lowerName)) {
    return 3;
  }
  return -1;
}

/**
 * Keep the suggestions that match the typed word, best match first; equal matches keep the
 * order the analysis gave them (nearest scope first, then alphabetical).
 *
 * Parameters:
 *     Mandatory:
 *         - items (Array<object>): Suggestions { name, kind, detail }, in the analysis's order.
 *         - query (string): The word typed so far.
 * Returns:
 *     Array<object>: The matching items, without the typed word itself (it would insert nothing).
 */
export function filterSuggestions(items, query) {
  const ranked = [];
  for (const eachItem of items) {
    if (eachItem.name === query) {
      continue;
    }
    const rank = readMatchRank(eachItem.name, query);
    if (rank >= 0) {
      ranked.push({ rank, item: eachItem });
    }
  }
  // Array sort is stable, so equal ranks keep their order.
  ranked.sort((first, second) => first.rank - second.rank);

  const matching = [];
  for (const eachEntry of ranked) {
    matching.push(eachEntry.item);
  }
  return matching;
}

/**
 * Whether every letter appears in text, in order.
 *
 * Parameters:
 *     Mandatory:
 *         - letters (string): e.g. "pnt".
 *         - text (string): e.g. "print".
 * Returns:
 *     boolean: true when text holds the letters in that order.
 */
function isSubsequence(letters, text) {
  let position = 0;
  for (const eachLetter of letters) {
    position = text.indexOf(eachLetter, position) + 1;
    if (position === 0) {
      return false;
    }
  }
  return true;
}
