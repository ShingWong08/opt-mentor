// Pyodide WebAssembly Worker: runs Python tracer & static analyzer directly in the browser
// when no local server.py backend is present (e.g. static hosting or GitHub Pages).

const PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/";
const PYODIDE_MODULE_URL = `${PYODIDE_INDEX}pyodide.mjs`;
// The files of web/py/analysis: a static host cannot list a folder, so they are named here.
const ANALYSIS_FILES = [
  "__init__.py",
  "annotationTypes.py",
  "bracketStack.py",
  "caretText.py",
  "classAttributes.py",
  "codeContext.py",
  "complete.py",
  "definitions.py",
  "describe.py",
  "elementTypes.py",
  "fileDocs.py",
  "importCompletion.py",
  "inspectSymbol.py",
  "keywordDocs.py",
  "members.py",
  "parse.py",
  "ranking.py",
  "resolve.py",
  "scopes.py",
  "signatures.py",
  "stdlibAccess.py",
  "symbolModel.py",
  "symbols.py",
  "typeInference.py",
  "typeLookup.py",
  "variables.py",
  "visibleNames.py",
];
// Where the package goes in Pyodide's file system, under a name no Pyodide package uses.
const ANALYSIS_DIR = "/home/pyodide/opt_analysis";
// The files of web/py/insight (values over the current line, error explanations).
const INSIGHT_FILES = [
  "__init__.py",
  "callVisitors.py",
  "dataVisitors.py",
  "errorSpan.py",
  "errorTools.py",
  "evaluator.py",
  "explain.py",
  "explainLookup.py",
  "explainSyntax.py",
  "explainValues.py",
  "instrument.py",
  "operators.py",
  "outcomes.py",
  "pureCalls.py",
  "recorder.py",
  "safeValues.py",
  "sizeGuards.py",
  "sourceMap.py",
];
// The tracer imports the package by this name.
const INSIGHT_DIR = "/home/pyodide/insight";

let pyodideInstance = null;
let initPromise = null;

/**
 * Fetch one of the app's Python files as text.
 *
 * Parameters:
 *     Mandatory:
 *         - relativePath (string): Path from web/js, e.g. "../py/tracer.py".
 * Returns:
 *     Promise<string>: The file's text.
 * Raises:
 *     Error: The file could not be fetched.
 */
async function fetchPythonFile(relativePath) {
  const response = await fetch(new URL(relativePath, import.meta.url));
  if (!response.ok) {
    throw new Error(`Could not fetch ${relativePath} (HTTP ${response.status}).`);
  }
  return response.text();
}

/**
 * Load Pyodide and mount opt_tracer.py and the opt_analysis package into its virtual filesystem.
 *
 * Returns:
 *     Promise<object>: Initialized Pyodide runtime instance.
 */
async function ensurePyodide() {
  if (pyodideInstance !== null) {
    return pyodideInstance;
  }
  if (initPromise !== null) {
    return initPromise;
  }

  initPromise = (async () => {
    self.postMessage({ type: "status", state: "loading", text: "Loading Pyodide Python runtime..." });
    const pyodideModule = await import(PYODIDE_MODULE_URL);
    const runtime = await pyodideModule.loadPyodide({ indexURL: PYODIDE_INDEX });

    self.postMessage({ type: "status", state: "loading", text: "Loading Python tracer..." });
    const analysisFetches = [];
    for (const eachFile of ANALYSIS_FILES) {
      analysisFetches.push(fetchPythonFile(`../py/analysis/${eachFile}`));
    }
    const insightFetches = [];
    for (const eachFile of INSIGHT_FILES) {
      insightFetches.push(fetchPythonFile(`../py/insight/${eachFile}`));
    }
    const [tracerCode, analysisCodes, insightCodes] = await Promise.all([
      fetchPythonFile("../py/tracer.py"),
      Promise.all(analysisFetches),
      Promise.all(insightFetches),
    ]);

    runtime.FS.writeFile("/home/pyodide/opt_tracer.py", tracerCode);
    runtime.FS.mkdirTree(ANALYSIS_DIR);
    for (const [index, eachFile] of ANALYSIS_FILES.entries()) {
      runtime.FS.writeFile(`${ANALYSIS_DIR}/${eachFile}`, analysisCodes[index]);
    }
    runtime.FS.mkdirTree(INSIGHT_DIR);
    for (const [index, eachFile] of INSIGHT_FILES.entries()) {
      runtime.FS.writeFile(`${INSIGHT_DIR}/${eachFile}`, insightCodes[index]);
    }
    await runtime.runPythonAsync("import sys\nif '/home/pyodide' not in sys.path:\n    sys.path.insert(0, '/home/pyodide')\nimport opt_tracer, opt_analysis");

    pyodideInstance = runtime;
    self.postMessage({ type: "status", state: "ready", text: "Pyodide ready" });
    return runtime;
  })();

  try {
    return await initPromise;
  } catch (error) {
    initPromise = null;
    self.postMessage({ type: "status", state: "error", text: String(error.message || error) });
    throw error;
  }
}

self.onmessage = async (event) => {
  const { id, action, payload } = event.data;

  try {
    const runtime = await ensurePyodide();

    if (action === "init") {
      self.postMessage({ id, ok: true, result: { ready: true } });
      return;
    }

    if (action === "trace" || action === "run" || action === "tests") {
      const code = String((payload && payload.code) || "");
      try {
        await runtime.loadPackagesFromImports(code);
      } catch {
        // Standard library or missing wheel errors surface during execution below.
      }
    }

    runtime.globals.set("_opt_payload_json", JSON.stringify(payload || {}));

    let pythonExpr = "";
    if (action === "trace") {
      pythonExpr = `
import json, opt_tracer
_req = json.loads(_opt_payload_json)
json.dumps(opt_tracer.traceScript(
    str(_req.get("code", "")),
    rawInputList = _req.get("rawInputs") or [],
    maxSteps = int(_req.get("maxSteps", 1000)),
))
`;
    } else if (action === "run") {
      pythonExpr = `
import json, opt_tracer
_req = json.loads(_opt_payload_json)
json.dumps(opt_tracer.runScriptFast(
    str(_req.get("code", "")),
    rawInputList = _req.get("rawInputs") or [],
))
`;
    } else if (action === "tests") {
      pythonExpr = `
import json, opt_tracer
_req = json.loads(_opt_payload_json)
_tests = []
for _item in (_req.get("testCases") or []):
    _tests.append(str(_item))
json.dumps({"results": opt_tracer.runTestCases(
    str(_req.get("code", "")),
    _tests,
)})
`;
    } else if (action === "complete") {
      pythonExpr = `
import json, opt_analysis
_req = json.loads(_opt_payload_json)
json.dumps({"suggestions": opt_analysis.completeCode(
    str(_req.get("code", "")),
    int(_req.get("line", 1)),
    int(_req.get("column", 0)),
)})
`;
    } else if (action === "inspect") {
      pythonExpr = `
import json, opt_analysis
_req = json.loads(_opt_payload_json)
json.dumps({"symbol": opt_analysis.inspectSymbol(
    str(_req.get("code", "")),
    int(_req.get("line", 1)),
    int(_req.get("column", 0)),
)})
`;
    } else {
      throw new Error(`Unknown worker action: ${action}`);
    }

    const rawJson = await runtime.runPythonAsync(pythonExpr);
    self.postMessage({ id, ok: true, result: JSON.parse(rawJson) });
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      error: String((error && error.message) || error),
    });
  }
};
