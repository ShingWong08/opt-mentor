"""
Code completion: the names that fit at the caret, best first.
"""

import builtins
import keyword

from .caretText import readOwnerChain, readTrailingWord
from .codeContext import readCaretContext
from .importCompletion import completeImportLine
from .members import listMemberItems
from .parse import collectWordNames, parseSafeAst
from .ranking import rankItems
from .resolve import resolveChain
from .stdlibAccess import describeObjectKind
from .symbols import collectSymbols
from .visibleNames import listVisibleNames

# Where a name comes from decides its place among equally good matches.
TIER_KEYWORD = 2
TIER_BUILTIN = 3
# "_" is a soft keyword too, but nobody needs it suggested.
SOFT_KEYWORDS = ("match", "case", "type")


def completeCode(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> list[dict]:
    """
    Suggest what can be typed at the caret.
    Nothing in comments and strings; module names on import lines; attributes after a dot;
    otherwise the names this line can see, keywords and builtins.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based caret line.
            - columnOffset (int): 0-based caret column.
    Returns:
        list[dict]: Candidates {name, kind, detail}, best first.
    Example:
        "nums = []\\nnums.ap", 2, 7 -> [{"name": "append", "kind": "function", "detail": "list.append"}]
    """

    lines = code.split("\n")
    lineText = ""
    if 1 <= lineNumber <= len(lines):
        lineText = lines[lineNumber - 1][:max(0, columnOffset)]
    context = readCaretContext(code, lineNumber, columnOffset)
    if context.isInComment or context.isInString:
        return []

    query = readTrailingWord(lineText)
    importItems = completeImportLine(lineText)
    if importItems is not None:
        return rankItems(importItems, query)

    tree = parseSafeAst(code, lineNumber)
    symbols = collectSymbols(tree)
    beforeWord = lineText[:len(lineText) - len(query)].rstrip()
    if beforeWord.endswith("."):
        owner = readOwnerChain(beforeWord[:-1].rstrip())
        if owner is None:
            return []
        target = resolveChain(owner, symbols, lineNumber)
        if target is None:
            return []
        return rankItems(listMemberItems(target, symbols), query)

    items = []
    if tree is None:
        for eachWord in collectWordNames(code):
            items.append({"name": eachWord, "kind": "variable", "detail": "in file", "tier": 1})
    else:
        for eachName, (eachKind, eachTier) in listVisibleNames(symbols, lineNumber).items():
            detail = "in file"
            if eachTier == 0:
                detail = "local"
            items.append({"name": eachName, "kind": eachKind, "detail": detail, "tier": eachTier})
    items.extend(listKeywordItems())
    items.extend(listBuiltinItems())

    return rankItems(items, query)


def listKeywordItems() -> list[dict]:
    """
    List Python's keywords as candidates.

    Returns:
        list[dict]: Candidates {name, kind, detail, tier}.
    """

    items = []
    for eachKeyword in keyword.kwlist + list(SOFT_KEYWORDS):
        items.append({"name": eachKeyword, "kind": "keyword", "detail": "keyword", "tier": TIER_KEYWORD})

    return items


def listBuiltinItems() -> list[dict]:
    """
    List the public builtins (print, len, ValueError ...) as candidates.

    Returns:
        list[dict]: Candidates {name, kind, detail, tier}.
    """

    items = []
    for eachName in dir(builtins):
        if eachName.startswith("_"):
            continue
        kind = describeObjectKind(getattr(builtins, eachName))
        items.append({"name": eachName, "kind": kind, "detail": "builtin", "tier": TIER_BUILTIN})

    return items
