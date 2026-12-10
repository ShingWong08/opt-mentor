"""
Read the type a type annotation names: "str", "Dog", "list[str]", "Counter".
"""

import ast

from .symbolModel import Symbols
from .typeInference import BUILTIN_TYPES, readClassPath


def readAnnotationTypes(
    node: ast.AST,
    symbols: Symbols,
) -> tuple[str, str]:
    """
    Read a type annotation.

    Parameters:
        Mandatory:
            - node (ast.AST): The annotation.
            - symbols (Symbols): The file's symbols so far.
    Returns:
        tuple[str, str]: (type, item type), "" for what it does not say.
    Example:
        list[str] -> ("list", "str"); Dog -> ("Dog", "")
    """

    if isinstance(node, ast.Name):
        if node.id in BUILTIN_TYPES or node.id in symbols.classes:
            return node.id, ""
        return readClassPath(symbols.importedNames.get(node.id, "")), ""

    isBuiltinGeneric = isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name)
    if isBuiltinGeneric and node.value.id in BUILTIN_TYPES:
        itemType = ""
        # dict[str, int] holds keys and values; neither is "the" item type.
        if node.value.id != "dict":
            itemType = readAnnotationTypes(node.slice, symbols)[0]
        return node.value.id, itemType

    return "", ""
