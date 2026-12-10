"""
Signatures and docstrings as the documentation card (Ctrl+Q) shows them.
"""

import ast
import copy
import inspect

from .stdlibAccess import describeObjectKind

# Docstring lines shown in the card; a longer docstring ends with "...".
MAX_DOC_LINES = 24
# A value shown as "math.pi = 3.14..." is cut at this many characters.
MAX_VALUE_LENGTH = 80


def formatFunctionSignature(node: ast.FunctionDef | ast.AsyncFunctionDef) -> str:
    """
    Write a def's signature as it reads in the code, defaults and annotations included.

    Parameters:
        Mandatory:
            - node (ast.FunctionDef | ast.AsyncFunctionDef): The def.
    Returns:
        str: e.g. "def greet(name, times=2) -> str".
    """

    keywordText = "def"
    if isinstance(node, ast.AsyncFunctionDef):
        keywordText = "async def"
    signature = f"{keywordText} {node.name}({ast.unparse(node.args)})"
    if node.returns is not None:
        signature += f" -> {ast.unparse(node.returns)}"

    return signature


def formatClassSignature(node: ast.ClassDef) -> str:
    """
    Write how a class is called: its __init__ parameters without self.

    Parameters:
        Mandatory:
            - node (ast.ClassDef): The class.
    Returns:
        str: e.g. "class Dog(name, age=0)", or "class Dog" without an __init__.
    """

    for eachItem in node.body:
        if not isinstance(eachItem, (ast.FunctionDef, ast.AsyncFunctionDef)) or eachItem.name != "__init__":
            continue
        arguments = copy.copy(eachItem.args)
        if arguments.posonlyargs:
            arguments.posonlyargs = arguments.posonlyargs[1:]
        elif arguments.args:
            arguments.args = arguments.args[1:]
        return f"class {node.name}({ast.unparse(arguments)})"

    return f"class {node.name}"


def describeLiveObject(
    displayName: str,
    target: object,
) -> dict:
    """
    Describe a builtin or standard library object for the documentation card.
    Builtins such as dir() have no inspectable signature; their docstring starts with it
    ("dir([object]) -> list of strings"), so it moves from the text to the title.

    Parameters:
        Mandatory:
            - displayName (str): e.g. "math.sqrt" or "len".
            - target (object): The object itself.
    Returns:
        dict: {name, kind, signature, doc}.
    """

    kind = describeObjectKind(target)
    doc = inspect.getdoc(target) or ""
    signature = displayName
    if kind == "variable":
        # A value's docstring is its type's ("int(x=0)..."), which says nothing about it.
        return {
            "name": displayName,
            "kind": kind,
            "signature": f"{displayName} = {repr(target)[:MAX_VALUE_LENGTH]}",
            "doc": "",
        }

    if callable(target):
        try:
            signature = f"{displayName}{inspect.signature(target)}"
        except (TypeError, ValueError):
            signature, doc = splitDocSignature(displayName, doc)

    return {"name": displayName, "kind": kind, "signature": signature, "doc": trimDocstring(doc)}


def splitDocSignature(
    displayName: str,
    doc: str,
) -> tuple[str, str]:
    """
    Take the signature lines a builtin's docstring starts with off the docstring.

    Parameters:
        Mandatory:
            - displayName (str): e.g. "dir" or "str.format".
            - doc (str): The cleaned docstring.
    Returns:
        tuple[str, str]: (signature, rest of the docstring); ("name(...)", doc) when the
            docstring does not start with one.
    Example:
        ("dir", "dir([object]) -> list of strings\\n\\nIf called...") -> ("dir([object]) -> list of strings", "If called...")
    """

    shortName = displayName.rsplit(".", 1)[-1]
    lines = doc.splitlines()
    signatureLines = []
    while lines and lines[0].startswith(f"{shortName}("):
        signatureLines.append(lines.pop(0))
    while lines and not lines[0].strip():
        lines.pop(0)

    if not signatureLines:
        return f"{displayName}(...)", doc

    return "\n".join(signatureLines), "\n".join(lines)


def trimDocstring(rawDoc: str) -> str:
    """
    Clean a docstring's indentation and cut it to MAX_DOC_LINES.

    Parameters:
        Mandatory:
            - rawDoc (str): A docstring as written, or "".
    Returns:
        str: The cleaned text, "" when there is none.
    """

    if not rawDoc:
        return ""

    lines = inspect.cleandoc(rawDoc).splitlines()
    if len(lines) > MAX_DOC_LINES:
        lines = lines[:MAX_DOC_LINES] + ["..."]

    return "\n".join(lines)
