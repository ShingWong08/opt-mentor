"""
Follow a dotted name to what it stands for: a module, or an instance of some type.
A target is ("module", "math") or ("type", name), where name is a builtin ("str"), a class in
the file ("Dog") or an imported class ("collections.Counter").
"""

import inspect

from .stdlibAccess import importAllowedModule, resolveImportedPath
from .symbolModel import Symbols
from .typeInference import BUILTIN_TYPES
from .typeLookup import findClassChain
from .visibleNames import findMethodScope

type Target = tuple[str, str]


def resolveChain(
    parts: list[str],
    symbols: Symbols,
    lineNumber: int,
) -> Target | None:
    """
    Resolve a dotted name such as ["self", "name"] from left to right.

    Parameters:
        Mandatory:
            - parts (list[str]): The name's parts.
            - symbols (Symbols): The file's symbols.
            - lineNumber (int): 1-based line the name is on, for self.
    Returns:
        Target | None: What the whole name stands for, None as soon as a part is unknown.
    """

    target = resolveName(parts[0], symbols, lineNumber)
    for eachPart in parts[1:]:
        if target is None:
            return None
        target = resolveMember(target, eachPart, symbols)

    return target


def resolveName(
    name: str,
    symbols: Symbols,
    lineNumber: int,
) -> Target | None:
    """
    Resolve a single name: self, a module, a typed variable, a class or an imported name.

    Parameters:
        Mandatory:
            - name (str): e.g. "self", "math", "nums".
            - symbols (Symbols): The file's symbols.
            - lineNumber (int): 1-based line the name is on.
    Returns:
        Target | None: None when its type is unknown.
    """

    methodScope = findMethodScope(symbols, lineNumber)
    if methodScope is not None and name == methodScope.selfName:
        return ("type", methodScope.className)
    if name in symbols.modules:
        return ("module", symbols.modules[name])
    if name in symbols.varTypes:
        return ("type", symbols.varTypes[name])
    if name in symbols.classes or name in BUILTIN_TYPES:
        return ("type", name)
    if name in symbols.importedNames:
        path = symbols.importedNames[name]
        return describeValueTarget(path, resolveImportedPath(path))

    return None


def resolveMember(
    target: Target,
    name: str,
    symbols: Symbols,
) -> Target | None:
    """
    Resolve an attribute of a target: a module's member, or a typed attribute of a class.

    Parameters:
        Mandatory:
            - target (Target): The owner.
            - name (str): The attribute.
            - symbols (Symbols): The file's symbols.
    Returns:
        Target | None: None when the attribute's type is unknown (method results are not traced).
    """

    targetKind, typeName = target
    if targetKind == "module":
        module = importAllowedModule(typeName)
        if module is None:
            return None
        return describeValueTarget(f"{typeName}.{name}", getattr(module, name, None))

    for eachClass in findClassChain(typeName, symbols):
        attributeType = eachClass.attributes.get(name, "")
        if attributeType:
            return ("type", attributeType)

    return None


def describeValueTarget(
    path: str,
    value: object,
) -> Target | None:
    """
    Turn a live object into a target: a module, a class (its members are its instances'),
    or a value of a builtin type such as math.pi.

    Parameters:
        Mandatory:
            - path (str): Where it came from, e.g. "collections.Counter".
            - value (object): The object, None when there was none.
    Returns:
        Target | None: None for anything else.
    """

    if inspect.ismodule(value):
        return ("module", value.__name__)
    if inspect.isclass(value):
        return ("type", path)
    valueType = type(value).__name__
    if value is not None and valueType in BUILTIN_TYPES:
        return ("type", valueType)

    return None
