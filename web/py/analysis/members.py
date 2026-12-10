"""
List the attributes completion offers after a dot.
"""

import inspect

from .resolve import Target
from .stdlibAccess import describeObjectKind, importAllowedModule
from .symbolModel import Symbols
from .typeInference import BUILTIN_TYPES
from .typeLookup import findClassChain, findLiveType


def listMemberItems(
    target: Target,
    symbols: Symbols,
) -> list[dict]:
    """
    List what can follow the dot after a module or an instance.

    Parameters:
        Mandatory:
            - target (Target): ("module", "math") or ("type", "Dog").
            - symbols (Symbols): The file's symbols.
    Returns:
        list[dict]: Candidates {name, kind, detail, tier}.
    """

    targetKind, typeName = target
    if targetKind == "module":
        module = importAllowedModule(typeName)
        if module is None:
            return []
        return listLiveMembers(module, typeName)

    if typeName in symbols.classes:
        return listClassMembers(typeName, symbols)

    liveType = findLiveType(typeName)
    if liveType is None:
        return []

    return listLiveMembers(liveType, typeName.rsplit(".", 1)[-1])


def listLiveMembers(
    owner: object,
    ownerLabel: str,
) -> list[dict]:
    """
    List the public attributes of a module or class object.

    Parameters:
        Mandatory:
            - owner (object): The module or class.
            - ownerLabel (str): Its name as the details show it, e.g. "math" or "list".
    Returns:
        list[dict]: Candidates {name, kind, detail, tier}; a class's plain values count as
            properties ("int.real").
    """

    items = []
    for eachName in dir(owner):
        if eachName.startswith("_"):
            continue
        kind = describeObjectKind(getattr(owner, eachName, None))
        if kind == "variable" and inspect.isclass(owner):
            kind = "property"
        items.append({"name": eachName, "kind": kind, "detail": f"{ownerLabel}.{eachName}", "tier": 0})

    return items


def listClassMembers(
    className: str,
    symbols: Symbols,
) -> list[dict]:
    """
    List the methods and attributes of a class in the file, its bases' included.
    Dunder methods (__init__, __str__) are left out: code does not call them by name.

    Parameters:
        Mandatory:
            - className (str): The class.
            - symbols (Symbols): The file's symbols.
    Returns:
        list[dict]: Candidates {name, kind, detail, tier}, the class's own first.
    """

    items = []
    for tier, eachClass in enumerate(findClassChain(className, symbols)):
        for eachMethod in eachClass.methods:
            if not (eachMethod.startswith("__") and eachMethod.endswith("__")):
                items.append({"name": eachMethod, "kind": "function", "detail": f"{eachClass.name}.{eachMethod}", "tier": tier})
        for eachAttribute, eachType in eachClass.attributes.items():
            detail = f"{eachClass.name}.{eachAttribute}"
            if eachType:
                detail += f": {eachType}"
            items.append({"name": eachAttribute, "kind": "property", "detail": detail, "tier": tier})
        for eachBase in eachClass.bases:
            if eachBase in BUILTIN_TYPES:
                items.extend(listLiveMembers(BUILTIN_TYPES[eachBase], eachBase))

    return items
