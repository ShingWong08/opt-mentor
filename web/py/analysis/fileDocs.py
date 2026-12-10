"""
Documentation-card descriptions of the file's own names: its defs, classes, class attributes
and variables. Each is a dict {name, kind, signature, doc}.
"""

import inspect

from .signatures import trimDocstring
from .symbolModel import ClassInfo, FunctionInfo, Symbols
from .typeLookup import findLiveType


def describeFunction(
    function: FunctionInfo,
    displayName: str,
) -> dict:
    """
    Describe a def of the file.

    Parameters:
        Mandatory:
            - function (FunctionInfo): The def.
            - displayName (str): e.g. "greet" or "Dog.bark".
    Returns:
        dict: {name, kind, signature, doc}.
    """

    return {
        "name": displayName,
        "kind": "function",
        "signature": function.signature,
        "doc": trimDocstring(function.doc),
    }


def describeClass(classInfo: ClassInfo) -> dict:
    """
    Describe a class of the file, with how to call it.

    Parameters:
        Mandatory:
            - classInfo (ClassInfo): The class.
    Returns:
        dict: {name, kind, signature, doc}.
    """

    return {
        "name": classInfo.name,
        "kind": "class",
        "signature": classInfo.signature,
        "doc": trimDocstring(classInfo.doc),
    }


def describeAttribute(
    classInfo: ClassInfo,
    name: str,
) -> dict:
    """
    Describe an attribute of a class of the file, with its type when known.

    Parameters:
        Mandatory:
            - classInfo (ClassInfo): The class that sets it.
            - name (str): The attribute.
    Returns:
        dict: {name, kind, signature, doc}, e.g. signature "name: str".
    """

    signature = name
    if classInfo.attributes[name]:
        signature = f"{name}: {classInfo.attributes[name]}"

    return {"name": f"{classInfo.name}.{name}", "kind": "property", "signature": signature, "doc": ""}


def describeVariable(
    name: str,
    kind: str,
    symbols: Symbols,
) -> dict:
    """
    Describe a variable or parameter by its type, with the type's own docstring.

    Parameters:
        Mandatory:
            - name (str): The variable.
            - kind (str): "variable" or "param".
            - symbols (Symbols): The file's symbols.
    Returns:
        dict: {name, kind, signature, doc}, e.g. signature "nums: list".
    """

    typeName = symbols.varTypes.get(name, "")
    if not typeName:
        return {"name": name, "kind": kind, "signature": name, "doc": ""}

    typeDoc = ""
    if typeName in symbols.classes:
        typeDoc = symbols.classes[typeName].doc
    else:
        typeDoc = inspect.getdoc(findLiveType(typeName)) or ""

    return {"name": name, "kind": kind, "signature": f"{name}: {typeName}", "doc": trimDocstring(typeDoc)}
