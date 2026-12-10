"""
Which names a line of code can see, from the scopes collected by scopes.py.
A function sees its own names, its enclosing functions' and the module's. A class body's names
are seen only in the class body itself, not in its methods.
"""

from .symbolModel import Scope, Symbols


def listVisibleNames(
    symbols: Symbols,
    lineNumber: int,
) -> dict[str, tuple[str, int]]:
    """
    List the names a line can see, nearest scope first.

    Parameters:
        Mandatory:
            - symbols (Symbols): The file's symbols.
            - lineNumber (int): 1-based line.
    Returns:
        dict[str, tuple[str, int]]: Name -> (kind, tier): tier 0 for the innermost function or
            class, 1 for the scopes around it.
    """

    chain = findScopeChain(symbols, lineNumber)
    names: dict[str, tuple[str, int]] = {}
    for eachScope in reversed(chain):
        if eachScope.kind == "class" and eachScope is not chain[-1]:
            continue
        tier = 1
        if eachScope is chain[-1] and eachScope.kind != "module":
            tier = 0
        for eachName, eachKind in eachScope.names.items():
            names.setdefault(eachName, (eachKind, tier))

    return names


def findScopeChain(
    symbols: Symbols,
    lineNumber: int,
) -> list[Scope]:
    """
    List the scopes a line is in, the module first and the innermost last.

    Parameters:
        Mandatory:
            - symbols (Symbols): The file's symbols.
            - lineNumber (int): 1-based line.
    Returns:
        list[Scope]: Outer to inner; [] when nothing was parsed.
    """

    chain = []
    for eachScope in symbols.scopes:
        if eachScope.startLine <= lineNumber <= eachScope.endLine:
            chain.append(eachScope)

    return chain


def findMethodScope(
    symbols: Symbols,
    lineNumber: int,
) -> Scope | None:
    """
    Find the method a line is in, so its self can be read as an instance of the class.

    Parameters:
        Mandatory:
            - symbols (Symbols): The file's symbols.
            - lineNumber (int): 1-based line.
    Returns:
        Scope | None: The nearest method scope with a self parameter, also from a function
            nested in it; None outside methods.
    """

    for eachScope in reversed(findScopeChain(symbols, lineNumber)):
        if eachScope.selfName:
            return eachScope

    return None
