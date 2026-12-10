"""
Replay the brackets and f-strings still open at the caret, and find the call the caret is in.
"""

import keyword
import tokenize

# Marks an open f-string (or t-string) on the bracket stack: what is typed there is text.
TEXT_MARK = "text"
# f-strings (3.12) and t-strings (3.14) open and close with tokens of their own.
TEXT_START_TOKENS = frozenset({"FSTRING_START", "TSTRING_START"})
TEXT_END_TOKENS = frozenset({"FSTRING_END", "TSTRING_END"})
CLOSING_BRACKETS = frozenset({")", "]", "}"})


def buildBracketStack(tokens: list[tokenize.TokenInfo]) -> list[tuple[str, list[str]]]:
    """
    Replay the brackets and f-strings left open by the tokens.

    Parameters:
        Mandatory:
            - tokens (list[tokenize.TokenInfo]): Tokens before the caret, layout left out.
    Returns:
        list[tuple[str, list[str]]]: Open items, innermost last: (bracket or TEXT_MARK, callee),
            where callee is the dotted name before a "(" that calls something, else [].
    """

    stack: list[tuple[str, list[str]]] = []
    for index, eachToken in enumerate(tokens):
        tokenName = tokenize.tok_name[eachToken.type]
        if tokenName in TEXT_START_TOKENS:
            stack.append((TEXT_MARK, []))
        elif tokenName in TEXT_END_TOKENS or eachToken.string in CLOSING_BRACKETS:
            if stack:
                stack.pop()
        elif eachToken.string == "(":
            stack.append(("(", readCalleeBefore(tokens, index)))
        elif eachToken.string in ("[", "{"):
            stack.append((eachToken.string, []))

    return stack


def readCalleeBefore(
    tokens: list[tokenize.TokenInfo],
    bracketIndex: int,
) -> list[str]:
    """
    Read the dotted name right before an opening "(", e.g. ["math", "sqrt"].

    Parameters:
        Mandatory:
            - tokens (list[tokenize.TokenInfo]): Tokens before the caret.
            - bracketIndex (int): Index of the "(" token.
    Returns:
        list[str]: The callee's parts, or [] for a grouping bracket such as "if (a".
    """

    parts: list[str] = []
    index = bracketIndex - 1
    while index >= 0 and tokens[index].type == tokenize.NAME:
        if keyword.iskeyword(tokens[index].string):
            break
        parts.insert(0, tokens[index].string)
        if index < 1 or tokens[index - 1].string != ".":
            break
        index -= 2

    return parts


def findInnermostCallee(stack: list[tuple[str, list[str]]]) -> list[str]:
    """
    Pick the call nearest the caret among the open brackets; a string the caret is in
    belongs to that call too, as in print("hel|lo").

    Parameters:
        Mandatory:
            - stack (list[tuple[str, list[str]]]): From buildBracketStack.
    Returns:
        list[str]: The innermost call's dotted name, or [] when the caret is in no call.
    """

    for _, eachCallee in reversed(stack):
        if eachCallee:
            return eachCallee

    return []
