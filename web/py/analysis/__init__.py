"""
Static Python analysis for the editor: code completion and quick documentation.

Standard library only (ast, tokenize, inspect), so it runs the same in the local server and in
the browser's Pyodide. It never runs the user's code; it only imports allow-listed stdlib modules.
"""

from .complete import completeCode
from .inspectSymbol import inspectSymbol

__all__ = ["completeCode", "inspectSymbol"]
