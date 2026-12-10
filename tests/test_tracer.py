"""
Unit tests for web/py/tracer.py execution tracing, heap encoding, fast run, and test runner.
"""

import unittest

from web.py import tracer


class TracerTests(unittest.TestCase):
    """Verify step-by-step tracing, aliasing, closures, input(), errors, and test cases."""

    def testRecursionAndReturnFrames(self) -> None:
        """Trace recursive factorial and verify stack growth and final stdout."""

        code = (
            "def factorial(n):\n"
            "    if n <= 1:\n"
            "        return 1\n"
            "    return n * factorial(n - 1)\n\n"
            "answer = factorial(4)\n"
            "print(answer)\n"
        )
        result = tracer.traceScript(code)
        steps = result["trace"]
        self.assertGreater(len(steps), 10)

        maxDepth = 0
        for eachStep in steps:
            depth = len(eachStep["stack_to_render"])
            if depth > maxDepth:
                maxDepth = depth
        self.assertEqual(maxDepth, 4)
        self.assertEqual(steps[-1]["stdout"], "24\n")
        self.assertEqual(steps[-1]["globals"]["answer"], 24)

    def testAliasingSharesHeapId(self) -> None:
        """Verify two variables pointing to the same list share one REF ID."""

        code = (
            "a = [1, 2]\n"
            "b = a\n"
            "b.append(3)\n"
        )
        result = tracer.traceScript(code)
        lastStep = result["trace"][-1]
        self.assertEqual(lastStep["globals"]["a"], lastStep["globals"]["b"])
        refId = str(lastStep["globals"]["a"][1])
        heapMap = lastStep["heap"]
        heapRecord = heapMap.get(int(refId)) or heapMap.get(refId)
        self.assertEqual(heapRecord, ["LIST", 1, 2, 3])

    def testClosureZombieParentFrame(self) -> None:
        """Verify closure keeps its enclosing frame alive as a zombie parent."""

        code = (
            "def make_adder(x):\n"
            "    def add(y):\n"
            "        return x + y\n"
            "    return add\n\n"
            "plus5 = make_adder(5)\n"
            "out = plus5(3)\n"
        )
        result = tracer.traceScript(code)
        lastStep = result["trace"][-1]
        self.assertEqual(lastStep["globals"]["out"], 8)
        foundZombie = False
        for eachStep in result["trace"]:
            for eachFrame in eachStep["stack_to_render"]:
                if eachFrame["is_zombie"]:
                    foundZombie = True
        self.assertTrue(foundZombie)

    def testWaitingCallsSayWhereTheyStopped(self) -> None:
        """Each call carries the line it is on, generators are marked, and Global has its own line."""

        code = (
            "def count_up(limit):\n"
            "    yield limit\n"
            "def outer():\n"
            "    return sum(count_up(2))\n"
            "total = outer()\n"
        )
        result = tracer.traceScript(code)
        yieldStep = None
        for eachStep in result["trace"]:
            if eachStep["event"] == "step_line" and eachStep["line"] == 2:
                yieldStep = eachStep
                break
        self.assertIsNotNone(yieldStep)

        frames = {}
        for eachFrame in yieldStep["stack_to_render"]:
            frames[eachFrame["func_name"]] = eachFrame
        self.assertEqual(frames["outer"]["line"], 4)
        self.assertNotIn("is_generator", frames["outer"])
        self.assertEqual(frames["count_up"]["line"], 2)
        self.assertTrue(frames["count_up"]["is_generator"])
        self.assertEqual(yieldStep["module_line"], 5)

    def testInteractiveInputPauseAndResume(self) -> None:
        """Verify input() pauses with raw_input when empty and resumes when supplied."""

        code = (
            "name = input('Name: ')\n"
            "print('Hi', name)\n"
        )
        paused = tracer.traceScript(code)
        self.assertEqual(paused["trace"][-1]["event"], "raw_input")
        self.assertEqual(paused["trace"][-1]["prompt"], "Name: ")

        resumed = tracer.traceScript(code, rawInputList = ["Ada"])
        self.assertEqual(resumed["trace"][-1]["event"], "return")
        self.assertEqual(resumed["trace"][-1]["stdout"], "Name: Ada\nHi Ada\n")

    def testSyntaxErrorAndStepLimit(self) -> None:
        """Verify SyntaxError reporting and infinite-loop step cap."""

        badResult = tracer.traceScript("def broken(:\n    pass\n")
        self.assertEqual(badResult["trace"][0]["event"], "uncaught_exception")
        self.assertIn("SyntaxError", badResult["trace"][0]["exception_msg"])

        loopResult = tracer.traceScript("while True:\n    pass\n", maxSteps = 25)
        self.assertEqual(loopResult["trace"][-1]["event"], "instruction_limit_reached")

    def testSpecialFloatsAndBigInts(self) -> None:
        """Verify NaN, inf, integer-valued floats, and huge ints serialize safely."""

        code = (
            "a = float('inf')\n"
            "b = float('nan')\n"
            "c = 3.0\n"
            "big = 10**40\n"
        )
        lastStep = tracer.traceScript(code)["trace"][-1]
        self.assertEqual(lastStep["globals"]["a"], ["SPECIAL_FLOAT", "Infinity"])
        self.assertEqual(lastStep["globals"]["b"], ["SPECIAL_FLOAT", "NaN"])
        self.assertEqual(lastStep["globals"]["c"], ["SPECIAL_FLOAT", "3.0"])
        self.assertEqual(lastStep["globals"]["big"][0], "SPECIAL_FLOAT")

    def testFastRunAndTestCases(self) -> None:
        """Verify fast execution and per-test pass/fail reporting."""

        fast = tracer.runScriptFast("print(6 * 7)")
        self.assertEqual(fast["stdout"], "42\n")
        self.assertIsNone(fast["error"])

        results = tracer.runTestCases(
            "def add(a, b):\n    return a + b\n",
            ["assert add(2, 3) == 5", "assert add(1, 1) == 3"],
        )
        self.assertTrue(results[0]["passed"])
        self.assertFalse(results[1]["passed"])
        self.assertIn("AssertionError", results[1]["error"])


if __name__ == "__main__":
    unittest.main()
