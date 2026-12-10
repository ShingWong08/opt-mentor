"""
Insight for the Steps view: the values each line really had, loop items and branch results,
what a call passed in and gave back, and plain-language error explanations. The tracer owns one
LineInsight per run and calls it on every event it records.
"""

import ast
import inspect
import types

from .evaluator import LineEvaluator
from .explain import explainException, explainStepLimit
from .explainSyntax import explainSyntaxError
from .explainValues import OPERATOR_SYMBOLS
from .outcomes import addBranchOutcome, addLoopOutcome
from .recorder import ValueRecorder, Window, cellText, operationAt
from .safeValues import UNKNOWN, shortRepr, valueKind
from .sourceMap import SourceMap, isLineInBlock

# What the tracer imports; explainSyntaxError is used before any LineInsight exists.
__all__ = ["LineInsight", "explainSyntaxError"]

# RESUME's argument says where a frame goes on: 0 at its start, 1 to 3 after a yield or await.
RESUME_WHERE_MASK = 3


class LineInsight:
    """
    Adds to each step what its line did: "parts" (value chips), "tables", "printed",
    "branch", "loop", "augmented" and "note", and "error" cards. State is kept per frame, so a
    call in the middle of a line does not mix up its outcome.
    """

    def __init__(self, code: str) -> None:
        """
        Parameters:
            Mandatory:
                - code (str): The script being traced; it already compiled.
        """

        self.sourceMap = SourceMap(code)
        self.recorder = ValueRecorder(self.sourceMap)
        # The last line step of each frame whose outcome is not known yet.
        self.pendingByFrame: dict[types.FrameType, dict] = {}
        self.lastLineByFrame: dict[types.FrameType, int] = {}
        # Items each running for loop has given, by (frame, line of the for).
        self.loopCounts: dict[tuple[types.FrameType, int], int] = {}
        # A for line's chips and iterable from its first round, for the rounds after it.
        self.loopMemory: dict[tuple[types.FrameType, int], tuple[list[dict], object]] = {}
        # An x += y target's value before its line ran.
        self.beforeByFrame: dict[types.FrameType, str] = {}
        # An exception step that the frame's own except clause may still catch.
        self.raisedByFrame: dict[types.FrameType, dict] = {}
        # The exception steps of the error going up the stack, from the frame that raised it:
        # an except clause that catches it marks them all.
        self.unwinding: list[dict] = []
        self.unwindingError: BaseException | None = None
        self.handlers: list[ast.ExceptHandler] = []
        self.classKeys: set[tuple[str, int]] = set()
        # (name, first line) -> def, as a function's code names it, to find its parameters.
        self.functionByKey: dict[tuple[str, int], ast.FunctionDef | ast.AsyncFunctionDef] = {}
        for eachNode in ast.walk(self.sourceMap.tree):
            if isinstance(eachNode, ast.ExceptHandler):
                self.handlers.append(eachNode)
            elif isinstance(eachNode, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                firstLine = eachNode.lineno
                if eachNode.decorator_list:
                    firstLine = eachNode.decorator_list[0].lineno
                if isinstance(eachNode, ast.ClassDef):
                    self.classKeys.add((eachNode.name, firstLine))
                else:
                    self.functionByKey[(eachNode.name, firstLine)] = eachNode

    def compileScript(self) -> types.CodeType | None:
        """
        The script compiled so that it notes its values as it runs.

        Returns:
            CodeType | None: The code to run instead of the plain script; None when it could
            not be built, and the steps then show no values.
        """

        return self.recorder.compileScript()

    def builtins(self) -> dict[str, object]:
        """
        Names the instrumented script needs among its builtins.

        Returns:
            dict[str, object]: Name -> object.
        """

        return self.recorder.builtins()

    def continuesLine(self, frame: types.FrameType) -> bool:
        """
        Whether a line event belongs to the step the frame already shows, such as the next
        round of a list comprehension. Never raises.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame at a line event.
        Returns:
            bool: True when the event gets no step of its own.
        """

        try:
            self.recorder.drain(frame)
            return self.recorder.continuesLine(frame)
        except Exception:
            # Unsure: give the event its own step, as the tracer always did.
            return False

    def noteHiddenCall(self, frame: types.FrameType) -> None:
        """
        A generator expression or lambda took another turn; file the values noted so far.

        Parameters:
            Mandatory:
                - frame (FrameType): The hidden frame.
        """

        try:
            self.recorder.drain(frame)
        except Exception:
            # A value that cannot be filed is dropped, never the trace.
            self.recorder.values.clear()

    def annotate(self, entry: dict, frame: types.FrameType) -> None:
        """
        Start a step_line entry and finish the outcome of the frame's previous step. Never
        raises: a failure here must not stop the trace, the entry just has no chips.

        Parameters:
            Mandatory:
                - entry (dict): The step being recorded.
                - frame (FrameType): The frame stopped on entry["line"].
        """

        entry["parts"] = []
        try:
            self.recorder.notePrinted(entry["stdout"])
            self.recorder.drain(frame)
            self.markCaught(frame)
            self.finishPrevious(frame)
            self.restartLoopIfEntered(frame)
            window = self.recorder.openWindow(frame, entry)
            addDefinitionNote(entry, window.statement)
            self.rememberTarget(frame)
        except Exception:
            # The step then shows its plain line; the trace itself must go on.
            pass

        self.pendingByFrame[frame] = entry
        self.lastLineByFrame[frame] = frame.f_lineno

    def annotateCall(self, entry: dict, frame: types.FrameType) -> None:
        """
        Add a "note" to a call step: the function and the values its parameters got, or that
        a generator goes on where it paused.

        Parameters:
            Mandatory:
                - entry (dict): The call step.
                - frame (FrameType): The new frame.
        """

        try:
            self.recorder.notePrinted(entry["stdout"])
            self.recorder.drain(frame)
            self.recorder.printingWindow = None
            note = self.callNote(frame)
            entry["note"] = note
            if note["kind"] == "call":
                self.addParameterParts(entry, frame, note)
        except Exception:
            return

    def addParameterParts(self, entry: dict, frame: types.FrameType, note: dict) -> None:
        """
        Put the values a call passed in place of the parameters on the def line, so
        def area(width, height): reads def area(3, 4): and the sentence only names the caller.

        Parameters:
            Mandatory:
                - entry (dict): The call step; gets "parts", and the def line as its "line"
                  when Python reported a decorator line.
                - frame (FrameType): The new frame.
                - note (dict): The step's call note; each argument placed on the line gets
                  "isPlaced".
        """

        code = frame.f_code
        function = self.functionByKey.get((code.co_name, code.co_firstlineno))
        if function is None:
            return
        lineNo = entry.get("line")
        # Python reports a decorated function's call on its first decorator; the def line,
        # where the parameters are, is the one the step shows.
        if function.decorator_list and lineNo == code.co_firstlineno:
            lineNo = function.lineno
            entry["line"] = lineNo
        if lineNo != function.lineno:
            return

        # Each parameter's slot runs from its name to the end of its default, if it has one:
        # "height: float = 2" is swapped as a whole for the value it got.
        arguments = function.args
        positional = arguments.posonlyargs + arguments.args
        slotEnds = {}
        firstWithDefault = len(positional) - len(arguments.defaults)
        for eachParameter, eachDefault in zip(positional[firstWithDefault:], arguments.defaults):
            slotEnds[eachParameter] = eachDefault
        for eachParameter, eachDefault in zip(arguments.kwonlyargs, arguments.kw_defaults):
            if eachDefault is not None:
                slotEnds[eachParameter] = eachDefault
        parameters = positional + arguments.kwonlyargs
        if arguments.vararg is not None:
            parameters.append(arguments.vararg)
        if arguments.kwarg is not None:
            parameters.append(arguments.kwarg)
        argumentByName = {}
        for eachArgument in note["arguments"]:
            argumentByName[eachArgument["name"]] = eachArgument

        parts = []
        for eachParameter in parameters:
            argument = argumentByName.get(eachParameter.arg)
            last = slotEnds.get(eachParameter, eachParameter)
            if argument is None or eachParameter.lineno != lineNo or last.end_lineno != lineNo:
                continue
            parts.append({
                "start": self.sourceMap.charColumn(lineNo, eachParameter.col_offset),
                "end": self.sourceMap.charColumn(lineNo, last.end_col_offset),
                "text": argument["text"],
                "kind": argument["kind"],
                "name": eachParameter.arg,
            })
            argument["isPlaced"] = True
        if parts:
            entry["parts"] = parts

    def annotateReturn(self, entry: dict, frame: types.FrameType, returnValue: object) -> None:
        """
        Finish the frame's last line and add a "note": what the function returns or yields,
        or that the script has finished.

        Parameters:
            Mandatory:
                - entry (dict): The return step.
                - frame (FrameType): The returning frame.
                - returnValue (object): What it returns or yields.
        """

        try:
            self.recorder.notePrinted(entry["stdout"])
            self.recorder.drain(frame)
            # A loop that ends the function or script ends with this event, not a line.
            self.finishPrevious(frame)
            self.raisedByFrame.pop(frame, None)
            note = self.returnNote(frame, returnValue)
            if note is not None:
                entry["note"] = note
            self.recorder.printingWindow = self.recorder.windowAbove(frame)
            # A generator that yields keeps its loops; it goes on later.
            if note is None or note["kind"] != "yield":
                self.forgetFrame(frame)
        except Exception:
            return

    def annotateError(self, entry: dict, frame: types.FrameType, excInfo: tuple) -> None:
        """
        Add an "error" card (what failed, why, what to try) to an exception entry, with the
        values its line had computed before it failed, so the card can show e.g. '1' + 2.
        Never raises; without the card the page falls back to the plain message.

        Parameters:
            Mandatory:
                - entry (dict): The exception step.
                - frame (FrameType): The frame that raised.
                - excInfo (tuple): (type, value, traceback).
        """

        entry["parts"] = []
        try:
            self.recorder.notePrinted(entry["stdout"])
            self.recorder.drain(frame)
            pending = self.pendingByFrame.pop(frame, None)
            window = self.recorder.closeWindow(frame)
            self.recorder.printingWindow = None
            if pending is not None and window is not None:
                self.recorder.finishWindow(window)
                # The chips' columns belong to the line the step showed.
                if window.lineNo == entry["line"]:
                    entry["parts"] = pending["parts"]
            if excInfo[1] is not self.unwindingError:
                self.unwinding = []
                self.unwindingError = excInfo[1]
            self.unwinding.append(entry)
            self.raisedByFrame[frame] = entry
            entry["error"] = explainException(self.sourceMap, frame, excInfo)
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

    def finishAll(self) -> None:
        """
        Give every step still waiting its values, once the run has ended or paused for input.
        Branch and loop outcomes stay unknown: no next line will run.
        """

        try:
            self.recorder.drain(None)
            for eachFrame in list(self.pendingByFrame):
                window = self.recorder.closeWindow(eachFrame)
                if window is not None:
                    self.recorder.finishWindow(window)
            self.pendingByFrame.clear()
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
        window = self.recorder.closeWindow(frame)
        if entry is None:
            return
        if window is not None:
            self.recorder.finishWindow(window)
        statement = self.sourceMap.statementByLine.get(entry["line"])

        if isinstance(statement, (ast.If, ast.While)):
            addBranchOutcome(self.sourceMap, entry, statement, frame.f_lineno)
        elif isinstance(statement, ast.For):
            self.addLoop(entry, statement, frame, window)
        elif isinstance(statement, ast.AugAssign):
            self.addAugmented(entry, statement, frame, window)

    def addLoop(
        self,
        entry: dict,
        statement: ast.For,
        frame: types.FrameType,
        window: Window | None,
    ) -> None:
        """
        Record the item a for loop picked up. Only the first round works out what the loop
        goes through, so later rounds show the chips and items of that first one.

        Parameters:
            Mandatory:
                - entry (dict): The for line's step.
                - statement (ast.For): The loop.
                - frame (FrameType): The frame, now on its next line.
                - window (Window | None): The step's closed window.
        """

        key = (frame, entry["line"])
        source = UNKNOWN
        if window is not None:
            source = window.loopSource
        if entry["parts"] or source is not UNKNOWN:
            self.loopMemory[key] = (entry["parts"], source)
        else:
            remembered = self.loopMemory.get(key)
            if remembered is not None:
                entry["parts"] = remembered[0]
                source = remembered[1]

        count = self.loopCounts.get(key, 0)
        if addLoopOutcome(self.sourceMap, entry, statement, frame, count, source):
            self.loopCounts[key] = count + 1
        else:
            self.loopCounts.pop(key, None)

    def rememberTarget(self, frame: types.FrameType) -> None:
        """
        Keep the value an x += y target has before its line runs.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame stopped on the line.
        """

        statement = self.sourceMap.statementByLine.get(frame.f_lineno)
        if not isinstance(statement, ast.AugAssign):
            return
        before = shortRepr(LineEvaluator(frame).visit(statement.target))
        if before is not None:
            self.beforeByFrame[frame] = before

    def addAugmented(
        self,
        entry: dict,
        statement: ast.AugAssign,
        frame: types.FrameType,
        window: Window | None,
    ) -> None:
        """
        Spell out an x += y line as x = old + y, then x = new.

        Parameters:
            Mandatory:
                - entry (dict): The line's step; gets "augmented".
                - statement (ast.AugAssign): The statement.
                - frame (FrameType): The frame, now past the line.
                - window (Window | None): The step's closed window.
        """

        before = self.beforeByFrame.pop(frame, None)
        symbol = OPERATOR_SYMBOLS.get(type(statement.op))
        if before is None or window is None or symbol is None:
            return
        operand = self.recorder.textOf(window, statement.value)
        after = shortRepr(LineEvaluator(frame).visit(statement.target))
        if operand is None or after is None:
            return

        entry["augmented"] = {
            "target": self.targetText(statement.target, window),
            "operator": symbol,
            "before": before,
            "value": operand,
            # A literal such as the 1 in n += 1 stays code; a worked-out value is a chip.
            "isLiteral": isinstance(statement.value, ast.Constant),
            "after": after,
        }

    def targetText(self, target: ast.expr, window: Window) -> str:
        """
        An assignment target with its keys worked out, so counts[key] += 1 is spelled out as
        counts['a'] = 0 + 1.

        Parameters:
            Mandatory:
                - target (ast.expr): The target, e.g. a name or a subscript.
                - window (Window): The line's closed window, with the keys' values.
        Returns:
            str: The target as code, each key as its value where it is known.
        """

        if not isinstance(target, ast.Subscript):
            return self.sourceMap.sourceOf(target)
        keyText = self.recorder.textOf(window, target.slice)
        if keyText is None:
            keyText = self.sourceMap.sourceOf(target.slice)
        return self.targetText(target.value, window) + "[" + keyText + "]"

    def markCaught(self, frame: types.FrameType) -> None:
        """
        Mark the frame's last exception step as caught once the frame goes into one of its
        except clauses, and with it the steps of the same error in the functions it came up
        through.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame at a line event.
        """

        raised = self.raisedByFrame.get(frame)
        if raised is None:
            return
        lineNo = frame.f_lineno
        for eachHandler in self.handlers:
            if not isLineInBlock(eachHandler.body, lineNo):
                continue
            caught = {"line": eachHandler.lineno}
            raised["caught"] = caught
            self.raisedByFrame.pop(frame)
            if self.unwinding and self.unwinding[-1] is raised:
                for eachEntry in self.unwinding:
                    eachEntry["caught"] = caught
            self.unwinding = []
            self.unwindingError = None
            return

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

    def callNote(self, frame: types.FrameType) -> dict:
        """
        What a call step says.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame being entered.
        Returns:
            dict: {"kind": "call", "name", "arguments": [{name, text, kind}], "fromLine"};
            {"kind": "resume"} for a generator going on; {"kind": "classBody"} for a class body.
        """

        code = frame.f_code
        if isResuming(frame):
            return {"kind": "resume", "name": code.co_name}
        if (code.co_name, code.co_firstlineno) in self.classKeys:
            return {"kind": "classBody", "name": code.co_name}

        arguments = []
        localValues = frame.f_locals
        for eachName in parameterNames(code):
            if eachName not in localValues:
                continue
            value = localValues[eachName]
            arguments.append({"name": eachName, "text": cellText(value), "kind": valueKind(value)})
        return {"kind": "call", "name": code.co_name, "arguments": arguments, "fromLine": callerLine(frame)}

    def returnNote(self, frame: types.FrameType, returnValue: object) -> dict | None:
        """
        What a return step says.

        Parameters:
            Mandatory:
                - frame (FrameType): The returning frame.
                - returnValue (object): What it gives back.
        Returns:
            dict | None: kind "return" or "yield" with the value's text and "toLine", "leave"
            when an error ends the function, "end" when the script finishes, "classDone"
            after a class body; None when the script stops on an error.
        """

        code = frame.f_code
        operation = operationAt(frame)
        isReturn = operation.startswith("RETURN")
        if code.co_name == "<module>":
            if isReturn:
                return {"kind": "end"}
            return None
        if (code.co_name, code.co_firstlineno) in self.classKeys:
            return {"kind": "classDone", "name": code.co_name}

        kind = "leave"
        if operation == "YIELD_VALUE":
            kind = "yield"
        elif isReturn:
            kind = "return"
        if kind == "leave":
            return {"kind": kind, "name": code.co_name}
        return {
            "kind": kind,
            "name": code.co_name,
            "text": cellText(returnValue),
            "valueKind": valueKind(returnValue),
            "toLine": callerLine(frame),
        }

    def forgetFrame(self, frame: types.FrameType) -> None:
        """
        Drop what was kept about a frame that has finished, so it can be freed.

        Parameters:
            Mandatory:
                - frame (FrameType): The finished frame.
        """

        self.lastLineByFrame.pop(frame, None)
        self.beforeByFrame.pop(frame, None)
        for eachKey in list(self.loopCounts):
            if eachKey[0] is frame:
                del self.loopCounts[eachKey]
        for eachKey in list(self.loopMemory):
            if eachKey[0] is frame:
                del self.loopMemory[eachKey]


def addDefinitionNote(entry: dict, statement: ast.stmt | None) -> None:
    """
    Note that a def or class line only defines something; its body runs later.

    Parameters:
        Mandatory:
            - entry (dict): The line's step; gets "note".
            - statement (ast.stmt | None): The statement it runs.
    """

    if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
        entry["note"] = {"kind": "define", "what": "function", "name": statement.name}
    elif isinstance(statement, ast.ClassDef):
        entry["note"] = {"kind": "define", "what": "class", "name": statement.name}


def parameterNames(code: types.CodeType) -> list[str]:
    """
    A function's parameters, in the order they are written.

    Parameters:
        Mandatory:
            - code (CodeType): The function's code.
    Returns:
        list[str]: Positional and keyword-only names, then *args and **kwargs.
    """

    count = code.co_argcount + code.co_kwonlyargcount
    if code.co_flags & inspect.CO_VARARGS:
        count += 1
    if code.co_flags & inspect.CO_VARKEYWORDS:
        count += 1
    return list(code.co_varnames[:count])


def callerLine(frame: types.FrameType) -> int:
    """
    The script line that called a frame.

    Parameters:
        Mandatory:
            - frame (FrameType): A frame of the script.
    Returns:
        int: The line of the nearest script frame below it; 0 when there is none.
    """

    cursor = frame.f_back
    while cursor is not None:
        if cursor.f_code.co_filename == "<main>":
            return cursor.f_lineno
        cursor = cursor.f_back
    return 0


def isResuming(frame: types.FrameType) -> bool:
    """
    Whether a call event resumes a generator after a yield, rather than starting a call.

    Parameters:
        Mandatory:
            - frame (FrameType): The frame at its call event.
    Returns:
        bool: True after a yield or await.
    """

    if operationAt(frame) != "RESUME":
        return False
    return frame.f_code.co_code[frame.f_lasti + 1] & RESUME_WHERE_MASK != 0
