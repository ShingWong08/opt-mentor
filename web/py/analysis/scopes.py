"""
Collect Python's scopes (module, class, function, lambda) and the names bound in each.
visibleNames.py reads them for a given line.
"""

import ast
import sys

from .definitions import FUNCTION_NODES, readSelfName
from .stdlibAccess import describeObjectKind, resolveImportedPath
from .symbolModel import Scope, Symbols

SCOPE_NODES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)
SCOPE_KINDS = {ast.ClassDef: "class", ast.Lambda: "lambda"}


def collectScopes(
    tree: ast.Module,
    symbols: Symbols,
) -> None:
    """
    Fill symbols.scopes: the module, then every class, function and lambda inside it.

    Parameters:
        Mandatory:
            - tree (ast.Module): The parsed file.
            - symbols (Symbols): Filled in place.
    """

    # The module scope covers every line, however long the file.
    addScope(tree, Scope(kind = "module", startLine = 1, endLine = sys.maxsize), symbols)


def addScope(
    node: ast.AST,
    scope: Scope,
    symbols: Symbols,
) -> None:
    """
    Record a scope's names, then the scopes nested in it, outer first.

    Parameters:
        Mandatory:
            - node (ast.AST): The module, class, function or lambda.
            - scope (Scope): Its scope, names still empty.
            - symbols (Symbols): Filled in place.
    """

    symbols.scopes.append(scope)
    pending = list(ast.iter_child_nodes(node))
    while pending:
        eachNode = pending.pop()
        bindNames(eachNode, scope)
        if not isinstance(eachNode, SCOPE_NODES):
            pending.extend(ast.iter_child_nodes(eachNode))
            continue

        innerScope = Scope(
            kind = SCOPE_KINDS.get(type(eachNode), "function"),
            startLine = eachNode.lineno,
            endLine = eachNode.end_lineno or eachNode.lineno,
        )
        if isinstance(node, ast.ClassDef) and eachNode in node.body:
            innerScope.selfName = readSelfName(eachNode)
            innerScope.className = node.name
        addScope(eachNode, innerScope, symbols)


def bindNames(
    node: ast.AST,
    scope: Scope,
) -> None:
    """
    Record the name a node binds in the scope it sits in.

    Parameters:
        Mandatory:
            - node (ast.AST): Any node of the scope's body.
            - scope (Scope): Filled in place.
    """

    if isinstance(node, FUNCTION_NODES):
        scope.names[node.name] = "function"
    elif isinstance(node, ast.ClassDef):
        scope.names[node.name] = "class"
    elif isinstance(node, ast.Import):
        for eachAlias in node.names:
            scope.names[eachAlias.asname or eachAlias.name.split(".")[0]] = "module"
    elif isinstance(node, ast.ImportFrom) and node.module:
        for eachAlias in node.names:
            if eachAlias.name != "*":
                target = resolveImportedPath(f"{node.module}.{eachAlias.name}")
                scope.names[eachAlias.asname or eachAlias.name] = describeObjectKind(target)
    elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
        scope.names.setdefault(node.id, "variable")
    elif isinstance(node, ast.arg):
        scope.names.setdefault(node.arg, "param")
    elif isinstance(node, (ast.ExceptHandler, ast.MatchAs, ast.MatchStar)) and node.name:
        scope.names.setdefault(node.name, "variable")
