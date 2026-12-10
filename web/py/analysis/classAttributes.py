"""
Collect what a file's classes hold: attributes set in the class body and self.name = ... in
their methods, with the type each gets.
"""

import ast

from .annotationTypes import readAnnotationTypes
from .definitions import FUNCTION_NODES, readSelfName
from .symbolModel import ClassInfo, Symbols
from .typeInference import inferType


def collectClassAttributes(
    tree: ast.Module,
    symbols: Symbols,
) -> None:
    """
    Fill the attributes of every class in symbols.classes.

    Parameters:
        Mandatory:
            - tree (ast.Module): The parsed file.
            - symbols (Symbols): Filled in place; variable types must be collected first, so
                self.name = name picks up name's type.
    """

    for eachNode in ast.walk(tree):
        if not isinstance(eachNode, ast.ClassDef) or eachNode.name not in symbols.classes:
            continue
        classInfo = symbols.classes[eachNode.name]
        for eachItem in eachNode.body:
            if isinstance(eachItem, FUNCTION_NODES):
                selfName = readSelfName(eachItem)
                if selfName:
                    collectSelfAttributes(eachItem, selfName, classInfo, symbols)
            else:
                recordAssignedNames(eachItem, classInfo, symbols)


def recordAssignedNames(
    statement: ast.stmt,
    classInfo: ClassInfo,
    symbols: Symbols,
) -> None:
    """
    Record the class attributes a statement in the class body assigns ("count = 0").

    Parameters:
        Mandatory:
            - statement (ast.stmt): A statement directly in the class body.
            - classInfo (ClassInfo): Filled in place.
            - symbols (Symbols): The file's symbols.
    """

    if isinstance(statement, ast.Assign):
        for eachTarget in statement.targets:
            if isinstance(eachTarget, ast.Name):
                classInfo.attributes[eachTarget.id] = inferType(statement.value, symbols)
    elif isinstance(statement, ast.AnnAssign) and isinstance(statement.target, ast.Name):
        classInfo.attributes[statement.target.id] = readAnnotationTypes(statement.annotation, symbols)[0]


def collectSelfAttributes(
    method: ast.FunctionDef | ast.AsyncFunctionDef,
    selfName: str,
    classInfo: ClassInfo,
    symbols: Symbols,
) -> None:
    """
    Find "self.name = value" (or annotated) in a method and record name with value's type.

    Parameters:
        Mandatory:
            - method (ast.FunctionDef | ast.AsyncFunctionDef): The method.
            - selfName (str): Its instance parameter, usually "self".
            - classInfo (ClassInfo): Filled in place.
            - symbols (Symbols): The file's symbols.
    """

    for eachNode in ast.walk(method):
        targets = []
        typeName = ""
        if isinstance(eachNode, ast.Assign):
            targets = eachNode.targets
            typeName = inferType(eachNode.value, symbols)
        elif isinstance(eachNode, ast.AnnAssign):
            targets = [eachNode.target]
            typeName = readAnnotationTypes(eachNode.annotation, symbols)[0]

        for eachTarget in targets:
            isAttribute = isinstance(eachTarget, ast.Attribute) and isinstance(eachTarget.value, ast.Name)
            if not isAttribute or eachTarget.value.id != selfName:
                continue
            # A later "self.name = None" does not wipe a type an earlier assignment gave.
            if typeName or eachTarget.attr not in classInfo.attributes:
                classInfo.attributes[eachTarget.attr] = typeName
