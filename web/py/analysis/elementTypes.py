"""
Guess the type of the items an iterable holds, for loop variables: "for ch in 'abc'".
"""

import ast

from .symbolModel import Symbols
from .typeInference import SPLIT_METHODS, inferType

# Calls whose result holds the same items as their argument: sorted(words), list(words).
ITEM_KEEPING_CALLS = frozenset({"sorted", "list", "reversed", "set", "tuple"})


def inferElementType(
    node: ast.AST,
    symbols: Symbols,
) -> str:
    """
    Guess the type of the items a for loop takes out of an iterable.

    Parameters:
        Mandatory:
            - node (ast.AST): The iterable, e.g. "abc", range(3), [1, 2], words or text.split().
            - symbols (Symbols): The file's symbols so far.
    Returns:
        str: The items' type name, or "".
    """

    if isinstance(node, (ast.List, ast.Tuple, ast.Set)) and node.elts:
        return inferType(node.elts[0], symbols)
    if isinstance(node, ast.Name) and node.id in symbols.elementTypes:
        return symbols.elementTypes[node.id]
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        if node.func.id == "range":
            return "int"
        if node.func.id in ITEM_KEEPING_CALLS and node.args:
            return inferElementType(node.args[0], symbols)
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in SPLIT_METHODS:
        return "str"
    # Going through a str gives one-character strs.
    if inferType(node, symbols) == "str":
        return "str"

    return ""
