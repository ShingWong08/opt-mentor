"""
Unit tests for web/py/analyzer.py static Python completion and docstring inspection.
"""

import unittest

from web.py import analyzer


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
