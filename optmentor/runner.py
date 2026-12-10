"""
Runs user code for OPTMentor in isolated subprocesses; static analysis runs in-process.
"""

from functools import cache
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import ModuleType

ROOT_DIR = Path(__file__).resolve().parent.parent
TRACER_PATH = ROOT_DIR / "web" / "py" / "tracer.py"
ANALYSIS_DIR = ROOT_DIR / "web" / "py" / "analysis"

# Subprocess timeout long enough for complex traces, short enough to catch infinite loops.
TIMEOUT_SECONDS = 6.0
# Cap JSON output from a single child process at 4 MiB.
MAX_OUTPUT_BYTES = 4 * 1024 * 1024


class ExecutionError(Exception):
    """Raised when the isolated Python child process fails or times out."""


def _invokeScript(
    scriptPath: Path,
    payload: dict,
) -> dict:
    """
    Execute a Python helper script in an isolated child process with JSON stdio.

    Parameters:
        Mandatory:
            - scriptPath (Path): Path to tracer.py.
            - payload (dict): JSON-serializable input payload.
    Returns:
        dict: Parsed JSON output from the child process.
    Raises:
        ExecutionError: On timeout, output overflow, non-zero exit, or invalid JSON.
    """

    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    encodedInput = json.dumps(payload)

    with tempfile.TemporaryDirectory(prefix = "optmentor_") as tempDir:
        try:
            completed = subprocess.run(
                [sys.executable, "-I", str(scriptPath)],
                input = encodedInput,
                capture_output = True,
                text = True,
                encoding = "utf-8",
                errors = "replace",
                cwd = tempDir,
                env = env,
                timeout = TIMEOUT_SECONDS,
                check = False,
            )
        except subprocess.TimeoutExpired as error:
            raise ExecutionError(
                f"Execution timed out after {TIMEOUT_SECONDS:.1f} seconds."
            ) from error
        except OSError as error:
            raise ExecutionError(f"Could not start Python runner: {error}") from error

    stdoutText = completed.stdout or ""
    if len(stdoutText.encode("utf-8")) > MAX_OUTPUT_BYTES:
        raise ExecutionError("Trace output exceeded the 4 MB limit.")

    if completed.returncode != 0:
        stderrText = (completed.stderr or "").strip()
        if not stderrText:
            stderrText = f"Runner exited with code {completed.returncode}."
        raise ExecutionError(stderrText)

    try:
        return json.loads(stdoutText)
    except ValueError as error:
        raise ExecutionError("Runner returned invalid JSON output.") from error


def executeTrace(
    code: str,

    rawInputs: list[str] | None = None,
    heapPrimitives: bool = False,
    maxSteps: int = 1000,
) -> dict:
    """
    Trace Python code step by step in an isolated subprocess.

    Parameters:
        Mandatory:
            - code (str): Python source code.
        Optional:
            - rawInputs (list[str] | None): Pre-supplied input() lines.
            - heapPrimitives (bool): Show primitive values as heap nodes.
            - maxSteps (int): Maximum steps before halting.
        Default:
            - rawInputs: None
            - heapPrimitives: False
            - maxSteps: 1000
    Returns:
        dict: {"code": str, "trace": list[dict]}.
    """

    return _invokeScript(
        TRACER_PATH,
        {
            "action": "trace",
            "code": code,
            "rawInputs": rawInputs or [],
            "heapPrimitives": bool(heapPrimitives),
            "maxSteps": int(maxSteps),
        },
    )


def executeRun(
    code: str,

    rawInputs: list[str] | None = None,
) -> dict:
    """
    Run Python code without step-by-step tracing for fast output.

    Parameters:
        Mandatory:
            - code (str): Python source code.
        Optional:
            - rawInputs (list[str] | None): Pre-supplied input() lines.
        Default:
            - rawInputs: None
    Returns:
        dict: {stdout, stderr, error, errorLine, needInput, prompt, elapsedMs}.
    """

    return _invokeScript(
        TRACER_PATH,
        {
            "action": "run",
            "code": code,
            "rawInputs": rawInputs or [],
        },
    )


def executeTests(
    code: str,
    testCases: list[str],
) -> dict:
    """
    Run test snippets against user code in an isolated subprocess.

    Parameters:
        Mandatory:
            - code (str): Student Python source code.
            - testCases (list[str]): Python test code snippets.
        Returns:
            dict: {"results": list[dict]}.
    """

    return _invokeScript(
        TRACER_PATH,
        {
            "action": "tests",
            "code": code,
            "testCases": testCases,
        },
    )


def executeComplete(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> dict:
    """
    Compute static Python completions for the given cursor location.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based line number.
            - columnOffset (int): 0-based column offset.
    Returns:
        dict: {"suggestions": list[dict]}.
    """

    return {"suggestions": _loadAnalysis().completeCode(code, lineNumber, columnOffset)}


def executeInspect(
    code: str,
    lineNumber: int,
    columnOffset: int,
) -> dict:
    """
    Inspect signature and docstring for the Python symbol at the cursor.

    Parameters:
        Mandatory:
            - code (str): Full Python source code.
            - lineNumber (int): 1-based line number.
            - columnOffset (int): 0-based column offset.
    Returns:
        dict: {"symbol": dict | None}.
    """

    return {"symbol": _loadAnalysis().inspectSymbol(code, lineNumber, columnOffset)}


@cache
def _loadAnalysis() -> ModuleType:
    """
    Load the web/py/analysis package once, from its folder.
    It only parses code and reads allow-listed stdlib modules, never runs user code, so it is
    safe in the server process; a subprocess per keystroke cost ~95 ms on Windows.
    Loading by path avoids clashing with an installed package named "web" or "analysis".

    Returns:
        ModuleType: The analysis package (completeCode, inspectSymbol).
    """

    spec = importlib.util.spec_from_file_location(
        "optmentor_analysis",
        ANALYSIS_DIR / "__init__.py",
        submodule_search_locations = [str(ANALYSIS_DIR)],
    )
    analysis = importlib.util.module_from_spec(spec)
    # The package's own "from .parse import ..." look it up here.
    sys.modules[spec.name] = analysis
    spec.loader.exec_module(analysis)

    return analysis
