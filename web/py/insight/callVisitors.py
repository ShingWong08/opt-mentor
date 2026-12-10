"""
LineEvaluator's calls, attributes and f-strings: the parts of a line that call functions.
"""

import ast
import re

from .pureCalls import MATH_CONSTANTS, callPure, findPureFunction, findPureMethod, isMathModule
from .safeValues import UNKNOWN, isDeepSafe

# f-string conversions: !s, !r, !a.
CONVERSIONS = {115: str, 114: repr, 97: ascii}
# A format width this wide ({x:>99999}) would build a huge string.
WIDE_SPEC_RE = re.compile(r"\d{5,}")


class CallVisitors:
    """
    Mixed into LineEvaluator; each visitX method takes one node and returns its value or UNKNOWN.
    """

    def visitCall(self, node: ast.Call) -> object:
        """
        A call, worked out only when it is one of the allowed pure functions; any other call
        stops the working of the rest of the line.

        Parameters:
            Mandatory:
                - node (ast.Call): The call.
        Returns:
            object: The result, or UNKNOWN.
        """

        function, receiver = self.findCallee(node.func)
        args = []
        for eachNode in node.args:
            args.append(self.visit(eachNode))
        keywords = {}
        for eachKeyword in node.keywords:
            keywords[eachKeyword.arg] = self.visit(eachKeyword.value)

        if function is None:
            # It may print, read input or change a value the rest of the line uses.
            self.isStopped = True
            return UNKNOWN
        return callPure(function, args, keywords, receiver)

    def findCallee(self, funcNode: ast.expr) -> tuple[object | None, object]:
        """
        The function a call will run, when it is one of the allowed pure ones.

        Parameters:
            Mandatory:
                - funcNode (ast.expr): The call's func, e.g. len or word.isdigit.
        Returns:
            tuple[object | None, object]: (function or None, the value before the dot or None).
        """

        if isinstance(funcNode, ast.Name):
            return findPureFunction(self.lookUp(funcNode.id)), None
        if not isinstance(funcNode, ast.Attribute):
            return None, None

        receiver = self.visit(funcNode.value)
        if isMathModule(receiver):
            return findPureFunction(getattr(receiver, funcNode.attr, None)), None
        return findPureMethod(receiver, funcNode.attr), receiver

    def visitAttribute(self, node: ast.Attribute) -> object:
        """
        An attribute read; of these, only math's constants such as math.pi are worked out.

        Parameters:
            Mandatory:
                - node (ast.Attribute): The attribute.
        Returns:
            object: The constant, or UNKNOWN.
        """

        receiver = self.visit(node.value)
        if isMathModule(receiver) and node.attr in MATH_CONSTANTS:
            return getattr(receiver, node.attr)
        return UNKNOWN

    def visitJoinedStr(self, node: ast.JoinedStr) -> object:
        """
        An f-string such as f"Total: {total:.2f}".

        Parameters:
            Mandatory:
                - node (ast.JoinedStr): The f-string.
        Returns:
            object: The text, or UNKNOWN when one of its {...} can't be worked out.
        """

        pieces = []
        for eachNode in node.values:
            if isinstance(eachNode, ast.Constant):
                pieces.append(eachNode.value)
                continue
            piece = self.formatPiece(eachNode)
            if piece is UNKNOWN:
                return UNKNOWN
            pieces.append(piece)
        return "".join(pieces)

    def formatPiece(self, node: ast.FormattedValue) -> object:
        """
        One {...} of an f-string as text.

        Parameters:
            Mandatory:
                - node (ast.FormattedValue): e.g. {total:.2f}.
        Returns:
            object: The text, or UNKNOWN.
        """

        value = self.visit(node.value)
        spec = ""
        if node.format_spec is not None:
            spec = self.visit(node.format_spec)
        if value is UNKNOWN or spec is UNKNOWN or not isDeepSafe(value):
            return UNKNOWN
        if WIDE_SPEC_RE.search(spec):
            return UNKNOWN

        converter = CONVERSIONS.get(node.conversion)
        if converter is not None:
            value = converter(value)
        try:
            return format(value, spec)
        except (TypeError, ValueError):
            return UNKNOWN
