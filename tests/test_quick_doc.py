"""
Unit tests for quick documentation, Ctrl+Q (web/py/analysis).
"""

import unittest

from web.py import analysis


class QuickDocTests(unittest.TestCase):
    """Verify what Ctrl+Q describes for each kind of name."""

    def testUserFunctionBuiltinAndModuleMember(self) -> None:
        """A def of the file, a builtin and a module function are all described."""

        code = "import math\ndef greet(name):\n    '''Say hello.'''\n    return len(name)\n\ngreet('Ada')\nmath.sqrt(9)\n"
        self.assertIn("Say hello", analysis.inspectSymbol(code, 6, 2)["doc"])
        self.assertEqual(analysis.inspectSymbol(code, 7, 7)["name"], "math.sqrt")
        self.assertEqual(analysis.inspectSymbol(code, 4, 12)["name"], "len")

    def testSignatureKeepsDefaultsAndAnnotations(self) -> None:
        """A def's signature reads as written."""

        code = "def greet(name, times=2) -> str:\n    pass\n\ngreet('a')\n"
        self.assertEqual(analysis.inspectSymbol(code, 4, 2)["signature"], "def greet(name, times=2) -> str")

    def testBuiltinSignatureComesFromItsDocstring(self) -> None:
        """dir() has no inspectable signature: its docstring's first line becomes the title."""

        info = analysis.inspectSymbol("dir(x)", 1, 1)
        self.assertEqual(info["signature"], "dir([object]) -> list of strings")
        self.assertFalse(info["doc"].startswith("dir("))

    def testVariableShowsItsType(self) -> None:
        """A variable is described by its inferred type."""

        info = analysis.inspectSymbol("nums = [1, 2]\nnums\n", 2, 2)
        self.assertEqual(info["signature"], "nums: list")

    def testKeywordAndMethodOfOwnClass(self) -> None:
        """Keywords and methods reached through an instance are described."""

        self.assertEqual(analysis.inspectSymbol("for x in y:\n    pass\n", 1, 1)["kind"], "keyword")
        code = "class P:\n    def hi(self):\n        '''Wave.'''\np = P()\np.hi()\n"
        info = analysis.inspectSymbol(code, 5, 3)
        self.assertEqual(info["name"], "P.hi")
        self.assertEqual(info["doc"], "Wave.")

    def testInsideCallBracketsAndStrings(self) -> None:
        """Off a name, or inside a string argument, the enclosing call is described."""

        self.assertEqual(analysis.inspectSymbol("print(", 1, 6)["name"], "print")
        self.assertEqual(analysis.inspectSymbol('print("hello")', 1, 9)["name"], "print")

    def testNothingInCommentsOrForUnknownNames(self) -> None:
        """A comment, an unknown name and an attribute of an unknown value give None."""

        self.assertIsNone(analysis.inspectSymbol("# print", 1, 4))
        self.assertIsNone(analysis.inspectSymbol("mystery", 1, 3))
        self.assertIsNone(analysis.inspectSymbol("foo().bar", 1, 8))


if __name__ == "__main__":
    unittest.main()
