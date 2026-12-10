"""
Look up the classes behind a type name: a class of the file with its bases, or the live
class object of a builtin or imported type.
"""

from .stdlibAccess import resolveImportedPath
from .symbolModel import ClassInfo, Symbols
from .typeInference import BUILTIN_TYPES


def findClassChain(
    className: str,
    symbols: Symbols,
) -> list[ClassInfo]:
    """
    List a class of the file and the base classes of the file it inherits from, nearest first.

    Parameters:
        Mandatory:
            - className (str): A class name; other type names give [].
            - symbols (Symbols): The file's symbols.
    Returns:
        list[ClassInfo]: The class first, then its bases; each class once, even in a cycle.
    """

    chain: list[ClassInfo] = []
    seenNames: set[str] = set()
    pending = [className]
    while pending:
        eachName = pending.pop(0)
        if eachName not in symbols.classes or eachName in seenNames:
            continue
        seenNames.add(eachName)
        chain.append(symbols.classes[eachName])
        pending.extend(symbols.classes[eachName].bases)

    return chain


def findLiveType(typeName: str) -> object | None:
    """
    Find the class object behind a builtin or imported type name.

    Parameters:
        Mandatory:
            - typeName (str): e.g. "list" or "collections.Counter".
    Returns:
        object | None: The class, or None for classes of the file and unknown names.
    """

    if typeName in BUILTIN_TYPES:
        return BUILTIN_TYPES[typeName]
    if "." in typeName:
        return resolveImportedPath(typeName)

    return None
