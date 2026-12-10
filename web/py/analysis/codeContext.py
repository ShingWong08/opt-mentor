"""
Where the caret stands in the code: in a comment, in a string, or inside a call's brackets.
Read with tokenize, which knows Python's strings (f-strings included) better than any regex.
"""

import io
import tokenize
from dataclasses import dataclass, field

from .bracketStack import TEXT_MARK, buildBracketStack, findInnermostCallee

# Tokens that only lay out lines; they say nothing about the caret.
LAYOUT_TOKENS = frozenset({
    tokenize.NL,
    tokenize.NEWLINE,
    tokenize.INDENT,
    tokenize.DEDENT,
    tokenize.ENDMARKER,
})


@dataclass(slots=True)
class CaretContext:
    """Where the caret is: in a comment, in a string, and inside which call."""

    isInComment: bool = False
    isInString: bool = False
    # Dotted name of the innermost call whose brackets hold the caret, e.g. ["math", "sqrt"].
    callee: list[str] = field(default_factory = list)


def readCaretContext(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> CaretContext:
    """
    Tokenize the code before the caret and say what the caret is inside.
    A string left open at the caret stops tokenize with an error: the tokens before it
    still tell whether the caret is in an f-string's {expression} or in its text.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based caret line.
            - columnOffset (int): 0-based caret column.
    Returns:
        CaretContext: Comment and string flags, and the enclosing call's dotted name.
    """

    lines = code.split("\n")
    lineNumber = min(max(1, lineNumber), len(lines))
    prefix = "\n".join(lines[:lineNumber - 1] + [lines[lineNumber - 1][:columnOffset]])
    tokens: list[tokenize.TokenInfo] = []
    errorMessage = ""
    try:
        for eachToken in tokenize.generate_tokens(io.StringIO(prefix).readline):
            if eachToken.type not in LAYOUT_TOKENS:
                tokens.append(eachToken)
    except (tokenize.TokenError, SyntaxError) as error:
        # The message alone: str() of an IndentationError adds its file name, "<string>".
        errorMessage = str(error.args[0])

    stack = buildBracketStack(tokens)
    context = CaretContext(callee = findInnermostCallee(stack))
    caretPosition = (lineNumber, columnOffset)
    if tokens and tokens[-1].type == tokenize.COMMENT:
        context.isInComment = True
    elif stack and stack[-1][0] == TEXT_MARK:
        context.isInString = True
    elif "string" in errorMessage and (not tokens or tokens[-1].end != caretPosition):
        # Something left open after the last token, up to the caret: a string.
        context.isInString = True

    return context
