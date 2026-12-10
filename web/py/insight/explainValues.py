"""
Explainers for errors caused by the values involved: ZeroDivisionError, TypeError, ValueError,
RecursionError. Each returns {"why": ..., "hint": ...}.
"""

import ast
import re

from .errorTools import ErrorContext, describeValue
from .safeValues import UNKNOWN

OPERATOR_SYMBOLS = {
    ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.Div: "/", ast.FloorDiv: "//",
    ast.Mod: "%", ast.Pow: "**", ast.MatMult: "@", ast.LShift: "<<", ast.RShift: ">>",
    ast.BitOr: "|", ast.BitXor: "^", ast.BitAnd: "&",
    ast.Lt: "<", ast.LtE: "<=", ast.Gt: ">", ast.GtE: ">=",
}
INT_LITERAL_RE = re.compile(r"invalid literal for int\(\) with base \d+: (.*)")
FLOAT_LITERAL_RE = re.compile(r"could not convert string to float: (.*)")
UNPACK_RE = re.compile(r"(too many|not enough) values to unpack \(expected (\d+)(?:, got (\d+))?\)")


def explainZeroDivisionError(context: ErrorContext) -> dict:
    """
    Point at the divisor.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    node = context.node
    if not isinstance(node, ast.BinOp):
        return {"why": "Something was divided by 0.", "hint": "Check the divisor isn't 0 first."}

    divisorText = context.sourceOf(node.right)
    divisor = context.valueOf(node.right)
    why = f"`{divisorText}` is 0, and dividing by 0 is impossible."
    if divisor is UNKNOWN:
        why = f"`{divisorText}` turned out to be 0, and dividing by 0 is impossible."
    return {
        "why": why,
        "hint": f"Check `if {divisorText} != 0:` before dividing, or fix what makes it 0.",
    }


def explainTypeError(context: ErrorContext) -> dict:
    """
    Name the types that cannot be combined, called, looped over or looked inside.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    node = context.node
    if isinstance(node, ast.BinOp):
        return explainOperands(context, node.left, node.right, type(node.op))
    if isinstance(node, ast.Compare):
        return explainOperands(context, node.left, node.comparators[0], type(node.ops[0]))

    message = context.message
    if "not subscriptable" in message and isinstance(node, ast.Subscript):
        return {
            "why": f"`{context.sourceOf(node.value)}` is {describeValue(context.valueOf(node.value))}"
                   " and can't be indexed with [ ].",
            "hint": "Only lists, strings, tuples and dictionaries can be indexed.",
        }
    if "is not callable" in message and isinstance(node, ast.Call):
        return {
            "why": f"`{context.sourceOf(node.func)}` is "
                   f"{describeValue(context.valueOf(node.func))}, not a function, so it can't be called.",
            "hint": "Did a variable reuse the name of a function (like `sum = 0`)?",
        }
    if "not iterable" in message:
        return {
            "why": "A loop or `in` needs a list, string, range or similar, but got something else.",
            "hint": "To repeat n times, loop over `range(n)` instead of n.",
        }
    if "positional argument" in message:
        return {
            "why": "The call passes a different number of arguments than the function defines.",
            "hint": "Compare the call with the `def` line, then fix the missing or extra argument.",
        }
    return {"why": message, "hint": "Check the types of the values on this line."}


def explainOperands(context: ErrorContext, leftNode: ast.expr, rightNode: ast.expr, operatorType: type) -> dict:
    """
    Explain two values that an operator cannot combine.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
            - leftNode (ast.expr): The left operand.
            - rightNode (ast.expr): The right operand.
            - operatorType (type): The ast operator class, e.g. ast.Add.
    Returns:
        dict: {"why", "hint"}.
    """

    symbol = OPERATOR_SYMBOLS.get(operatorType, "this operator")
    left = context.valueOf(leftNode)
    right = context.valueOf(rightNode)
    leftText = context.sourceOf(leftNode)
    rightText = context.sourceOf(rightNode)
    if left is UNKNOWN or right is UNKNOWN:
        return {"why": context.message, "hint": "Make both sides the same type."}

    why = (
        f"`{leftText}` is {describeValue(left)} but `{rightText}` is {describeValue(right)}. "
        f"Python can't use `{symbol}` between them."
    )
    hint = "Make both sides the same type."
    if operatorType is ast.Add and isinstance(left, str) and isinstance(right, (int, float)):
        hint = f"To join text, use `str({rightText})`. To add numbers, use `int({leftText})`."
    if operatorType is ast.Add and isinstance(right, str) and isinstance(left, (int, float)):
        hint = f"To join text, use `str({leftText})`. To add numbers, use `int({rightText})`."
    if left is None or right is None:
        hint = "One side is None: a function without `return` gives None."
    return {"why": why, "hint": hint}


def explainValueError(context: ErrorContext) -> dict:
    """
    Explain a value of the right type that cannot be used, such as int("abc").

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    message = context.message
    found = INT_LITERAL_RE.match(message)
    if found:
        return {
            "why": f"{found.group(1)} isn't a whole number, so `int()` can't convert it.",
            "hint": "Check with `.isdigit()` first, or catch it with `try` / `except ValueError`.",
        }
    found = FLOAT_LITERAL_RE.match(message)
    if found:
        return {
            "why": f"{found.group(1)} isn't a number, so `float()` can't convert it.",
            "hint": "Check the text first, or catch it with `try` / `except ValueError`.",
        }
    found = UNPACK_RE.match(message)
    if found:
        got = found.group(3) or "more"
        return {
            "why": f"The left side has {found.group(2)} names, but the right side gives {got} values.",
            "hint": "Make the number of names match the number of values.",
        }
    return {"why": message, "hint": "The value has the right type but is not acceptable here."}


def explainRecursionError(context: ErrorContext) -> dict:
    """
    Explain a function that never stops calling itself.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    return {
        "why": f"`{context.frame.f_code.co_name}` keeps calling itself and never stops.",
        "hint": "Add a base case that returns without calling itself, and make each call smaller.",
    }
