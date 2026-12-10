"""
Collect the types of a file's variables from assignments, annotations and for loops.
"""

import ast

from .symbolModel import Symbols
from .annotationTypes import readAnnotationTypes
from .elementTypes import inferElementType
from .typeInference import inferType

LOOP_NODES = (ast.For, ast.AsyncFor, ast.comprehension)


def collectVariableTypes(
    tree: ast.Module,
    symbols: Symbols,
) -> None:
    """
    Fill symbols.varTypes and elementTypes.
    Types are kept per name for the whole file: the last binding found wins.

    Parameters:
        Mandatory:
            - tree (ast.Module): The parsed file.
            - symbols (Symbols): Filled in place; definitions must be collected first.
    """

    for eachNode in ast.walk(tree):
        if isinstance(eachNode, ast.Assign):
            for eachTarget in eachNode.targets:
                recordAssignment(eachTarget, eachNode.value, symbols)
        elif isinstance(eachNode, ast.AnnAssign) and isinstance(eachNode.target, ast.Name):
            recordAnnotation(eachNode.target.id, eachNode.annotation, eachNode.value, symbols)
        elif isinstance(eachNode, ast.arg) and eachNode.annotation is not None:
            recordAnnotation(eachNode.arg, eachNode.annotation, None, symbols)
        elif isinstance(eachNode, LOOP_NODES):
            recordLoopTarget(eachNode.target, eachNode.iter, symbols)


def recordAssignment(
    target: ast.AST,
    value: ast.AST,
    symbols: Symbols,
) -> None:
    """
    Record the type a name gets from "name = value"; "a, b = 1, 'x'" pairs them up.

    Parameters:
        Mandatory:
            - target (ast.AST): The left side.
            - value (ast.AST): The right side.
            - symbols (Symbols): Filled in place.
    """

    if isinstance(target, ast.Tuple) and isinstance(value, ast.Tuple) and len(target.elts) == len(value.elts):
        for eachTarget, eachValue in zip(target.elts, value.elts):
            recordAssignment(eachTarget, eachValue, symbols)
        return
    if not isinstance(target, ast.Name):
        return

    valueType = inferType(value, symbols)
    if valueType:
        symbols.varTypes[target.id] = valueType
    itemType = inferElementType(value, symbols)
    if itemType:
        symbols.elementTypes[target.id] = itemType


def recordAnnotation(
    name: str,
    annotation: ast.AST,
    value: ast.AST | None,
    symbols: Symbols,
) -> None:
    """
    Record the type an annotation gives a name ("nums: list[int]"), else its value's type.

    Parameters:
        Mandatory:
            - name (str): The annotated variable or parameter.
            - annotation (ast.AST): The annotation.
            - value (ast.AST | None): The assigned value, None for a parameter.
            - symbols (Symbols): Filled in place.
    """

    typeName, itemType = readAnnotationTypes(annotation, symbols)
    if not typeName and value is not None:
        typeName = inferType(value, symbols)
    if typeName:
        symbols.varTypes[name] = typeName
    if itemType:
        symbols.elementTypes[name] = itemType


def recordLoopTarget(
    target: ast.AST,
    iterable: ast.AST,
    symbols: Symbols,
) -> None:
    """
    Record the type of a for loop's variable: "for ch in 'abc'" makes ch a str, and
    "for index, word in enumerate(words)" makes index an int.

    Parameters:
        Mandatory:
            - target (ast.AST): The loop variable(s).
            - iterable (ast.AST): What the loop goes through.
            - symbols (Symbols): Filled in place.
    """

    if isinstance(target, ast.Name):
        itemType = inferElementType(iterable, symbols)
        if itemType:
            symbols.varTypes[target.id] = itemType
        return

    isPair = isinstance(target, ast.Tuple) and len(target.elts) == 2
    isEnumerate = isinstance(iterable, ast.Call) and isinstance(iterable.func, ast.Name) and iterable.func.id == "enumerate"
    if not isPair or not isEnumerate or not iterable.args:
        return

    indexTarget, itemTarget = target.elts
    if isinstance(indexTarget, ast.Name):
        symbols.varTypes[indexTarget.id] = "int"
    if isinstance(itemTarget, ast.Name):
        itemType = inferElementType(iterable.args[0], symbols)
        if itemType:
            symbols.varTypes[itemTarget.id] = itemType
