"""
Parse code that is still being typed.
"""

import ast
import builtins
import keyword
import re

# Lines replaced by "pass" before half-typed code counts as unparseable: the caret line, then
# the lines the SyntaxErrors point at (an empty block, an unclosed bracket).
MAX_PARSE_REPAIRS = 3
IDENTIFIER_RE = re.compile(r"[^\W\d]\w*")
INDENT_RE = re.compile(r"[ \t]*")


def parseSafeAst(
    code: str,
    lineNumber: int,
) -> ast.Module | None:
    """
    Parse code into an AST, repairing the lines a half-typed program breaks.
    Replaces the caret line, then each line a SyntaxError points at, with "pass" at the same
    indentation, so "if inde" inside a loop does not hide every name in the file.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based caret line.
    Returns:
        ast.Module | None: The parsed module, or None when MAX_PARSE_REPAIRS patches are not enough.
    """

    try:
        return ast.parse(code)
    except SyntaxError:
        pass

    lines = code.split("\n")
    patchedLineNumbers: set[int] = set()
    nextLineNumber = lineNumber
    for _ in range(MAX_PARSE_REPAIRS):
        if nextLineNumber in patchedLineNumbers or not 1 <= nextLineNumber <= len(lines):
            return None
        lineIndex = nextLineNumber - 1
        indent = INDENT_RE.match(lines[lineIndex]).group(0)
        lines[lineIndex] = f"{indent}pass"
        patchedLineNumbers.add(nextLineNumber)
        try:
            return ast.parse("\n".join(lines))
        except SyntaxError as error:
            if error.lineno is None:
                return None
            nextLineNumber = error.lineno

    return None


def collectWordNames(code: str) -> list[str]:
    """
    List the identifier-like words of code that cannot be parsed even after repair, so the
    file's own names are still offered. Words in strings and comments count too: it is a
    fallback, not analysis.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
    Returns:
        list[str]: Words in first-seen order, without keywords and builtins.
    """

    words: dict[str, None] = {}
    for eachWord in IDENTIFIER_RE.findall(code):
        if keyword.iskeyword(eachWord) or hasattr(builtins, eachWord):
            continue
        words.setdefault(eachWord, None)

    return list(words)
