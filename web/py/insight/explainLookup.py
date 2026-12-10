"""
Explainers for errors where something was looked up and not found: IndexError, KeyError,
NameError, AttributeError, FileNotFoundError. Each returns {"why": ..., "hint": ...}.
"""

import ast

from .errorTools import ErrorContext, closestNames, describeValue, sizeOf
from .safeValues import UNKNOWN, isShallowSafe, shortRepr


def explainIndexError(context: ErrorContext) -> dict:
    """
    Say which position was asked for and which positions exist.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    node = context.node
    if not isinstance(node, ast.Subscript):
        return {
            "why": "The position is past the end of the list or string.",
            "hint": "Check the length first: valid positions are 0 to len(...) - 1.",
        }

    container = context.valueOf(node.value)
    index = context.valueOf(node.slice)
    size = sizeOf(container)
    containerText = context.sourceOf(node.value)
    indexText = context.sourceOf(node.slice)
    if size is None or not isinstance(index, int):
        return {
            "why": f"`{containerText}` doesn't have a position `{indexText}`.",
            "hint": "Valid positions are 0 to len(...) - 1.",
        }

    if size == 0:
        return {
            "why": f"`{containerText}` is empty, so it has no position {index}.",
            "hint": "Add items before reading from it, or check `if len(...) > 0` first.",
        }
    return {
        "why": (
            f"`{containerText}` has {size} items, so the valid positions are 0 to {size - 1}. "
            f"`{indexText}` is {index}."
        ),
        "hint": f"Positions start at 0: the last item is at position {size - 1}, not {size}.",
    }


def explainFileNotFoundError(context: ErrorContext) -> dict:
    """
    Name the file that is not there, and how to make it.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    name = getattr(context.excValue, "filename", None)
    if not isinstance(name, str):
        return {
            "why": "The file isn't there.",
            "hint": "Check the file's name, or create it first by opening it with 'w'.",
        }
    return {
        "why": f"There is no file called `{name}` where the program runs.",
        "hint": f"Check the name, or create the file first, e.g. with `open({name!r}, 'w')`.",
    }


def explainKeyError(context: ErrorContext) -> dict:
    """
    Say which key was missing and which keys the dictionary has.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    keyText = None
    if context.excValue.args:
        keyText = shortRepr(context.excValue.args[0])
    if keyText is None:
        keyText = "that key"

    node = context.node
    dictText = "the dictionary"
    keyList = []
    if isinstance(node, ast.Subscript):
        dictText = f"`{context.sourceOf(node.value)}`"
        container = context.valueOf(node.value)
        if isinstance(container, dict) and isShallowSafe(container):
            keyList = list(container.keys())

    hint = "Use `.get(key)` to get None instead of an error, or check `if key in ...` first."
    if context.excValue.args and isinstance(context.excValue.args[0], str):
        close = closestNames(context.excValue.args[0], keyList)
        if close:
            hint = f"Did you mean {shortRepr(close[0])}? " + hint

    return {"why": f"The key {keyText} isn't in {dictText}.", "hint": hint}


def explainNameError(context: ErrorContext) -> dict:
    """
    Say why a name does not exist: a typo, or it is only created later in the script.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    name = getattr(context.excValue, "name", None)
    if name is None:
        return {"why": context.message, "hint": "Check the spelling of the name."}

    definedLine = firstDefinitionLine(context.sourceMap.tree, name)
    if definedLine is not None and definedLine > context.frame.f_lineno:
        return {
            "why": f"`{name}` is only created on line {definedLine}, after this line runs.",
            "hint": f"Move the line that creates `{name}` above this one.",
        }

    candidates = list(context.frame.f_locals) + list(context.frame.f_globals)
    close = closestNames(name, candidates + list(context.frame.f_builtins))
    why = f"`{name}` hasn't been created, so Python doesn't know what it is."
    if close:
        return {"why": why, "hint": f"Did you mean `{close[0]}`? Check the spelling and capital letters."}
    return {"why": why, "hint": f"Create `{name}` with `{name} = ...` before using it."}


def firstDefinitionLine(tree: ast.AST, name: str) -> int | None:
    """
    The first line that creates a name anywhere in the script.

    Parameters:
        Mandatory:
            - tree (ast.AST): The parsed script.
            - name (str): e.g. "total".
    Returns:
        int | None: The line, or None when nothing creates it.
    """

    lines = []
    for eachNode in ast.walk(tree):
        if isinstance(eachNode, ast.Name) and eachNode.id == name:
            if isinstance(eachNode.ctx, ast.Store):
                lines.append(eachNode.lineno)
        if isinstance(eachNode, (ast.FunctionDef, ast.ClassDef)) and eachNode.name == name:
            lines.append(eachNode.lineno)

    if not lines:
        return None
    return min(lines)


def explainAttributeError(context: ErrorContext) -> dict:
    """
    Say what kind of value was used and which attribute names it does have.

    Parameters:
        Mandatory:
            - context (ErrorContext): The failing expression and frame.
    Returns:
        dict: {"why", "hint"}.
    """

    name = getattr(context.excValue, "name", None)
    target = getattr(context.excValue, "obj", UNKNOWN)
    if name is None or target is UNKNOWN:
        return {"why": context.message, "hint": "Check the spelling of the attribute."}

    if target is None:
        return {
            "why": f"This value is None, so it has no `.{name}`.",
            "hint": (
                "A function without `return`, or a method like `list.sort()` or "
                "`list.append()`, gives None. Don't assign their result."
            ),
        }

    why = f"{describeValue(target)} has no attribute `.{name}`."
    typeObject = type(target)
    if type(typeObject) is not type:
        return {"why": why, "hint": "Check the spelling of the attribute."}

    close = closestNames(name, dir(typeObject))
    if close:
        return {"why": why, "hint": f"Did you mean `.{close[0]}`?"}
    return {"why": why, "hint": "Check the spelling, or that the value is the type you expect."}
