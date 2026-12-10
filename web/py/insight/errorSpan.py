"""
Which part of a line raised: CPython keeps a source range for every bytecode instruction, so the
instruction a frame stopped on points at the exact expression, e.g. nums[i] in total += nums[i].
"""

import ast
from itertools import islice
import types

from .sourceMap import SourceMap

# Bytes per bytecode code unit; co_positions() has one entry per unit.
CODE_UNIT_BYTES = 2


def findFailingPart(
    sourceMap: SourceMap,
    frame: types.FrameType,
) -> tuple[tuple[int, int] | None, ast.expr | None]:
    """
    The expression a frame was running when it raised.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - frame (FrameType): The frame at its exception event.
    Returns:
        tuple: ((start, end) in characters on frame.f_lineno, the matching ast node); either is
        None when the instruction has no single-line position.
    """

    position = next(islice(frame.f_code.co_positions(), frame.f_lasti // CODE_UNIT_BYTES, None), None)
    if position is None:
        return None, None

    startLine, endLine, startColumn, endColumn = position
    lineNo = frame.f_lineno
    if startLine != lineNo or endLine != lineNo or startColumn is None or endColumn is None:
        return None, None

    span = (sourceMap.charColumn(lineNo, startColumn), sourceMap.charColumn(lineNo, endColumn))
    return span, findNodeAt(sourceMap, lineNo, startColumn, endColumn)


def findNodeAt(
    sourceMap: SourceMap,
    lineNo: int,
    startColumn: int,
    endColumn: int,
) -> ast.expr | None:
    """
    The expression node that covers exactly a byte range of one line.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script.
            - lineNo (int): 1-based line.
            - startColumn (int): Start, in UTF-8 bytes as co_positions() gives it.
            - endColumn (int): End, in UTF-8 bytes.
    Returns:
        ast.expr | None: The outermost such node, or None.
    """

    for eachNode in ast.walk(sourceMap.tree):
        if not isinstance(eachNode, ast.expr):
            continue
        if eachNode.lineno != lineNo or eachNode.end_lineno != lineNo:
            continue
        if eachNode.col_offset == startColumn and eachNode.end_col_offset == endColumn:
            return eachNode
    return None


def findOrigin(
    traceback: types.TracebackType | None,
    frame: types.FrameType,
) -> tuple[str, int] | None:
    """
    Where an error that reached this frame first happened, when that was in a deeper function
    of the user's script.

    Parameters:
        Mandatory:
            - traceback (TracebackType | None): The exception's traceback; its first entry is frame.
            - frame (FrameType): The frame the error has reached.
    Returns:
        tuple[str, int] | None: (function name, line) of the deepest user frame, or None when
        the error started in this frame.
    """

    origin = None
    cursor = traceback
    while cursor is not None:
        cursorFrame = cursor.tb_frame
        if cursorFrame is not frame and cursorFrame.f_code.co_filename == "<main>":
            origin = (cursorFrame.f_code.co_name, cursor.tb_lineno)
        cursor = cursor.tb_next
    return origin
