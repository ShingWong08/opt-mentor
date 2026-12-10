"""
Insight for the Frames panel: values over the line about to run, loop items and branch results,
and plain-language error explanations. The tracer owns one LineInsight per run.
"""

import ast
import types

from .explain import explainException, explainStepLimit
from .explainSyntax import explainSyntaxError
from .lineParts import describeLine
from .outcomes import addBranchOutcome, addLoopOutcome
from .sourceMap import SourceMap, isLineInBlock

# What the tracer imports; explainSyntaxError is used before any LineInsight exists.
__all__ = ["LineInsight", "explainSyntaxError"]

class LineInsight:
    """
    Adds "parts" (value boxes), "branch" and "loop" to line steps, and "error" cards.
    State is kept per frame, so a call in the middle of a line does not mix up its outcome.
    """

    def __init__(self, code: str) -> None:
        """
        Parameters:
            Mandatory:
                - code (str): The script being traced; it already compiled.
        """

        self.sourceMap = SourceMap(code)
        # The last line step of each frame whose outcome is not known yet.
        self.pendingByFrame: dict[types.FrameType, dict] = {}
        self.lastLineByFrame: dict[types.FrameType, int] = {}
        # Items each running for loop has given, by (frame, line of the for).
        self.loopCounts: dict[tuple[types.FrameType, int], int] = {}

    def annotate(self, entry: dict, frame: types.FrameType) -> None:
        """
        Add "parts" to a step_line entry and finish the outcome of the frame's previous step.
        Never raises: a failure here must not stop the trace, the entry just has no boxes.

        Parameters:
            Mandatory:
                - entry (dict): The step being recorded.
                - frame (FrameType): The frame stopped on entry["line"].
        """

        try:
            self.finishPrevious(frame)
            self.restartLoopIfEntered(frame)
            parts = describeLine(self.sourceMap, frame)
        except Exception:
            # The step then shows its plain line; the trace itself must go on.
            parts = []

        entry["parts"] = parts
        self.pendingByFrame[frame] = entry
        self.lastLineByFrame[frame] = frame.f_lineno

    def annotateError(self, entry: dict, frame: types.FrameType, excInfo: tuple) -> None:
        """
        Add an "error" card (what failed, why, what to try) to an exception entry, and the
        values of the failing line, so the card can show e.g. 'ab4' + 1.
        Never raises; without the card the page falls back to the plain message.

        Parameters:
            Mandatory:
                - entry (dict): The exception step.
                - frame (FrameType): The frame that raised.
                - excInfo (tuple): (type, value, traceback).
        """

        try:
            entry["error"] = explainException(self.sourceMap, frame, excInfo)
            entry["parts"] = describeLine(self.sourceMap, frame)
        except Exception:
            return

    def annotateLimit(self, entry: dict, frame: types.FrameType, maxSteps: int) -> None:
        """
        Add an "error" card to the step-limit entry.

        Parameters:
            Mandatory:
                - entry (dict): The instruction_limit_reached step.
                - frame (FrameType): The frame running when the limit hit.
                - maxSteps (int): The limit.
        """

        try:
            entry["error"] = explainStepLimit(self.sourceMap, frame, maxSteps)
        except Exception:
            return

    def finishPrevious(self, frame: types.FrameType) -> None:
        """
        Patch the frame's previous line step with what its line did, now that the frame has
        moved on (to another line, or out of the function).

        Parameters:
            Mandatory:
                - frame (FrameType): The frame of the event now being recorded.
        """

        entry = self.pendingByFrame.pop(frame, None)
        if entry is None or "parts" not in entry:
            return
        statement = self.sourceMap.statementByLine.get(entry["line"])

        if isinstance(statement, (ast.If, ast.While)):
            addBranchOutcome(self.sourceMap, entry, statement, frame.f_lineno)
        elif isinstance(statement, ast.For):
            key = (frame, entry["line"])
            count = self.loopCounts.get(key, 0)
            if addLoopOutcome(self.sourceMap, entry, statement, frame, count):
                self.loopCounts[key] = count + 1
            else:
                self.loopCounts.pop(key, None)

    def restartLoopIfEntered(self, frame: types.FrameType) -> None:
        """
        Start a for loop's item count again when its line is reached from outside its body,
        e.g. an inner loop on the next round of the outer one, or after a break.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame stopped on the line being recorded.
        """

        lineNo = frame.f_lineno
        statement = self.sourceMap.statementByLine.get(lineNo)
        if not isinstance(statement, ast.For):
            return

        lastLine = self.lastLineByFrame.get(frame)
        if lastLine is not None and isLineInBlock(statement.body, lastLine):
            return
        self.loopCounts[(frame, lineNo)] = 0
