"""
Collect a file's imports, functions and classes.
"""

import ast

from .signatures import formatClassSignature, formatFunctionSignature
from .symbolModel import ClassInfo, FunctionInfo, Symbols

FUNCTION_NODES = (ast.FunctionDef, ast.AsyncFunctionDef)


def collectDefinitions(
    tree: ast.Module,
    symbols: Symbols,
) -> None:
    """
    Fill symbols.modules, importedNames, functions and classes from a parsed file.

    Parameters:
        Mandatory:
            - tree (ast.Module): The parsed file.
            - symbols (Symbols): Filled in place.
    """

    for eachNode in ast.walk(tree):
        if isinstance(eachNode, ast.Import):
            collectImport(eachNode, symbols)
        elif isinstance(eachNode, ast.ImportFrom) and eachNode.module and eachNode.level == 0:
            for eachAlias in eachNode.names:
                if eachAlias.name != "*":
                    localName = eachAlias.asname or eachAlias.name
                    symbols.importedNames[localName] = f"{eachNode.module}.{eachAlias.name}"
        elif isinstance(eachNode, FUNCTION_NODES):
            symbols.functions[eachNode.name] = readFunction(eachNode)
        elif isinstance(eachNode, ast.ClassDef):
            symbols.classes[eachNode.name] = readClass(eachNode)


def collectImport(
    node: ast.Import,
    symbols: Symbols,
) -> None:
    """
    Record the names an import statement binds.
    "import os.path" binds os; "import os.path as p" binds p to os.path.

    Parameters:
        Mandatory:
            - node (ast.Import): The statement.
            - symbols (Symbols): Filled in place.
    """

    for eachAlias in node.names:
        if eachAlias.asname:
            symbols.modules[eachAlias.asname] = eachAlias.name
        else:
            rootName = eachAlias.name.split(".")[0]
            symbols.modules[rootName] = rootName


def readFunction(node: ast.FunctionDef | ast.AsyncFunctionDef) -> FunctionInfo:
    """
    Read a def's name, signature and docstring.

    Parameters:
        Mandatory:
            - node (ast.FunctionDef | ast.AsyncFunctionDef): The def.
    Returns:
        FunctionInfo: Its signature as written, e.g. "def greet(name, times=2) -> str".
    """

    return FunctionInfo(
        name = node.name,
        signature = formatFunctionSignature(node),
        doc = ast.get_docstring(node) or "",
    )


def readClass(node: ast.ClassDef) -> ClassInfo:
    """
    Read a class's call signature, docstring, bases and methods.
    Attributes are filled later, once variable types are known (variables.py).

    Parameters:
        Mandatory:
            - node (ast.ClassDef): The class.
    Returns:
        ClassInfo: Without attributes yet.
    """

    classInfo = ClassInfo(
        name = node.name,
        signature = formatClassSignature(node),
        doc = ast.get_docstring(node) or "",
    )
    for eachBase in node.bases:
        classInfo.bases.append(ast.unparse(eachBase))
    for eachItem in node.body:
        if isinstance(eachItem, FUNCTION_NODES):
            classInfo.methods[eachItem.name] = readFunction(eachItem)

    return classInfo


def readSelfName(node: ast.AST) -> str:
    """
    Name the parameter of a method that holds the instance or class (self, cls).

    Parameters:
        Mandatory:
            - node (ast.AST): A def directly inside a class body, or anything else.
    Returns:
        str: The first parameter's name, or "" for a staticmethod, a method without
            parameters, or a node that is not a def.
    """

    if not isinstance(node, FUNCTION_NODES):
        return ""
    for eachDecorator in node.decorator_list:
        if isinstance(eachDecorator, ast.Name) and eachDecorator.id == "staticmethod":
            return ""

    positional = node.args.posonlyargs + node.args.args
    if not positional:
        return ""

    return positional[0].arg
