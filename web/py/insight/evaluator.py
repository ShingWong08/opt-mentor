"""
Works out the values inside a line before the line runs: Python's own evaluation order,
short-circuits included, on plain data only. It stops for good at the first call that could
change anything (a user function, print(), list.append()), because whatever comes after that
call could see different values when the line really runs.
"""

import ast

from .callVisitors import CallVisitors
from .dataVisitors import DataVisitors
from .operators import applyBinary, applyCompare, applyUnary
from .safeValues import UNKNOWN, isShallowSafe

# Nodes that can run code this evaluator does not model, such as a call inside a comprehension.
STOPPING_NODES = (
    ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp,
    ast.Await, ast.Yield, ast.YieldFrom,
)


class LineEvaluator(CallVisitors, DataVisitors):
    """
    Evaluates the expressions of one line in a paused frame and keeps every value it gets.
    Each visitX method takes one node and returns its value or UNKNOWN.
    """

    def __init__(self, frame: object) -> None:
        """
        Keep the frame's names; nothing is worked out until visit is called.

        Parameters:
            Mandatory:
                - frame (FrameType): The paused frame whose variables the line reads.
        """

        self.localValues = frame.f_locals
        self.globalValues = frame.f_globals
        self.builtinValues = frame.f_builtins
        self.boundNames: dict[str, object] = {}
        self.values: list[tuple[ast.expr, object]] = []
        self.isStopped = False

    def visit(self, node: ast.expr) -> object:
        """
        The value of an expression, recorded in self.values when known.

        Parameters:
            Mandatory:
                - node (ast.expr): Any expression of the line.
        Returns:
            object: Its value, or UNKNOWN.
        """

        if self.isStopped:
            return UNKNOWN
        if isinstance(node, STOPPING_NODES):
            self.isStopped = True
            return UNKNOWN

        handler = getattr(self, "visit" + type(node).__name__, None)
        if handler is None:
            return UNKNOWN
        value = handler(node)
        if value is not UNKNOWN:
            self.values.append((node, value))
        return value

    def lookUp(self, name: str) -> object:
        """
        A name's value the way Python finds it: walrus bindings made earlier on this line,
        then local, global and built-in names.

        Parameters:
            Mandatory:
                - name (str): e.g. "total".
        Returns:
            object: The value, or UNKNOWN when the name is not defined (the line will raise).
        """

        for eachScope in (self.boundNames, self.localValues, self.globalValues, self.builtinValues):
            if name in eachScope:
                return eachScope[name]
        return UNKNOWN

    def isTruthKnown(self, value: object) -> bool:
        """
        Whether bool(value) can be taken without running user code.

        Parameters:
            Mandatory:
                - value (object): A visited value.
        Returns:
            bool: True for built-in data.
        """

        return value is not UNKNOWN and isShallowSafe(value)

    def visitConstant(self, node: ast.Constant) -> object:
        """
        A literal such as 3 or "abc".

        Parameters:
            Mandatory:
                - node (ast.Constant): The literal.
        Returns:
            object: Its value.
        """

        return node.value

    def visitName(self, node: ast.Name) -> object:
        """
        A variable read, such as total.

        Parameters:
            Mandatory:
                - node (ast.Name): The name.
        Returns:
            object: Its value, or UNKNOWN when it is not defined.
        """

        return self.lookUp(node.id)

    def visitNamedExpr(self, node: ast.NamedExpr) -> object:
        """
        A walrus such as (size := len(word)); later parts of the line see the new name.

        Parameters:
            Mandatory:
                - node (ast.NamedExpr): The walrus.
        Returns:
            object: The value it binds, or UNKNOWN.
        """

        value = self.visit(node.value)
        self.boundNames[node.target.id] = value
        return value

    def visitBinOp(self, node: ast.BinOp) -> object:
        """
        An operation with two sides, such as a + b * 2, left side first.

        Parameters:
            Mandatory:
                - node (ast.BinOp): The operation.
        Returns:
            object: The result, or UNKNOWN.
        """

        left = self.visit(node.left)
        right = self.visit(node.right)
        if left is UNKNOWN or right is UNKNOWN:
            return UNKNOWN
        return applyBinary(node.op, left, right)

    def visitUnaryOp(self, node: ast.UnaryOp) -> object:
        """
        An operation with one side, such as -n or not isDone.

        Parameters:
            Mandatory:
                - node (ast.UnaryOp): The operation.
        Returns:
            object: The result, or UNKNOWN.
        """

        operand = self.visit(node.operand)
        if operand is UNKNOWN:
            return UNKNOWN
        return applyUnary(node.op, operand)

    def visitBoolOp(self, node: ast.BoolOp) -> object:
        """
        A chain of and or of or, stopping where Python stops: and at the first falsy value,
        or at the first truthy one.

        Parameters:
            Mandatory:
                - node (ast.BoolOp): The chain.
        Returns:
            object: The value Python picks, or UNKNOWN when a truth value is not known.
        """

        value = UNKNOWN
        for eachNode in node.values:
            value = self.visit(eachNode)
            if not self.isTruthKnown(value):
                # What Python does next depends on a truth value that is not known here.
                return UNKNOWN
            if isinstance(node.op, ast.And) and not value:
                return value
            if isinstance(node.op, ast.Or) and value:
                return value
        return value

    def visitCompare(self, node: ast.Compare) -> object:
        """
        A comparison, chains included: a < b < c stops at the first link that is False.

        Parameters:
            Mandatory:
                - node (ast.Compare): The comparison.
        Returns:
            object: The result, or UNKNOWN.
        """

        left = self.visit(node.left)
        for eachOp, eachNode in zip(node.ops, node.comparators):
            right = self.visit(eachNode)
            if left is UNKNOWN or right is UNKNOWN:
                return UNKNOWN
            result = applyCompare(eachOp, left, right)
            if result is UNKNOWN or not result:
                return result
            left = right
        return True

    def visitIfExp(self, node: ast.IfExp) -> object:
        """
        A conditional expression in the user's code; only the side Python picks is worked out.

        Parameters:
            Mandatory:
                - node (ast.IfExp): The conditional expression.
        Returns:
            object: The picked side's value, or UNKNOWN.
        """

        test = self.visit(node.test)
        if not self.isTruthKnown(test):
            return UNKNOWN
        if test:
            return self.visit(node.body)
        return self.visit(node.orelse)
