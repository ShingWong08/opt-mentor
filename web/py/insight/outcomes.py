"""
What a line did, known only once the next line in its frame starts: which way an if or while
went, and which item a for loop picked up. The next step patches these into the step before it.
"""

import ast
import types

from .evaluator import LineEvaluator
from .safeValues import UNKNOWN, shortRepr
from .sourceMap import SourceMap, isLineInBlock

# Items the loop strip shows around the current one; more would not fit side by side.
MAX_LOOP_ITEMS = 7
# Iterables whose items can be read by position without running user code.
SEQUENCE_TYPES = (str, list, tuple, range)
# A dict's keys(), values() and items(): read in order, like a list of their items.
DICT_VIEW_TYPES = (type({}.keys()), type({}.values()), type({}.items()))
# Built-ins whose items can be worked out again from their arguments, without touching the
# iterator the loop is using: enumerate(A) gives (0, A[0]), (1, A[1]), ...
REMADE_CALLS = (enumerate, zip, reversed)
# Bigger data is not copied on every round just to draw seven of its items.
MAX_COPIED_ITEMS = 1000


def addBranchOutcome(
    sourceMap: SourceMap,
    entry: dict,
    statement: ast.If | ast.While,
    nextLine: int,
) -> None:
    """
    Record which way an if or while went, and cover its condition with True or False when the
    evaluator could not work it out before the line ran.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - entry (dict): The step that ran the condition; gets "branch" and maybe a part.
            - statement (ast.If | ast.While): The statement it ran.
            - nextLine (int): The line its frame went to next.
    """

    isTaken = isLineInBlock(statement.body, nextLine)
    kind = "if"
    if isinstance(statement, ast.While):
        kind = "while"
    entry["branch"] = {"kind": kind, "taken": isTaken}

    span = sourceMap.placeIn(statement.test, entry["line"], entry.get("endLine", entry["line"]))
    if span is None:
        return
    # A condition the evaluator knew already has its box, in its place in the evaluation order.
    for eachPart in entry["parts"]:
        if (eachPart["start"], eachPart["end"]) == span:
            return
    entry["parts"].append({"start": span[0], "end": span[1], "text": str(isTaken), "kind": "bool"})


def addLoopOutcome(
    sourceMap: SourceMap,
    entry: dict,
    statement: ast.For,
    frame: types.FrameType,
    count: int,
    iterable: object,
) -> bool:
    """
    Record the item a for loop picked up, or that it ran out of items.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - entry (dict): The step that ran the for line; gets "loop".
            - statement (ast.For): The loop.
            - frame (FrameType): The frame, now stopped on the next line.
            - count (int): Items the loop gave before this step.
            - iterable (object): What the loop goes through, as its line produced it, e.g. the
              list returned by sorted(x); UNKNOWN to work it out from the frame.
    Returns:
        bool: True when the loop picked up an item, False when it ended.
    """

    isDone = not isLineInBlock(statement.body, frame.f_lineno)
    loop = {
        "name": sourceMap.sourceOf(statement.target),
        "source": sourceMap.sourceOf(statement.iter),
        "count": count,
        "done": isDone,
    }

    if not isDone:
        evaluator = LineEvaluator(frame)
        loop["count"] = count + 1
        loop["value"] = shortRepr(evaluator.visit(statement.target))
        lines = (entry["line"], entry.get("endLine", entry["line"]))
        loop["targetParts"] = targetPartsOf(sourceMap, evaluator, statement.target, lines)

    # The items of a dict or of enumerate(A) have no positions of their own to show.
    showPositions = True
    if iterable is UNKNOWN:
        iterable = LineEvaluator(frame).visit(statement.iter)
    if iterable is UNKNOWN:
        iterable = itemsOfCall(LineEvaluator(frame), statement.iter)
        showPositions = False
    isDict = type(iterable) is dict or type(iterable) in DICT_VIEW_TYPES
    if isDict and len(iterable) <= MAX_COPIED_ITEMS:
        iterable = list(iterable)
        showPositions = False
    if iterable is not UNKNOWN and type(iterable) in SEQUENCE_TYPES:
        addLoopItems(loop, iterable)
        if "items" in loop and not showPositions:
            loop["showPositions"] = False

    entry["loop"] = loop
    return not isDone


def targetPartsOf(
    sourceMap: SourceMap,
    evaluator: LineEvaluator,
    target: ast.expr,
    lines: tuple[int, int],
) -> list[dict]:
    """
    The values the loop variables got this round, placed where they sit on the line, so
    for k, v in d.items() can be shown as for 'Dog', 2 in d.items().

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - evaluator (LineEvaluator): Reads the frame's variables.
            - target (ast.expr): The loop's target, e.g. a name or a tuple of names.
            - lines (tuple[int, int]): The first and last line of the for header.
    Returns:
        list[dict]: {"start", "end", "text", "name"} per name, in order; one part over the
        whole target, without a name, when it is not a name or a flat tuple of names; [] when
        a value has no plain text or the target is not on the line.
    """

    names = [target]
    if isinstance(target, (ast.Tuple, ast.List)):
        names = target.elts

    parts = []
    for eachName in names:
        span = sourceMap.placeIn(eachName, lines[0], lines[1])
        text = shortRepr(evaluator.visit(eachName))
        if not isinstance(eachName, ast.Name) or span is None or text is None:
            parts = []
            break
        parts.append({"start": span[0], "end": span[1], "text": text, "name": eachName.id})
    if parts:
        return parts

    # e.g. for i, (a, b) in ...: the item as a whole goes in place of the target.
    span = sourceMap.placeIn(target, lines[0], lines[1])
    text = shortRepr(evaluator.visit(target))
    if span is None or text is None:
        return []
    return [{"start": span[0], "end": span[1], "text": text}]


def itemsOfCall(evaluator: LineEvaluator, node: ast.expr) -> list | object:
    """
    The items of enumerate(A), zip(A, B) or reversed(A), made again from their arguments, so
    the strip can show them; the loop's own iterator is never touched.

    Parameters:
        Mandatory:
            - evaluator (LineEvaluator): Reads the frame's variables.
            - node (ast.expr): What the loop goes through.
    Returns:
        list | object: The items, or UNKNOWN when node is not such a call on plain sequences.
    """

    if not isinstance(node, ast.Call) or node.keywords:
        return UNKNOWN
    function = evaluator.visit(node.func)
    isRemade = False
    for eachCall in REMADE_CALLS:
        if function is eachCall:
            isRemade = True
    if not isRemade:
        return UNKNOWN

    arguments = []
    for eachArgument in node.args:
        value = evaluator.visit(eachArgument)
        if type(value) in SEQUENCE_TYPES and len(value) <= MAX_COPIED_ITEMS:
            arguments.append(value)
        elif function is enumerate and type(value) is int and len(arguments) == 1:
            arguments.append(value)
        else:
            return UNKNOWN
    if not arguments:
        return UNKNOWN
    return list(function(*arguments))


def addLoopItems(loop: dict, iterable: str | list | tuple | range) -> None:
    """
    Add the items around the current one, so the page can draw the loop walking the sequence.
    Nothing is added when an item is not plain data, or when the sequence changed during the
    loop and its items no longer line up with the count.

    Parameters:
        Mandatory:
            - loop (dict): The loop record; gets "items", "start" and "length".
            - iterable (str | list | tuple | range): What the loop goes through.
    """

    length = len(iterable)
    if loop["done"]:
        start = max(0, length - MAX_LOOP_ITEMS)
    else:
        current = loop["count"] - 1
        if current >= length or shortRepr(iterable[current]) != loop["value"]:
            return
        start = min(max(0, current - MAX_LOOP_ITEMS // 2), max(0, length - MAX_LOOP_ITEMS))

    items = []
    for index in range(start, min(length, start + MAX_LOOP_ITEMS)):
        text = shortRepr(iterable[index])
        if text is None:
            return
        items.append(text)

    loop["items"] = items
    loop["start"] = start
    loop["length"] = length
    # A range's positions would only repeat its numbers, so the strip leaves them out.
    loop["showPositions"] = type(iterable) is not range
