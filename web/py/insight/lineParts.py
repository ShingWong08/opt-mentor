"""
The values to draw over the line that is about to run: one small record per sub-expression,
e.g. a.isdigit() -> False, in the order Python evaluates them.
"""

import ast
import types

from .evaluator import LineEvaluator
from .safeValues import UNKNOWN, shortRepr, valueKind
from .sourceMap import SourceMap

# More boxes than this crowd the line; the innermost ones are kept because they come first.
MAX_PARTS = 12
# A box over these would only repeat what the line already says.
SKIPPED_NODES = (ast.Constant, ast.JoinedStr, ast.FormattedValue)
# A container's contents are drawn in the Variables view, so a box over its name or literal
# would only be noise; values taken out of it still get a box.
CONTAINER_NODES = (ast.Name, ast.List, ast.Tuple, ast.Set, ast.Dict)
# Dict keys the page can match against the keys it draws: the same JSON values the tracer sends.
MATCHABLE_KEY_TYPES = (str, int, bool, type(None))
# The tracer sends bigger ints as text, so a key past this would never match.
JS_MAX_SAFE_INT = 2**53 - 1


def expressionsOf(statement: ast.stmt) -> list[ast.expr]:
    """
    The expressions a statement evaluates when it runs, outside its body.

    Parameters:
        Mandatory:
            - statement (ast.stmt): The statement on a line.
    Returns:
        list[ast.expr]: e.g. the test of an if, the value of an assignment, what a for loop goes
        through; [] when there are none.
    """

    if isinstance(statement, (ast.If, ast.While, ast.Assert)):
        return [statement.test]
    # Only what the loop goes through: the loop variable's new value comes from the next event,
    # and "for 2 in range(6):" would not read as Python anyway.
    if isinstance(statement, ast.For):
        return [statement.iter]

    expressions = []
    if isinstance(statement, (ast.Expr, ast.Assign, ast.AugAssign, ast.AnnAssign, ast.Return)):
        if statement.value is not None:
            expressions.append(statement.value)

    targets = []
    if isinstance(statement, (ast.Assign, ast.Delete)):
        targets = statement.targets
    elif isinstance(statement, (ast.AugAssign, ast.AnnAssign)):
        targets = [statement.target]
    for eachTarget in targets:
        expressions.extend(indexesOf(eachTarget))
    return expressions


def indexesOf(target: ast.expr) -> list[ast.expr]:
    """
    The positions an assignment writes to, so they can be worked out to numbers. The target
    itself gets no value: it is about to be replaced.

    Parameters:
        Mandatory:
            - target (ast.expr): An assignment or del target.
    Returns:
        list[ast.expr]: The index expressions in it, outer container first; [] for a plain name.
    Example:
        arr[j], grid[r][c] -> [j, r, c]
    """

    if isinstance(target, ast.Subscript):
        return indexesOf(target.value) + [target.slice]
    if isinstance(target, ast.Starred):
        return indexesOf(target.value)
    if not isinstance(target, (ast.Tuple, ast.List)):
        return []

    indexes = []
    for eachTarget in target.elts:
        indexes.extend(indexesOf(eachTarget))
    return indexes


def makePart(
    sourceMap: SourceMap,
    node: ast.expr,
    lineNo: int,
    value: object,
    kind: str = "",
) -> dict | None:
    """
    One box to draw: where it goes on the line and what it says.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - node (ast.expr): The expression the value belongs to.
            - lineNo (int): The line being described.
            - value (object): Its value.
        Optional:
            - kind (str): Overrides the kind taken from the value, e.g. "item".
        Default:
            - kind: ""
    Returns:
        dict | None: {start, end, text, kind}; None when the node spans lines or the value
        is not plain data.
    """

    span = sourceMap.spanOnLine(node, lineNo)
    text = shortRepr(value)
    if span is None or text is None:
        return None

    if not kind:
        kind = valueKind(value)
    return {"start": span[0], "end": span[1], "text": text, "kind": kind}


def readFrom(node: ast.expr, evaluator: LineEvaluator, valueByNode: dict) -> dict:
    """
    The variable a value is read from, so the page can light it up as the value appears: a
    variable, or one item of a list, tuple or dict a variable holds.

    Parameters:
        Mandatory:
            - node (ast.expr): The expression the value belongs to.
            - evaluator (LineEvaluator): The evaluator that worked the line out.
            - valueByNode (dict): Each expression it worked out -> its value.
    Returns:
        dict: {"name"}, plus "key" when one item is read; {} when the value is worked out
        rather than read, or comes from a name the line binds itself (name := ...).
    Example:
        j -> {"name": "j"}; arr[-1] with 7 items -> {"name": "arr", "key": 6}
    """

    holder = node
    if isinstance(node, ast.Subscript):
        holder = node.value
    if not isinstance(holder, ast.Name) or holder.id in evaluator.boundNames:
        return {}

    place = {"name": holder.id}
    if holder is node:
        return place

    container = valueByNode.get(holder, UNKNOWN)
    key = valueByNode.get(node.slice, UNKNOWN)
    if isinstance(container, (list, tuple)) and type(key) is int:
        if key < 0:
            key += len(container)
        if 0 <= key < len(container):
            place["key"] = key
    elif type(container) is dict and type(key) in MATCHABLE_KEY_TYPES:
        if type(key) is not int or abs(key) <= JS_MAX_SAFE_INT:
            place["key"] = key
    return place


def describeLine(sourceMap: SourceMap, frame: types.FrameType) -> list[dict]:
    """
    The value boxes for the statement a frame is about to run.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - frame (FrameType): The paused frame.
    Returns:
        list[dict]: Parts in evaluation order, at most MAX_PARTS, no two over the same text.
        A part read from a variable also names it (see readFrom).
    """

    lineNo = frame.f_lineno
    statement = sourceMap.statementByLine.get(lineNo)
    if statement is None:
        return []

    evaluator = LineEvaluator(frame)
    for eachExpression in expressionsOf(statement):
        evaluator.visit(eachExpression)

    valueByNode = {}
    for eachNode, eachValue in evaluator.values:
        valueByNode[eachNode] = eachValue

    parts = []
    seenSpans = set()
    for eachNode, eachValue in evaluator.values:
        if isinstance(eachNode, SKIPPED_NODES):
            continue
        # range(n - 1) would turn into "range(0, 6)" and change shape; its numbers get boxes.
        if isinstance(eachValue, range):
            continue
        part = makePart(sourceMap, eachNode, lineNo, eachValue)
        if part is None:
            continue
        if part["kind"] == "obj" and isinstance(eachNode, CONTAINER_NODES):
            continue
        span = (part["start"], part["end"])
        if span in seenSpans:
            continue
        seenSpans.add(span)
        part.update(readFrom(eachNode, evaluator, valueByNode))
        parts.append(part)

    return parts[:MAX_PARTS]
