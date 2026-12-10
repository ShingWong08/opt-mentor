"""
Quick documentation (Ctrl+Q): describe the name under the caret, or the call the caret is in.
"""

from .caretText import findWordAtCaret, readNameParts
from .codeContext import readCaretContext
from .describe import describeParts
from .parse import parseSafeAst
from .symbols import collectSymbols


def inspectSymbol(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> dict | None:
    """
    Describe what the caret is on.
    On a name: that name, as this line sees it (self, a local, an import, a builtin...).
    Off a name, or inside a string: the call whose brackets hold the caret, as in print(|).

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based caret line.
            - columnOffset (int): 0-based caret column.
    Returns:
        dict | None: {name, kind, signature, doc}, or None in a comment or for an unknown name.
    Example:
        "print(len(x))", 1, 8 -> {"name": "len", "kind": "function", "signature": "len(obj, /)", ...}
    """

    lines = code.split("\n")
    if not 1 <= lineNumber <= len(lines):
        return None
    lineText = lines[lineNumber - 1]
    context = readCaretContext(code, lineNumber, columnOffset)
    if context.isInComment:
        return None

    symbols = collectSymbols(parseSafeAst(code, lineNumber))
    word, wordStart = findWordAtCaret(lineText, columnOffset)
    if word and not context.isInString:
        parts = readNameParts(lineText, word, wordStart)
        if parts is None:
            return None
        return describeParts(parts, symbols, lineNumber)

    if context.callee:
        return describeParts(context.callee, symbols, lineNumber)

    return None
