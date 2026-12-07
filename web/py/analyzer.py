"""
Static Python code completion and symbol docstring inspector.

Pure standard library implementation (ast, builtins, inspect, keyword, importlib)
so it runs identically in both the local Python server and browser Pyodide.
"""

import ast
import builtins
import importlib
import inspect
import json
import keyword
import re
import sys

# Whitelist of safe standard library modules that static analysis may inspect.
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

# Builtin concrete types mapped by name for attribute completion.
BUILTIN_TYPE_MAP = {
    "str": str,
    "list": list,
    "dict": dict,
    "set": set,
    "tuple": tuple,
    "int": int,
    "float": float,
    "bool": bool,
}

# Maximum suggestions returned per completion request to keep popups snappy.
MAX_SUGGESTIONS = 40
# Maximum docstring lines displayed in the inline symbol help popover.
MAX_DOC_LINES = 18

# Lines replaced by "pass" before half-typed code counts as unparseable: the cursor line, then the
# lines the SyntaxErrors point at (an empty block, an unclosed bracket).
MAX_PARSE_REPAIRS = 3

DOT_CONTEXT_RE = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)\s*\.\s*([A-Za-z0-9_]*)$")
BARE_CONTEXT_RE = re.compile(r"([A-Za-z_][A-Za-z0-9_]*)$")
IDENT_CHAR_RE = re.compile(r"[A-Za-z0-9_]")
IDENTIFIER_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
INDENT_RE = re.compile(r"[ \t]*")


def _parseSafeAst(
    code: str,
    lineNumber: int,
) -> ast.Module | None:
    """
    Parse code into an AST, repairing the lines a half-typed program breaks.
    Replaces the cursor line, then each line a SyntaxError points at, with "pass" at the same
    indentation, so "if inde" inside a loop does not hide every name in the file.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based cursor line number.
    Returns:
        ast.Module | None: Parsed AST, or None when MAX_PARSE_REPAIRS patches are not enough.
    """

    try:
        return ast.parse(code)
    except SyntaxError:
        pass

    lines = code.split("\n")
    patchedLineNumbers: set[int] = set()
    nextLineNumber = lineNumber
    for _ in range(MAX_PARSE_REPAIRS):
        if nextLineNumber in patchedLineNumbers or not 1 <= nextLineNumber <= len(lines):
            return None
        lineIndex = nextLineNumber - 1
        indent = INDENT_RE.match(lines[lineIndex]).group(0)
        lines[lineIndex] = f"{indent}pass"
        patchedLineNumbers.add(nextLineNumber)
        try:
            return ast.parse("\n".join(lines))
        except SyntaxError as error:
            if error.lineno is None:
                return None
            nextLineNumber = error.lineno

    return None


def _collectWordNames(code: str) -> dict[str, str]:
    """
    List the identifier-like words in code that cannot be parsed even after repair, so the
    file's own names are still offered. Words in strings and comments are included: it is a
    fallback, not analysis.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
    Returns:
        dict[str, str]: {word: "variable"} in first-seen order, without keywords and builtins.
    """

    names: dict[str, str] = {}
    for eachWord in IDENTIFIER_RE.findall(code):
        if keyword.iskeyword(eachWord) or hasattr(builtins, eachWord):
            continue
        names.setdefault(eachWord, "variable")

    return names


def _inferTypeFromExpr(
    exprNode: ast.AST,
    userClasses: dict[str, list[str]],
) -> str | None:
    """
    Infer a simple Python type name or user class name from an AST expression.

    Parameters:
        Mandatory:
            - exprNode (ast.AST): Right-hand side AST expression.
            - userClasses (dict[str, list[str]]): Discovered user class methods/attrs.
    Returns:
        str | None: Builtin type name, user class name, or None.
    """

    if isinstance(exprNode, ast.List) or isinstance(exprNode, ast.ListComp):
        return "list"
    if isinstance(exprNode, ast.Dict) or isinstance(exprNode, ast.DictComp):
        return "dict"
    if isinstance(exprNode, ast.Set) or isinstance(exprNode, ast.SetComp):
        return "set"
    if isinstance(exprNode, ast.Tuple):
        return "tuple"
    if isinstance(exprNode, ast.JoinedStr):
        return "str"
    if isinstance(exprNode, ast.Constant):
        if isinstance(exprNode.value, str):
            return "str"
        if isinstance(exprNode.value, bool):
            return "bool"
        if isinstance(exprNode.value, int):
            return "int"
        if isinstance(exprNode.value, float):
            return "float"
    if isinstance(exprNode, ast.Call) and isinstance(exprNode.func, ast.Name):
        callee = exprNode.func.id
        if callee in BUILTIN_TYPE_MAP:
            return callee
        if callee in userClasses:
            return callee
        if callee == "sorted" or callee == "range":
            return "list"
        if callee == "input":
            return "str"

    return None


def _collectSymbols(tree: ast.Module | None) -> dict:
    """
    Extract user variables, functions, classes, and imported modules from an AST.

    Parameters:
        Mandatory:
            - tree (ast.Module | None): Parsed AST module.
    Returns:
        dict: Collected symbol tables (functions, classes, varTypes, modules, names).
    """

    functions: dict[str, dict] = {}
    classes: dict[str, dict] = {}
    varTypes: dict[str, str] = {}
    importedModules: dict[str, str] = {}
    allNames: dict[str, str] = {}

    if tree is None:
        return {
            "functions": functions,
            "classes": classes,
            "varTypes": varTypes,
            "modules": importedModules,
            "names": allNames,
        }

    for eachNode in ast.walk(tree):
        if isinstance(eachNode, ast.Import):
            for eachAlias in eachNode.names:
                localName = eachAlias.asname or eachAlias.name.split(".")[0]
                rootModule = eachAlias.name.split(".")[0]
                if rootModule in ALLOWED_STDLIB_MODULES:
                    importedModules[localName] = rootModule
                    allNames[localName] = "module"
        elif isinstance(eachNode, ast.ImportFrom):
            if eachNode.module and eachNode.module.split(".")[0] in ALLOWED_STDLIB_MODULES:
                for eachAlias in eachNode.names:
                    localName = eachAlias.asname or eachAlias.name
                    if localName != "*":
                        allNames[localName] = "variable"
        elif isinstance(eachNode, (ast.FunctionDef, ast.AsyncFunctionDef)):
            argNames: list[str] = []
            for eachArg in eachNode.args.args:
                argNames.append(eachArg.arg)
                if eachArg.arg not in allNames:
                    allNames[eachArg.arg] = "param"
            signature = f"def {eachNode.name}({', '.join(argNames)})"
            docText = ast.get_docstring(eachNode) or ""
            functions[eachNode.name] = {"signature": signature, "doc": docText}
            allNames[eachNode.name] = "function"
        elif isinstance(eachNode, ast.ClassDef):
            methodNames: list[str] = []
            for eachBodyItem in eachNode.body:
                if isinstance(eachBodyItem, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    if eachBodyItem.name != "__init__":
                        methodNames.append(eachBodyItem.name)
            classes[eachNode.name] = {
                "methods": methodNames,
                "doc": ast.get_docstring(eachNode) or "",
            }
            allNames[eachNode.name] = "class"

    for eachNode in ast.walk(tree):
        if isinstance(eachNode, ast.Assign):
            inferred = _inferTypeFromExpr(eachNode.value, classes)
            for eachTarget in eachNode.targets:
                if isinstance(eachTarget, ast.Name):
                    if eachTarget.id not in allNames:
                        allNames[eachTarget.id] = "variable"
                    if inferred is not None:
                        varTypes[eachTarget.id] = inferred
        elif isinstance(eachNode, ast.AnnAssign) and isinstance(eachNode.target, ast.Name):
            targetName = eachNode.target.id
            if targetName not in allNames:
                allNames[targetName] = "variable"
            if isinstance(eachNode.annotation, ast.Name):
                annName = eachNode.annotation.id
                if annName in BUILTIN_TYPE_MAP or annName in classes:
                    varTypes[targetName] = annName
            elif eachNode.value is not None:
                inferred = _inferTypeFromExpr(eachNode.value, classes)
                if inferred is not None:
                    varTypes[targetName] = inferred
        elif isinstance(eachNode, ast.Name) and isinstance(eachNode.ctx, ast.Store):
            # Every other binding: loop targets (also "for index, value in ..."), with/as,
            # walrus, comprehension variables and augmented assignments.
            allNames.setdefault(eachNode.id, "variable")
        elif isinstance(eachNode, ast.arg):
            # Keyword-only, *args, **kwargs and lambda parameters; positional ones are above.
            allNames.setdefault(eachNode.arg, "param")
        elif isinstance(eachNode, ast.ExceptHandler) and eachNode.name:
            allNames.setdefault(eachNode.name, "variable")

    return {
        "functions": functions,
        "classes": classes,
        "varTypes": varTypes,
        "modules": importedModules,
        "names": allNames,
    }


def _attributeSuggestionsFor(
    targetName: str,
    prefix: str,
    symbols: dict,
) -> list[dict]:
    """
    Build attribute/method completion items for a module, builtin type, or variable.

    Parameters:
        Mandatory:
            - targetName (str): Identifier before the dot.
            - prefix (str): Partial attribute name typed after the dot.
            - symbols (dict): Collected AST symbols.
    Returns:
        list[dict]: Matching completion items [{name, kind, detail}].
    """

    items: list[dict] = []
    seen: set[str] = set()
    lowerPrefix = prefix.lower()

    if targetName in symbols["modules"]:
        modName = symbols["modules"][targetName]
        try:
            modObj = importlib.import_module(modName)
            for eachAttr in dir(modObj):
                if eachAttr.startswith("_"):
                    continue
                if not eachAttr.lower().startswith(lowerPrefix):
                    continue
                if eachAttr in seen:
                    continue
                seen.add(eachAttr)
                attrObj = getattr(modObj, eachAttr, None)
                if callable(attrObj):
                    kind = "function"
                else:
                    kind = "property"
                items.append({
                    "name": eachAttr,
                    "kind": kind,
                    "detail": f"{modName}.{eachAttr}",
                })
        except Exception:
            return []
    else:
        resolvedTypeName = symbols["varTypes"].get(targetName)
        if resolvedTypeName is None and targetName in BUILTIN_TYPE_MAP:
            resolvedTypeName = targetName

        if resolvedTypeName in BUILTIN_TYPE_MAP:
            pyType = BUILTIN_TYPE_MAP[resolvedTypeName]
            for eachAttr in dir(pyType):
                if eachAttr.startswith("_"):
                    continue
                if not eachAttr.lower().startswith(lowerPrefix):
                    continue
                if eachAttr in seen:
                    continue
                seen.add(eachAttr)
                attrObj = getattr(pyType, eachAttr, None)
                if callable(attrObj):
                    kind = "function"
                else:
                    kind = "property"
                items.append({
                    "name": eachAttr,
                    "kind": kind,
                    "detail": f"{resolvedTypeName}.{eachAttr}",
                })
        elif resolvedTypeName in symbols["classes"]:
            for eachMethod in symbols["classes"][resolvedTypeName]["methods"]:
                if not eachMethod.lower().startswith(lowerPrefix):
                    continue
                if eachMethod in seen:
                    continue
                seen.add(eachMethod)
                items.append({
                    "name": eachMethod,
                    "kind": "function",
                    "detail": f"{resolvedTypeName}.{eachMethod}",
                })

    items.sort(key = lambda entry: entry["name"].lower())
    return items[:MAX_SUGGESTIONS]


def completeCode(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> list[dict]:
    """
    Generate static Python code completions at the given 1-based line and 0-based column.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based cursor line.
            - columnOffset (int): 0-based cursor column within that line.
    Returns:
        list[dict]: Completion candidates [{name, kind, detail}].
    """

    lines = code.splitlines()
    if lineNumber < 1 or lineNumber > len(lines):
        lineText = ""
    else:
        lineText = lines[lineNumber - 1][:max(0, columnOffset)]

    tree = _parseSafeAst(code, lineNumber)
    symbols = _collectSymbols(tree)
    if tree is None:
        symbols["names"] = _collectWordNames(code)

    dotMatch = DOT_CONTEXT_RE.search(lineText)
    if dotMatch is not None:
        return _attributeSuggestionsFor(dotMatch.group(1), dotMatch.group(2), symbols)

    bareMatch = BARE_CONTEXT_RE.search(lineText)
    prefix = ""
    if bareMatch is not None:
        prefix = bareMatch.group(1)

    if not prefix:
        return []

    lowerPrefix = prefix.lower()
    suggestions: list[dict] = []
    # A candidate equal to the typed word would insert nothing and only sit in the way.
    seen: set[str] = {prefix}

    for eachName, eachKind in symbols["names"].items():
        if eachName.lower().startswith(lowerPrefix) and eachName not in seen:
            seen.add(eachName)
            suggestions.append({
                "name": eachName,
                "kind": eachKind,
                "detail": "in file",
            })

    for eachKeyword in keyword.kwlist:
        if eachKeyword.lower().startswith(lowerPrefix) and eachKeyword not in seen:
            seen.add(eachKeyword)
            suggestions.append({
                "name": eachKeyword,
                "kind": "keyword",
                "detail": "keyword",
            })

    for eachBuiltin in dir(builtins):
        if eachBuiltin.startswith("_"):
            continue
        if eachBuiltin.lower().startswith(lowerPrefix) and eachBuiltin not in seen:
            seen.add(eachBuiltin)
            builtinObj = getattr(builtins, eachBuiltin, None)
            if callable(builtinObj):
                kind = "function"
            else:
                kind = "variable"
            if isinstance(builtinObj, type):
                kind = "class"
            suggestions.append({
                "name": eachBuiltin,
                "kind": kind,
                "detail": "builtin",
            })

    suggestions.sort(key = lambda entry: _suggestionSortKey(entry, prefix))
    return suggestions[:MAX_SUGGESTIONS]


def _suggestionSortKey(
    entry: dict,
    prefix: str,
) -> tuple[int, str]:
    """
    Order exact-case prefix matches before case-insensitive matches.

    Parameters:
        Mandatory:
            - entry (dict): Completion candidate dict.
            - prefix (str): Typed prefix string.
    Returns:
        tuple[int, str]: Sort key (priorityTier, lowercaseName).
    """

    tier = 1
    if entry["name"].startswith(prefix):
        tier = 0
    return (tier, entry["name"].lower())


def _extractWordAtCursor(
    lineText: str,
    columnOffset: int,
) -> tuple[str | None, str]:
    """
    Extract an optional dot-qualifier and identifier surrounding columnOffset.

    Parameters:
        Mandatory:
            - lineText (str): Single line of Python source code.
            - columnOffset (int): 0-based cursor column.
    Returns:
        tuple[str | None, str]: (qualifierOrNone, identifierName).
    """

    if not lineText:
        return None, ""

    index = min(max(0, columnOffset), len(lineText))
    if index == len(lineText) and index > 0 and not IDENT_CHAR_RE.match(lineText[index - 1 : index]):
        return None, ""
    if index > 0 and (index == len(lineText) or not IDENT_CHAR_RE.match(lineText[index : index + 1])):
        if IDENT_CHAR_RE.match(lineText[index - 1 : index]):
            index -= 1

    if not IDENT_CHAR_RE.match(lineText[index : index + 1]):
        return None, ""

    start = index
    while start > 0 and IDENT_CHAR_RE.match(lineText[start - 1 : start]):
        start -= 1

    end = index + 1
    while end < len(lineText) and IDENT_CHAR_RE.match(lineText[end : end + 1]):
        end += 1

    word = lineText[start:end]
    qualifier: str | None = None
    beforeWord = lineText[:start].rstrip()
    if beforeWord.endswith("."):
        dotPrefixMatch = BARE_CONTEXT_RE.search(beforeWord[:-1].rstrip())
        if dotPrefixMatch is not None:
            qualifier = dotPrefixMatch.group(1)

    return qualifier, word


def _trimDocstring(rawDoc: str | None) -> str:
    """
    Normalize and bound a Python docstring for clean popover display.

    Parameters:
        Mandatory:
            - rawDoc (str | None): Raw docstring text.
    Returns:
        str: Trimmed docstring text.
    """

    if not rawDoc:
        return ""

    cleaned = inspect.cleandoc(rawDoc)
    lines = cleaned.splitlines()
    if len(lines) > MAX_DOC_LINES:
        lines = lines[:MAX_DOC_LINES] + ["..."]

    return "\n".join(lines)


def _formatObjectInfo(
    displayName: str,
    targetObj: object,
) -> dict:
    """
    Format signature and docstring metadata for a live Python object.

    Parameters:
        Mandatory:
            - displayName (str): Qualified or bare symbol name.
            - targetObj (object): Python builtin, function, class, or module.
    Returns:
        dict: {name, kind, signature, doc}.
    """

    kind = "variable"
    signature = displayName
    if isinstance(targetObj, type):
        kind = "class"
    elif callable(targetObj):
        kind = "function"
    elif inspect.ismodule(targetObj):
        kind = "module"

    if callable(targetObj):
        try:
            signature = f"{displayName}{inspect.signature(targetObj)}"
        except (TypeError, ValueError):
            signature = f"{displayName}(...)"

    return {
        "name": displayName,
        "kind": kind,
        "signature": signature,
        "doc": _trimDocstring(inspect.getdoc(targetObj)),
    }


def inspectSymbol(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> dict | None:
    """
    Resolve documentation and signature for the Python symbol under the cursor.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based cursor line.
            - columnOffset (int): 0-based cursor column.
    Returns:
        dict | None: Symbol documentation payload or None if unresolved.
    """

    lines = code.splitlines()
    if lineNumber < 1 or lineNumber > len(lines):
        return None

    qualifier, word = _extractWordAtCursor(lines[lineNumber - 1], columnOffset)
    if not word:
        return None

    tree = _parseSafeAst(code, lineNumber)
    symbols = _collectSymbols(tree)

    if qualifier is not None:
        if qualifier in symbols["modules"]:
            modName = symbols["modules"][qualifier]
            try:
                modObj = importlib.import_module(modName)
                target = getattr(modObj, word, None)
                if target is not None:
                    return _formatObjectInfo(f"{modName}.{word}", target)
            except Exception:
                return None

        resolvedType = symbols["varTypes"].get(qualifier)
        if resolvedType is None and qualifier in BUILTIN_TYPE_MAP:
            resolvedType = qualifier
        if resolvedType in BUILTIN_TYPE_MAP:
            pyType = BUILTIN_TYPE_MAP[resolvedType]
            target = getattr(pyType, word, None)
            if target is not None:
                return _formatObjectInfo(f"{resolvedType}.{word}", target)
        return None

    if word in symbols["functions"]:
        funcInfo = symbols["functions"][word]
        return {
            "name": word,
            "kind": "function",
            "signature": funcInfo["signature"],
            "doc": _trimDocstring(funcInfo["doc"]),
        }

    if word in symbols["classes"]:
        classInfo = symbols["classes"][word]
        return {
            "name": word,
            "kind": "class",
            "signature": f"class {word}",
            "doc": _trimDocstring(classInfo["doc"]),
        }

    if word in symbols["modules"]:
        modName = symbols["modules"][word]
        try:
            modObj = importlib.import_module(modName)
            return _formatObjectInfo(modName, modObj)
        except Exception:
            return None

    builtinTarget = getattr(builtins, word, None)
    if builtinTarget is not None:
        return _formatObjectInfo(word, builtinTarget)

    return None


def _runCli() -> None:
    """
    Read a static analysis JSON request from stdin and write the JSON result.
    """

    payload = json.loads(sys.stdin.read() or "{}")
    action = payload.get("action", "complete")
    code = str(payload.get("code", ""))
    lineNumber = int(payload.get("line", 1))
    columnOffset = int(payload.get("column", 0))

    if action == "complete":
        result = {"suggestions": completeCode(code, lineNumber, columnOffset)}
    elif action == "inspect":
        result = {"symbol": inspectSymbol(code, lineNumber, columnOffset)}
    else:
        result = {"error": f"Unknown analyzer action: {action}"}

    sys.stdout.write(json.dumps(result))


if __name__ == "__main__":
    _runCli()
