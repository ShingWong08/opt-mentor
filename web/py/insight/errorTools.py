"""
Shared pieces of the error explainers: what was running, its values, and spelling suggestions.
"""

import ast
import difflib
import types

from .evaluator import LineEvaluator
from .safeValues import UNKNOWN, isShallowSafe, shortRepr
from .sourceMap import SourceMap

# Enough to point at the likely typo without turning the card into a list.
MAX_SUGGESTIONS = 3
# difflib's usual threshold for "looks like a misspelling".
CLOSE_MATCH_CUTOFF = 0.6


class ErrorContext:
    """
    What an explainer needs to know about one error.
    """

    def __init__(
        self,
        sourceMap: SourceMap,
        frame: types.FrameType,
        node: ast.expr | None,
        excValue: BaseException,
    ) -> None:
        """
        Parameters:
            Mandatory:
                - sourceMap (SourceMap): The traced script.
                - frame (FrameType): The frame that raised.
                - node (ast.expr | None): The failing expression, when it was found.
                - excValue (BaseException): The exception.
        """

        self.sourceMap = sourceMap
        self.frame = frame
        self.node = node
        self.excValue = excValue
        self.message = str(excValue)

    def valueOf(self, node: ast.expr | None) -> object:
        """
        The value of an expression of the failing line, taken without running user code.

        Parameters:
            Mandatory:
                - node (ast.expr | None): Any expression of the line.
        Returns:
            object: Its value, or UNKNOWN.
        """

        if node is None:
            return UNKNOWN
        return LineEvaluator(self.frame).visit(node)

    def sourceOf(self, node: ast.expr | None) -> str:
        """
        An expression as the student wrote it.

        Parameters:
            Mandatory:
                - node (ast.expr | None): Any expression.
        Returns:
            str: Its source text, or "that value" when there is none.
        """

        if node is None:
            return "that value"
        return self.sourceMap.sourceOf(node) or "that value"


def describeValue(value: object) -> str:
    """
    A value in words, e.g. "a str ('abc')".

    Parameters:
        Mandatory:
            - value (object): Any value.
    Returns:
        str: The type with the value when it is short plain data.
    """

    typeName = type(value).__name__
    article = "a"
    if typeName[0] in "aeiouAEIOU":
        article = "an"
    if value is None:
        return "None"

    text = None
    if isShallowSafe(value):
        text = shortRepr(value)
    if text is None:
        return f"{article} {typeName}"
    return f"{article} {typeName} ({text})"


def closestNames(name: str, candidates: object) -> list[str]:
    """
    Names that look like a misspelling of another.

    Parameters:
        Mandatory:
            - name (str): The name that was not found.
            - candidates (iterable): Names that do exist; non-strings are ignored.
    Returns:
        list[str]: Up to MAX_SUGGESTIONS close matches, best first.
    """

    texts = []
    for eachCandidate in candidates:
        if isinstance(eachCandidate, str):
            texts.append(eachCandidate)
    return difflib.get_close_matches(name, texts, n = MAX_SUGGESTIONS, cutoff = CLOSE_MATCH_CUTOFF)


def sizeOf(value: object) -> int | None:
    """
    len() of built-in data, without calling user code.

    Parameters:
        Mandatory:
            - value (object): Any value.
    Returns:
        int | None: Its length, or None for anything else.
    """

    if value is UNKNOWN or not isShallowSafe(value):
        return None
    try:
        return len(value)
    except TypeError:
        return None
