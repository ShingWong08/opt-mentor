"""
OPTMentor execution tracer, fast runner, and test case runner.

Shared by both the local Python server (via isolated subprocess) and the
in-browser Pyodide Web Worker. Uses only the Python standard library.
"""

import bdb
from collections import defaultdict
from collections.abc import Callable
import dis
import inspect
import io
import json
import math
import os
import sys
import time
import types

# The runner starts this file with -I, which leaves its own folder off sys.path, and the
# insight package sits next to it.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    from insight import LineInsight, explainSyntaxError
except ImportError:
    # Tracing still works without the value boxes and error cards.
    LineInsight = None
    explainSyntaxError = None

# Default upper bound on traced steps to prevent infinite loops from stalling.
MAX_EXECUTED_STEPS = 1000
# Hard ceiling on requested maxSteps so a query cannot exhaust memory.
MAX_ALLOWED_STEPS = 2000
# Significant decimal digits for rendered float values.
FLOAT_PRECISION = 4
# Floats this close to 0 would round to 0.0, and floats this large would print every digit;
# both keep FLOAT_PRECISION significant digits instead, e.g. 6.626e-34.
SMALL_FLOAT_LIMIT = 0.01
LARGE_FLOAT_LIMIT = 1e16
# Frames of these run inside one line (a generator expression, a lambda); they get no steps of
# their own, and the line that holds them shows what they computed.
HIDDEN_CODE_NAMES = frozenset({"<genexpr>", "<lambda>", "<listcomp>", "<setcomp>", "<dictcomp>"})
# Events allowed inside hidden frames and comprehension rounds per allowed step, so an endless
# generator still stops.
HIDDEN_STEPS_PER_STEP = 50
# Bytecode operations that end a loop over a generator by catching its StopIteration.
LOOP_END_OPERATIONS = frozenset({"FOR_ITER", "SEND", "END_SEND", "END_FOR"})
# Largest integer exactly representable in JavaScript IEEE-754 doubles.
JS_MAX_SAFE_INT = 2**53 - 1
# Leading digits kept when truncating integers beyond JS_MAX_SAFE_INT.
BIG_INT_PREFIX_DIGITS = 15
# Upper limit of items serialized per container to keep trace JSON responsive.
MAX_CONTAINER_ITEMS = 120
# Upper limit of serialized characters per string value in trace snapshots.
MAX_STRING_CHARS = 400

PRIMITIVE_TYPES = (int, float, str, bool, type(None))
IGNORED_FRAME_VARS = frozenset({
    "__builtins__",
    "__name__",
    "__doc__",
    "__package__",
    "__loader__",
    "__spec__",
    "__annotations__",
    "__cached__",
    "__warningregistry__",
    "__firstlineno__",
    "__static_attributes__",
})
HIDDEN_CLASS_ATTRS = frozenset({
    "__doc__",
    "__module__",
    "__return__",
    "__dict__",
    "__locals__",
    "__weakref__",
    "__qualname__",
    "__abstractmethods__",
    "__firstlineno__",
    "__static_attributes__",
    "_abc_impl",
    "_abc_data",
})


class NeedInputError(Exception):
    """Raised when user code calls input() and the input queue is empty."""

    def __init__(
        self,
        prompt: str,
    ) -> None:
        """
        Store the prompt string requested by input().

        Parameters:
            Mandatory:
                - prompt (str): Prompt text passed to input().
        """

        super().__init__(prompt)
        self.prompt = prompt


class StepLimitError(Exception):
    """Raised when traced execution reaches the configured step budget."""


def truncateBigInt(numberValue: int) -> str:
    """
    Format an integer exceeding JS_MAX_SAFE_INT as sign plus leading digits.

    Parameters:
        Mandatory:
            - numberValue (int): Arbitrary-precision Python integer.
    Returns:
        str: Truncated representation safe for display in the browser.
    """

    sign = ""
    if numberValue < 0:
        sign = "-"

    digits = str(abs(numberValue))
    if len(digits) > BIG_INT_PREFIX_DIGITS:
        digits = digits[:BIG_INT_PREFIX_DIGITS] + "..."

    return sign + digits


def encodePrimitive(value: object) -> object:
    """
    Encode a Python primitive value into a JSON-safe trace token.

    Parameters:
        Mandatory:
            - value (object): Primitive value (int, float, str, bool, None).
    Returns:
        object: JSON-serializable primitive or ['SPECIAL_FLOAT', text] tag.
    """

    valueType = type(value)
    if valueType is float:
        if math.isinf(value):
            if value > 0:
                return ["SPECIAL_FLOAT", "Infinity"]
            return ["SPECIAL_FLOAT", "-Infinity"]

        if math.isnan(value):
            return ["SPECIAL_FLOAT", "NaN"]

        if value == 0 or SMALL_FLOAT_LIMIT <= abs(value) < LARGE_FLOAT_LIMIT:
            if value == int(value):
                return ["SPECIAL_FLOAT", f"{value:.1f}"]
            return round(value, FLOAT_PRECISION)

        return ["SPECIAL_FLOAT", f"{value:.{FLOAT_PRECISION}g}"]

    if valueType is int and abs(value) > JS_MAX_SAFE_INT:
        return ["SPECIAL_FLOAT", truncateBigInt(value)]

    if valueType is str and len(value) > MAX_STRING_CHARS:
        return value[:MAX_STRING_CHARS] + "..."

    return value


def getTypeName(value: object) -> str:
    """
    Resolve a readable type or class name for an arbitrary Python object.

    Parameters:
        Mandatory:
            - value (object): Any Python object or class.
    Returns:
        str: Human-readable class or type name.
    """

    if hasattr(value, "__name__"):
        return str(value.__name__)

    return str(type(value).__name__)


def isUserClass(value: object) -> bool:
    """
    Check whether a value is a Python class/type object.

    Parameters:
        Mandatory:
            - value (object): Object to inspect.
    Returns:
        bool: True when value is an instance of type.
    """

    return isinstance(value, type)


def isUserInstance(value: object) -> bool:
    """
    Check whether a value is an instance of a non-primitive class.

    Parameters:
        Mandatory:
            - value (object): Object to inspect.
    Returns:
        bool: True when value is an object instance rather than a primitive or class.
    """

    return (
        type(value) not in PRIMITIVE_TYPES
        and isinstance(type(value), type)
        and not isinstance(value, type)
    )


class ObjectEncoder:
    """
    Serialize live Python values and heap objects into canonical trace graphs.
    """

    def __init__(
        self,
        heapPrimitives: bool = False,
    ) -> None:
        """
        Initialize the encoder with object ID mapping state.

        Parameters:
            Optional:
                - heapPrimitives (bool): Render primitives as heap objects when True.
            Default:
                - heapPrimitives: False
        """

        self.heapPrimitives = heapPrimitives
        self.encodedHeap: dict[int, list] = {}
        self.idToSmallId: dict[int, int] = {}
        self.nextSmallId = 1
        self.lineToLambdaCodes: dict[int, list] = defaultdict(list)

    def resetHeap(self) -> None:
        """
        Start a fresh heap dictionary for the next execution snapshot.
        """

        self.encodedHeap = {}

    def getHeap(self) -> dict[int, list]:
        """
        Return the encoded heap object map for the current snapshot.

        Returns:
            dict[int, list]: Mapping from small object ID to encoded heap record.
        """

        return self.encodedHeap

    def _isExternallyDefined(
        self,
        value: object,
    ) -> bool:
        """
        Check whether a callable or class comes from an external stdlib/site module.

        Parameters:
            Mandatory:
                - value (object): Object to inspect.
        Returns:
            bool: True when defined outside <main> and not a user class instance.
        """

        if isinstance(value, types.ModuleType):
            return False

        modName = getattr(value, "__module__", None)
        if modName == "__main__" or modName == "builtins":
            return False

        codeObj = getattr(value, "__code__", None)
        if codeObj is None:
            funcObj = getattr(value, "__func__", None)
            if funcObj is not None:
                codeObj = getattr(funcObj, "__code__", None)
        if codeObj is None:
            codeObj = getattr(value, "gi_code", None)
        if codeObj is not None and getattr(codeObj, "co_filename", None) == "<main>":
            return False

        if (
            isUserInstance(value)
            and type(value)
            not in (
                types.FunctionType,
                types.MethodType,
                types.BuiltinFunctionType,
                types.BuiltinMethodType,
                types.GeneratorType,
            )
            and hasattr(value, "__class__")
            and getTypeName(value.__class__) != "ABCMeta"
        ):
            return False

        try:
            moduleObj = inspect.getmodule(value)
            if moduleObj is not None:
                resolvedName = getattr(moduleObj, "__name__", None)
                resolvedFile = getattr(moduleObj, "__file__", None)
                if resolvedName != "__main__" and resolvedFile:
                    return True
        except (AttributeError, TypeError):
            return False

        return False

    def encode(
        self,
        value: object,
        getParentFrameId: Callable[[types.CodeType], int | None] | None,
    ) -> object:
        """
        Encode a Python value into a primitive token or ['REF', id] pointer.

        Parameters:
            Mandatory:
                - value (object): Live Python value to serialize.
                - getParentFrameId (Callable | None): Callback resolving closure parent frame IDs.
        Returns:
            object: Encoded primitive or ['REF', smallId] heap reference.
        """

        if not self.heapPrimitives and type(value) in PRIMITIVE_TYPES:
            return encodePrimitive(value)

        if self._isExternallyDefined(value):
            label = type(value).__name__
            if isUserClass(value):
                label = "class"
            elif isUserInstance(value):
                label = "object"
            return ["IMPORTED_FAUX_PRIMITIVE", f"imported {label}"]

        pythonId = id(value)
        if pythonId in self.idToSmallId:
            smallId = self.idToSmallId[pythonId]
        else:
            smallId = self.nextSmallId
            self.idToSmallId[pythonId] = smallId
            self.nextSmallId += 1

        refToken = ["REF", smallId]
        if smallId in self.encodedHeap:
            return refToken

        newRecord: list = []
        self.encodedHeap[smallId] = newRecord
        valueType = type(value)

        if valueType is list:
            newRecord.append("LIST")
            self._encodeSequenceItems(value, newRecord, getParentFrameId)
        elif valueType is tuple:
            newRecord.append("TUPLE")
            self._encodeSequenceItems(value, newRecord, getParentFrameId)
        elif valueType is set:
            newRecord.append("SET")
            self._encodeSequenceItems(value, newRecord, getParentFrameId)
        elif valueType is dict:
            newRecord.append("DICT")
            self._encodeDictEntries(value, newRecord, getParentFrameId)
        elif valueType in (types.FunctionType, types.MethodType):
            self._encodeFunction(value, newRecord, getParentFrameId)
        elif valueType is types.BuiltinFunctionType:
            funcName = getTypeName(value) + "(...)"
            newRecord.extend(["FUNCTION", funcName, None])
        elif valueType is types.GeneratorType:
            self._encodeGenerator(value, newRecord)
        elif isUserClass(value) or isUserInstance(value):
            self._encodeClassOrInstance(value, newRecord)
        elif valueType is types.ModuleType:
            newRecord.extend(["module", value.__name__])
        elif valueType in PRIMITIVE_TYPES:
            newRecord.extend(["HEAP_PRIMITIVE", valueType.__name__, encodePrimitive(value)])
        else:
            newRecord.extend([valueType.__name__, str(value)])

        return refToken

    def _encodeSequenceItems(
        self,
        sequence: object,
        targetRecord: list,
        getParentFrameId: Callable[[types.CodeType], int | None] | None,
    ) -> None:
        """
        Append encoded sequence items up to MAX_CONTAINER_ITEMS.

        Parameters:
            Mandatory:
                - sequence (object): Iterable container (list, tuple, set).
                - targetRecord (list): Target heap list record to append to.
                - getParentFrameId (Callable | None): Closure frame lookup function.
        """

        for index, eachItem in enumerate(sequence):
            if index >= MAX_CONTAINER_ITEMS:
                targetRecord.append("... (truncated)")
                break
            targetRecord.append(self.encode(eachItem, getParentFrameId))

    def _encodeDictEntries(
        self,
        mapping: dict,
        targetRecord: list,
        getParentFrameId: Callable[[types.CodeType], int | None] | None,
    ) -> None:
        """
        Append encoded [key, value] pairs up to MAX_CONTAINER_ITEMS.

        Parameters:
            Mandatory:
                - mapping (dict): Python dictionary.
                - targetRecord (list): Target heap record list.
                - getParentFrameId (Callable | None): Closure frame lookup function.
        """

        count = 0
        for eachKey, eachValue in mapping.items():
            if eachKey in ("__module__", "__return__", "__locals__"):
                continue
            if count >= MAX_CONTAINER_ITEMS:
                targetRecord.append(["...", "... (truncated)"])
                break
            targetRecord.append([
                self.encode(eachKey, getParentFrameId),
                self.encode(eachValue, getParentFrameId),
            ])
            count += 1

    def _encodeFunction(
        self,
        funcObj: object,
        targetRecord: list,
        getParentFrameId: Callable[[types.CodeType], int | None] | None,
    ) -> None:
        """
        Encode a Python function or bound method with signature and closure parent.

        Parameters:
            Mandatory:
                - funcObj (object): Function or method object.
                - targetRecord (list): Target heap record list.
                - getParentFrameId (Callable | None): Closure frame lookup function.
        """

        try:
            argSpec = inspect.getfullargspec(funcObj)
        except (TypeError, ValueError):
            targetRecord.extend(["FUNCTION", getTypeName(funcObj) + "(...)", None])
            return

        printedArgs: list[str] = []
        for eachArg in argSpec.args:
            printedArgs.append(str(eachArg))

        defaultPairs: list[list] = []
        if argSpec.defaults:
            missingCount = len(printedArgs) - len(argSpec.defaults)
            for offset, defaultVal in enumerate(argSpec.defaults):
                argName = printedArgs[missingCount + offset]
                defaultPairs.append([argName, self.encode(defaultVal, getParentFrameId)])

        if argSpec.varargs:
            printedArgs.append("*" + argSpec.varargs)

        if argSpec.kwonlyargs:
            for eachKwArg in argSpec.kwonlyargs:
                printedArgs.append(eachKwArg)
                if argSpec.kwonlydefaults and eachKwArg in argSpec.kwonlydefaults:
                    kwDefault = argSpec.kwonlydefaults[eachKwArg]
                    defaultPairs.append([eachKwArg, self.encode(kwDefault, getParentFrameId)])

        if argSpec.varkw:
            printedArgs.append("**" + argSpec.varkw)

        funcName = getTypeName(funcObj)
        prettyName = f"{funcName}({', '.join(printedArgs)})"
        if funcName == "<lambda>" and hasattr(funcObj, "__code__"):
            codeObj = funcObj.__code__
            lambdaList = self.lineToLambdaCodes[codeObj.co_firstlineno]
            if codeObj not in lambdaList:
                lambdaList.append(codeObj)
            prettyName += f" <line {codeObj.co_firstlineno}>"

        parentFrameId = None
        if getParentFrameId is not None:
            parentFrameId = getParentFrameId(funcObj)

        targetRecord.extend(["FUNCTION", prettyName, parentFrameId])
        if defaultPairs:
            targetRecord.append(defaultPairs)

    def _encodeGenerator(
        self,
        generatorObj: types.GeneratorType,
        targetRecord: list,
    ) -> None:
        """
        Encode a Python generator object with its status and current line number.

        Parameters:
            Mandatory:
                - generatorObj (GeneratorType): Live generator instance.
                - targetRecord (list): Target heap record list.
        """

        genName = getattr(generatorObj, "__name__", "generator")
        frame = getattr(generatorObj, "gi_frame", None)
        if frame is None:
            statusText = f"generator {genName} (exhausted)"
        elif getattr(generatorObj, "gi_running", False):
            statusText = f"generator {genName} (running)"
        else:
            statusText = f"generator {genName} (line {frame.f_lineno})"

        targetRecord.extend(["GENERATOR", statusText])

    def _encodeClassOrInstance(
        self,
        value: object,
        targetRecord: list,
    ) -> None:
        """
        Encode a user-defined class or object instance and its visible attributes.

        Parameters:
            Mandatory:
                - value (object): Class or instance object.
                - targetRecord (list): Target heap record list.
        """

        if isUserInstance(value):
            className = getTypeName(type(value))
            pprintStr = None
            if hasattr(value, "__str__"):
                try:
                    candidate = str(value)
                    isDefaultRepr = (
                        candidate.startswith("<")
                        and candidate.endswith(">")
                        and (" at " in candidate or candidate.startswith("<module"))
                    )
                    if not isDefaultRepr:
                        pprintStr = candidate
                except Exception:
                    pprintStr = None

            if pprintStr is not None:
                targetRecord.extend(["INSTANCE_PPRINT", className, pprintStr])
            else:
                targetRecord.extend(["INSTANCE", className])

            if className == "module":
                return
        else:
            superNames: list[str] = []
            for eachBase in value.__bases__:
                if eachBase is not object:
                    superNames.append(eachBase.__name__)
            targetRecord.extend(["CLASS", getTypeName(value), superNames])
            if getattr(value, "__module__", None) == "builtins":
                return

        if not hasattr(value, "__dict__"):
            return

        visibleAttrs: list[str] = []
        for eachAttr in value.__dict__:
            if eachAttr not in HIDDEN_CLASS_ATTRS:
                visibleAttrs.append(eachAttr)
        visibleAttrs.sort()

        for eachAttr in visibleAttrs:
            attrValue = value.__dict__[eachAttr]
            targetRecord.append([
                self.encode(eachAttr, None),
                self.encode(attrValue, None),
            ])


class ExecutionTracer(bdb.Bdb):
    """
    Step-by-step Python execution tracer producing OPTMentor trace snapshots.
    """

    def __init__(
        self,
        rawInputList: list[str] | None = None,
        heapPrimitives: bool = False,
        maxSteps: int = MAX_EXECUTED_STEPS,
    ) -> None:
        """
        Configure the tracer with optional input queue and step limit.

        Parameters:
            Optional:
                - rawInputList (list[str] | None): Pre-supplied stdin lines for input().
                - heapPrimitives (bool): Render primitives on the heap when True.
                - maxSteps (int): Maximum recorded steps before aborting.
            Default:
                - rawInputList: None
                - heapPrimitives: False
                - maxSteps: MAX_EXECUTED_STEPS
        """

        super().__init__()
        self.rawInputQueue: list[str] = []
        if rawInputList:
            for eachItem in rawInputList:
                self.rawInputQueue.append(str(eachItem))

        self.maxSteps = min(max(10, maxSteps), MAX_ALLOWED_STEPS)
        self.encoder = ObjectEncoder(heapPrimitives = heapPrimitives)
        self.trace: list[dict] = []
        self.stdoutBuffer = io.StringIO()
        self.frameToId: dict[types.FrameType, int] = {}
        self.idToFrameInfo: dict[int, dict] = {}
        self.nextFrameId = 1
        self.codeToFrameId: dict[types.CodeType, int] = {}
        self.done = False
        self.lastExceptionKey: tuple | None = None
        self.hiddenVarNames: set[str] = set()
        self.insight = None
        # Events spent in hidden frames and comprehension rounds, which record no step.
        self.hiddenSteps = 0
        # Set while input() unwinds the stack to pause; those returns are not real.
        self.isPausing = False

    def _getFrameId(
        self,
        frame: types.FrameType,
    ) -> int:
        """
        Return or allocate a stable integer ID for an active stack frame.

        Parameters:
            Mandatory:
                - frame (FrameType): Python execution frame.
        Returns:
            int: Unique frame identifier.
        """

        if frame in self.frameToId:
            return self.frameToId[frame]

        frameId = self.nextFrameId
        self.frameToId[frame] = frameId
        self.nextFrameId += 1
        return frameId

    def _getParentFrameId(
        self,
        funcObj: object,
    ) -> int | None:
        """
        Resolve the enclosing frame ID for a nested closure function if known.

        Parameters:
            Mandatory:
                - funcObj (object): Python function object.
        Returns:
            int | None: Enclosing frame ID or None for top-level functions.
        """

        codeObj = getattr(funcObj, "__code__", None)
        if codeObj is None:
            return None
        return self.codeToFrameId.get(codeObj)

    def _isUserFrame(
        self,
        frame: types.FrameType,
    ) -> bool:
        """
        Return True when the frame belongs to the user's <main> script.

        Parameters:
            Mandatory:
                - frame (FrameType): Python execution frame.
        Returns:
            bool: True for <main> code frames.
        """

        return frame.f_code.co_filename == "<main>"

    def _isHiddenFrame(
        self,
        frame: types.FrameType,
    ) -> bool:
        """
        Return True for a frame that runs inside one line, such as a generator expression.

        Parameters:
            Mandatory:
                - frame (FrameType): Python execution frame.
        Returns:
            bool: True when its steps and its place on the stack are not shown.
        """

        return frame.f_code.co_name in HIDDEN_CODE_NAMES

    def _stopAtLimit(
        self,
        frame: types.FrameType,
    ) -> None:
        """
        Record the step-limit entry and stop the run.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame running when the limit hit.
        Raises:
            StepLimitError: Always.
        """

        self.done = True
        limitEntry = {
            "event": "instruction_limit_reached",
            "line": frame.f_lineno,
            "func_name": frame.f_code.co_name,
            "globals": {},
            "ordered_globals": [],
            "stack_to_render": [],
            "heap": {},
            "stdout": self.stdoutBuffer.getvalue(),
            "exception_msg": (
                f"Stopped after {self.maxSteps} steps to prevent an infinite loop."
            ),
        }
        if self.insight is not None:
            self.insight.annotateLimit(limitEntry, frame, self.maxSteps)
        self.trace.append(limitEntry)
        raise StepLimitError()

    def _spendHiddenStep(
        self,
        frame: types.FrameType,
    ) -> None:
        """
        Count an event that records no step, so an endless generator still hits the limit.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame of the event.
        Raises:
            StepLimitError: When the hidden budget is used up.
        """

        if self.done:
            return
        self.hiddenSteps += 1
        if self.hiddenSteps > self.maxSteps * HIDDEN_STEPS_PER_STEP:
            self._stopAtLimit(frame)

    def dispatch_call(
        self,
        frame: types.FrameType,
        arg: object,
    ) -> Callable | None:
        """
        Trace only the script's own frames. Library code gets no line events, which keeps
        tracing quick; a generator expression or lambda is counted but not stepped through.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame being entered.
                - arg (object): Unused bdb argument.
        Returns:
            Callable | None: The local trace function, or None to leave the frame untraced.
        """

        if self.botframe is None:
            return super().dispatch_call(frame, arg)
        if not self._isUserFrame(frame):
            return None
        if self._isHiddenFrame(frame):
            self._spendHiddenStep(frame)
            if self.insight is not None:
                self.insight.noteHiddenCall(frame)
            return None
        return super().dispatch_call(frame, arg)

    def _recordEvent(
        self,
        eventType: str,
        frame: types.FrameType,

        exceptionInfo: tuple | None = None,
        returnValue: object = None,
    ) -> None:
        """
        Capture a full snapshot of globals, stack frames, heap, and stdout.

        Parameters:
            Mandatory:
                - eventType (str): One of call, step_line, return, exception, raw_input.
                - frame (FrameType): Current execution frame.
            Optional:
                - exceptionInfo (tuple | None): (excType, excValue, excTb) on exception.
                - returnValue (object): What a returning frame gives back.
            Default:
                - exceptionInfo: None
                - returnValue: None
        """

        if self.done:
            return

        if len(self.trace) >= self.maxSteps:
            self._stopAtLimit(frame)

        userFrames: list[types.FrameType] = []
        cursor: types.FrameType | None = frame
        while cursor is not None:
            if self._isUserFrame(cursor) and not self._isHiddenFrame(cursor):
                userFrames.append(cursor)
            cursor = cursor.f_back
        userFrames.reverse()

        if not userFrames:
            return

        self.encoder.resetHeap()
        globalFrame = userFrames[0]
        encodedGlobals: dict[str, object] = {}
        orderedGlobals: list[str] = []

        for varName, varValue in globalFrame.f_globals.items():
            if varName in IGNORED_FRAME_VARS or varName in self.hiddenVarNames:
                continue
            orderedGlobals.append(varName)
            encodedGlobals[varName] = self.encoder.encode(
                varValue,
                self._getParentFrameId,
            )

        stackToRender: list[dict] = []
        activeFrameIds: set[int] = set()
        topIndex = len(userFrames) - 1

        for index, eachFrame in enumerate(userFrames):
            if eachFrame.f_code.co_name == "<module>":
                continue

            frameId = self._getFrameId(eachFrame)
            activeFrameIds.add(frameId)
            encodedLocals: dict[str, object] = {}
            orderedVarNames: list[str] = []

            for varName, varValue in eachFrame.f_locals.items():
                if varName in IGNORED_FRAME_VARS or varName in self.hiddenVarNames:
                    continue
                if varName.startswith("."):
                    continue
                orderedVarNames.append(varName)
                encodedLocals[varName] = self.encoder.encode(
                    varValue,
                    self._getParentFrameId,
                )

            frameSnapshot = {
                "func_name": eachFrame.f_code.co_name,
                "is_parent": False,
                "frame_id": frameId,
                "parent_frame_id_list": [],
                "encoded_locals": encodedLocals,
                "ordered_varnames": orderedVarNames,
                "is_zombie": False,
                "is_highlighted": index == topIndex,
                "unique_hash": f"{eachFrame.f_code.co_name}_f{frameId}",
                # Where a call that is waiting for another one stopped, so the Variables view can
                # say which line it is paused at.
                "line": eachFrame.f_lineno,
            }
            # A generator hands back values one at a time, so a caller waits for a value, not
            # for it to finish. Only generators are marked: every step repeats every frame.
            if eachFrame.f_code.co_flags & inspect.CO_GENERATOR:
                frameSnapshot["is_generator"] = True
            self.idToFrameInfo[frameId] = frameSnapshot
            stackToRender.append(frameSnapshot)

        referencedParentIds: set[int] = set()
        for eachHeapObj in self.encoder.getHeap().values():
            if len(eachHeapObj) >= 3 and eachHeapObj[0] == "FUNCTION":
                parentId = eachHeapObj[2]
                if parentId is not None:
                    referencedParentIds.add(parentId)

        zombieFrames: list[dict] = []
        for parentId in sorted(referencedParentIds):
            if parentId not in activeFrameIds and parentId in self.idToFrameInfo:
                cached = dict(self.idToFrameInfo[parentId])
                cached["is_zombie"] = True
                cached["is_parent"] = True
                cached["is_highlighted"] = False
                zombieFrames.append(cached)

        for eachEntry in stackToRender:
            if eachEntry["frame_id"] in referencedParentIds:
                eachEntry["is_parent"] = True

        fullStack = zombieFrames + stackToRender
        entry: dict[str, object] = {
            "event": eventType,
            "line": frame.f_lineno,
            "func_name": frame.f_code.co_name,
            "globals": encodedGlobals,
            "ordered_globals": orderedGlobals,
            "stack_to_render": fullStack,
            "heap": self.encoder.getHeap(),
            "stdout": self.stdoutBuffer.getvalue(),
        }
        # The line the main program stopped at while a call runs.
        if globalFrame.f_code.co_name == "<module>":
            entry["module_line"] = globalFrame.f_lineno

        if exceptionInfo is not None:
            excType, excValue, _ = exceptionInfo
            entry["exception_msg"] = f"{excType.__name__}: {excValue}"

        if self.insight is not None:
            if eventType == "step_line":
                self.insight.annotate(entry, frame)
            elif eventType == "call":
                self.insight.annotateCall(entry, frame)
            elif eventType == "return":
                self.insight.annotateReturn(entry, frame, returnValue)
            if exceptionInfo is not None:
                self.insight.annotateError(entry, frame, exceptionInfo)

        self.trace.append(entry)

    def _registerLocalFunctions(
        self,
        frame: types.FrameType,

        extraValue: object = None,
    ) -> None:
        """
        Record the current non-module frame as the enclosing parent of local functions.

        Parameters:
            Mandatory:
                - frame (FrameType): Active execution frame.
            Optional:
                - extraValue (object): Return value or extra object to inspect.
            Default:
                - extraValue: None
        """

        if frame.f_code.co_name == "<module>":
            return

        currentFrameId = self._getFrameId(frame)
        for eachLocal in frame.f_locals.values():
            if isinstance(eachLocal, types.FunctionType):
                if eachLocal.__code__ not in self.codeToFrameId:
                    self.codeToFrameId[eachLocal.__code__] = currentFrameId

        if isinstance(extraValue, types.FunctionType):
            if extraValue.__code__ not in self.codeToFrameId:
                self.codeToFrameId[extraValue.__code__] = currentFrameId

    def user_call(
        self,
        frame: types.FrameType,
        argumentList: object,
    ) -> None:
        """
        Handle bdb call notifications for user-defined functions.

        Parameters:
            Mandatory:
                - frame (FrameType): Entered frame.
                - argumentList (object): Unused bdb argument tuple.
        """

        if not self._isUserFrame(frame):
            return
        if frame.f_code.co_name == "<module>":
            return

        # A generator that carries on no longer holds the value it last yielded.
        if "__return__" in frame.f_locals:
            del frame.f_locals["__return__"]
        self._registerLocalFunctions(frame)
        self._recordEvent("call", frame)

    def user_line(
        self,
        frame: types.FrameType,
    ) -> None:
        """
        Handle bdb line execution notifications inside user frames.

        Parameters:
            Mandatory:
                - frame (FrameType): Frame positioned at the line about to execute.
        """

        # bdb traces a caller again when a call returns, generator expressions included.
        if not self._isUserFrame(frame) or self._isHiddenFrame(frame):
            return
        # Another round of a list comprehension, or the next line of one statement.
        if self.insight is not None and self.insight.continuesLine(frame):
            self._spendHiddenStep(frame)
            return

        self._registerLocalFunctions(frame)
        self._recordEvent("step_line", frame)

    def user_return(
        self,
        frame: types.FrameType,
        returnValue: object,
    ) -> None:
        """
        Handle bdb function return notifications and attach __return__ to the frame.

        Parameters:
            Mandatory:
                - frame (FrameType): Returning frame.
                - returnValue (object): Value returned by the function.
        """

        if not self._isUserFrame(frame) or self._isHiddenFrame(frame) or self.isPausing:
            return

        self._registerLocalFunctions(frame, extraValue = returnValue)
        if frame.f_code.co_name != "<module>":
            frame.f_locals["__return__"] = returnValue

        self._recordEvent("return", frame, returnValue = returnValue)

    def user_exception(
        self,
        frame: types.FrameType,
        excInfo: tuple,
    ) -> None:
        """
        Handle bdb exception notifications while ignoring internal flow exceptions.

        Parameters:
            Mandatory:
                - frame (FrameType): Frame where the exception occurred.
                - excInfo (tuple): (excType, excValue, excTraceback) tuple.
        """

        # An error in a generator expression reaches the line that holds it, and shows there.
        if not self._isUserFrame(frame) or self._isHiddenFrame(frame):
            return

        excType = excInfo[0]
        if excType in (NeedInputError, StepLimitError, bdb.BdbQuit, GeneratorExit):
            return
        # A for loop or yield from ending on an exhausted generator, not an error.
        if excType is StopIteration and frame.f_lasti >= 0:
            operation = dis.opname[frame.f_code.co_code[frame.f_lasti]]
            if operation in LOOP_END_OPERATIONS:
                return

        excKey = (frame.f_lineno, excType, str(excInfo[1]))
        if excKey == self.lastExceptionKey:
            return
        self.lastExceptionKey = excKey

        self._recordEvent("exception", frame, exceptionInfo = excInfo)

    def runScript(
        self,
        code: str,
    ) -> list[dict]:
        """
        Compile and execute code under trace supervision, returning all steps.

        Parameters:
            Mandatory:
                - code (str): Python source code.
        Returns:
            list[dict]: Ordered sequence of trace step dictionaries.
        """

        for eachLine in code.splitlines():
            stripped = eachLine.strip()
            if stripped.startswith("#pythontutor_hide:"):
                namesText = stripped.split(":", 1)[1]
                for eachName in namesText.split(","):
                    cleaned = eachName.strip()
                    if cleaned:
                        self.hiddenVarNames.add(cleaned)

        try:
            compiled = compile(code, "<main>", "exec")
        except SyntaxError as error:
            syntaxEntry = {
                "event": "uncaught_exception",
                "line": error.lineno or 1,
                "offset": error.offset or 1,
                "endOffset": getattr(error, "end_offset", None),
                "func_name": "<module>",
                "exception_msg": f"{type(error).__name__}: {error.msg}",
                "globals": {},
                "ordered_globals": [],
                "stack_to_render": [],
                "heap": {},
                "stdout": "",
            }
            if explainSyntaxError is not None:
                syntaxEntry["error"] = explainSyntaxError(error)
            return [syntaxEntry]

        if LineInsight is not None:
            self.insight = LineInsight(code)
            # The same script, noting each value as it runs; the plain one if that failed.
            tracedCode = self.insight.compileScript()
            if tracedCode is not None:
                compiled = tracedCode

        def customInput(prompt: object = "") -> str:
            """
            Pop the next pre-supplied input string or pause execution for user input.

            Parameters:
                Optional:
                    - prompt (object): Prompt text displayed before reading.
                Default:
                    - prompt: ""
            Returns:
                str: Next queued input string.
            Raises:
                NeedInputError: When the input queue has no remaining entries.
            """

            promptStr = str(prompt)
            if not self.rawInputQueue:
                self.isPausing = True
                raise NeedInputError(promptStr)

            if promptStr:
                self.stdoutBuffer.write(promptStr)
            value = self.rawInputQueue.pop(0)
            self.stdoutBuffer.write(value + "\n")
            return value

        if isinstance(__builtins__, types.ModuleType):
            userBuiltins = dict(vars(__builtins__))
        else:
            userBuiltins = dict(__builtins__)
        userBuiltins["input"] = customInput
        if self.insight is not None:
            userBuiltins.update(self.insight.builtins())
        userGlobals: dict[str, object] = {
            "__name__": "__main__",
            "__builtins__": userBuiltins,
        }

        previousStdout = sys.stdout
        sys.stdout = self.stdoutBuffer
        try:
            self.run(compiled, userGlobals, userGlobals)
        except NeedInputError as needInput:
            if self.insight is not None:
                self.insight.finishAll()
            self._appendInputPause(needInput.prompt, userGlobals)
        except StepLimitError:
            pass
        except bdb.BdbQuit:
            pass
        except Exception as error:
            alreadyRecorded = False
            for eachEntry in self.trace:
                if eachEntry.get("event") == "exception":
                    alreadyRecorded = True
                    break
            if not alreadyRecorded and not self.done:
                self.trace.append({
                    "event": "uncaught_exception",
                    "line": getattr(error, "lineno", 1) or 1,
                    "func_name": "<module>",
                    "exception_msg": f"{type(error).__name__}: {error}",
                    "globals": {},
                    "ordered_globals": [],
                    "stack_to_render": [],
                    "heap": {},
                    "stdout": self.stdoutBuffer.getvalue(),
                })
        finally:
            sys.stdout = previousStdout

        if self.insight is not None:
            self.insight.finishAll()
        traceList = self.trace
        if (
            len(traceList) >= 2
            and traceList[-2].get("event") == "exception"
            and traceList[-1].get("event") == "return"
            and traceList[-1].get("func_name") == "<module>"
        ):
            traceList.pop()

        return traceList

    def _appendInputPause(
        self,
        prompt: str,
        userGlobals: dict[str, object],
    ) -> None:
        """
        Append a raw_input pause step using the latest known execution state.

        Parameters:
            Mandatory:
                - prompt (str): Prompt passed to input().
                - userGlobals (dict[str, object]): Current module globals.
        """

        if self.trace:
            lastStep = dict(self.trace[-1])
            lastStep["event"] = "raw_input"
            lastStep["prompt"] = prompt
            lastStep["stdout"] = self.stdoutBuffer.getvalue()
            self.trace.append(lastStep)
            return

        self.encoder.resetHeap()
        encodedGlobals: dict[str, object] = {}
        orderedGlobals: list[str] = []
        for varName, varValue in userGlobals.items():
            if varName in IGNORED_FRAME_VARS or varName in self.hiddenVarNames:
                continue
            orderedGlobals.append(varName)
            encodedGlobals[varName] = self.encoder.encode(varValue, None)

        self.trace.append({
            "event": "raw_input",
            "line": 1,
            "func_name": "<module>",
            "prompt": prompt,
            "globals": encodedGlobals,
            "ordered_globals": orderedGlobals,
            "stack_to_render": [],
            "heap": self.encoder.getHeap(),
            "stdout": self.stdoutBuffer.getvalue(),
        })


def traceScript(
    code: str,

    rawInputList: list[str] | None = None,
    heapPrimitives: bool = False,
    maxSteps: int = MAX_EXECUTED_STEPS,
) -> dict:
    """
    Execute a Python script under step-by-step tracing and return its trace.

    Parameters:
        Mandatory:
            - code (str): Python source code to trace.
        Optional:
            - rawInputList (list[str] | None): Pre-filled responses for input() calls.
            - heapPrimitives (bool): Render primitives on the heap when True.
            - maxSteps (int): Step limit before aborting execution.
        Default:
            - rawInputList: None
            - heapPrimitives: False
            - maxSteps: MAX_EXECUTED_STEPS
    Returns:
        dict: {"code": code, "trace": [...]}.
    """

    tracer = ExecutionTracer(
        rawInputList = rawInputList,
        heapPrimitives = heapPrimitives,
        maxSteps = maxSteps,
    )
    traceEntries = tracer.runScript(code)

    return {"code": code, "trace": traceEntries}


def runScriptFast(
    code: str,

    rawInputList: list[str] | None = None,
) -> dict:
    """
    Execute a Python script at native speed without step-by-step tracing.

    Parameters:
        Mandatory:
            - code (str): Python source code to execute.
        Optional:
            - rawInputList (list[str] | None): Pre-filled responses for input() calls.
        Default:
            - rawInputList: None
    Returns:
        dict: Execution output, error details, interactive input request, and timing.
    """

    startedAt = time.perf_counter()
    stdoutBuffer = io.StringIO()
    stderrBuffer = io.StringIO()
    inputQueue: list[str] = []
    if rawInputList:
        for eachItem in rawInputList:
            inputQueue.append(str(eachItem))

    try:
        compiled = compile(code, "<main>", "exec")
    except SyntaxError as error:
        elapsedMs = round((time.perf_counter() - startedAt) * 1000, 2)
        return {
            "stdout": "",
            "stderr": "",
            "error": f"{type(error).__name__}: {error.msg}",
            "errorLine": error.lineno or 1,
            "needInput": False,
            "prompt": "",
            "elapsedMs": elapsedMs,
        }

    def fastInput(prompt: object = "") -> str:
        """
        Consume one queued input string or raise NeedInputError.

        Parameters:
            Optional:
                - prompt (object): Prompt text shown to the user.
            Default:
                - prompt: ""
        Returns:
            str: Input line from queue.
        """

        promptStr = str(prompt)
        if not inputQueue:
            raise NeedInputError(promptStr)
        if promptStr:
            stdoutBuffer.write(promptStr)
        value = inputQueue.pop(0)
        stdoutBuffer.write(value + "\n")
        return value

    if isinstance(__builtins__, types.ModuleType):
        userBuiltins = dict(vars(__builtins__))
    else:
        userBuiltins = dict(__builtins__)
    userBuiltins["input"] = fastInput
    userGlobals: dict[str, object] = {
        "__name__": "__main__",
        "__builtins__": userBuiltins,
    }

    previousStdout = sys.stdout
    previousStderr = sys.stderr
    sys.stdout = stdoutBuffer
    sys.stderr = stderrBuffer
    errorText: str | None = None
    errorLine: int | None = None
    needInput = False
    promptText = ""

    try:
        exec(compiled, userGlobals, userGlobals)
    except NeedInputError as needInputError:
        needInput = True
        promptText = needInputError.prompt
    except SystemExit:
        pass
    except Exception as error:
        errorText = f"{type(error).__name__}: {error}"
        errorLine = _extractUserErrorLine(sys.exc_info()[2])
    finally:
        sys.stdout = previousStdout
        sys.stderr = previousStderr

    elapsedMs = round((time.perf_counter() - startedAt) * 1000, 2)
    return {
        "stdout": stdoutBuffer.getvalue(),
        "stderr": stderrBuffer.getvalue(),
        "error": errorText,
        "errorLine": errorLine,
        "needInput": needInput,
        "prompt": promptText,
        "elapsedMs": elapsedMs,
    }


def runTestCases(
    code: str,
    testCases: list[str],
) -> list[dict]:
    """
    Run each test snippet appended to user code inside a fresh namespace.

    Parameters:
        Mandatory:
            - code (str): Student Python source code.
            - testCases (list[str]): List of Python test code snippets.
    Returns:
        list[dict]: Per-test pass/fail status, stdout, error message, and timing.
    """

    results: list[dict] = []
    baseLineCount = len(code.splitlines())

    for index, eachTestCode in enumerate(testCases):
        combined = f"{code}\n\n{eachTestCode}"
        outcome = runScriptFast(combined)
        errorText = outcome["error"]
        errorLine = outcome["errorLine"]
        if errorLine is not None and errorLine > baseLineCount + 1:
            errorLine = errorLine - (baseLineCount + 2)

        results.append({
            "index": index,
            "passed": errorText is None and not outcome["needInput"],
            "stdout": outcome["stdout"],
            "error": errorText,
            "errorLine": errorLine,
            "elapsedMs": outcome["elapsedMs"],
        })

    return results


def _extractUserErrorLine(tracebackObj: types.TracebackType | None) -> int | None:
    """
    Walk a traceback to find the deepest line number belonging to <main>.

    Parameters:
        Mandatory:
            - tracebackObj (TracebackType | None): Active exception traceback.
    Returns:
        int | None: 1-based line number in <main>, or None when unavailable.
    """

    foundLine: int | None = None
    cursor = tracebackObj
    while cursor is not None:
        if cursor.tb_frame.f_code.co_filename == "<main>":
            foundLine = cursor.tb_lineno
        cursor = cursor.tb_next

    return foundLine


def _runCli() -> None:
    """
    Read a JSON request from stdin and write the JSON response to stdout.
    """

    payload = json.loads(sys.stdin.read() or "{}")
    action = payload.get("action", "trace")
    code = str(payload.get("code", ""))

    if action == "trace":
        output = traceScript(
            code,
            rawInputList = payload.get("rawInputs") or [],
            heapPrimitives = bool(payload.get("heapPrimitives", False)),
            maxSteps = int(payload.get("maxSteps", MAX_EXECUTED_STEPS)),
        )
    elif action == "run":
        output = runScriptFast(
            code,
            rawInputList = payload.get("rawInputs") or [],
        )
    elif action == "tests":
        rawTests = payload.get("testCases") or []
        testList: list[str] = []
        for eachTest in rawTests:
            testList.append(str(eachTest))
        output = {"results": runTestCases(code, testList)}
    else:
        output = {"error": f"Unknown tracer action: {action}"}

    sys.stdout.write(json.dumps(output))


if __name__ == "__main__":
    _runCli()
