"""
Filter and order completion candidates against the word being typed.
The editor narrows an open list with the same match rules (web/js/features/completion/filter.js).
"""

import re

# Where a name splits into words: "_" and a lower-to-upper change, as in grand_total, maxValue.
WORD_PART_RE = re.compile(r"_+|(?<=[a-z0-9])(?=[A-Z])")


def rankItems(
    items: list[dict],
    query: str,

    limit: int = 60,
) -> list[dict]:
    """
    Keep the candidates that match the typed word, best first, one per name.
    Order: how well the name matches, then where it comes from (local, file, keyword, builtin),
    then alphabetical.

    Parameters:
        Mandatory:
            - items (list[dict]): Candidates {name, kind, detail, tier}.
            - query (str): The word typed so far, "" for everything.
        Optional:
            - limit (int): Most candidates returned.
        Default:
            - limit: 60
    Returns:
        list[dict]: {name, kind, detail}, without the typed word itself (it would insert nothing).
    """

    ranked = []
    for eachItem in items:
        name = eachItem["name"]
        if name == query:
            continue
        matchRank = readMatchRank(name, query)
        if matchRank is None:
            continue
        ranked.append(((matchRank, eachItem["tier"], name.lower(), name), eachItem))
    ranked.sort(key = lambda entry: entry[0])

    results = []
    seenNames: set[str] = set()
    for _, eachItem in ranked:
        if eachItem["name"] in seenNames:
            continue
        seenNames.add(eachItem["name"])
        results.append({"name": eachItem["name"], "kind": eachItem["kind"], "detail": eachItem["detail"]})
        if len(results) == limit:
            break

    return results


def readMatchRank(
    name: str,
    query: str,
) -> int | None:
    """
    Grade how a name matches the typed word; lower is better.

    Parameters:
        Mandatory:
            - name (str): A candidate, e.g. "grand_total".
            - query (str): The word typed so far.
    Returns:
        int | None: 0 starts with it, 1 starts with it ignoring case, 2 a word part starts with
            it ("tot" in grand_total), 3 its letters appear in order from the first ("pnt" in
            print); None for no match.
    """

    if name.startswith(query):
        return 0

    lowerName = name.lower()
    lowerQuery = query.lower()
    if lowerName.startswith(lowerQuery):
        return 1
    for eachPart in WORD_PART_RE.split(name):
        if eachPart.lower().startswith(lowerQuery):
            return 2
    if lowerName[0] == lowerQuery[0] and isSubsequence(lowerQuery, lowerName):
        return 3

    return None


def isSubsequence(
    letters: str,
    text: str,
) -> bool:
    """
    Whether every letter appears in text, in order.

    Parameters:
        Mandatory:
            - letters (str): e.g. "pnt".
            - text (str): e.g. "print".
    Returns:
        bool: True when text holds the letters in that order.
    """

    position = 0
    for eachLetter in letters:
        position = text.find(eachLetter, position) + 1
        if position == 0:
            return False

    return True
