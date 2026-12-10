"""
Tests for the insight behind the Steps card (web/py/insight): the values a line is worked out
into, loop and branch outcomes, and plain error explanations.
"""

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "web" / "py"))

import tracer  # noqa: E402


def traceOf(code: str) -> list[dict]:
    """
    Trace a script with the default step limit.

    Parameters:
        Mandatory:
            - code (str): The Python source to run.
    Returns:
        list[dict]: The trace steps, in order.
    """

    return tracer.traceScript(code)["trace"]


def stepsOnLine(trace: list[dict], lineNumber: int) -> list[dict]:
    """
    Pick the steps where a line is about to run.

    Parameters:
        Mandatory:
            - trace (list[dict]): Steps from traceOf.
            - lineNumber (int): The 1-based line.
    Returns:
        list[dict]: That line's step_line steps, in order; empty when it never runs.
    """

    steps = []
    for eachStep in trace:
        if eachStep["event"] == "step_line" and eachStep["line"] == lineNumber:
            steps.append(eachStep)

    return steps


def errorOf(code: str) -> dict:
    """
    Trace a script that fails and return its error card.

    Parameters:
        Mandatory:
            - code (str): The Python source to run.
    Returns:
        dict: The first error card in the trace.
    Raises:
        AssertionError: The script ran without an error card.
    """

    for eachStep in traceOf(code):
        if "error" in eachStep:
            return eachStep["error"]

    raise AssertionError("no error card")


def textsOf(step: dict) -> list[str]:
    """
    The values worked out over a step's line, in the order of its parts.

    Parameters:
        Mandatory:
            - step (dict): A trace step.
    Returns:
        list[str]: Each part's text, e.g. ["5", "6", "11"].
    """

    texts = []
    for eachPart in step["parts"]:
        texts.append(eachPart["text"])

    return texts


class ValueBoxTests(unittest.TestCase):
    """Verify the values a line is worked out into, and its loop and branch outcomes."""

    def testMethodCallCovered(self) -> None:
        """A method call in a condition is worked out to its value."""

        trace = traceOf('a = "abc"\nif a.isdigit():\n    pass\n')
        self.assertIn("False", textsOf(stepsOnLine(trace, 2)[0]))

    def testSubscriptAndArithmetic(self) -> None:
        """Subscripts and arithmetic are worked out inside out: 5, then 6, then 11."""

        trace = traceOf("nums = [5, 3]\nx = nums[0] + 2 * 3\n")
        self.assertEqual(textsOf(stepsOnLine(trace, 2)[0]), ["5", "6", "11"])

    def testForLoopItemsAndDone(self) -> None:
        """A for line records its items, the one it picked, and when the items run out."""

        trace = traceOf('word = "ab"\nfor each in word:\n    pass\n')
        forSteps = stepsOnLine(trace, 2)
        first = forSteps[0]["loop"]
        self.assertEqual((first["name"], first["source"], first["value"]), ("each", "word", "'a'"))
        self.assertEqual((first["count"], first["items"], first["start"]), (1, ["'a'", "'b'"], 0))
        self.assertEqual(forSteps[1]["loop"]["count"], 2)
        last = forSteps[2]["loop"]
        self.assertEqual((last["done"], last["count"]), (True, 2))

    def testLoopWindowFollowsCurrentItem(self) -> None:
        """A long loop shows a window of 7 items that keeps the current one in view."""

        trace = traceOf("for n in range(20):\n    if n == 12:\n        break\n")
        loop = stepsOnLine(trace, 1)[12]["loop"]
        self.assertEqual(loop["value"], "12")
        self.assertEqual(loop["items"][loop["count"] - 1 - loop["start"]], "12")
        self.assertEqual(len(loop["items"]), 7)

    def testInnerLoopCountRestartsAfterBreak(self) -> None:
        """An inner loop counts from 1 again after a break ends it."""

        code = "for i in range(2):\n    for ch in 'ab':\n        if ch == 'b':\n            break\n"
        innerSteps = stepsOnLine(traceOf(code), 2)
        counts = []
        for eachStep in innerSteps:
            counts.append(eachStep["loop"]["count"])
        self.assertEqual(counts, [1, 2, 1, 2])

    def testForLineShowsWhatItGoesThroughAsNumbers(self) -> None:
        """A for line shows what it goes through as numbers: range(n - i - 1) gets 3, 0, 3, 2."""

        code = (
            "def sortList(arr):\n"
            "    n = len(arr)\n"
            "    for i in range(n):\n"
            "        for j in range(n - i - 1):\n"
            "            pass\n"
            "sortList([3, 1, 2])\n"
        )
        trace = traceOf(code)
        self.assertEqual(textsOf(stepsOnLine(trace, 3)[0]), ["3"])
        self.assertEqual(textsOf(stepsOnLine(trace, 4)[0]), ["3", "0", "3", "2"])

    def testAssignmentTargetsShowTheirPositions(self) -> None:
        """Positions in assignment targets become numbers; the targets keep their names."""

        code = (
            "arr = [5, 3]\n"
            "j = 0\n"
            "arr[j], arr[j + 1] = arr[j + 1], arr[j]\n"
            "grid = [[0]]\n"
            "grid[j][j] = 1\n"
        )
        trace = traceOf(code)
        swapTexts = textsOf(stepsOnLine(trace, 3)[0])
        self.assertEqual(swapTexts[-3:], ["0", "0", "1"])
        self.assertNotIn("5", swapTexts[-3:])
        self.assertEqual(textsOf(stepsOnLine(trace, 5)[0]), ["0", "0"])

    def testPartsNameWhatTheyRead(self) -> None:
        """A value read from a variable names it, and an item of a list or dict its key too."""

        code = (
            "arr = [5, 3, 8]\n"
            "j = 1\n"
            "d = {'a': 2}\n"
            "x = arr[j] + arr[-1] + d['a'] + len(arr)\n"
        )
        reads = []
        for eachPart in stepsOnLine(traceOf(code), 4)[0]["parts"]:
            reads.append((eachPart["text"], eachPart.get("name"), eachPart.get("key")))
        self.assertIn(("1", "j", None), reads)
        self.assertIn(("3", "arr", 1), reads)
        self.assertIn(("8", "arr", 2), reads)
        self.assertIn(("2", "d", "a"), reads)
        # len(arr) is worked out, not read from a variable.
        self.assertIn(("3", None, None), reads)

    def testSliceNamesTheListButNoItem(self) -> None:
        """A slice reads the list it comes from, not one item of it."""

        parts = stepsOnLine(traceOf("arr = [5, 3, 8]\nfirst = arr[0:2]\n"), 2)[0]["parts"]
        self.assertEqual((parts[0]["text"], parts[0]["name"]), ("[5, 3]", "arr"))
        self.assertNotIn("key", parts[0])

    def testWhileOutcomeFromNextLine(self) -> None:
        """A while line's outcome comes from the line that runs after it."""

        trace = traceOf("n = 2\nwhile n > 0:\n    n -= 1\n")
        outcomes = []
        for eachStep in stepsOnLine(trace, 2):
            outcomes.append((textsOf(eachStep)[-1], eachStep["branch"]["taken"]))
        self.assertEqual(outcomes, [("True", True), ("True", True), ("False", False)])

    def testIfAfterCallStillGetsItsBranch(self) -> None:
        """An if whose condition calls a function of the file still gets its branch."""

        code = "def isBig(n):\n    return n > 5\nif isBig(9):\n    x = 1\n"
        step = stepsOnLine(traceOf(code), 3)[0]
        self.assertEqual(step["branch"], {"kind": "if", "taken": True})
        self.assertEqual(textsOf(step), ["True"])

    def testUserCallIsNotRun(self) -> None:
        """A call to a function of the file is not run early to show its value."""

        code = "def f():\n    print('x')\n    return 1\ny = f() + 1\n"
        parts = stepsOnLine(traceOf(code), 4)[0]["parts"]
        self.assertEqual(parts, [])

    def testChineseTextKeepsColumns(self) -> None:
        """A line that works on Chinese text keeps its parts' columns."""

        trace = traceOf('s = "你好"\nt = len(s) + 1\n')
        part = stepsOnLine(trace, 2)[0]["parts"][-1]
        self.assertEqual((part["start"], part["end"], part["text"]), (4, 14, "3"))


class ErrorCardTests(unittest.TestCase):
    """Verify the error cards: the part that failed, why, and what to try."""

    def testIndexError(self) -> None:
        """An IndexError boxes the subscript and gives the positions that exist."""

        error = errorOf("nums = [1, 2, 3]\ni = 3\nx = nums[i]\n")
        self.assertEqual(error["type"], "IndexError")
        self.assertEqual(error["span"], [4, 11])
        self.assertIn("0 to 2", error["why"])

    def testZeroDivision(self) -> None:
        """A ZeroDivisionError boxes the division and names the zero."""

        error = errorOf("n = 0\nx = 10 / n\n")
        self.assertEqual(error["span"], [4, 10])
        self.assertIn("`n` is 0", error["why"])

    def testTypeErrorNamesBothSides(self) -> None:
        """A TypeError names the type of each side."""

        error = errorOf('a = "1"\nb = 2\nc = a + b\n')
        self.assertIn("a str", error["why"])
        self.assertIn("an int", error["why"])

    def testErrorStepCarriesItsValues(self) -> None:
        """The failing step still shows the values that led to the error."""

        trace = traceOf('a = "1"\nb = 2\nc = a + b\n')
        errorStep = trace[-1]
        self.assertEqual(errorStep["error"]["span"], [4, 9])
        self.assertEqual(textsOf(errorStep), ["'1'", "2"])

    def testNameErrorDefinedLater(self) -> None:
        """A NameError for a name defined further down points to that line."""

        error = errorOf("print(total)\ntotal = 1\n")
        self.assertIn("line 2", error["why"])

    def testNameErrorTypo(self) -> None:
        """A NameError for a typo suggests the name that was meant."""

        error = errorOf("count = 1\nprint(cuont)\n")
        self.assertIn("count", error["hint"])

    def testKeyError(self) -> None:
        """A KeyError for a typo suggests the key that was meant."""

        error = errorOf('d = {"name": 1}\nx = d["nmae"]\n')
        self.assertIn("name", error["hint"])

    def testValueError(self) -> None:
        """A ValueError quotes the value that could not be converted."""

        error = errorOf('x = int("abc")\n')
        self.assertIn("'abc'", error["why"])

    def testStepLimitPointsAtLoop(self) -> None:
        """Running out of steps points at the loop that kept going."""

        trace = tracer.traceScript("n = 0\nwhile n < 5:\n    pass\n", maxSteps = 50)["trace"]
        self.assertIn("line 2", trace[-1]["error"]["why"])

    def testFullWidthComma(self) -> None:
        """A full-width comma is explained, and the plain comma suggested."""

        error = errorOf("print(1，2)\n")
        self.assertIn("full-width", error["why"])
        self.assertIn("`,`", error["hint"])


if __name__ == "__main__":
    unittest.main()
