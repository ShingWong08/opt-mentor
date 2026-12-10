"""
Guess the type of an expression from how it is written, without running it.
Item types are in elementTypes.py, annotations in annotationTypes.py.
Types are names: a builtin ("list"), a class in the file ("Dog") or "module.Class"; "" is unknown.
"""

import ast
import inspect

from .stdlibAccess import resolveImportedPath
from .symbolModel import Symbols

# Builtin types whose members completion lists, by the name code calls them.
BUILTIN_TYPES = {
    "str": str,
    "list": list,
    "dict": dict,
    "set": set,
    "frozenset": frozenset,
    "tuple": tuple,
    "int": int,
    "float": float,
    "complex": complex,
    "bool": bool,
    "bytes": bytes,
    "range": range,
}
LITERAL_TYPES = {
    ast.List: "list",
    ast.ListComp: "list",
    ast.Dict: "dict",
    ast.DictComp: "dict",
    ast.Set: "set",
    ast.SetComp: "set",
    ast.Tuple: "tuple",
    ast.JoinedStr: "str",
}
# Builtin functions that always return the same type: input() is a str.
CALL_RESULT_TYPES = {"input": "str", "sorted": "list", "len": "int", "repr": "str", "chr": "str", "ord": "int"}
# str methods that return a str, and the ones that return a list of str.
STR_RESULT_METHODS = frozenset({
    "upper", "lower", "strip", "lstrip", "rstrip", "title", "capitalize", "casefold",
    "replace", "join", "format", "center", "ljust", "rjust", "zfill", "swapcase",
})
SPLIT_METHODS = frozenset({"split", "rsplit", "splitlines"})
# "a" + b is a str and [1] * 3 a list: the left side's type, for these.
SEQUENCE_TYPES = frozenset({"str", "list", "tuple"})


def inferType(
    node: ast.AST,
    symbols: Symbols,
) -> str:
    """
    Guess an expression's type.

    Parameters:
        Mandatory:
            - node (ast.AST): The expression, e.g. the right side of an assignment.
            - symbols (Symbols): The file's symbols so far.
    Returns:
        str: The type name, or "" when it cannot be told.
    """

    if type(node) in LITERAL_TYPES:
        return LITERAL_TYPES[type(node)]
    if isinstance(node, ast.Constant):
        valueType = type(node.value).__name__
        if valueType in BUILTIN_TYPES:
            return valueType
        return ""
    if isinstance(node, ast.Name):
        return symbols.varTypes.get(node.id, "")
    if isinstance(node, ast.BinOp):
        leftType = inferType(node.left, symbols)
        if leftType in SEQUENCE_TYPES:
            return leftType
        return ""
    if isinstance(node, ast.Call):
        return inferCallType(node, symbols)

    return ""


def inferCallType(
    node: ast.Call,
    symbols: Symbols,
) -> str:
    """
    Guess what a call returns: a class it builds, or a builtin with a known result.

    Parameters:
        Mandatory:
            - node (ast.Call): The call.
            - symbols (Symbols): The file's symbols so far.
    Returns:
        str: The type name, or "".
    """

    if isinstance(node.func, ast.Name):
        name = node.func.id
        if name in BUILTIN_TYPES or name in symbols.classes:
            return name
        if name in CALL_RESULT_TYPES:
            return CALL_RESULT_TYPES[name]
        return readClassPath(symbols.importedNames.get(name, ""))

    if isinstance(node.func, ast.Attribute):
        owner = node.func.value
        if isinstance(owner, ast.Name) and owner.id in symbols.modules:
            return readClassPath(f"{symbols.modules[owner.id]}.{node.func.attr}")
        if inferType(owner, symbols) == "str":
            if node.func.attr in STR_RESULT_METHODS:
                return "str"
            if node.func.attr in SPLIT_METHODS:
                return "list"

    return ""


def readClassPath(path: str) -> str:
    """
    Keep a "module.name" path when it names a class, such as "collections.Counter".

    Parameters:
        Mandatory:
            - path (str): An import path, or "".
    Returns:
        str: The path when it is a class, else "".
    """

    if not path or not inspect.isclass(resolveImportedPath(path)):
        return ""

    return path
