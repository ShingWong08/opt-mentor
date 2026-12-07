"""
OPTMentor local server: serves web/ and provides Python execution & snippet APIs.

Run:
    python server.py           start on http://localhost:8080 (plus LAN phone URL)
    python server.py --open    also open the browser automatically

Only the Python standard library is required.
"""

import argparse
from contextlib import suppress
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import platform
import re
import socket
import sys
import threading
import traceback
from urllib.parse import urlsplit
import webbrowser

from optmentor import runner, store
from optmentor.runner import ExecutionError
from optmentor.store import Invalid, NotFound

# Listen on all interfaces so phones and tablets on the same Wi-Fi can connect.
DEFAULT_HOST = "0.0.0.0"
# Default port avoiding privileged port 80 while remaining memorable.
DEFAULT_PORT = 8080
# Number of consecutive ports to probe when DEFAULT_PORT is occupied.
PORT_TRIES = 20
# Upper bound for JSON request payloads (2 MB).
MAX_BODY_BYTES = 2 * 1024 * 1024
WEB_FOLDER = (Path(__file__).resolve().parent / "web").resolve()
# Browser debug event logs, one JSON-lines file per page session, next to the snippet database.
EVENT_LOG_FOLDER = store.DATA_DIR / "eventlog"
# The browser picks the session id and it becomes a file name, so only these characters pass.
SESSION_ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{1,64}")
# Request threads append to the same session file; one writer at a time keeps lines whole.
EVENT_LOG_LOCK = threading.Lock()

# Explicit MIME types so Windows registry quirks cannot break ES modules.
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".py": "text/x-python; charset=utf-8",
}


def detectLanAddress() -> str | None:
    """
    Detect this machine's primary LAN IPv4 address for mobile access on Wi-Fi.

    Returns:
        str | None: Local IPv4 address such as '192.168.1.42', or None when offline.
    """

    with suppress(OSError):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.connect(("8.8.8.8", 80))
            return probe.getsockname()[0]

    return None


def appendEventLog(
    eventLogFolder: Path,
    sessionId: str,
    entries: object,
) -> dict:
    """
    Append browser debug events to <eventLogFolder>/<sessionId>.jsonl, one JSON object per line.

    Parameters:
        Mandatory:
            - eventLogFolder (Path): Folder holding the log files; created when missing.
            - sessionId (str): Page session id, e.g. "20261207-153012-k3f9".
            - entries (object): The events sent by web/js/eventlog.js; must be a list.
    Returns:
        dict: {"written": number of lines appended}.
    Raises:
        Invalid: The session id is not a safe file name, or entries is not a list.
    """

    if not SESSION_ID_PATTERN.fullmatch(sessionId):
        raise Invalid("Event log session id must be 1-64 letters, digits, '-' or '_'.")
    if not isinstance(entries, list):
        raise Invalid("Event log entries must be a list.")

    lines: list[str] = []
    for eachEntry in entries:
        lines.append(json.dumps(eachEntry, ensure_ascii = False) + "\n")

    eventLogFolder.mkdir(parents = True, exist_ok = True)
    logPath = eventLogFolder / f"{sessionId}.jsonl"
    with EVENT_LOG_LOCK, logPath.open("a", encoding = "utf-8") as logFile:
        logFile.writelines(lines)

    return {"written": len(lines)}


class MentorServer(ThreadingHTTPServer):
    """
    Multi-threaded HTTP server hosting the OPTMentor frontend and Python API.
    """

    # Disable SO_REUSEADDR on Windows so occupied ports fail cleanly during probing.
    allow_reuse_address = False

    def __init__(
        self,
        host: str,
        port: int,

        snippetStore: store.SnippetStore | None = None,
        eventLogFolder: Path = EVENT_LOG_FOLDER,
    ) -> None:
        """
        Bind the HTTP server on host:port and attach the snippet repository.

        Parameters:
            Mandatory:
                - host (str): Interface address to bind.
                - port (int): TCP port number.
            Optional:
                - snippetStore (SnippetStore | None): Backing store instance.
                - eventLogFolder (Path): Where browser debug event logs are written.
            Default:
                - snippetStore: None (uses defaultStore())
                - eventLogFolder: EVENT_LOG_FOLDER (data/eventlog)
        """

        super().__init__((host, port), RequestHandler)
        if snippetStore is None:
            self.snippetStore = store.defaultStore()
        else:
            self.snippetStore = snippetStore
        self.eventLogFolder = eventLogFolder

        portSuffix = ""
        if port != 80:
            portSuffix = f":{port}"
        self.url = f"http://localhost{portSuffix}/"
        lanIP = detectLanAddress()
        self.lanUrl = None
        if lanIP:
            self.lanUrl = f"http://{lanIP}{portSuffix}/"

    def handle_error(
        self,
        request: socket.socket,
        clientAddress: tuple[str, int],
    ) -> None:
        """
        Suppress noisy ConnectionError stack traces when clients close tabs mid-request.

        Parameters:
            Mandatory:
                - request (socket.socket): Client socket.
                - clientAddress (tuple[str, int]): Remote endpoint address.
        """

        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, clientAddress)


class RequestHandler(BaseHTTPRequestHandler):
    """
    Serve /api/* JSON endpoints and static assets under web/.
    """

    def log_message(
        self,
        formatText: str,
        *args,
    ) -> None:
        """
        Suppress per-asset request logs to keep the startup console readable.

        Parameters:
            Mandatory:
                - formatText (str): Printf-style message format.
                - *args: Format arguments.
        """

        return

    def handleRequest(self) -> None:
        """
        Validate request size, enforce CSRF header on API writes, and dispatch.
        """

        lengthText = self.headers.get("Content-Length", "0")
        if not lengthText.isdecimal():
            self.sendJSON(HTTPStatus.BAD_REQUEST, {"error": "Invalid Content-Length header."})
            return

        bodyLength = int(lengthText)
        if bodyLength > MAX_BODY_BYTES:
            self.sendJSON(
                HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                {"error": "Request body exceeds 2 MB limit."},
            )
            return

        rawBody = self.rfile.read(bodyLength)
        path = urlsplit(self.path).path

        if not path.startswith("/api/"):
            self.sendStaticFile(path)
            return

        if self.command != "GET" and self.headers.get("X-OPTMentor") != "1":
            self.sendJSON(
                HTTPStatus.FORBIDDEN,
                {"error": "Missing required X-OPTMentor header."},
            )
            return

        body: dict = {}
        if rawBody:
            try:
                parsed = json.loads(rawBody.decode("utf-8"))
                if isinstance(parsed, dict):
                    body = parsed
                else:
                    self.sendJSON(HTTPStatus.BAD_REQUEST, {"error": "JSON body must be an object."})
                    return
            except (UnicodeDecodeError, ValueError):
                self.sendJSON(HTTPStatus.BAD_REQUEST, {"error": "Request body is not valid JSON."})
                return

        try:
            status, payload = self.routeAPI(path, body)
        except NotFound as error:
            status = HTTPStatus.NOT_FOUND
            payload = {"error": f"Snippet not found: {error}"}
        except Invalid as error:
            status = HTTPStatus.BAD_REQUEST
            payload = {"error": str(error)}
        except ExecutionError as error:
            status = HTTPStatus.UNPROCESSABLE_ENTITY
            payload = {"error": str(error)}
        except Exception as error:
            traceback.print_exc()
            status = HTTPStatus.INTERNAL_SERVER_ERROR
            payload = {"error": f"{type(error).__name__}: {error}"}

        self.sendJSON(status, payload)

    do_GET = handleRequest
    do_HEAD = handleRequest
    do_POST = handleRequest
    do_PUT = handleRequest
    do_DELETE = handleRequest

    def routeAPI(
        self,
        path: str,
        body: dict,
    ) -> tuple[HTTPStatus, dict]:
        """
        Dispatch an /api/ request to the runner or snippet store.

        Parameters:
            Mandatory:
                - path (str): Request URL path.
                - body (dict): Parsed JSON request object.
        Returns:
            tuple[HTTPStatus, dict]: Status code and JSON response dictionary.
        """

        snippetStore = self.server.snippetStore  # type: ignore[attr-defined]

        if path == "/api/health" and self.command == "GET":
            return HTTPStatus.OK, {
                "engine": "local",
                "python": platform.python_version(),
                "url": self.server.url,  # type: ignore[attr-defined]
                "lanUrl": self.server.lanUrl,  # type: ignore[attr-defined]
            }

        if path == "/api/trace" and self.command == "POST":
            return HTTPStatus.OK, runner.executeTrace(
                str(body.get("code", "")),
                rawInputs = body.get("rawInputs"),
                heapPrimitives = bool(body.get("heapPrimitives", False)),
                maxSteps = int(body.get("maxSteps", 1000)),
            )

        if path == "/api/run" and self.command == "POST":
            return HTTPStatus.OK, runner.executeRun(
                str(body.get("code", "")),
                rawInputs = body.get("rawInputs"),
            )

        if path == "/api/tests" and self.command == "POST":
            rawTests = body.get("testCases") or []
            testList: list[str] = []
            for eachTest in rawTests:
                testList.append(str(eachTest))
            return HTTPStatus.OK, runner.executeTests(
                str(body.get("code", "")),
                testList,
            )

        if path == "/api/complete" and self.command == "POST":
            return HTTPStatus.OK, runner.executeComplete(
                str(body.get("code", "")),
                int(body.get("line", 1)),
                int(body.get("column", 0)),
            )

        if path == "/api/inspect" and self.command == "POST":
            return HTTPStatus.OK, runner.executeInspect(
                str(body.get("code", "")),
                int(body.get("line", 1)),
                int(body.get("column", 0)),
            )

        if path == "/api/eventlog" and self.command == "POST":
            return HTTPStatus.OK, appendEventLog(
                self.server.eventLogFolder,  # type: ignore[attr-defined]
                str(body.get("session", "")),
                body.get("entries"),
            )

        if path == "/api/snippets":
            if self.command == "GET":
                return HTTPStatus.OK, {"snippets": snippetStore.listSnippets()}
            if self.command == "POST":
                saved = snippetStore.saveSnippet(
                    str(body.get("title", "untitled.py")),
                    str(body.get("code", "")),
                    rawInputs = body.get("rawInputs"),
                    testCases = body.get("testCases"),
                )
                return HTTPStatus.CREATED, {"snippet": saved}

        if path.startswith("/api/snippets/"):
            snippetId = path.removeprefix("/api/snippets/").strip("/")
            if not snippetId or "/" in snippetId:
                return HTTPStatus.NOT_FOUND, {"error": "Invalid snippet path."}
            if self.command == "GET":
                return HTTPStatus.OK, {"snippet": snippetStore.getSnippet(snippetId)}
            if self.command == "PUT":
                saved = snippetStore.saveSnippet(
                    str(body.get("title", "untitled.py")),
                    str(body.get("code", "")),
                    snippetId = snippetId,
                    rawInputs = body.get("rawInputs"),
                    testCases = body.get("testCases"),
                )
                return HTTPStatus.OK, {"snippet": saved}
            if self.command == "DELETE":
                snippetStore.deleteSnippet(snippetId)
                return HTTPStatus.OK, {"deleted": snippetId}

        return HTTPStatus.NOT_FOUND, {"error": f"Unknown API endpoint: {path}"}

    def sendStaticFile(
        self,
        urlPath: str,
    ) -> None:
        """
        Serve a static asset from web/, preventing traversal and falling back to index.html.

        Parameters:
            Mandatory:
                - urlPath (str): Requested URL path.
        """

        relativePath = urlPath.lstrip("/")
        if not relativePath:
            relativePath = "index.html"

        candidate = (WEB_FOLDER / relativePath).resolve()
        if not candidate.is_relative_to(WEB_FOLDER) or not candidate.is_file():
            candidate = WEB_FOLDER / "index.html"

        contentType = CONTENT_TYPES.get(candidate.suffix.lower(), "application/octet-stream")
        self.sendBytes(HTTPStatus.OK, candidate.read_bytes(), contentType)

    def sendJSON(
        self,
        status: HTTPStatus,
        payload: dict,
    ) -> None:
        """
        Serialize payload as UTF-8 JSON and send with no-store headers.

        Parameters:
            Mandatory:
                - status (HTTPStatus): HTTP response status.
                - payload (dict): JSON-serializable body.
        """

        raw = json.dumps(payload).encode("utf-8")
        self.sendBytes(status, raw, "application/json; charset=utf-8")

    def sendBytes(
        self,
        status: HTTPStatus,
        content: bytes,
        contentType: str,
    ) -> None:
        """
        Write HTTP status, headers, and response body.

        Parameters:
            Mandatory:
                - status (HTTPStatus): HTTP response status.
                - content (bytes): Response bytes.
                - contentType (str): MIME content type string.
        """

        self.send_response(status)
        self.send_header("Content-Type", contentType)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)


def bindFreePort(
    host: str = DEFAULT_HOST,
    startPort: int = DEFAULT_PORT,
) -> MentorServer:
    """
    Bind MentorServer on startPort or the next available port up to PORT_TRIES.

    Parameters:
        Optional:
            - host (str): Host interface to bind.
            - startPort (int): First TCP port to attempt.
        Default:
            - host: DEFAULT_HOST
            - startPort: DEFAULT_PORT
    Returns:
        MentorServer: Listening server instance.
    Raises:
        SystemExit: When all candidate ports are occupied.
    """

    for offset in range(PORT_TRIES):
        candidatePort = startPort + offset
        with suppress(OSError):
            return MentorServer(host, candidatePort)

    raise SystemExit(
        f"Ports {startPort} to {startPort + PORT_TRIES - 1} are all in use."
    )


def main() -> None:
    """
    Parse CLI flags, initialize storage, and serve OPTMentor until interrupted.
    """

    parser = argparse.ArgumentParser(description = "OPTMentor Python studio server")
    parser.add_argument("--host", default = DEFAULT_HOST, help = "bind address")
    parser.add_argument("--port", type = int, default = DEFAULT_PORT, help = "TCP port")
    parser.add_argument("--open", action = "store_true", help = "open in browser")
    args = parser.parse_args()

    store.defaultStore()
    server = bindFreePort(host = args.host, startPort = args.port)

    print()
    print("  OPTMentor is running")
    print()
    print(f"    Open   {server.url}")
    if server.lanUrl:
        print(f"    Phone  {server.lanUrl}")
    print(f"    Data   {store.DB_PATH}")
    print(f"    Log    {EVENT_LOG_FOLDER}")
    print("    Stop   press Ctrl+C")
    if server.server_port != args.port:
        print()
        print(f"  Note: port {args.port} is taken, using port {server.server_port}.")
    print()

    if args.open:
        webbrowser.open(server.url)

    with server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("  Server stopped.")


if __name__ == "__main__":
    main()
