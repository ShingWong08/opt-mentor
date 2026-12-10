"""
The standard library modules static analysis may import, and lookups into them.
"""

import importlib
import inspect
from types import ModuleType

# Modules safe to import while the user types: pure, quick, no side effects on import, and the
# ones teaching code uses. Nothing else is imported ("antigravity" opens a browser).
ALLOWED_STDLIB_MODULES = frozenset({
    "abc",
    "bisect",
    "collections",
    "copy",
    "dataclasses",
    "datetime",
    "decimal",
    "enum",
    "fractions",
    "functools",
    "heapq",
    "itertools",
    "json",
    "math",
    "operator",
    "random",
    "re",
    "statistics",
    "string",
    "time",
    "typing",
})


def importAllowedModule(moduleName: str) -> ModuleType | None:
    """
    Import a module when its top-level package is on the allow list.

    Parameters:
        Mandatory:
            - moduleName (str): Dotted module name, e.g. "collections" or "collections.abc".
    Returns:
        ModuleType | None: The module, or None when it is not allowed or cannot be imported
            (Pyodide leaves a few modules out).
    """

    if moduleName.split(".")[0] not in ALLOWED_STDLIB_MODULES:
        return None
    try:
        return importlib.import_module(moduleName)
    except ImportError:
        return None


def resolveImportedPath(path: str) -> object | None:
    """
    Find the object a "module.name" path stands for.

    Parameters:
        Mandatory:
            - path (str): e.g. "collections.Counter", or a bare module name such as "math".
    Returns:
        object | None: The module attribute or module, or None when it cannot be reached.
    Example:
        "collections.Counter" -> <class 'collections.Counter'>
    """

    moduleName, _, attributeName = path.rpartition(".")
    if not moduleName:
        return importAllowedModule(attributeName)

    module = importAllowedModule(moduleName)
    if module is None:
        return importAllowedModule(path)

    return getattr(module, attributeName, None)


def describeObjectKind(target: object) -> str:
    """
    Name the kind of a live object as the completion list shows it.

    Parameters:
        Mandatory:
            - target (object): A module, class, function or value.
    Returns:
        str: "class", "module", "function" or "variable".
    """

    if inspect.isclass(target):
        return "class"
    if inspect.ismodule(target):
        return "module"
    if callable(target):
        return "function"

    return "variable"
