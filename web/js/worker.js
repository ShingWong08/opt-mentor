// Pyodide WebAssembly Worker: runs Python tracer & static analyzer directly in the browser
// when no local server.py backend is present (e.g. static hosting or GitHub Pages).

const PYODIDE_INDEX = "https://cdn.jsdelivr.net/pyodide/v0.27.5/full/";
const PYODIDE_MODULE_URL = `${PYODIDE_INDEX}pyodide.mjs`;

let pyodideInstance = null;
let initPromise = null;

/**
 * Load Pyodide and mount opt_tracer.py and opt_analyzer.py into its virtual filesystem.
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
    const tracerUrl = new URL("../py/tracer.py", import.meta.url);
    const analyzerUrl = new URL("../py/analyzer.py", import.meta.url);

    const [tracerResp, analyzerResp] = await Promise.all([
      fetch(tracerUrl),
      fetch(analyzerUrl),
    ]);
    if (!tracerResp.ok || !analyzerResp.ok) {
      throw new Error("Could not fetch Python tracer modules.");
    }

    const [tracerCode, analyzerCode] = await Promise.all([
      tracerResp.text(),
      analyzerResp.text(),
    ]);

    runtime.FS.writeFile("/home/pyodide/opt_tracer.py", tracerCode);
    runtime.FS.writeFile("/home/pyodide/opt_analyzer.py", analyzerCode);
    await runtime.runPythonAsync("import sys\nif '/home/pyodide' not in sys.path:\n    sys.path.insert(0, '/home/pyodide')\nimport opt_tracer, opt_analyzer");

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
    heapPrimitives = bool(_req.get("heapPrimitives", False)),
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
import json, opt_analyzer
_req = json.loads(_opt_payload_json)
json.dumps({"suggestions": opt_analyzer.completeCode(
    str(_req.get("code", "")),
    int(_req.get("line", 1)),
    int(_req.get("column", 0)),
)})
`;
    } else if (action === "inspect") {
      pythonExpr = `
import json, opt_analyzer
_req = json.loads(_opt_payload_json)
json.dumps({"symbol": opt_analyzer.inspectSymbol(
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
