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

    span = sourceMap.spanOnLine(statement.test, entry["line"])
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
        loop["count"] = count + 1
        loop["value"] = shortRepr(LineEvaluator(frame).visit(statement.target))

    iterable = LineEvaluator(frame).visit(statement.iter)
    if iterable is not UNKNOWN and type(iterable) in SEQUENCE_TYPES:
        addLoopItems(loop, iterable)

    entry["loop"] = loop
    return not isDone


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
