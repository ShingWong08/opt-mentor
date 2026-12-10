"""
Rewrites the script so every value is noted while the line runs. A sub-expression E becomes

    (__optm_note__((site, E)) or __optm_values__[-1][1])

which appends (site, value) to a list and gives the same value back. Order and results stay as
written, nothing runs twice, and no Python-level call is added, so tracing stays quick. Each loop
of a comprehension also notes the items it picks up, through an extra first condition that is
always true.
"""

import ast
from dataclasses import dataclass, field

from .sourceMap import SourceMap

# Names the rewritten script uses; the tracer adds them to the script's builtins.
NOTE_NAME = "__optm_note__"
VALUES_NAME = "__optm_values__"
# Comprehensions Python 3.12+ runs inside the frame of the line that holds them.
INLINED_COMPREHENSIONS = (ast.ListComp, ast.SetComp, ast.DictComp)
# Stands for "no constant key" on a subscript such as arr[i].
NO_KEY = object()
# Calls that stop taking items from a generator as soon as they know the answer.
SHORT_CIRCUIT_CALLS = ("all", "any")
# Longest column heading a comprehension table gets; longer source is cut.
MAX_HEADING_CHARS = 24


@dataclass(slots = True)
class NoteSite:
    """One expression that notes its value when it runs."""

    node: ast.expr
    scope: int
    # (line, start, end line, end) in characters.
    span: tuple[int, int, int, int] | None
    source: str
    comprehension: int = -1
    role: str = ""
    testIndex: int = 0
    isStatement: bool = False
    isLoopSource: bool = False
    opensGenerator: int = -1
    holder: str = ""
    isHolder: bool = False
    holderSite: int = -1
    keySite: int = -1
    keyConstant: object = NO_KEY
    branchSites: list[int] = field(default_factory = list)


@dataclass(slots = True)
class ComprehensionSite:
    """A comprehension whose items are noted, so its loop can be drawn as a table."""

    node: ast.expr
    scope: int
    span: tuple[int, int, int, int] | None
    isGenerator: bool
    isDict: bool
    columns: list[str] = field(default_factory = list)
    roles: list[str] = field(default_factory = list)
    itemCounts: list[int] = field(default_factory = list)
    testColumn: int = 0
    valueColumn: int = -1
    consumer: str = ""
    consumerSite: int = -1


@dataclass(slots = True)
class InstrumentedScript:
    """The rewritten script and what each note in it stands for."""

    tree: ast.Module
    sites: list[NoteSite]
    comprehensions: list[ComprehensionSite]
    markers: list[tuple[int, int]]
    scopeByKey: dict[tuple[str, int], int]
    siteByPosition: dict[tuple, int]
    inlinedSpans: list[tuple[tuple[int, int], tuple[int, int], ast.stmt | None]]


def instrumentScript(sourceMap: SourceMap) -> InstrumentedScript:
    """
    Parse the script again and rewrite it to note its values.

    Parameters:
        Mandatory:
            - sourceMap (SourceMap): The traced script; its own tree is left untouched, because
              error explanations match nodes against it.
    Returns:
        InstrumentedScript: The tree to compile and the table of notes.
    """

    tree = ast.parse(sourceMap.code)
    instrumenter = Instrumenter(sourceMap, tree)
    rewritten = instrumenter.visit(tree)
    ast.fix_missing_locations(rewritten)

    return InstrumentedScript(
        tree = rewritten,
        sites = instrumenter.sites,
        comprehensions = instrumenter.comprehensions,
        markers = instrumenter.markers,
        scopeByKey = instrumenter.scopeByKey,
        siteByPosition = instrumenter.siteByPosition,
        inlinedSpans = instrumenter.inlinedSpans,
    )


def positionKey(node: ast.AST) -> tuple:
    """
    A key that finds the same node in another parse of the same script.

    Parameters:
        Mandatory:
            - node (ast.AST): A node with a position.
    Returns:
        tuple: (type name, line, column, end line, end column).
    """

    return (type(node).__name__, node.lineno, node.col_offset, node.end_lineno, node.end_col_offset)


def placed(newNode: ast.AST, source: ast.AST) -> ast.AST:
    """
    Give a node made by the rewrite the position of the expression it belongs to, so line
    events and error positions stay those of the script as written.

    Parameters:
        Mandatory:
            - newNode (ast.AST): A node the rewrite made.
            - source (ast.AST): The expression it wraps.
    Returns:
        ast.AST: newNode.
    """

    return ast.copy_location(newNode, source)


def namesIn(target: ast.expr) -> list[str]:
    """
    The variable names a loop target binds, in the order they are written.

    Parameters:
        Mandatory:
            - target (ast.expr): e.g. i, (i, value), (a, *rest).
    Returns:
        list[str]: e.g. ["i", "value"]; [] when it binds no plain name.
    """

    if isinstance(target, ast.Name):
        return [target.id]
    if isinstance(target, ast.Starred):
        return namesIn(target.value)
    if not isinstance(target, (ast.Tuple, ast.List)):
        return []

    names = []
    for eachTarget in target.elts:
        names.extend(namesIn(eachTarget))
    return names


def shortHeading(text: str) -> str:
    """
    Source text cut to fit a table heading.

    Parameters:
        Mandatory:
            - text (str): e.g. "is_prime(n)".
    Returns:
        str: The text, ending in "…" when it was too long.
    """

    if len(text) <= MAX_HEADING_CHARS:
        return text
    return text[:MAX_HEADING_CHARS - 1] + "…"


class Instrumenter(ast.NodeTransformer):
    """
    Wraps each expression whose value is worth showing. Expressions are visited inside out,
    so a parent is noted after its parts, which is also the order Python finishes them in.
    """

    def __init__(self, sourceMap: SourceMap, tree: ast.Module) -> None:
        """
        Parameters:
            Mandatory:
                - sourceMap (SourceMap): The traced script, for spans and source text.
                - tree (ast.Module): The fresh parse that will be rewritten.
        """

        self.sourceMap = sourceMap
        self.sites: list[NoteSite] = []
        self.comprehensions: list[ComprehensionSite] = []
        self.markers: list[tuple[int, int]] = []
        self.scopeByKey: dict[tuple[str, int], int] = {}
        self.siteByPosition: dict[tuple, int] = {}
        self.inlinedSpans: list[tuple[tuple[int, int], tuple[int, int], ast.stmt | None]] = []
        self.siteByNode: dict[ast.AST, int] = {}
        self.parentByNode: dict[ast.AST, ast.AST] = {}
        for eachNode in ast.walk(tree):
            for eachChild in ast.iter_child_nodes(eachNode):
                self.parentByNode[eachChild] = eachNode
        # The module is scope 0; every def and class body gets the next number.
        self.scope = 0
        self.scopeCount = 1
        self.comprehension = -1
        # Inside a comprehension only the parts its table shows are noted.
        self.isQuiet = False

    def note(
        self,
        node: ast.expr,

        role: str = "",
        testIndex: int = 0,
    ) -> ast.expr:
        """
        Wrap an expression so it notes its value.

        Parameters:
            Mandatory:
                - node (ast.expr): The expression, its parts already rewritten.
            Optional:
                - role (str): "test" or "value" for a part of a comprehension's table.
                - testIndex (int): Which condition, for role "test".
            Default:
                - role: ""
                - testIndex: 0
        Returns:
            ast.expr: The wrapping expression.
        """

        siteId = len(self.sites)
        span = self.spanOf(node)
        source = ""
        if span is not None:
            source = self.textOfSpan(span)
        self.sites.append(NoteSite(
            node = node,
            scope = self.scope,
            span = span,
            source = source,
            comprehension = self.comprehension,
            role = role,
            testIndex = testIndex,
        ))
        self.siteByNode[node] = siteId
        self.siteByPosition[positionKey(node)] = siteId

        pair = placed(ast.Tuple(elts = [placed(ast.Constant(siteId), node), node], ctx = ast.Load()), node)
        noteCall = placed(ast.Call(
            func = placed(ast.Name(id = NOTE_NAME, ctx = ast.Load()), node),
            args = [pair],
            keywords = [],
        ), node)
        latest = placed(ast.Subscript(
            value = placed(ast.Name(id = VALUES_NAME, ctx = ast.Load()), node),
            slice = placed(ast.Constant(-1), node),
            ctx = ast.Load(),
        ), node)
        value = placed(ast.Subscript(value = latest, slice = placed(ast.Constant(1), node), ctx = ast.Load()), node)
        return placed(ast.BoolOp(op = ast.Or(), values = [noteCall, value]), node)

    def maybeNote(self, node: ast.expr) -> ast.expr:
        """
        Note an ordinary expression, unless it sits inside a comprehension's table parts.

        Parameters:
            Mandatory:
                - node (ast.expr): The expression, its parts already rewritten.
        Returns:
            ast.expr: The wrapping expression, or node itself.
        """

        if self.isQuiet:
            return node
        return self.note(node)

    def siteOf(self, node: ast.AST) -> int:
        """
        The note an expression got.

        Parameters:
            Mandatory:
                - node (ast.AST): The original expression.
        Returns:
            int: Its site, or -1 when it was not noted (e.g. a constant).
        """

        return self.siteByNode.get(node, -1)

    def textOfSpan(self, span: tuple[int, int, int, int]) -> str:
        """
        The source a span covers.

        Parameters:
            Mandatory:
                - span (tuple[int, int, int, int]): (line, start, end line, end).
        Returns:
            str: Its text, lines joined with "\\n".
        """

        startLine, start, endLine, end = span
        if startLine == endLine:
            return self.sourceMap.lineText(startLine)[start:end]
        pieces = [self.sourceMap.lineText(startLine)[start:]]
        for eachLine in range(startLine + 1, endLine):
            pieces.append(self.sourceMap.lineText(eachLine))
        pieces.append(self.sourceMap.lineText(endLine)[:end])
        return "\n".join(pieces)

    def spanOf(self, node: ast.expr) -> tuple[int, int, int, int] | None:
        """
        Where a value chip goes: the expression's characters, with any brackets that only
        group it, so (a + b) * 2 turns into 3 * 2 rather than (3) * 2.

        Parameters:
            Mandatory:
                - node (ast.expr): The expression.
        Returns:
            tuple[int, int, int, int] | None: (line, start, end line, end) in characters;
            None for a node without a position.
        """

        if getattr(node, "end_lineno", None) is None:
            return None
        if node.end_lineno != node.lineno:
            return self.wideSpanOf(node)
        span = self.sourceMap.spanOnLine(node, node.lineno)
        if span is None:
            return None
        lineNo = node.lineno
        text = self.sourceMap.lineText(lineNo)
        start, end = span
        callOpen, callClose = self.ownBracketsOf(self.parentByNode.get(node))

        while True:
            left = start - 1
            while left >= 0 and text[left] == " ":
                left -= 1
            right = end
            while right < len(text) and text[right] == " ":
                right += 1
            if left < 0 or right >= len(text) or text[left] != "(" or text[right] != ")":
                break
            if left == callOpen or right == callClose:
                break
            start = left
            end = right + 1

        return self.widenAcrossLines(node, (lineNo, start, lineNo, end))

    def wideSpanOf(self, node: ast.expr) -> tuple[int, int, int, int]:
        """
        The span of an expression over several lines, with the brackets that only group it.

        Parameters:
            Mandatory:
                - node (ast.expr): An expression that spans lines.
        Returns:
            tuple[int, int, int, int]: (line, start, end line, end) in characters.
        """

        startLine = node.lineno
        endLine = node.end_lineno
        span = (
            startLine,
            self.sourceMap.charColumn(startLine, node.col_offset),
            endLine,
            self.sourceMap.charColumn(endLine, node.end_col_offset),
        )
        return self.widenAcrossLines(node, span)

    def widenAcrossLines(
        self,
        node: ast.expr,
        span: tuple[int, int, int, int],
    ) -> tuple[int, int, int, int]:
        """
        Take in the brackets that only group an expression when they sit on other lines, such
        as the ones a long return (...) puts around its condition. Brackets around a call's
        argument belong to the call and stay.

        Parameters:
            Mandatory:
                - node (ast.expr): The expression.
                - span (tuple[int, int, int, int]): Its span so far.
        Returns:
            tuple[int, int, int, int]: (line, start, end line, end) in characters.
        """

        startLine, start, endLine, end = span
        if isinstance(self.parentByNode.get(node), (ast.Call, ast.GeneratorExp)):
            return span

        while True:
            left = self.nextCharacter(startLine, start - 1, -1)
            right = self.nextCharacter(endLine, end, 1)
            if left is None or right is None:
                break
            if self.sourceMap.lineText(left[0])[left[1]] != "(":
                break
            if self.sourceMap.lineText(right[0])[right[1]] != ")":
                break
            startLine, start = left
            endLine, end = right[0], right[1] + 1
        return (startLine, start, endLine, end)

    def nextCharacter(self, lineNo: int, column: int, direction: int) -> tuple[int, int] | None:
        """
        The nearest character that is not a space, from a place on, across line breaks.

        Parameters:
            Mandatory:
                - lineNo (int): The line to start on.
                - column (int): The column to start at; it is looked at too.
                - direction (int): 1 to look right, -1 to look left.
        Returns:
            tuple[int, int] | None: (line, column), or None at the start or end of the script.
        """

        while 1 <= lineNo <= len(self.sourceMap.lines):
            text = self.sourceMap.lineText(lineNo)
            while 0 <= column < len(text):
                if not text[column].isspace():
                    return (lineNo, column)
                column += direction
            lineNo += direction
            column = 0
            if direction < 0:
                column = len(self.sourceMap.lineText(lineNo)) - 1
        return None

    def ownBracketsOf(self, parent: ast.AST | None) -> tuple[int, int]:
        """
        The brackets that belong to a parent call or generator, which a child must not take.

        Parameters:
            Mandatory:
                - parent (ast.AST | None): The node around the expression.
        Returns:
            tuple[int, int]: Character positions of its "(" and ")"; -1 when it has none.
        """

        if isinstance(parent, ast.GeneratorExp):
            span = self.sourceMap.spanOnLine(parent, parent.lineno)
            if span is not None:
                return (span[0], span[1] - 1)
        if not isinstance(parent, ast.Call):
            return (-1, -1)

        span = self.sourceMap.spanOnLine(parent, parent.lineno)
        funcSpan = self.sourceMap.spanOnLine(parent.func, parent.lineno)
        if span is None or funcSpan is None:
            return (-1, -1)
        text = self.sourceMap.lineText(parent.lineno)
        opening = funcSpan[1]
        while opening < len(text) and text[opening] == " ":
            opening += 1
        return (opening, span[1] - 1)

    def visit_FunctionDef(self, node: ast.FunctionDef) -> ast.FunctionDef:
        """A def's body runs in a frame of its own; decorators and defaults are left as written."""

        return self.visitScope(node)

    def visit_AsyncFunctionDef(self, node: ast.AsyncFunctionDef) -> ast.AsyncFunctionDef:
        """Same as visit_FunctionDef."""

        return self.visitScope(node)

    def visit_ClassDef(self, node: ast.ClassDef) -> ast.ClassDef:
        """A class body runs in a frame of its own; its bases are left as written."""

        return self.visitScope(node)

    def visitScope(self, node: ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef) -> ast.stmt:
        """
        Rewrite the body of a def or class as a new scope. A frame finds its scope by its
        code's name and first line, which is the first decorator's line when there is one.

        Parameters:
            Mandatory:
                - node (ast.stmt): The def or class.
        Returns:
            ast.stmt: node, its body rewritten.
        """

        firstLine = node.lineno
        if node.decorator_list:
            firstLine = node.decorator_list[0].lineno
        scopeId = self.scopeCount
        self.scopeCount += 1
        self.scopeByKey[(node.name, firstLine)] = scopeId

        outerScope = self.scope
        outerComprehension = self.comprehension
        outerQuiet = self.isQuiet
        self.scope = scopeId
        self.comprehension = -1
        self.isQuiet = False

        body = []
        for eachStatement in node.body:
            body.append(self.visit(eachStatement))
        node.body = body

        self.scope = outerScope
        self.comprehension = outerComprehension
        self.isQuiet = outerQuiet
        return node

    def visit_Expr(self, node: ast.Expr) -> ast.Expr:
        """A call on a line of its own, like print(x), returns a value nobody uses."""

        original = node.value
        node.value = self.visit(original)
        siteId = self.siteOf(original)
        if siteId >= 0:
            self.sites[siteId].isStatement = True
        return node

    def visit_For(self, node: ast.For) -> ast.For:
        """Mark what the loop goes through, so later rounds can show it again."""

        original = node.iter
        self.generic_visit(node)
        siteId = self.siteOf(original)
        if siteId >= 0:
            self.sites[siteId].isLoopSource = True
        return node

    def visit_ExceptHandler(self, node: ast.ExceptHandler) -> ast.ExceptHandler:
        """The exception type is left as written; the handler's body is rewritten."""

        body = []
        for eachStatement in node.body:
            body.append(self.visit(eachStatement))
        node.body = body
        return node

    def visit_match_case(self, node: ast.match_case) -> ast.match_case:
        """Patterns only allow names and constants, so only the guard and body are rewritten."""

        if node.guard is not None:
            node.guard = self.visit(node.guard)
        body = []
        for eachStatement in node.body:
            body.append(self.visit(eachStatement))
        node.body = body
        return node

    def visit_AnnAssign(self, node: ast.AnnAssign) -> ast.AnnAssign:
        """The annotation is left as written."""

        node.target = self.visit(node.target)
        if node.value is not None:
            node.value = self.visit(node.value)
        return node

    def visit_TypeAlias(self, node: ast.AST) -> ast.AST:
        """A type alias is evaluated lazily, outside any line."""

        return node

    def visit_Lambda(self, node: ast.Lambda) -> ast.Lambda:
        """A lambda's body runs later, in frames the Steps view does not show."""

        return node

    def visit_TemplateStr(self, node: ast.AST) -> ast.AST:
        """t-strings keep their parts as written."""

        return node

    def visit_Constant(self, node: ast.Constant) -> ast.Constant:
        """A constant's chip would only repeat it."""

        return node

    def visit_Name(self, node: ast.Name) -> ast.expr:
        """A variable read; stored names are left alone."""

        if not isinstance(node.ctx, ast.Load):
            return node
        wrapped = self.maybeNote(node)
        siteId = self.siteOf(node)
        if siteId >= 0:
            self.sites[siteId].holder = node.id
        return wrapped

    def visit_Attribute(self, node: ast.Attribute) -> ast.expr:
        """obj.attr; in a target only the object part is rewritten."""

        if not isinstance(node.ctx, ast.Load):
            node.value = self.visitHolder(node.value)
            return node
        originalValue = node.value
        node.value = self.visit(originalValue)
        self.markHolder(originalValue)
        return self.maybeNote(node)

    def visit_Subscript(self, node: ast.Subscript) -> ast.expr:
        """
        items[key]; it remembers which variable and key it reads, so the Variables view can
        light that item up. In a target, arr[i] = x, only the key is shown as a value.
        """

        if not isinstance(node.ctx, ast.Load):
            node.value = self.visitHolder(node.value)
            node.slice = self.visit(node.slice)
            return node

        originalValue = node.value
        originalSlice = node.slice
        node.value = self.visit(originalValue)
        node.slice = self.visit(originalSlice)
        self.markHolder(originalValue)
        wrapped = self.maybeNote(node)
        siteId = self.siteOf(node)
        if siteId < 0 or not isinstance(originalValue, ast.Name):
            return wrapped

        site = self.sites[siteId]
        site.holder = originalValue.id
        site.holderSite = self.siteOf(originalValue)
        if isinstance(originalSlice, ast.Constant):
            site.keyConstant = originalSlice.value
        else:
            site.keySite = self.siteOf(originalSlice)
        return wrapped

    def markHolder(self, node: ast.expr) -> None:
        """
        Mark a variable read only to reach into it, like arr in arr[j] or words in
        words.append(w): when it holds a list or an object, its name says more there than its
        whole value would.

        Parameters:
            Mandatory:
                - node (ast.expr): The expression before the [ ] or the dot.
        """

        if not isinstance(node, ast.Name):
            return
        siteId = self.siteOf(node)
        if siteId >= 0:
            self.sites[siteId].isHolder = True

    def visitHolder(self, node: ast.expr) -> ast.expr:
        """
        The container part of an assignment target, such as grid[r] in grid[r][c] = 1: it is
        read, but showing it as a value would turn the target into a value.

        Parameters:
            Mandatory:
                - node (ast.expr): The container expression.
        Returns:
            ast.expr: It, with only its keys rewritten.
        """

        if isinstance(node, ast.Name):
            return node
        if isinstance(node, ast.Subscript):
            node.value = self.visitHolder(node.value)
            node.slice = self.visit(node.slice)
            return node
        if isinstance(node, ast.Attribute):
            node.value = self.visitHolder(node.value)
            return node
        return self.visit(node)

    def visit_Starred(self, node: ast.Starred) -> ast.Starred:
        """*args: the value is shown, the star stays."""

        node.value = self.visit(node.value)
        return node

    def visit_NamedExpr(self, node: ast.NamedExpr) -> ast.NamedExpr:
        """(n := value): the value is shown; the name it binds is a target."""

        node.value = self.visit(node.value)
        return node

    def visit_Yield(self, node: ast.Yield) -> ast.Yield:
        """yield x: x is shown; what yield gives back is decided later, by the caller."""

        if node.value is not None:
            node.value = self.visit(node.value)
        return node

    def visit_YieldFrom(self, node: ast.YieldFrom) -> ast.YieldFrom:
        """Same as visit_Yield."""

        node.value = self.visit(node.value)
        return node

    def visit_Await(self, node: ast.Await) -> ast.Await:
        """Same as visit_Yield."""

        node.value = self.visit(node.value)
        return node

    def visit_JoinedStr(self, node: ast.JoinedStr) -> ast.expr:
        """An f-string: the values in its braces, then the finished string."""

        for eachValue in node.values:
            if isinstance(eachValue, ast.FormattedValue):
                eachValue.value = self.visit(eachValue.value)
        return self.maybeNote(node)

    def visit_BinOp(self, node: ast.BinOp) -> ast.expr:
        """a + b."""

        self.generic_visit(node)
        return self.maybeNote(node)

    def visit_UnaryOp(self, node: ast.UnaryOp) -> ast.expr:
        """-a, not a."""

        self.generic_visit(node)
        return self.maybeNote(node)

    def visit_Compare(self, node: ast.Compare) -> ast.expr:
        """a < b."""

        self.generic_visit(node)
        return self.maybeNote(node)

    def visit_BoolOp(self, node: ast.BoolOp) -> ast.expr:
        """a and b: remembers the operands that may be skipped."""

        optional = list(node.values[1:])
        self.generic_visit(node)
        wrapped = self.maybeNote(node)
        self.addBranches(node, optional)
        return wrapped

    def visit_IfExp(self, node: ast.IfExp) -> ast.expr:
        """a if test else b: only one of a and b runs."""

        optional = [node.body, node.orelse]
        self.generic_visit(node)
        wrapped = self.maybeNote(node)
        self.addBranches(node, optional)
        return wrapped

    def addBranches(self, node: ast.expr, optional: list[ast.expr]) -> None:
        """
        Remember the parts of an and/or/if-else that may not run, so a step can mark the ones
        Python skipped.

        Parameters:
            Mandatory:
                - node (ast.expr): The BoolOp or IfExp, already noted.
                - optional (list[ast.expr]): Its parts that may be skipped.
        """

        siteId = self.siteOf(node)
        if siteId < 0:
            return
        for eachPart in optional:
            partSite = self.siteOf(eachPart)
            if partSite >= 0:
                self.sites[siteId].branchSites.append(partSite)

    def visit_Call(self, node: ast.Call) -> ast.expr:
        """
        f(x): the arguments, then what the call returned. A plain function name and a method
        name are not values worth a chip; the object a method is called on is, unless it is
        a variable holding a list or an object, whose name reads better: words.append(w).
        """

        func = node.func
        if isinstance(func, ast.Attribute):
            originalObject = func.value
            func.value = self.visit(originalObject)
            self.markHolder(originalObject)
        elif not isinstance(func, ast.Name):
            node.func = self.visit(func)

        comprehensionsBefore = len(self.comprehensions)
        arguments = []
        for eachArgument in node.args:
            arguments.append(self.visit(eachArgument))
        node.args = arguments
        for eachKeyword in node.keywords:
            eachKeyword.value = self.visit(eachKeyword.value)

        wrapped = self.maybeNote(node)
        isShortCircuit = (
            isinstance(func, ast.Name)
            and func.id in SHORT_CIRCUIT_CALLS
            and len(node.args) == 1
            and not node.keywords
            and len(self.comprehensions) > comprehensionsBefore
        )
        if isShortCircuit:
            consumed = self.comprehensions[comprehensionsBefore]
            if consumed.node is node.args[0]:
                consumed.consumer = func.id
                consumed.consumerSite = self.siteOf(node)
        return wrapped

    def visit_ListComp(self, node: ast.ListComp) -> ast.expr:
        """[x * 2 for x in items]."""

        return self.visitComprehension(node)

    def visit_SetComp(self, node: ast.SetComp) -> ast.expr:
        """{x * 2 for x in items}."""

        return self.visitComprehension(node)

    def visit_DictComp(self, node: ast.DictComp) -> ast.expr:
        """{k: v for k, v in pairs}."""

        return self.visitComprehension(node)

    def visit_GeneratorExp(self, node: ast.GeneratorExp) -> ast.expr:
        """(x * 2 for x in items): runs in a frame of its own, item by item."""

        return self.visitComprehension(node)

    def visitComprehension(self, node: ast.expr) -> ast.expr:
        """
        Rewrite a comprehension so each round of its innermost loop becomes a table row: the
        items picked up, each condition of that loop, and the value it produces. The first
        iterable runs outside, before the loop, so it is noted like any other value.

        Parameters:
            Mandatory:
                - node (ast.expr): A ListComp, SetComp, DictComp or GeneratorExp.
        Returns:
            ast.expr: The rewritten comprehension; a list, set or dict one also notes its result.
        """

        if self.isQuiet:
            return self.generic_visit(node)

        generators = node.generators
        if hasAsyncLoop(generators):
            return node

        isGenerator = isinstance(node, ast.GeneratorExp)
        comprehensionId = len(self.comprehensions)
        site = ComprehensionSite(
            node = node,
            scope = self.scope,
            span = self.comprehensionSpan(node, isGenerator),
            isGenerator = isGenerator,
            isDict = isinstance(node, ast.DictComp),
        )
        self.comprehensions.append(site)
        if isinstance(node, INLINED_COMPREHENSIONS):
            statement = self.sourceMap.statementAt(node.lineno, node.col_offset)
            self.inlinedSpans.append((
                (node.lineno, node.col_offset),
                (node.end_lineno, node.end_col_offset),
                statement,
            ))

        firstIterable = generators[0].iter
        generators[0].iter = self.visit(firstIterable)
        # A generator that produces nothing still shows all([]) once its iterable is known.
        firstSite = self.siteOf(firstIterable)
        if isGenerator and firstSite >= 0:
            self.sites[firstSite].opensGenerator = comprehensionId

        outerComprehension = self.comprehension
        outerQuiet = self.isQuiet
        self.comprehension = comprehensionId
        self.isQuiet = True

        lastIndex = len(generators) - 1
        itemNames = []
        for generatorIndex, eachGenerator in enumerate(generators):
            if generatorIndex > 0:
                eachGenerator.iter = self.visit(eachGenerator.iter)
            names = namesIn(eachGenerator.target)
            itemNames.extend(names)
            site.itemCounts.append(len(names))
            for eachName in names:
                site.columns.append(eachName)
                site.roles.append("item")

            markerId = len(self.markers)
            self.markers.append((comprehensionId, generatorIndex))
            conditions = [self.itemMarker(markerId, names, eachGenerator.target)]
            for testIndex, eachTest in enumerate(eachGenerator.ifs):
                visited = self.visit(eachTest)
                if generatorIndex == lastIndex:
                    if testIndex == 0:
                        site.testColumn = len(site.columns)
                    site.columns.append(shortHeading(self.sourceMap.sourceOf(eachTest)))
                    site.roles.append("test")
                    visited = self.note(visited, role = "test", testIndex = testIndex)
                conditions.append(visited)
            eachGenerator.ifs = conditions

        if site.isDict:
            node.key = self.note(self.visit(node.key), role = "key")
            node.value = self.note(self.visit(node.value), role = "value")
            heading = self.sourceMap.sourceOf(node.key) + ": " + self.sourceMap.sourceOf(node.value)
            site.valueColumn = len(site.columns)
            site.columns.append(shortHeading(heading))
            site.roles.append("value")
        else:
            elementSource = self.sourceMap.sourceOf(node.elt)
            node.elt = self.note(self.visit(node.elt), role = "value")
            # [x for x in items if x > 0]: the value is the item column again.
            if elementSource not in itemNames:
                site.valueColumn = len(site.columns)
                site.columns.append(shortHeading(elementSource))
                site.roles.append("value")

        self.comprehension = outerComprehension
        self.isQuiet = outerQuiet
        if isGenerator:
            return node
        return self.maybeNote(node)

    def comprehensionSpan(self, node: ast.expr, isGenerator: bool) -> tuple[int, int, int, int]:
        """
        Where a comprehension's chip goes. A generator that is a call's only argument shares
        the call's brackets, all(x for x in y), so its chip goes inside them.

        Parameters:
            Mandatory:
                - node (ast.expr): The comprehension.
                - isGenerator (bool): True for a GeneratorExp.
        Returns:
            tuple[int, int, int, int]: (line, start, end line, end) in characters.
        """

        start = self.sourceMap.charColumn(node.lineno, node.col_offset)
        end = self.sourceMap.charColumn(node.end_lineno, node.end_col_offset)
        parent = self.parentByNode.get(node)
        isShared = (
            isGenerator
            and isinstance(parent, ast.Call)
            and parent.end_lineno == node.end_lineno
            and parent.end_col_offset == node.end_col_offset
        )
        if isShared:
            return (node.lineno, start + 1, node.end_lineno, end - 1)
        return (node.lineno, start, node.end_lineno, end)

    def itemMarker(self, markerId: int, names: list[str], target: ast.expr) -> ast.expr:
        """
        The always-true first condition that notes the items one round picked up.

        Parameters:
            Mandatory:
                - markerId (int): Index into self.markers.
                - names (list[str]): The names the loop target binds.
                - target (ast.expr): The loop target, for the position.
        Returns:
            ast.expr: (__optm_note__((-1 - markerId, (names...))) or True).
        """

        loads = []
        for eachName in names:
            loads.append(placed(ast.Name(id = eachName, ctx = ast.Load()), target))
        items = placed(ast.Tuple(elts = loads, ctx = ast.Load()), target)
        pair = placed(ast.Tuple(elts = [placed(ast.Constant(-1 - markerId), target), items], ctx = ast.Load()), target)
        noteCall = placed(ast.Call(
            func = placed(ast.Name(id = NOTE_NAME, ctx = ast.Load()), target),
            args = [pair],
            keywords = [],
        ), target)
        return placed(ast.BoolOp(op = ast.Or(), values = [noteCall, placed(ast.Constant(True), target)]), target)


def hasAsyncLoop(generators: list[ast.comprehension]) -> bool:
    """
    Whether a comprehension has an async for, which is left as written.

    Parameters:
        Mandatory:
            - generators (list[ast.comprehension]): Its for clauses.
    Returns:
        bool: True when one of them is async.
    """

    for eachGenerator in generators:
        if eachGenerator.is_async:
            return True
    return False
