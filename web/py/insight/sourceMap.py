"""
The traced script, read by line: the statement on each line, the loops around it, and
character columns. ast columns count UTF-8 bytes, so without the conversion every span after
Chinese text would be shifted.
"""

import ast

# Statements whose body runs again and again.
LOOP_TYPES = (ast.While, ast.For, ast.AsyncFor)
# A loop outside these does not belong to the code inside them.
SCOPE_TYPES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)
# A statement over more lines than this, such as a long dict literal, shows its first line
# only: the card would fill up with code that has nothing to work out.
MAX_STATEMENT_LINES = 12


class SourceMap:
    """
    The parsed script: the first statement on each line and each node's parent.
    """

    def __init__(self, code: str) -> None:
        """
        Parse the script once for the whole trace.

        Parameters:
            Mandatory:
                - code (str): The script. It already compiled, so it parses.
        """

        self.code = code
        self.lines = code.splitlines()
        self.tree = ast.parse(code)
        self.statementByLine: dict[int, ast.stmt] = {}
        self.parentByNode: dict[ast.AST, ast.AST] = {}
        self.loopsByLine: dict[int, list[ast.stmt]] = {}
        # Every statement that covers a line, outermost first.
        self.coveringByLine: dict[int, list[ast.stmt]] = {}

        # ast.walk goes outside in, so "if x: y = 1" maps its line to the if.
        for eachNode in ast.walk(self.tree):
            for eachChild in ast.iter_child_nodes(eachNode):
                self.parentByNode[eachChild] = eachNode
            if not isinstance(eachNode, ast.stmt):
                continue
            if eachNode.lineno not in self.statementByLine:
                self.statementByLine[eachNode.lineno] = eachNode
            for eachLine in range(startOf(eachNode)[0], eachNode.end_lineno + 1):
                self.coveringByLine.setdefault(eachLine, []).append(eachNode)

    def lineText(self, lineNo: int) -> str:
        """
        One line of the script.

        Parameters:
            Mandatory:
                - lineNo (int): 1-based line number.
        Returns:
            str: The line, or "" past the end.
        """

        if 1 <= lineNo <= len(self.lines):
            return self.lines[lineNo - 1]
        return ""

    def charColumn(self, lineNo: int, byteColumn: int) -> int:
        """
        Turn an ast column, counted in UTF-8 bytes, into a character index on the line.

        Parameters:
            Mandatory:
                - lineNo (int): 1-based line number.
                - byteColumn (int): Column from an ast node.
        Returns:
            int: The same place counted in characters.
        """

        encoded = self.lineText(lineNo).encode("utf-8")
        return len(encoded[:byteColumn].decode("utf-8", errors = "ignore"))

    def offsetIn(self, firstLine: int, lineNo: int, column: int) -> int:
        """
        Turn a place on a line into a place in the text of a statement that starts on an
        earlier line: its lines joined with "\\n". On the statement's first line the two agree.

        Parameters:
            Mandatory:
                - firstLine (int): The statement's first line.
                - lineNo (int): The line of the place, firstLine or later.
                - column (int): Character index on that line.
        Returns:
            int: Character index in the statement's text.
        """

        offset = column
        for eachLine in range(firstLine, lineNo):
            offset += len(self.lineText(eachLine)) + 1
        return offset

    def placeIn(self, node: ast.AST, firstLine: int, lastLine: int) -> tuple[int, int] | None:
        """
        Where a node sits in the text of lines firstLine to lastLine joined with "\\n".

        Parameters:
            Mandatory:
                - node (ast.AST): An expression.
                - firstLine (int): The first line shown.
                - lastLine (int): The last line shown.
        Returns:
            tuple[int, int] | None: (start, end), or None when the node is not within them.
        """

        startLine = getattr(node, "lineno", None)
        endLine = getattr(node, "end_lineno", None)
        if startLine is None or endLine is None or startLine < firstLine or endLine > lastLine:
            return None
        start = self.offsetIn(firstLine, startLine, self.charColumn(startLine, node.col_offset))
        end = self.offsetIn(firstLine, endLine, self.charColumn(endLine, node.end_col_offset))
        return (start, end)

    def headerEnd(self, statement: ast.stmt) -> int:
        """
        The last line of the part of a statement that a step works out: all of a simple
        statement, the header of an if, while, for or with. A def, class, try or match shows
        its first line only.

        Parameters:
            Mandatory:
                - statement (ast.stmt): Any statement.
        Returns:
            int: Its last line, or its first one when it is too long to show whole.
        """

        lastLine = statement.lineno
        if isinstance(statement, (ast.If, ast.While)):
            lastLine = statement.test.end_lineno
        elif isinstance(statement, (ast.For, ast.AsyncFor)):
            lastLine = statement.iter.end_lineno
        elif isinstance(statement, (ast.With, ast.AsyncWith)):
            lastItem = statement.items[-1]
            lastLine = lastItem.context_expr.end_lineno
            if lastItem.optional_vars is not None:
                lastLine = max(lastLine, lastItem.optional_vars.end_lineno)
        elif not hasattr(statement, "body"):
            lastLine = statement.end_lineno
        if lastLine - statement.lineno + 1 > MAX_STATEMENT_LINES:
            return statement.lineno
        return lastLine

    def spanOnLine(self, node: ast.AST, lineNo: int) -> tuple[int, int] | None:
        """
        Where a node sits on one line, in characters.

        Parameters:
            Mandatory:
                - node (ast.AST): An expression or statement.
                - lineNo (int): The line it should be on.
        Returns:
            tuple[int, int] | None: (start, end), or None when the node is not on that line alone.
        """

        if getattr(node, "lineno", None) != lineNo or getattr(node, "end_lineno", None) != lineNo:
            return None
        return (self.charColumn(lineNo, node.col_offset), self.charColumn(lineNo, node.end_col_offset))

    def statementAt(self, lineNo: int, column: int) -> ast.stmt | None:
        """
        The innermost statement that covers a position, such as the one a bytecode
        instruction belongs to. A def or class covers its decorators too.

        Parameters:
            Mandatory:
                - lineNo (int): 1-based line.
                - column (int): Column in UTF-8 bytes, as ast and co_positions() count it.
        Returns:
            ast.stmt | None: The statement, or None outside every statement.
        """

        found = None
        position = (lineNo, column)
        # Outermost first, so the last one that covers the position is the innermost.
        for eachStatement in self.coveringByLine.get(lineNo, []):
            if startOf(eachStatement) <= position <= (eachStatement.end_lineno, eachStatement.end_col_offset):
                found = eachStatement
        return found

    def sourceOf(self, node: ast.AST) -> str:
        """
        A node's source text, as written.

        Parameters:
            Mandatory:
                - node (ast.AST): Any node with a position.
        Returns:
            str: Its text, or "" when it has none.
        """

        return ast.get_source_segment(self.code, node) or ""

    def enclosingLoops(self, lineNo: int) -> list[ast.stmt]:
        """
        The loops whose body holds the statement on a line, outermost first, stopping at the
        function or class around it.

        Parameters:
            Mandatory:
                - lineNo (int): 1-based line number.
        Returns:
            list[ast.stmt]: For and While statements; [] outside any loop.
        """

        if lineNo in self.loopsByLine:
            return self.loopsByLine[lineNo]
        loops = []
        node = self.statementByLine.get(lineNo)
        while node is not None:
            parent = self.parentByNode.get(node)
            if parent is None or isinstance(parent, SCOPE_TYPES):
                break
            if isinstance(parent, LOOP_TYPES) and isInList(node, parent.body):
                loops.append(parent)
            node = parent
        loops.reverse()
        self.loopsByLine[lineNo] = loops
        return loops


def startOf(statement: ast.stmt) -> tuple[int, int]:
    """
    Where a statement starts: at its first decorator, when it has any.

    Parameters:
        Mandatory:
            - statement (ast.stmt): Any statement.
    Returns:
        tuple[int, int]: (line, column in UTF-8 bytes).
    """

    decorators = getattr(statement, "decorator_list", None)
    if decorators:
        return (decorators[0].lineno, 0)
    return (statement.lineno, statement.col_offset)


def isInList(node: ast.AST, nodes: list[ast.AST]) -> bool:
    """
    Whether a node is one of a list of nodes, by identity.

    Parameters:
        Mandatory:
            - node (ast.AST): The node.
            - nodes (list[ast.AST]): e.g. a statement's body.
    Returns:
        bool: True when it is in the list.
    """

    for eachNode in nodes:
        if eachNode is node:
            return True
    return False


def isLineInBlock(statements: list[ast.stmt], lineNo: int) -> bool:
    """
    Whether a line falls inside a block of statements, such as an if's body.

    Parameters:
        Mandatory:
            - statements (list[ast.stmt]): The block; may be empty.
            - lineNo (int): 1-based line number.
    Returns:
        bool: True when the line is between the block's first and last line.
    """

    if not statements:
        return False
    return statements[0].lineno <= lineNo <= statements[-1].end_lineno
