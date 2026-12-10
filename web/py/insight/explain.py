"""
Turns an exception (or the step limit) into a card for the Frames panel: which part of the line
failed, why, and what to try. Every text is plain English for a beginner.
"""

import ast
import types

from .errorSpan import findFailingPart, findOrigin
from .errorTools import ErrorContext
from .explainLookup import (
    explainAttributeError,
    explainIndexError,
    explainKeyError,
    explainNameError,
)
from .explainValues import (
    explainRecursionError,
    explainTypeError,
    explainValueError,
    explainZeroDivisionError,
)
from .sourceMap import SourceMap

EXPLAINERS = {
    "IndexError": explainIndexError,
    "KeyError": explainKeyError,
    "NameError": explainNameError,
    "UnboundLocalError": explainNameError,
    "AttributeError": explainAttributeError,
    "ZeroDivisionError": explainZeroDivisionError,
    "TypeError": explainTypeError,
    "ValueError": explainValueError,
    "RecursionError": explainRecursionError,
}


def explainException(sourceMap: SourceMap, frame: types.FrameType, excInfo: tuple) -> dict:
    """
    The error card for an exception raised in a user frame.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - frame (FrameType): The frame at its exception event.
            - excInfo (tuple): (type, value, traceback).
    Returns:
        dict: {"type", "span", "why", "hint", "origin"}; span is [start, end] in characters on the
        line or None; origin is {"func", "line"} when the error began in a deeper function.
    """

    excType, excValue, traceback = excInfo
    span, node = findFailingPart(sourceMap, frame)
    context = ErrorContext(sourceMap, frame, node, excValue)

    explainer = EXPLAINERS.get(excType.__name__)
    if explainer is None:
        details = {"why": str(excValue) or excType.__name__, "hint": ""}
    else:
        details = explainer(context)

    origin = None
    found = findOrigin(traceback, frame)
    if found is not None:
        origin = {"func": found[0], "line": found[1]}

    spanList = None
    if span is not None:
        spanList = list(span)
    return {
        "type": excType.__name__,
        "span": spanList,
        "why": details["why"],
        "hint": details["hint"],
        "origin": origin,
    }


def explainStepLimit(sourceMap: SourceMap, frame: types.FrameType, maxSteps: int) -> dict:
    """
    The card for a program that ran out of steps, usually an endless loop.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - frame (FrameType): The frame running when the limit hit.
            - maxSteps (int): The step limit.
    Returns:
        dict: Same shape as explainException.
    """

    why = f"The program ran {maxSteps} steps and still hadn't finished."
    hint = "Look for a loop that never ends."
    loops = sourceMap.enclosingLoops(frame.f_lineno)
    if loops:
        loop = loops[-1]
        if isinstance(loop, ast.While):
            why += f" It was inside the `while` loop on line {loop.lineno}."
            hint = (
                f"Make sure something inside the loop changes what `{sourceMap.sourceOf(loop.test)}` "
                "depends on, so it eventually becomes False."
            )
        else:
            why += f" It was inside the `for` loop on line {loop.lineno}."
            hint = "Check the loop isn't running over a huge range, or growing the list it loops over."

    return {"type": "StepLimit", "span": None, "why": why, "hint": hint, "origin": None}
