"""
Unit tests for web/py/analyzer.py static Python completion and docstring inspection.
"""

import unittest

from web.py import analyzer


def suggestedNames(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> list[str]:
    """
    Return the names analyzer.completeCode suggests, in their order.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based cursor line.
            - columnOffset (int): 0-based cursor column.
    Returns:
        list[str]: Suggested names, best first.
    """

    names = []
    for eachItem in analyzer.completeCode(code, lineNumber, columnOffset):
        names.append(eachItem["name"])

    return names


class AnalyzerTests(unittest.TestCase):
    """Verify static AST completion and symbol docstring lookup."""

    def testAttributeCompletionOnInferredListAndModule(self) -> None:
        """Verify list variable and imported stdlib module dot completion."""

        code = (
            "import math\n"
            "nums = [1, 2, 3]\n"
            "nums.ap\n"
            "math.sq\n"
        )
        listItems = analyzer.completeCode(code, 3, 7)
        listNames = []
        for eachItem in listItems:
            listNames.append(eachItem["name"])
        self.assertIn("append", listNames)

        mathItems = analyzer.completeCode(code, 4, 7)
        mathNames = []
        for eachItem in mathItems:
            mathNames.append(eachItem["name"])
        self.assertIn("sqrt", mathNames)

    def testBarePrefixCompletionIncludesUserAndBuiltinSymbols(self) -> None:
        """Verify bare completion suggests user functions and builtins."""

        code = (
            "def compute_total(items):\n"
            "    return sum(items)\n\n"
            "comp\n"
        )
        items = analyzer.completeCode(code, 4, 4)
        names = []
        for eachItem in items:
            names.append(eachItem["name"])
        self.assertIn("compute_total", names)
        self.assertIn("compile", names)

    def testHalfTypedLineStillSuggestsLoopVariables(self) -> None:
        """Verify "if inde" inside a loop offers the loop's tuple target before IndexError."""

        code = (
            'print("hello world!")\n'
            "def wrapper(x):\n"
            "    for index, value in enumerate(x):\n"
            "        if inde\n"
        )
        names = suggestedNames(code, 4, 15)
        self.assertEqual(names[0], "index")
        self.assertIn("IndexError", names)

    def testTypedWordIsNotSuggestedAgain(self) -> None:
        """Verify a keyword equal to the typed word is left out of the suggestions."""

        names = suggestedNames("x = 1\nin", 2, 2)
        self.assertNotIn("in", names)
        self.assertIn("input", names)

    def testUnrepairableCodeFallsBackToWordsInFile(self) -> None:
        """Verify code with a broken dedent still offers the names written in it."""

        code = (
            "def f():\n"
            "    if ready:\n"
            "      count = 1\n"
            "     total = 2\n"
            "to"
        )
        self.assertIn("total", suggestedNames(code, 5, 2))

    def testInspectUserFunctionBuiltinAndModuleSymbol(self) -> None:
        """Verify Shift+Tab symbol inspection for user def, builtin, and module."""

        code = (
            "import math\n"
            "def greet(name):\n"
            '    """Say hello to name."""\n'
            "    return len(name)\n\n"
            "greet('Ada')\n"
            "math.sqrt(9)\n"
        )
        userInfo = analyzer.inspectSymbol(code, 6, 2)
        self.assertIsNotNone(userInfo)
        self.assertEqual(userInfo["name"], "greet")
        self.assertIn("Say hello", userInfo["doc"])

        mathInfo = analyzer.inspectSymbol(code, 7, 7)
        self.assertIsNotNone(mathInfo)
        self.assertEqual(mathInfo["name"], "math.sqrt")

        builtinInfo = analyzer.inspectSymbol(code, 4, 12)
        self.assertIsNotNone(builtinInfo)
        self.assertEqual(builtinInfo["name"], "len")


if __name__ == "__main__":
    unittest.main()
