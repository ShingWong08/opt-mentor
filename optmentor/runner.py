"""
Isolated subprocess runner for OPTMentor local Python execution and analysis.
"""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT_DIR = Path(__file__).resolve().parent.parent
TRACER_PATH = ROOT_DIR / "web" / "py" / "tracer.py"
ANALYZER_PATH = ROOT_DIR / "web" / "py" / "analyzer.py"

# Subprocess timeout long enough for complex traces, short enough to catch infinite loops.
DEFAULT_TIMEOUT_SECONDS = 6.0
# Hard ceiling on requested timeout so callers cannot stall the server.
MAX_TIMEOUT_SECONDS = 15.0
# Static AST/inspect queries should finish rapidly.
ANALYZER_TIMEOUT_SECONDS = 3.0
# Cap JSON output from a single child process at 4 MiB.
MAX_OUTPUT_BYTES = 4 * 1024 * 1024


class ExecutionError(Exception):
    """Raised when the isolated Python child process fails or times out."""


def _invokeScript(
    scriptPath: Path,
    payload: dict,

    timeoutSeconds: float = DEFAULT_TIMEOUT_SECONDS,
) -> dict:
    """
    Execute a Python helper script in an isolated child process with JSON stdio.

    Parameters:
        Mandatory:
            - scriptPath (Path): Path to tracer.py or analyzer.py.
            - payload (dict): JSON-serializable input payload.
        Optional:
            - timeoutSeconds (float): Maximum seconds to wait for completion.
        Default:
            - timeoutSeconds: DEFAULT_TIMEOUT_SECONDS
    Returns:
        dict: Parsed JSON output from the child process.
    Raises:
        ExecutionError: On timeout, output overflow, non-zero exit, or invalid JSON.
    """

    boundedTimeout = min(max(0.5, float(timeoutSeconds)), MAX_TIMEOUT_SECONDS)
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
                timeout = boundedTimeout,
                check = False,
            )
        except subprocess.TimeoutExpired as error:
            raise ExecutionError(
                f"Execution timed out after {boundedTimeout:.1f} seconds."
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

    return _invokeScript(
        ANALYZER_PATH,
        {
            "action": "complete",
            "code": code,
            "line": lineNumber,
            "column": columnOffset,
        },
        timeoutSeconds = ANALYZER_TIMEOUT_SECONDS,
    )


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

    return _invokeScript(
        ANALYZER_PATH,
        {
            "action": "inspect",
            "code": code,
            "line": lineNumber,
            "column": columnOffset,
        },
        timeoutSeconds = ANALYZER_TIMEOUT_SECONDS,
    )
