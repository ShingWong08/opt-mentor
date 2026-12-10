"""
Unit tests for code completion (web/py/analysis).
"""

import unittest

from web.py import analysis


def suggestedNames(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> list[str]:
    """
    Return the names analysis.completeCode suggests, in their order.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based caret line.
            - columnOffset (int): 0-based caret column.
    Returns:
        list[str]: Suggested names, best first.
    """

    names = []
    for eachItem in analysis.completeCode(code, lineNumber, columnOffset):
        names.append(eachItem["name"])

    return names


class CompletionTests(unittest.TestCase):
    """Verify what completion offers, and where it offers nothing."""

    def testAttributesOfInferredListAndModule(self) -> None:
        """A list variable offers list methods; an imported module offers its functions."""

        code = "import math\nnums = [1, 2, 3]\nnums.ap\nmath.sq\n"
        self.assertIn("append", suggestedNames(code, 3, 7))
        self.assertIn("sqrt", suggestedNames(code, 4, 7))

    def testBareWordOffersFileNamesAndBuiltins(self) -> None:
        """A bare word offers the file's functions and the builtins."""

        names = suggestedNames("def compute_total(items):\n    return sum(items)\n\ncomp\n", 4, 4)
        self.assertIn("compute_total", names)
        self.assertIn("compile", names)

    def testHalfTypedLineStillSuggestsLoopVariables(self) -> None:
        """'if inde' inside a loop offers the loop's index before IndexError."""

        code = 'print("hi")\ndef wrapper(x):\n    for index, value in enumerate(x):\n        if inde\n'
        names = suggestedNames(code, 4, 15)
        self.assertEqual(names[0], "index")
        self.assertIn("IndexError", names)

    def testTypedWordIsNotSuggestedAgain(self) -> None:
        """A keyword equal to the typed word is left out."""

        names = suggestedNames("x = 1\nin", 2, 2)
        self.assertNotIn("in", names)
        self.assertIn("input", names)

    def testUnparseableCodeFallsBackToWordsInFile(self) -> None:
        """Code with a broken dedent still offers the names written in it."""

        code = "def f():\n    if ready:\n      count = 1\n     total = 2\nto"
        self.assertIn("total", suggestedNames(code, 5, 2))

    def testNothingInCommentsOrStrings(self) -> None:
        """Comments and string text get no suggestions; an f-string's {expression} does."""

        self.assertEqual(suggestedNames("# pr", 1, 4), [])
        self.assertEqual(suggestedNames('print("pri', 1, 10), [])
        self.assertEqual(suggestedNames('name = 1\nf"hello {name} wor', 2, 18), [])
        self.assertIn("name", suggestedNames('name = 1\nf"hello {na', 2, 11))

    def testImportLines(self) -> None:
        """Import lines offer module names, a module's names, and nothing for an alias."""

        self.assertEqual(suggestedNames("import ma", 1, 9)[0], "math")
        self.assertIn("sqrt", suggestedNames("from math import sq", 1, 19))
        self.assertEqual(suggestedNames("import math as ma", 1, 17), [])

    def testSelfAndInstanceAttributes(self) -> None:
        """self. offers the class's methods; an instance offers attributes set in __init__."""

        code = (
            "class Dog:\n"
            "    def __init__(self, name: str):\n"
            "        self.name = name\n"
            "    def bark(self):\n"
            "        self.\n"
            "dog = Dog('Rex')\n"
            "dog.na\n"
            "dog.name.up\n"
        )
        self.assertEqual(suggestedNames(code, 5, 13), ["bark", "name"])
        self.assertEqual(suggestedNames(code, 7, 6), ["name"])
        self.assertIn("upper", suggestedNames(code, 8, 11))

    def testLiteralsLoopVariablesAndImportedClasses(self) -> None:
        """Types come from string literals, for loops and imported classes."""

        self.assertIn("upper", suggestedNames('"abc".up', 1, 8))
        self.assertIn("upper", suggestedNames('for ch in "abc":\n    ch.up\n', 2, 9))
        code = "from collections import Counter\nc = Counter()\nc.mo\n"
        self.assertIn("most_common", suggestedNames(code, 3, 4))

    def testOnlyNamesInScope(self) -> None:
        """Another function's local is not offered."""

        code = "def a():\n    secret = 1\n\ndef b():\n    sec\n"
        self.assertNotIn("secret", suggestedNames(code, 5, 7))

    def testRanking(self) -> None:
        """The file's names come before builtins; 'pnt' still finds print."""

        self.assertEqual(suggestedNames("products = []\npr", 2, 2)[0], "products")
        self.assertIn("print", suggestedNames("pnt", 1, 3))


if __name__ == "__main__":
    unittest.main()
