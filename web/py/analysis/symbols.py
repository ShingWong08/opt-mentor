"""
Build one file's symbol tables.
"""

import ast

from .classAttributes import collectClassAttributes
from .definitions import collectDefinitions
from .scopes import collectScopes
from .symbolModel import Symbols
from .variables import collectVariableTypes


def collectSymbols(tree: ast.Module | None) -> Symbols:
    """
    Collect a file's imports, functions, classes, variable types and scopes.

    Parameters:
        Mandatory:
            - tree (ast.Module | None): The parsed file, None when it could not be parsed.
    Returns:
        Symbols: Empty tables when tree is None.
    """

    symbols = Symbols()
    if tree is None:
        return symbols

    # In this order: types need the classes, and attributes need the variable types.
    collectDefinitions(tree, symbols)
    collectVariableTypes(tree, symbols)
    collectClassAttributes(tree, symbols)
    collectScopes(tree, symbols)

    return symbols
