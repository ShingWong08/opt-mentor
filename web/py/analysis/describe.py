"""
Describe a name for the documentation card (Ctrl+Q): what it is, its signature, its docstring.
Every description is a dict {name, kind, signature, doc}.
"""

import builtins
import keyword

from .fileDocs import describeAttribute, describeClass, describeFunction, describeVariable
from .keywordDocs import describeKeyword
from .resolve import Target, resolveChain
from .signatures import describeLiveObject
from .stdlibAccess import importAllowedModule, resolveImportedPath
from .symbolModel import Symbols
from .typeLookup import findClassChain, findLiveType
from .visibleNames import findMethodScope, listVisibleNames


def describeParts(
    parts: list[str],
    symbols: Symbols,
    lineNumber: int,
) -> dict | None:
    """
    Describe a plain or dotted name, e.g. ["len"] or ["math", "sqrt"].

    Parameters:
        Mandatory:
            - parts (list[str]): The name's parts.
            - symbols (Symbols): The file's symbols.
            - lineNumber (int): 1-based line the name is on.
    Returns:
        dict | None: The description, or None when the name cannot be resolved.
    """

    if len(parts) == 1:
        return describeName(parts[0], symbols, lineNumber)

    return describeMember(resolveChain(parts[:-1], symbols, lineNumber), parts[-1], symbols)


def describeName(
    name: str,
    symbols: Symbols,
    lineNumber: int,
) -> dict | None:
    """
    Describe a plain name as the line sees it: a keyword, self, a def or class of the file,
    an import, a variable, or a builtin.

    Parameters:
        Mandatory:
            - name (str): The name.
            - symbols (Symbols): The file's symbols.
            - lineNumber (int): 1-based line the name is on.
    Returns:
        dict | None: The description, or None for an unknown name.
    """

    if keyword.iskeyword(name):
        return describeKeyword(name)
    methodScope = findMethodScope(symbols, lineNumber)
    if methodScope is not None and name == methodScope.selfName:
        return describeClass(symbols.classes[methodScope.className])

    kind = listVisibleNames(symbols, lineNumber).get(name, ("", 0))[0]
    if name in symbols.classes and kind in ("class", ""):
        return describeClass(symbols.classes[name])
    if name in symbols.functions and kind in ("function", ""):
        return describeFunction(symbols.functions[name], name)
    if name in symbols.modules:
        moduleName = symbols.modules[name]
        return describeLiveObject(moduleName, importAllowedModule(moduleName))
    if name in symbols.importedNames:
        path = symbols.importedNames[name]
        return describeLiveObject(path, resolveImportedPath(path))
    if kind in ("variable", "param"):
        return describeVariable(name, kind, symbols)
    if hasattr(builtins, name):
        return describeLiveObject(name, getattr(builtins, name))

    return None


def describeMember(
    target: Target | None,
    name: str,
    symbols: Symbols,
) -> dict | None:
    """
    Describe an attribute of a module or an instance: math.sqrt, nums.append, dog.bark.

    Parameters:
        Mandatory:
            - target (Target | None): The owner, None when it is unknown.
            - name (str): The attribute.
            - symbols (Symbols): The file's symbols.
    Returns:
        dict | None: The description, or None when the attribute is not found.
    """

    if target is None:
        return None
    targetKind, typeName = target
    if targetKind == "module":
        member = getattr(importAllowedModule(typeName), name, None)
        if member is None:
            return None
        return describeLiveObject(f"{typeName}.{name}", member)

    for eachClass in findClassChain(typeName, symbols):
        if name in eachClass.methods:
            return describeFunction(eachClass.methods[name], f"{eachClass.name}.{name}")
        if name in eachClass.attributes:
            return describeAttribute(eachClass, name)
        # Bases of the file are in the chain already; a builtin base (class Stack(list)) is not.
        for eachBase in eachClass.bases:
            if eachBase in symbols.classes:
                continue
            baseMember = describeMember(("type", eachBase), name, symbols)
            if baseMember is not None:
                return baseMember

    member = getattr(findLiveType(typeName), name, None)
    if member is None:
        return None

    return describeLiveObject(f"{typeName.rsplit('.', 1)[-1]}.{name}", member)
