"""
Completions on import lines: module names after "import" and "from", and a module's names
after "from module import".
"""

import re
import sys

from .stdlibAccess import ALLOWED_STDLIB_MODULES, describeObjectKind, importAllowedModule

IMPORT_LINE_RE = re.compile(r"^\s*(?:import|from)\b")
# "import numpy as n|": the user is naming the alias, nothing to suggest.
ALIAS_RE = re.compile(r"\bas\s+\w*$")
FROM_IMPORT_RE = re.compile(r"^\s*from\s+([\w.]+)\s+import\s+\(?\s*(?:\w+(?:\s+as\s+\w+)?\s*,\s*)*\w*$")
MODULE_NAME_RE = re.compile(r"^\s*(?:from\s+|import\s+(?:[\w.]+(?:\s+as\s+\w+)?\s*,\s*)*)[\w.]*$")


def completeImportLine(lineText: str) -> list[dict] | None:
    """
    Suggest what an import line can name at the caret.

    Parameters:
        Mandatory:
            - lineText (str): The caret line up to the caret.
    Returns:
        list[dict] | None: Candidates {name, kind, detail, tier}, [] when nothing fits (an
            alias, a submodule), or None when the line is not an import.
    Example:
        "import ma" -> [math, mailbox, marshal, ...]; "from math import sq" -> [sqrt, ...]
    """

    if IMPORT_LINE_RE.match(lineText) is None:
        return None
    if ALIAS_RE.search(lineText):
        return []

    fromMatch = FROM_IMPORT_RE.match(lineText)
    if fromMatch is not None:
        return listModuleNames(fromMatch.group(1))

    if MODULE_NAME_RE.match(lineText) is None:
        return []
    # Submodules ("import collections.ab") are not listed.
    if "." in lineText.split()[-1]:
        return []

    return listStdlibModules()


def listStdlibModules() -> list[dict]:
    """
    List the standard library's public modules; teaching ones (the allow list) come first.

    Returns:
        list[dict]: Candidates {name, kind, detail, tier}.
    """

    items = []
    for eachName in sorted(sys.stdlib_module_names):
        if eachName.startswith("_"):
            continue
        tier = 1
        if eachName in ALLOWED_STDLIB_MODULES:
            tier = 0
        items.append({"name": eachName, "kind": "module", "detail": "standard library", "tier": tier})

    return items


def listModuleNames(moduleName: str) -> list[dict]:
    """
    List the public names "from module import" can bring in.

    Parameters:
        Mandatory:
            - moduleName (str): e.g. "math".
    Returns:
        list[dict]: Candidates {name, kind, detail, tier}; [] for a module outside the allow list.
    """

    module = importAllowedModule(moduleName)
    if module is None:
        return []

    items = []
    for eachName in dir(module):
        if eachName.startswith("_"):
            continue
        kind = describeObjectKind(getattr(module, eachName, None))
        items.append({"name": eachName, "kind": kind, "detail": f"{moduleName}.{eachName}", "tier": 0})

    return items
