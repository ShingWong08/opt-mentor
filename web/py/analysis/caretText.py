"""
Read names out of the caret's line: the word being typed, the word under the caret, and the
dotted name an attribute belongs to.
"""

import re

TRAILING_WORD_RE = re.compile(r"\w*$")
# A dotted name such as self.name ending where the text ends. Not after ".", ")" or "]": then
# it is the tail of a longer expression, like foo().bar, whose type is unknown.
OWNER_CHAIN_RE = re.compile(r"(?<![\w.)\]])[^\W\d]\w*(?:\s*\.\s*[^\W\d]\w*)*$")
QUOTE_CHARS = ("'", '"')


def readTrailingWord(text: str) -> str:
    """
    Read the identifier characters at the end of text: the word being typed.

    Parameters:
        Mandatory:
            - text (str): The caret line up to the caret.
    Returns:
        str: The word, or "" after a space, a dot or a bracket.
    Example:
        "print(le" -> "le"
    """

    return TRAILING_WORD_RE.search(text).group(0)


def readOwnerChain(textBeforeDot: str) -> list[str] | None:
    """
    Read what an attribute is taken from: the dotted name before its dot.
    A string literal stands for its type, so "abc".upper reads as str.upper.

    Parameters:
        Mandatory:
            - textBeforeDot (str): The line up to the dot, without the dot or trailing spaces.
    Returns:
        list[str] | None: The owner's parts, e.g. ["self", "name"], or None when it is an
            expression such as foo() whose type is unknown.
    """

    if textBeforeDot.endswith(QUOTE_CHARS):
        return ["str"]

    match = OWNER_CHAIN_RE.search(textBeforeDot)
    if match is None:
        return None

    parts = []
    for eachPart in match.group(0).split("."):
        parts.append(eachPart.strip())

    return parts


def findWordAtCaret(
    lineText: str,
    columnOffset: int,
) -> tuple[str, int]:
    """
    Find the identifier the caret is in or touches, as Ctrl+Q looks it up.

    Parameters:
        Mandatory:
            - lineText (str): The whole caret line.
            - columnOffset (int): 0-based caret column.
    Returns:
        tuple[str, int]: (word, start column), or ("", columnOffset) when the caret touches no
            identifier (a number is not one).
    Example:
        ("print(len(x))", 8) -> ("len", 6)
    """

    start = min(max(0, columnOffset), len(lineText))
    end = start
    while start > 0 and isWordChar(lineText[start - 1]):
        start -= 1
    while end < len(lineText) and isWordChar(lineText[end]):
        end += 1

    word = lineText[start:end]
    if not word.isidentifier():
        return "", columnOffset

    return word, start


def isWordChar(char: str) -> bool:
    """
    Whether a character can continue a Python identifier (letters, digits, "_", 中文).

    Parameters:
        Mandatory:
            - char (str): One character.
    Returns:
        bool: True for identifier characters.
    """

    return f"a{char}".isidentifier()


def readNameParts(
    lineText: str,
    word: str,
    wordStart: int,
) -> list[str] | None:
    """
    Join a word with the dotted name it is an attribute of.

    Parameters:
        Mandatory:
            - lineText (str): The whole caret line.
            - word (str): From findWordAtCaret.
            - wordStart (int): Column the word starts at.
    Returns:
        list[str] | None: e.g. ["math", "sqrt"] for "math.sqrt", ["len"] for a plain name, or
            None when the owner is an expression whose type is unknown.
    """

    before = lineText[:wordStart].rstrip()
    if not before.endswith("."):
        return [word]

    owner = readOwnerChain(before[:-1].rstrip())
    if owner is None:
        return None

    return owner + [word]
