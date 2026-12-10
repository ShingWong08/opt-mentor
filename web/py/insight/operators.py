"""
Python's operators applied to plain data, with a size check before anything that can
grow without bound ("ab" * 10**9, 10 ** 10**9, 1 << 10**9).
"""

import ast
import operator
import re

from .safeValues import UNKNOWN, isDeepSafe
from .sizeGuards import MAX_BUILT_ITEMS, MAX_SIZE_ARGUMENT, isPowerSmall

BINARY_OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.LShift: operator.lshift,
    ast.RShift: operator.rshift,
    ast.BitOr: operator.or_,
    ast.BitAnd: operator.and_,
    ast.BitXor: operator.xor,
}
UNARY_OPERATORS = {
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
    ast.Not: operator.not_,
    ast.Invert: operator.invert,
}
# Errors an operator raises on bad operands; the line will raise them itself when it runs.
OPERAND_ERRORS = (TypeError, ValueError, ZeroDivisionError, OverflowError, IndexError, KeyError)
# A printf width this wide ("%5000d" % 1) would build a huge string.
WIDE_FORMAT_RE = re.compile(r"%[-+ #0]*\d{4,}")
SEQUENCE_TYPES = (str, bytes, list, tuple)


def isIn(left: object, right: object) -> bool:
    """
    The in operator as a function.

    Parameters:
        Mandatory:
            - left (object): The item.
            - right (object): The container.
    Returns:
        bool: left in right.
    """

    return left in right


def isNotIn(left: object, right: object) -> bool:
    """
    The not in operator as a function.

    Parameters:
        Mandatory:
            - left (object): The item.
            - right (object): The container.
    Returns:
        bool: left not in right.
    """

    return left not in right


COMPARE_OPERATORS = {
    ast.Eq: operator.eq,
    ast.NotEq: operator.ne,
    ast.Lt: operator.lt,
    ast.LtE: operator.le,
    ast.Gt: operator.gt,
    ast.GtE: operator.ge,
    ast.Is: operator.is_,
    ast.IsNot: operator.is_not,
    ast.In: isIn,
    ast.NotIn: isNotIn,
}


def applyBinary(opNode: ast.operator, left: object, right: object) -> object:
    """
    left <op> right, when both sides are plain data and the result stays small.

    Parameters:
        Mandatory:
            - opNode (ast.operator): e.g. ast.Add().
            - left (object): Left operand.
            - right (object): Right operand.
    Returns:
        object: The result, or UNKNOWN.
    """

    function = BINARY_OPERATORS.get(type(opNode))
    if function is None or not isDeepSafe(left) or not isDeepSafe(right):
        return UNKNOWN
    if not isBinarySmall(opNode, left, right):
        return UNKNOWN

    try:
        return function(left, right)
    except OPERAND_ERRORS:
        return UNKNOWN


def isBinarySmall(opNode: ast.operator, left: object, right: object) -> bool:
    """
    Whether an operator's result stays under MAX_BUILT_ITEMS items or MAX_SIZE_ARGUMENT bits.

    Parameters:
        Mandatory:
            - opNode (ast.operator): The operator.
            - left (object): Left operand.
            - right (object): Right operand.
    Returns:
        bool: True when it is cheap to compute.
    """

    match opNode:
        case ast.Mult():
            for eachSide, eachOther in ((left, right), (right, left)):
                if isinstance(eachSide, SEQUENCE_TYPES) and type(eachOther) is int:
                    return len(eachSide) * eachOther <= MAX_BUILT_ITEMS
        case ast.Pow():
            return isPowerSmall(left, right)
        case ast.LShift():
            return type(right) is not int or right <= MAX_SIZE_ARGUMENT
        case ast.Mod():
            return type(left) is not str or not WIDE_FORMAT_RE.search(left)
    return True


def applyUnary(opNode: ast.unaryop, operand: object) -> object:
    """
    <op> operand for plain data.

    Parameters:
        Mandatory:
            - opNode (ast.unaryop): e.g. ast.Not().
            - operand (object): The value.
    Returns:
        object: The result, or UNKNOWN.
    """

    function = UNARY_OPERATORS.get(type(opNode))
    if function is None or not isDeepSafe(operand):
        return UNKNOWN

    try:
        return function(operand)
    except OPERAND_ERRORS:
        return UNKNOWN


def applyCompare(opNode: ast.cmpop, left: object, right: object) -> object:
    """
    One comparison of a chain such as a < b < c.

    Parameters:
        Mandatory:
            - opNode (ast.cmpop): e.g. ast.Lt().
            - left (object): Left value.
            - right (object): Right value.
    Returns:
        object: True or False, or UNKNOWN.
    """

    function = COMPARE_OPERATORS[type(opNode)]
    # "is" compares identity and never runs code, so it works on any object.
    isIdentity = isinstance(opNode, (ast.Is, ast.IsNot))
    if not isIdentity and (not isDeepSafe(left) or not isDeepSafe(right)):
        return UNKNOWN

    try:
        return function(left, right)
    except OPERAND_ERRORS:
        return UNKNOWN
