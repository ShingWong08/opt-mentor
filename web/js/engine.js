// Dual Python execution engine and snippet storage client.
// Automatically prefers local server.py when reachable and falls back to Pyodide WASM in browser.

const STORAGE_SNIPPETS_KEY = "optmentor_snippets_v1";
const HEALTH_TIMEOUT_MS = 1400;

let activeMode = "detecting";
let localAvailable = false;
let serverInfo = null;
let pyodideState = "idle";
let pyodideStatusText = "";
let workerInstance = null;
let nextJobId = 1;
const pendingJobs = new Map();
const statusListeners = new Set();

/**
 * Subscribe to engine status changes (mode, local availability, Pyodide loading progress).
 *
 * Parameters:
 *     Mandatory:
 *         - listener (Function): Callback receiving status snapshot object.
 * Returns:
 *     Function: Unsubscribe function.
 */
export function onEngineStatus(listener) {
  statusListeners.add(listener);
  listener(getEngineStatus());
  return () => statusListeners.delete(listener);
}

/**
 * Return the current runtime engine state snapshot.
 *
 * Returns:
 *     object: { mode, localAvailable, serverInfo, pyodideState, pyodideStatusText }.
 */
export function getEngineStatus() {
  return {
    mode: activeMode,
    localAvailable,
    serverInfo,
    pyodideState,
    pyodideStatusText,
  };
}

/**
 * Notify all status subscribers with the latest runtime snapshot.
 */
function notifyStatus() {
  const snapshot = getEngineStatus();
  for (const eachListener of statusListeners) {
    eachListener(snapshot);
  }
}

/**
 * Probe /api/health to detect whether server.py is running; otherwise select Pyodide mode.
 *
 * Returns:
 *     Promise<object>: Final engine status snapshot.
 */
export async function detectEngine() {
  if (
    window.location.hostname.endsWith(".github.io")
    || window.location.protocol === "file:"
  ) {
    localAvailable = false;
    serverInfo = null;
    activeMode = "pyodide";
    notifyStatus();
    return getEngineStatus();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    const response = await fetch("./api/health", {
      method: "GET",
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (response.ok) {
      const info = await response.json();
      if (info && info.engine === "local") {
        localAvailable = true;
        serverInfo = info;
        activeMode = "local";
        notifyStatus();
        return getEngineStatus();
      }
    }
  } catch {
    clearTimeout(timer);
  }

  localAvailable = false;
  serverInfo = null;
  activeMode = "pyodide";
  notifyStatus();
  return getEngineStatus();
}

/**
 * Switch the active execution engine between "local" (if available) and "pyodide".
 *
 * Parameters:
 *     Mandatory:
 *         - mode (string): "local" or "pyodide".
 */
export function setEngineMode(mode) {
  if (mode === "local" && localAvailable) {
    activeMode = "local";
    notifyStatus();
    return;
  }
  activeMode = "pyodide";
  notifyStatus();
}

/**
 * Terminate and reset the Pyodide Web Worker (e.g. to stop an infinite loop).
 */
export function stopWorker() {
  if (workerInstance !== null) {
    workerInstance.terminate();
    workerInstance = null;
  }
  for (const [jobId, deferred] of pendingJobs.entries()) {
    deferred.reject(new Error("Execution stopped by user."));
    pendingJobs.delete(jobId);
  }
  pyodideState = "idle";
  pyodideStatusText = "Stopped";
  notifyStatus();
}

/**
 * Execute step-by-step Python tracing using the active engine.
 *
 * Parameters:
 *     Mandatory:
 *         - payload (object): { code, rawInputs, heapPrimitives, maxSteps }.
 * Returns:
 *     Promise<object>: { code, trace }.
 */
export function traceCode(payload) {
  if (activeMode === "local") {
    return apiRequest("POST", "./api/trace", payload);
  }
  return workerRequest("trace", payload);
}

/**
 * Run Python code directly without step tracing.
 *
 * Parameters:
 *     Mandatory:
 *         - payload (object): { code, rawInputs }.
 * Returns:
 *     Promise<object>: { stdout, stderr, error, errorLine, needInput, prompt, elapsedMs }.
 */
export function runCode(payload) {
  if (activeMode === "local") {
    return apiRequest("POST", "./api/run", payload);
  }
  return workerRequest("run", payload);
}

/**
 * Run Python test cases against code.
 *
 * Parameters:
 *     Mandatory:
 *         - payload (object): { code, testCases }.
 * Returns:
 *     Promise<object>: { results }.
 */
export function runTests(payload) {
  if (activeMode === "local") {
    return apiRequest("POST", "./api/tests", payload);
  }
  return workerRequest("tests", payload);
}

/**
 * Request static Python autocomplete suggestions.
 *
 * Parameters:
 *     Mandatory:
 *         - code (string): Source code.
 *         - line (number): 1-based line number.
 *         - column (number): 0-based column offset.
 * Returns:
 *     Promise<Array>: List of { name, kind, detail }.
 */
export async function completeCode(code, line, column) {
  if (activeMode === "local") {
    const response = await apiRequest("POST", "./api/complete", { code, line, column });
    return response.suggestions || [];
  }
  if (pyodideState !== "ready") {
    return [];
  }
  const response = await workerRequest("complete", { code, line, column });
  return response.suggestions || [];
}

/**
 * Request static docstring and signature for the symbol at the cursor.
 *
 * Parameters:
 *     Mandatory:
 *         - code (string): Source code.
 *         - line (number): 1-based line number.
 *         - column (number): 0-based column offset.
 * Returns:
 *     Promise<object|null>: Symbol info or null.
 */
export async function inspectSymbol(code, line, column) {
  if (activeMode === "local") {
    const response = await apiRequest("POST", "./api/inspect", { code, line, column });
    return response.symbol || null;
  }
  const response = await workerRequest("inspect", { code, line, column });
  return response.symbol || null;
}

/**
 * List all saved scripts from SQLite (local) or localStorage (browser-only).
 *
 * Returns:
 *     Promise<Array>: Snippet records ordered newest first.
 */
export async function listSnippets() {
  if (localAvailable) {
    const response = await apiRequest("GET", "./api/snippets");
    return response.snippets || [];
  }
  return readLocalSnippets();
}

/**
 * Fetch one saved script by ID.
 *
 * Parameters:
 *     Mandatory:
 *         - snippetId (string): Snippet ID.
 * Returns:
 *     Promise<object>: Snippet record.
 */
export async function getSnippet(snippetId) {
  if (localAvailable) {
    const response = await apiRequest("GET", `./api/snippets/${encodeURIComponent(snippetId)}`);
    return response.snippet;
  }
  const list = readLocalSnippets();
  for (const eachItem of list) {
    if (eachItem.id === snippetId) {
      return eachItem;
    }
  }
  throw new Error("Saved script not found.");
}

/**
 * Create or update a saved script.
 *
 * Parameters:
 *     Mandatory:
 *         - snippet (object): { id (optional), title, code, rawInputs, testCases }.
 * Returns:
 *     Promise<object>: Saved snippet record.
 */
export async function saveSnippet(snippet) {
  if (localAvailable) {
    if (snippet.id) {
      const response = await apiRequest("PUT", `./api/snippets/${encodeURIComponent(snippet.id)}`, snippet);
      return response.snippet;
    }
    const response = await apiRequest("POST", "./api/snippets", snippet);
    return response.snippet;
  }

  const list = readLocalSnippets();
  const now = Date.now() / 1000;
  let cleanedTitle = String(snippet.title || "").trim();
  if (!cleanedTitle) {
    cleanedTitle = "untitled.py";
  }

  if (snippet.id) {
    for (let index = 0; index < list.length; index += 1) {
      if (list[index].id === snippet.id) {
        const updated = {
          id: snippet.id,
          title: cleanedTitle,
          code: String(snippet.code || ""),
          rawInputs: snippet.rawInputs || [],
          testCases: snippet.testCases || [],
          createdAt: list[index].createdAt || now,
          updatedAt: now,
        };
        list[index] = updated;
        writeLocalSnippets(list);
        return updated;
      }
    }
  }

  const created = {
    id: Math.random().toString(36).slice(2, 12),
    title: cleanedTitle,
    code: String(snippet.code || ""),
    rawInputs: snippet.rawInputs || [],
    testCases: snippet.testCases || [],
    createdAt: now,
    updatedAt: now,
  };
  list.unshift(created);
  writeLocalSnippets(list);
  return created;
}

/**
 * Delete a saved script by ID.
 *
 * Parameters:
 *     Mandatory:
 *         - snippetId (string): Snippet ID.
 */
export async function deleteSnippet(snippetId) {
  if (localAvailable) {
    await apiRequest("DELETE", `./api/snippets/${encodeURIComponent(snippetId)}`);
    return;
  }
  const list = readLocalSnippets();
  const filtered = [];
  for (const eachItem of list) {
    if (eachItem.id !== snippetId) {
      filtered.push(eachItem);
    }
  }
  writeLocalSnippets(filtered);
}

/**
 * Send an HTTP JSON request to the local server with X-OPTMentor protection.
 *
 * Parameters:
 *     Mandatory:
 *         - method (string): HTTP method ("GET", "POST", "DELETE", etc.).
 *         - path (string): Relative API endpoint URL.
 *     Optional:
 *         - body (object | undefined): JSON request payload.
 *     Default:
 *         - body: undefined
 * Returns:
 *     Promise<object | null>: Parsed JSON payload from the server.
 */
async function apiRequest(method, path, body = undefined) {
  const headers = { "X-OPTMentor": "1" };
  const options = { method, headers };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("Could not reach the local Python server.");
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    // Non-JSON response.
  }

  if (!response.ok) {
    let message = `Server error (${response.status}).`;
    if (payload && payload.error) {
      message = payload.error;
    }
    throw new Error(message);
  }

  return payload;
}

/**
 * Lazily spawn the Pyodide Web Worker and execute an action.
 *
 * Parameters:
 *     Mandatory:
 *         - action (string): Worker command name ("init", "trace", "run", "tests", "complete", "inspect").
 *         - payload (object): Serialized command arguments.
 * Returns:
 *     Promise<object>: Result object returned by the Web Worker.
 */
function workerRequest(action, payload) {
  if (workerInstance === null) {
    const workerUrl = new URL("./worker.js", import.meta.url);
    workerInstance = new Worker(workerUrl, { type: "module" });
    pyodideState = "loading";
    pyodideStatusText = "Starting Pyodide...";
    notifyStatus();

    workerInstance.onmessage = (event) => {
      const workerMessage = event.data;
      if (workerMessage.type === "status") {
        pyodideState = workerMessage.state;
        pyodideStatusText = workerMessage.text;
        notifyStatus();
        return;
      }

      const deferred = pendingJobs.get(workerMessage.id);
      if (!deferred) {
        return;
      }
      pendingJobs.delete(workerMessage.id);
      if (workerMessage.ok) {
        deferred.resolve(workerMessage.result);
      } else {
        deferred.reject(new Error(workerMessage.error || "Pyodide execution failed."));
      }
    };

    workerInstance.onerror = (event) => {
      pyodideState = "error";
      pyodideStatusText = event.message || "Worker error";
      notifyStatus();
    };
  }

  const jobId = nextJobId;
  nextJobId += 1;

  return new Promise((resolve, reject) => {
    pendingJobs.set(jobId, { resolve, reject });
    workerInstance.postMessage({ id: jobId, action, payload });
  });
}

/**
 * Read saved scripts from browser localStorage when offline or on static hosting.
 *
 * Returns:
 *     Array<object>: Saved script records sorted by last update.
 */
function readLocalSnippets() {
  try {
    const raw = localStorage.getItem(STORAGE_SNIPPETS_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Corrupted localStorage entry.
  }
  return [];
}

/**
 * Persist the local snippet list into browser localStorage.
 *
 * Parameters:
 *     Mandatory:
 *         - snippetList (Array<object>): Array of snippet records to store.
 */
function writeLocalSnippets(snippetList) {
  localStorage.setItem(STORAGE_SNIPPETS_KEY, JSON.stringify(snippetList));
}
