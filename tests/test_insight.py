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
        list[str]: Each part's text, e.g. ["5", "6", "11"]; parts that never ran have none.
    """

    texts = []
    for eachPart in step["parts"]:
        if not eachPart.get("skipped"):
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

    def testDictItemsLoopNamesEachVariable(self) -> None:
        """A for over d.items() puts each loop variable's value in its place and shows the pairs."""

        trace = traceOf('d = {"Dog": 2, "Cat": 3}\nfor name, count in d.items():\n    pass\n')
        loop = stepsOnLine(trace, 2)[0]["loop"]
        self.assertEqual(loop["value"], "('Dog', 2)")
        self.assertEqual(loop["targetParts"], [
            {"start": 4, "end": 8, "text": "'Dog'", "name": "name"},
            {"start": 10, "end": 15, "text": "2", "name": "count"},
        ])
        self.assertEqual((loop["items"], loop["showPositions"]), (["('Dog', 2)", "('Cat', 3)"], False))

    def testEnumerateLoopShowsItsList(self) -> None:
        """for key in enumerate(A) shows A's list in the call, and the pairs it makes."""

        code = 'A = ["apple", "orange"]\nfor key in enumerate(A):\n    pass\n'
        step = stepsOnLine(traceOf(code), 2)[0]
        self.assertEqual(textsOf(step), ["['apple', 'orange']"])
        loop = step["loop"]
        self.assertEqual(loop["targetParts"], [{"start": 4, "end": 7, "text": "(0, 'apple')", "name": "key"}])
        self.assertEqual((loop["items"], loop["showPositions"]), (["(0, 'apple')", "(1, 'orange')"], False))

    def testNestedTargetTakesTheWholeItem(self) -> None:
        """for i, (a, b) in ... puts the whole item in place of the target."""

        loop = stepsOnLine(traceOf("for i, (a, b) in enumerate([(1, 2)]):\n    pass\n"), 1)[0]["loop"]
        self.assertEqual(loop["targetParts"], [{"start": 4, "end": 13, "text": "(0, (1, 2))"}])

    def testListIsShownExceptBeforeBrackets(self) -> None:
        """A list in a variable is put into the line, but arr[j] and arr.append keep the name."""

        code = "arr = [3, 1]\nn = len(arr) + arr[0]\narr.append(n)\n"
        trace = traceOf(code)
        self.assertEqual(textsOf(stepsOnLine(trace, 2)[0]), ["[3, 1]", "2", "3", "5"])
        self.assertEqual(textsOf(stepsOnLine(trace, 3)[0]), ["5"])

    def testStringIsShownBeforeBrackets(self) -> None:
        """word[1] and word.upper() show the string itself: 'hello'[1]."""

        step = stepsOnLine(traceOf('word = "hello"\nprint(word[1], word.upper())\n'), 2)[0]
        self.assertEqual(textsOf(step), ["'hello'", "'e'", "'hello'", "'HELLO'"])

    def testStatementOverSeveralLinesIsWorkedOutWhole(self) -> None:
        """return ( a < b ) over three lines gets values on every line, then True for all of it."""

        code = "def check(a, b):\n    return (\n        a < b\n    )\ncheck(1, 2)\n"
        step = stepsOnLine(traceOf(code), 2)[0]
        self.assertEqual(step["endLine"], 4)
        spans = []
        for eachPart in step["parts"]:
            spans.append((eachPart["start"], eachPart["end"], eachPart["text"]))
        self.assertEqual(spans[0], (21, 22, "1"))
        self.assertEqual(spans[-1], (11, 32, "True"))

    def testCallPutsArgumentsOnTheDefLine(self) -> None:
        """A call step swaps each parameter, default and annotation included, for its value."""

        code = "def area(width: int, height=2):\n    return width * height\narea(3, 4)\n"
        callStep = None
        for eachStep in traceOf(code):
            if eachStep["event"] == "call":
                callStep = eachStep
        spans = []
        for eachPart in callStep["parts"]:
            spans.append((eachPart["start"], eachPart["end"], eachPart["text"], eachPart["name"]))
        self.assertEqual(spans, [(9, 19, "3", "width"), (21, 29, "4", "height")])
        self.assertTrue(callStep["note"]["arguments"][0]["isPlaced"])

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

    def testUserCallShowsWhatItReturned(self) -> None:
        """A call to a function of the file shows the value it returned, and runs only once."""

        code = "def f():\n    print('x')\n    return 1\ny = f() + 1\n"
        trace = traceOf(code)
        self.assertEqual(textsOf(stepsOnLine(trace, 4)[0]), ["1", "2"])
        self.assertEqual(trace[-1]["stdout"], "x\n")

    def testAllShowsEachItem(self) -> None:
        """all(...) gets the list of what it checked, its result, and a table of the rounds."""

        step = stepsOnLine(traceOf("n = 7\nok = all(n % d for d in range(2, 4))\n"), 2)[0]
        self.assertEqual(textsOf(step), ["[1, 1]", "True"])
        table = step["tables"][0]
        self.assertEqual(table["columns"], ["d", "n % d"])
        self.assertEqual(table["rows"], [["2", "1"], ["3", "1"]])
        self.assertNotIn("stop", table)

    def testAnyMarksWhereItStopped(self) -> None:
        """any(...) stops at the first True, and its table says which round that was."""

        step = stepsOnLine(traceOf("nums = [1, -2, 3]\nfound = any(x < 0 for x in nums)\n"), 2)[0]
        table = step["tables"][0]
        self.assertEqual(table["rows"], [["1", "False"], ["-2", "True"]])
        self.assertEqual((table["consumer"], table["stop"]), ("any", 1))

    def testListComprehensionIsOneStep(self) -> None:
        """A list comprehension is one step, with its result and a table of its rounds."""

        trace = traceOf("squares = [x * x for x in range(3)]\n")
        steps = stepsOnLine(trace, 1)
        self.assertEqual(len(steps), 1)
        self.assertEqual(textsOf(steps[0]), ["[0, 1, 4]"])
        self.assertEqual(steps[0]["tables"][0]["rows"], [["0", "0"], ["1", "1"], ["2", "4"]])

    def testGeneratorGetsNoStepsOfItsOwn(self) -> None:
        """A generator expression runs inside its line: no steps, no GeneratorExit cards."""

        code = "def firstBig(nums):\n    return next(n for n in nums if n > 2)\nx = firstBig([1, 5, 9])\n"
        for eachStep in traceOf(code):
            self.assertNotEqual(eachStep["func_name"], "<genexpr>")
            self.assertNotIn("error", eachStep)

    def testFormattedStringBecomesItsText(self) -> None:
        """An f-string is worked out to the text it makes."""

        step = stepsOnLine(traceOf('name = "Ann"\nmsg = f"Hi {name}!"\n'), 2)[0]
        self.assertEqual(textsOf(step), ["'Ann'", "'Hi Ann!'"])

    def testParenthesesAreCoveredWithTheirValue(self) -> None:
        """A value in parentheses covers them too, so (1 + 2) * 3 becomes 3 * 3."""

        part = stepsOnLine(traceOf("x = (1 + 2) * 3\n"), 1)[0]["parts"][0]
        self.assertEqual((part["start"], part["end"], part["text"]), (4, 11, "3"))

    def testShortCircuitSkipsTheRest(self) -> None:
        """The side of `and` that never ran is marked skipped instead of being worked out."""

        step = stepsOnLine(traceOf("a = 0\nok = a != 0 and 10 / a > 1\n"), 2)[0]
        skipped = []
        for eachPart in step["parts"]:
            if eachPart.get("skipped"):
                skipped.append((eachPart["start"], eachPart["end"]))
        self.assertEqual(skipped, [(16, 26)])
        self.assertEqual(textsOf(step)[-1], "False")

    def testAugmentedAssignmentIsSpelledOut(self) -> None:
        """total += 2 is shown as total = 5 + 2, then 7."""

        step = stepsOnLine(traceOf("total = 5\ntotal += 2\n"), 2)[0]
        self.assertEqual(
            step["augmented"],
            {
                "target": "total",
                "operator": "+",
                "before": "5",
                "value": "2",
                "isLiteral": True,
                "after": "7",
            },
        )

    def testAugmentedItemShowsItsKey(self) -> None:
        """counts[key] += 1 is spelled out with the key's value: counts['a'] = 0 + 1."""

        step = stepsOnLine(traceOf('counts = {"a": 0}\nkey = "a"\ncounts[key] += 1\n'), 3)[0]
        self.assertEqual((step["augmented"]["target"], step["augmented"]["before"]), ("counts['a']", "0"))

    def testPrintedOutputBelongsToItsLine(self) -> None:
        """What a line prints is kept with that line's step."""

        trace = traceOf('print("hi")\nx = 1\n')
        self.assertEqual(stepsOnLine(trace, 1)[0]["printed"], "hi\n")
        self.assertNotIn("printed", stepsOnLine(trace, 2)[0])

    def testChineseTextKeepsColumns(self) -> None:
        """A line that works on Chinese text keeps its parts' columns."""

        trace = traceOf('s = "你好"\nt = len(s) + 1\n')
        part = stepsOnLine(trace, 2)[0]["parts"][-1]
        self.assertEqual((part["start"], part["end"], part["text"]), (4, 14, "3"))


class StepNoteTests(unittest.TestCase):
    """Verify what call, return and def steps say, and the steps around input() and errors."""

    def testDefinitionSaysItOnlyDefines(self) -> None:
        """A def line notes the function it defines; its body runs later."""

        step = stepsOnLine(traceOf("def f():\n    pass\n"), 1)[0]
        self.assertEqual(step["note"], {"kind": "define", "what": "function", "name": "f"})

    def testCallAndReturnSayWhatWentInAndOut(self) -> None:
        """A call step lists its parameters' values; the return step gives the value back."""

        trace = traceOf("def add(a, b):\n    return a + b\nx = add(2, 3)\n")
        notes = []
        for eachStep in trace:
            if eachStep["event"] in ("call", "return") and eachStep["func_name"] == "add":
                notes.append(eachStep["note"])
        call, done = notes
        self.assertEqual((call["kind"], call["name"], call["fromLine"]), ("call", "add", 3))
        arguments = []
        for eachArgument in call["arguments"]:
            arguments.append((eachArgument["name"], eachArgument["text"]))
        self.assertEqual(arguments, [("a", "2"), ("b", "3")])
        self.assertEqual((done["kind"], done["text"], done["toLine"]), ("return", "5", 3))

    def testCaughtErrorIsMarked(self) -> None:
        """An error that an except clause catches is marked with that clause's line."""

        code = 'try:\n    x = int("a")\nexcept ValueError:\n    x = 0\n'
        for eachStep in traceOf(code):
            if "error" in eachStep:
                self.assertEqual(eachStep["caught"], {"line": 3})
                return
        self.fail("no error step")

    def testEachExceptLineIsItsOwnStep(self) -> None:
        """An except line is a step of its own, not part of the try line above it."""

        code = 'try: x = int("a")\nexcept KeyError: x = 1\nexcept ValueError: x = 0\n'
        lines = []
        for eachStep in traceOf(code):
            if eachStep["event"] == "step_line":
                lines.append(eachStep["line"])
        self.assertEqual(lines, [1, 2, 3])

    def testRaisedErrorIsLeftToTheErrorCard(self) -> None:
        """A raise line works out its message but gives the error itself no value."""

        step = stepsOnLine(traceOf('x = 3\nraise ValueError("bad " + str(x))\n'), 2)[0]
        self.assertEqual(textsOf(step), ["3", "'3'", "'bad 3'"])

    def testInputPauseHasNoMadeUpReturns(self) -> None:
        """Pausing for input inside a function adds no return steps that never happened."""

        trace = traceOf("def ask():\n    return input('n? ')\nx = ask()\n")
        events = []
        for eachStep in trace:
            events.append(eachStep["event"])
        self.assertEqual(events, ["step_line", "step_line", "call", "step_line", "raw_input"])

    def testResumedGeneratorForgetsWhatItYielded(self) -> None:
        """A generator that carries on shows no return value until it yields again."""

        trace = traceOf("def count():\n    yield 1\n    yield 2\n\nprint(*count())\n")
        frame = stepsOnLine(trace, 3)[0]["stack_to_render"][-1]
        self.assertNotIn("__return__", frame["encoded_locals"])

    def testTinyFloatKeepsItsDigits(self) -> None:
        """A float near zero keeps its digits instead of rounding to 0.0."""

        trace = traceOf("x = 6.626e-34\ny = 1 / 3\n")
        self.assertEqual(trace[-1]["globals"]["x"], ["SPECIAL_FLOAT", "6.626e-34"])
        self.assertEqual(trace[-1]["globals"]["y"], 0.3333)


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

    def testRaiseIsOnPurpose(self) -> None:
        """An error made with raise says so and quotes its message, at every level it reaches."""

        code = 'def check(n):\n    raise ValueError("too big")\ncheck(5)\n'
        whys = []
        for eachStep in traceOf(code):
            if "error" in eachStep:
                whys.append(eachStep["error"]["why"])
        self.assertEqual(whys, [
            'This line raises a `ValueError` on purpose. Its message: "too big"',
            'The `ValueError` comes from the `raise` on line 2, in `check`. Its message: "too big"',
        ])

    def testCaughtErrorMarksTheFunctionsItLeft(self) -> None:
        """An except that catches an error from a deeper function marks that step caught too."""

        code = "def check():\n    raise TypeError()\ntry:\n    check()\nexcept TypeError:\n    pass\n"
        caught = []
        for eachStep in traceOf(code):
            if "error" in eachStep:
                caught.append(eachStep.get("caught"))
        self.assertEqual(caught, [{"line": 5}, {"line": 5}])

    def testMissingFileIsNamed(self) -> None:
        """Opening a file that isn't there names it and shows how to create it."""

        error = errorOf('f = open("nowhere-optmentor.txt")\n')
        self.assertIn("`nowhere-optmentor.txt`", error["why"])
        self.assertIn("'w'", error["hint"])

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
