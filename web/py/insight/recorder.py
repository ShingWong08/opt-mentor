"""
The values a line really had. The instrumented script appends (site, value) to a list while it
runs; at every trace event the list is read, each value turned into a chip's text, and filed
under the line step of the frame that computed it. When that frame moves on, its step gets its
chips, its comprehension tables and what it printed.
"""

import ast
from collections.abc import Iterator
from dataclasses import dataclass, field
import dis
import types

from .instrument import (
    NO_KEY, NOTE_NAME, VALUES_NAME, ComprehensionSite, InstrumentedScript, NoteSite,
    instrumentScript, positionKey,
)
from .safeValues import MAX_REPR_CHARS, UNKNOWN, describeObject, shortRepr, valueKind
from .sourceMap import SourceMap, startOf

# Values kept per line step; a one-line loop could note far more than a chip row can show.
MAX_VALUES_PER_LINE = 400
# Rows kept per comprehension table; the rest are only counted.
MAX_TABLE_ROWS = 50
# Dict keys the page can match against the keys it draws: the same JSON values the tracer sends.
MATCHABLE_KEY_TYPES = (str, int, bool, type(None))
# The tracer sends bigger ints as text, so a key past this would never match.
JS_MAX_SAFE_INT = 2**53 - 1
# What a for loop goes through that its strip can show item by item.
SEQUENCE_TYPES = (str, list, tuple, range)
# Bytes per bytecode code unit; co_positions() has one entry per unit.
CODE_UNIT_BYTES = 2
# Statements whose header line runs again (a loop) or is reached again from its body.
COMPOUND_STATEMENTS = (
    ast.If, ast.While, ast.For, ast.AsyncFor, ast.With, ast.AsyncWith,
    ast.Try, ast.TryStar, ast.Match,
)
# Statements with code of their own on later lines: each except or case line is its own step.
CLAUSE_STATEMENTS = (ast.Try, ast.TryStar, ast.Match)


@dataclass(slots = True)
class Snapshot:
    """A value as it was when noted: mutable values change later, so only text is kept."""

    text: str | None
    kind: str
    key: object = NO_KEY
    size: int = -1
    container: str = ""


@dataclass(slots = True)
class Table:
    """The rounds one comprehension ran while one line ran."""

    site: ComprehensionSite
    items: list[list[str]]
    rows: list[list[str | None]] = field(default_factory = list)
    current: list[str | None] | None = None
    total: int = 0
    produced: list[str] = field(default_factory = list)
    producedCount: int = 0
    pendingKey: str = ""


@dataclass(slots = True)
class Window:
    """One line step of one frame, collecting the values its line computes."""

    entry: dict
    lineNo: int
    scope: int
    statement: ast.stmt | None
    # The statement's last line the step shows; lineNo unless it spans lines.
    lastLine: int = 0
    values: dict[int, Snapshot] = field(default_factory = dict)
    order: list[int] = field(default_factory = list)
    tables: dict[int, Table] = field(default_factory = dict)
    printed: str = ""
    loopSource: object = UNKNOWN


class ValueRecorder:
    """
    Compiles the instrumented script, then files the values it notes under line steps.
    """

    def __init__(self, sourceMap: SourceMap) -> None:
        """
        Parameters:
            Mandatory:
                - sourceMap (SourceMap): The traced script.
        """

        self.sourceMap = sourceMap
        # The script appends to this list; it is emptied at every event.
        self.values: list[tuple[int, object]] = []
        self.script: InstrumentedScript | None = None
        self.windowByFrame: dict[types.FrameType, Window] = {}
        self.scopeByCode: dict[types.CodeType, int] = {}
        self.positionsByCode: dict[types.CodeType, list] = {}
        # Output is credited to the line step whose frame was running when it was printed.
        self.printedLength = 0
        self.printingWindow: Window | None = None

    def compileScript(self) -> types.CodeType | None:
        """
        Instrument and compile the script.

        Returns:
            CodeType | None: The code to run, or None when instrumenting failed; the trace then
            runs the plain script and its steps show no values.
        """

        try:
            script = instrumentScript(self.sourceMap)
            code = compile(script.tree, "<main>", "exec")
        except (SyntaxError, ValueError, TypeError, RecursionError, MemoryError):
            # e.g. an expression nested too deep to compile once wrapped.
            return None

        self.script = script
        return code

    def builtins(self) -> dict[str, object]:
        """
        The names the instrumented script calls, to add to its builtins.

        Returns:
            dict[str, object]: The note function (the list's own append, a C call that the
            tracer never sees) and the list itself.
        """

        return {NOTE_NAME: self.values.append, VALUES_NAME: self.values}

    def openWindow(self, frame: types.FrameType, entry: dict) -> Window:
        """
        Start collecting the values of the line a frame is about to run.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame at its line event.
                - entry (dict): The step_line entry the values belong to.
        Returns:
            Window: The new window.
        """

        lineNo, column = self.positionOf(frame)
        statement = self.sourceMap.statementAt(lineNo, column)
        window = Window(
            entry = entry,
            lineNo = frame.f_lineno,
            scope = self.scopeOf(frame.f_code),
            statement = statement,
        )
        # A statement over several lines can start running on a later one, e.g. a dict
        # literal's first key; the step points at the line the statement starts on.
        window.lastLine = window.lineNo
        if statement is not None and not isinstance(statement, CLAUSE_STATEMENTS):
            firstLine = startOf(statement)[0]
            if firstLine < window.lineNo:
                window.lineNo = firstLine
                entry["line"] = firstLine
            # A statement over several lines is shown whole, its values in place on each line.
            window.lastLine = max(window.lineNo, self.sourceMap.headerEnd(statement))
            if window.lastLine > window.lineNo:
                entry["endLine"] = window.lastLine
        self.windowByFrame[frame] = window
        self.printingWindow = window
        return window

    def closeWindow(self, frame: types.FrameType) -> Window | None:
        """
        Stop collecting for a frame's current line.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame.
        Returns:
            Window | None: Its window, or None when it had none.
        """

        return self.windowByFrame.pop(frame, None)

    def windowAbove(self, frame: types.FrameType) -> Window | None:
        """
        The open window of the nearest frame below this one on the stack: where the code runs
        once this frame returns.

        Parameters:
            Mandatory:
                - frame (FrameType): A returning frame.
        Returns:
            Window | None: The caller's window, or None.
        """

        cursor = frame.f_back
        while cursor is not None:
            window = self.windowByFrame.get(cursor)
            if window is not None:
                return window
            cursor = cursor.f_back
        return None

    def continuesLine(self, frame: types.FrameType) -> bool:
        """
        Whether a line event only continues the statement the frame's step already shows:
        another round of a comprehension in it, or another line of a statement that spans
        lines. Such events get no step of their own.

        Parameters:
            Mandatory:
                - frame (FrameType): The frame at a line event.
        Returns:
            bool: True to fold the event into the current step.
        """

        window = self.windowByFrame.get(frame)
        if window is None or window.statement is None:
            return False

        lineNo, column = self.positionOf(frame)
        statement = self.sourceMap.statementAt(lineNo, column)
        # The same statement again; for a loop or if, only on another line of its header, as
        # its own line coming round again is the loop's next round.
        if statement is window.statement and not isinstance(statement, CLAUSE_STATEMENTS):
            if frame.f_lineno != window.lineNo or not isinstance(statement, COMPOUND_STATEMENTS):
                return True
        # A loop inside an expression jumping back on its own line, e.g. the next round of
        # all(...) that Python 3.14+ runs in place. A body line that starts with a jump is a
        # new line, and a one-line for or while loop starts a new round.
        isSameLine = frame.f_lineno == window.lineNo
        isJumpBack = isSameLine and operationAt(frame).startswith("JUMP_BACKWARD")
        if isJumpBack and self.isWithin(statement, window.statement) and not hasBodyOnItsLine(window.statement):
            return True
        if self.script is None:
            return False

        # Another line of a comprehension that spans lines, in a for or if line.
        position = (lineNo, column)
        for eachStart, eachEnd, eachStatement in self.script.inlinedSpans:
            if eachStart <= position <= eachEnd and eachStatement is window.statement:
                return True
        return False

    def isWithin(self, statement: ast.stmt | None, outer: ast.stmt) -> bool:
        """
        Whether a statement is another one or sits in its body.

        Parameters:
            Mandatory:
                - statement (ast.stmt | None): The inner statement.
                - outer (ast.stmt): The statement that may hold it.
        Returns:
            bool: True when outer is statement or one of its parents.
        """

        cursor = statement
        while cursor is not None:
            if cursor is outer:
                return True
            cursor = self.sourceMap.parentByNode.get(cursor)
        return False

    def notePrinted(self, stdoutText: str) -> None:
        """
        Credit the output printed since the last event to the line that printed it.

        Parameters:
            Mandatory:
                - stdoutText (str): Everything printed so far.
        """

        if len(stdoutText) > self.printedLength and self.printingWindow is not None:
            self.printingWindow.printed += stdoutText[self.printedLength:]
        self.printedLength = len(stdoutText)

    def drain(self, frame: types.FrameType | None) -> None:
        """
        File every value noted since the last event under the window of the frame that
        computed it: the nearest frame on the stack running that value's function. A
        generator expression's values go to the line that holds it.

        Parameters:
            Mandatory:
                - frame (FrameType | None): The frame of the current event; None once the run
                  has ended, when any open window will do.
        """

        if not self.values:
            return
        records = self.values[:]
        self.values.clear()
        if self.script is None:
            return

        windows = self.windowsOnStack(frame)
        for siteId, value in records:
            if siteId < 0:
                self.noteItems(windows, -1 - siteId, value)
            else:
                self.noteValue(windows, siteId, value)

    def windowsOnStack(self, frame: types.FrameType | None) -> dict[int, Window]:
        """
        The innermost open window of each scope on the stack.

        Parameters:
            Mandatory:
                - frame (FrameType | None): Where to start; None for every open window.
        Returns:
            dict[int, Window]: Scope -> window.
        """

        found: dict[int, Window] = {}
        if frame is None:
            for eachWindow in self.windowByFrame.values():
                found[eachWindow.scope] = eachWindow
            return found

        cursor = frame
        while cursor is not None:
            window = self.windowByFrame.get(cursor)
            if window is not None and window.scope not in found:
                found[window.scope] = window
            cursor = cursor.f_back
        return found

    def noteValue(self, windows: dict[int, Window], siteId: int, value: object) -> None:
        """
        File one noted value.

        Parameters:
            Mandatory:
                - windows (dict[int, Window]): From windowsOnStack.
                - siteId (int): Which expression it belongs to.
                - value (object): Its value.
        """

        site = self.script.sites[siteId]
        window = windows.get(site.scope)
        if window is None:
            return
        if site.role:
            noteTableValue(window, site, value)
            return

        if siteId not in window.values:
            if len(window.order) >= MAX_VALUES_PER_LINE:
                return
            window.order.append(siteId)
        window.values[siteId] = snapshotOf(value, site.node, site.isHolder)
        if site.isLoopSource and type(value) in SEQUENCE_TYPES:
            window.loopSource = value
        if site.opensGenerator >= 0:
            self.tableFor(window, site.opensGenerator)

    def tableFor(self, window: Window, comprehensionId: int) -> Table:
        """
        The table a comprehension fills while this line runs, made on first use.

        Parameters:
            Mandatory:
                - window (Window): The line's window.
                - comprehensionId (int): The comprehension.
        Returns:
            Table: Its table.
        """

        table = window.tables.get(comprehensionId)
        if table is not None:
            return table

        comprehension = self.script.comprehensions[comprehensionId]
        emptyItems = []
        for eachCount in comprehension.itemCounts:
            emptyItems.append([""] * eachCount)
        table = Table(site = comprehension, items = emptyItems)
        window.tables[comprehensionId] = table
        # A generator's chip takes this place in the order its values were found.
        window.order.append(-1 - comprehensionId)
        return table

    def noteItems(self, windows: dict[int, Window], markerId: int, items: tuple) -> None:
        """
        File the items one loop of a comprehension picked up; the innermost loop starts a row.

        Parameters:
            Mandatory:
                - windows (dict[int, Window]): From windowsOnStack.
                - markerId (int): Which loop of which comprehension.
                - items (tuple): The values of the names its target binds.
        """

        comprehensionId, generatorIndex = self.script.markers[markerId]
        comprehension = self.script.comprehensions[comprehensionId]
        window = windows.get(comprehension.scope)
        if window is None:
            return

        table = self.tableFor(window, comprehensionId)
        texts = []
        for eachItem in items:
            texts.append(cellText(eachItem))
        table.items[generatorIndex] = texts
        if generatorIndex != len(comprehension.itemCounts) - 1:
            return

        table.total += 1
        if len(table.rows) >= MAX_TABLE_ROWS:
            table.current = None
            return
        row: list[str | None] = []
        for eachTexts in table.items:
            row.extend(eachTexts)
        while len(row) < len(comprehension.columns):
            row.append(None)
        table.rows.append(row)
        table.current = row

    def finishWindow(self, window: Window) -> None:
        """
        Give a step what its line computed: chips ("parts"), comprehension tables ("tables")
        and the output it printed ("printed").

        Parameters:
            Mandatory:
                - window (Window): The closed window.
        """

        entry = window.entry
        if self.script is None:
            entry["parts"] = []
            return

        entry["parts"] = self.partsOf(window)
        tables = self.tablesOf(window)
        if tables:
            entry["tables"] = tables
        if window.printed:
            entry["printed"] = window.printed

    def partsOf(self, window: Window) -> list[dict]:
        """
        The chips over a line, in the order Python finished their values, then the parts of
        an and/or/if-else that Python skipped.

        Parameters:
            Mandatory:
                - window (Window): A closed window.
        Returns:
            list[dict]: {start, end, text, kind} parts, maybe with name/key (what they read),
            and {start, end, skipped: True} parts.
        """

        parts = []
        for eachKey in window.order:
            if eachKey < 0:
                part = self.generatorPart(window, -1 - eachKey)
            else:
                part = self.valuePart(window, eachKey)
            if part is not None:
                parts.append(part)

        for eachKey in window.order:
            if eachKey < 0:
                continue
            for eachBranch in self.script.sites[eachKey].branchSites:
                if eachBranch in window.values:
                    continue
                place = self.placeOf(window, self.script.sites[eachBranch].span)
                if place is not None:
                    parts.append({"start": place[0], "end": place[1], "skipped": True})
        return parts

    def placeOf(self, window: Window, span: tuple[int, int, int, int] | None) -> tuple[int, int] | None:
        """
        Where a span sits in the text the step shows: its line, or its statement's lines
        joined with "\\n" when the statement spans lines.

        Parameters:
            Mandatory:
                - window (Window): The step's window.
                - span (tuple | None): (line, start, end line, end) in characters.
        Returns:
            tuple[int, int] | None: (start, end), or None when the span is not in the step.
        """

        if span is None:
            return None
        startLine, start, endLine, end = span
        if startLine < window.lineNo or endLine > window.lastLine:
            return None
        return (
            self.sourceMap.offsetIn(window.lineNo, startLine, start),
            self.sourceMap.offsetIn(window.lineNo, endLine, end),
        )

    def valuePart(self, window: Window, siteId: int) -> dict | None:
        """
        One chip.

        Parameters:
            Mandatory:
                - window (Window): The window.
                - siteId (int): A noted expression in it.
        Returns:
            dict | None: The part, or None when it would show nothing new.
        """

        site = self.script.sites[siteId]
        snapshot = window.values[siteId]
        place = self.placeOf(window, site.span)
        if place is None or snapshot.text is None:
            return None
        # print(...) on a line of its own gives None back, which nobody reads.
        if site.isStatement and snapshot.kind == "none":
            return None
        if snapshot.text == site.source:
            return None

        part = {"start": place[0], "end": place[1], "text": snapshot.text, "kind": snapshot.kind}
        addReadFrom(part, window, site)
        return part

    def generatorPart(self, window: Window, comprehensionId: int) -> dict | None:
        """
        The chip of a generator expression: the values it produced, as all() or sum() got them.

        Parameters:
            Mandatory:
                - window (Window): The window.
                - comprehensionId (int): The comprehension.
        Returns:
            dict | None: e.g. {"text": "[1, 1]"}; None for a list, set or dict comprehension,
            whose own value is noted.
        """

        comprehension = self.script.comprehensions[comprehensionId]
        place = self.placeOf(window, comprehension.span)
        if not comprehension.isGenerator or place is None:
            return None

        table = window.tables[comprehensionId]
        return {
            "start": place[0],
            "end": place[1],
            "text": listText(table.produced, table.producedCount),
            "kind": "obj",
        }

    def tablesOf(self, window: Window) -> list[dict]:
        """
        The comprehension tables of a line.

        Parameters:
            Mandatory:
                - window (Window): A closed window.
        Returns:
            list[dict]: {start, end, columns, roles, rows, more}; "consumer" ("all" or "any")
            for a generator one of those reads, and "stop" when it stopped at the last row.
        """

        tables = []
        for eachTable in window.tables.values():
            comprehension = eachTable.site
            place = self.placeOf(window, comprehension.span)
            if eachTable.total == 0 or place is None:
                continue
            data = {
                "start": place[0],
                "end": place[1],
                "columns": comprehension.columns,
                "roles": comprehension.roles,
                "rows": eachTable.rows,
                "more": eachTable.total - len(eachTable.rows),
            }
            if comprehension.consumer:
                data["consumer"] = comprehension.consumer
            if self.stoppedEarly(window, eachTable):
                data["stop"] = len(eachTable.rows) - 1
            tables.append(data)
        return tables

    def stoppedEarly(self, window: Window, table: Table) -> bool:
        """
        Whether all() or any() stopped at the table's last row: all() at the first false
        value, any() at the first true one.

        Parameters:
            Mandatory:
                - window (Window): The window.
                - table (Table): A generator's table.
        Returns:
            bool: True when the last row is where the call made up its mind.
        """

        comprehension = table.site
        if not comprehension.consumer or not table.rows or table.total != len(table.rows):
            return False
        result = window.values.get(comprehension.consumerSite)
        if result is None:
            return False
        if comprehension.consumer == "all":
            return result.key is False
        return result.key is True

    def textOf(self, window: Window, node: ast.expr) -> str | None:
        """
        The value an expression of the line had, by its position in the script.

        Parameters:
            Mandatory:
                - window (Window): The line's window.
                - node (ast.expr): An expression from the SourceMap's tree.
        Returns:
            str | None: Its chip text, or None when it has none.
        """

        if isinstance(node, ast.Constant):
            return shortRepr(node.value)
        if self.script is None:
            return None
        siteId = self.script.siteByPosition.get(positionKey(node), -1)
        snapshot = window.values.get(siteId)
        if snapshot is None:
            return None
        return snapshot.text

    def scopeOf(self, code: types.CodeType) -> int:
        """
        Which def, class or module a code object runs.

        Parameters:
            Mandatory:
                - code (CodeType): A frame's code.
        Returns:
            int: The scope number the instrumenter gave it; -1 when unknown.
        """

        scope = self.scopeByCode.get(code)
        if scope is not None:
            return scope

        scope = -1
        if code.co_name == "<module>":
            scope = 0
        elif self.script is not None:
            scope = self.script.scopeByKey.get((code.co_name, code.co_firstlineno), -1)
        self.scopeByCode[code] = scope
        return scope

    def positionOf(self, frame: types.FrameType) -> tuple[int, int]:
        """
        Where in the script the frame's current instruction is.

        Parameters:
            Mandatory:
                - frame (FrameType): A paused frame.
        Returns:
            tuple[int, int]: (line, column in UTF-8 bytes).
        """

        code = frame.f_code
        positions = self.positionsByCode.get(code)
        if positions is None:
            positions = list(code.co_positions())
            self.positionsByCode[code] = positions

        index = frame.f_lasti // CODE_UNIT_BYTES
        if 0 <= index < len(positions):
            lineNo, _, column, _ = positions[index]
            if lineNo is not None and column is not None:
                return (lineNo, column)
        return (frame.f_lineno, 0)


def operationAt(frame: types.FrameType) -> str:
    """
    The name of the bytecode operation a frame stopped on.

    Parameters:
        Mandatory:
            - frame (FrameType): A paused frame.
    Returns:
        str: e.g. "RETURN_VALUE", "JUMP_BACKWARD"; "" when unknown.
    """

    bytecode = frame.f_code.co_code
    offset = frame.f_lasti
    if offset < 0 or offset >= len(bytecode):
        return ""
    return dis.opname[bytecode[offset]]


def hasBodyOnItsLine(statement: ast.stmt) -> bool:
    """
    Whether a loop is written on one line, like "while i < 3: i += 1".

    Parameters:
        Mandatory:
            - statement (ast.stmt): Any statement.
    Returns:
        bool: True for a for or while loop whose body starts on its own line.
    """

    if not isinstance(statement, (ast.For, ast.AsyncFor, ast.While)):
        return False
    return statement.body[0].lineno == statement.lineno


def snapshotOf(value: object, node: ast.expr, isHolder: bool) -> Snapshot:
    """
    Keep what a chip needs from a value, without running any of the user's code.

    Parameters:
        Mandatory:
            - value (object): The value.
            - node (ast.expr): The expression that made it.
            - isHolder (bool): A variable read only to reach into it, like arr in arr[j].
    Returns:
        Snapshot: Its text (None when no chip should show), kind, and what a subscript needs.
    """

    valueType = type(value)
    snapshot = Snapshot(text = None, kind = valueKind(value))
    if valueType in MATCHABLE_KEY_TYPES:
        if valueType is not int or abs(value) <= JS_MAX_SAFE_INT:
            snapshot.key = value
    if valueType is list or valueType is tuple:
        snapshot.container = "sequence"
        snapshot.size = len(value)
    elif valueType is dict:
        snapshot.container = "mapping"
        snapshot.size = len(value)

    # arr[j] reads better than [5, 3, 8][j], and words.append(w) than [...].append(w); a
    # string is short enough to show: 'hello'[1].
    if isHolder and snapshot.kind == "obj":
        return snapshot
    # range(n) would read "range(0, n)" and change the shape of the line.
    if valueType is range:
        return snapshot
    # enumerate(A) or zip(A, B) says more than "enumerate object"; its items are worked out
    # under the line instead.
    if isinstance(value, Iterator):
        return snapshot
    # The error an exception is about to raise is the error card's to explain.
    if isinstance(value, BaseException):
        return snapshot
    snapshot.text = shortRepr(value)
    # What a call made, e.g. "function f" from make_adder(1), is news; an object read from
    # an attribute or item along the way would only make the line longer.
    if snapshot.text is None and isinstance(node, ast.Call):
        snapshot.text = describeObject(value)
    return snapshot


def cellText(value: object) -> str:
    """
    A value as a table cell or argument shows it.

    Parameters:
        Mandatory:
            - value (object): Any value.
    Returns:
        str: Its short repr, or e.g. "function f", "Point object" for other values.
    """

    text = shortRepr(value)
    if text is None:
        return describeObject(value)
    return text


def listText(texts: list[str], count: int) -> str:
    """
    The values a generator produced, written as a list that fits on a chip.

    Parameters:
        Mandatory:
            - texts (list[str]): The produced values' texts that were kept.
            - count (int): How many it produced in all.
    Returns:
        str: e.g. "[1, 1]", or "[2, 3, 5, …]" when not all fit.
    """

    shown = []
    length = 2
    for eachText in texts:
        if shown and length + len(eachText) + 2 > MAX_REPR_CHARS:
            break
        shown.append(eachText)
        length += len(eachText) + 2

    body = ", ".join(shown)
    if len(shown) < count:
        if shown:
            body += ", …"
        else:
            body = "…"
    return "[" + body + "]"


def noteTableValue(window: Window, site: NoteSite, value: object) -> None:
    """
    File a condition or produced value into the comprehension row being filled.

    Parameters:
        Mandatory:
            - window (Window): The line's window.
            - site (NoteSite): A site with role "test", "key" or "value".
            - value (object): Its value.
    """

    table = window.tables.get(site.comprehension)
    if table is None:
        return
    if table.current is None:
        if site.role == "value":
            table.producedCount += 1
        return

    comprehension = table.site
    text = cellText(value)
    if site.role == "test":
        table.current[comprehension.testColumn + site.testIndex] = text
        return
    if site.role == "key":
        table.pendingKey = text
        return

    if comprehension.isDict:
        text = table.pendingKey + ": " + text
    if comprehension.valueColumn >= 0:
        table.current[comprehension.valueColumn] = text
    table.produced.append(text)
    table.producedCount += 1


def addReadFrom(part: dict, window: Window, site: NoteSite) -> None:
    """
    Name the variable a chip's value is read from, and the item when it is one item of a list,
    tuple or dict, so the Variables view can light it up.

    Parameters:
        Mandatory:
            - part (dict): The chip; gets "name" and maybe "key".
            - window (Window): The line's window.
            - site (NoteSite): The chip's expression.
    Example:
        arr[-1] with 7 items -> {"name": "arr", "key": 6}
    """

    if not site.holder:
        return
    part["name"] = site.holder
    if site.holderSite < 0:
        return

    container = window.values.get(site.holderSite)
    key = site.keyConstant
    if site.keySite >= 0:
        keySnapshot = window.values.get(site.keySite)
        key = NO_KEY
        if keySnapshot is not None:
            key = keySnapshot.key
    if container is None or key is NO_KEY:
        return

    if container.container == "sequence" and type(key) is int:
        if key < 0:
            key += container.size
        if 0 <= key < container.size:
            part["key"] = key
    elif container.container == "mapping" and type(key) in MATCHABLE_KEY_TYPES:
        if type(key) is not int or abs(key) <= JS_MAX_SAFE_INT:
            part["key"] = key
