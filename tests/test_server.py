"""
Integration tests for optmentor.store, optmentor.runner, and server.py HTTP endpoints.
"""

from http import HTTPStatus
import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib import error as urlerror
from urllib import request as urlrequest

from optmentor.store import SnippetStore
import server


class ServerIntegrationTests(unittest.TestCase):
    """Spin up MentorServer on an ephemeral port and exercise API + static routes."""

    def setUp(self) -> None:
        """Create a temporary SQLite store and start MentorServer on port 0."""

        self.tempDir = tempfile.TemporaryDirectory(prefix = "optmentor_test_")
        self.dbPath = Path(self.tempDir.name) / "snippets.sqlite3"
        self.store = SnippetStore(dbPath = self.dbPath)
        self.eventLogFolder = Path(self.tempDir.name) / "eventlog"
        self.httpd = server.MentorServer(
            "127.0.0.1",
            0,
            snippetStore = self.store,
            eventLogFolder = self.eventLogFolder,
        )
        self.port = self.httpd.server_port
        self.thread = threading.Thread(target = self.httpd.serve_forever, daemon = True)
        self.thread.start()

    def tearDown(self) -> None:
        """Shut down the test HTTP server and clean up temporary database."""

        self.httpd.shutdown()
        self.httpd.server_close()
        self.store.close()
        self.tempDir.cleanup()

    def _request(
        self,
        method: str,
        path: str,

        body: dict | None = None,
        includeHeader: bool = True,
    ) -> tuple[int, dict | str]:
        """
        Send an HTTP request against the running test server.

        Parameters:
            Mandatory:
                - method (str): HTTP method.
                - path (str): URL path.
            Optional:
                - body (dict | None): JSON request body.
                - includeHeader (bool): Include X-OPTMentor header when True.
            Default:
                - body: None
                - includeHeader: True
        Returns:
            tuple[int, dict | str]: HTTP status code and decoded JSON or text.
        """

        headers: dict[str, str] = {}
        if includeHeader:
            headers["X-OPTMentor"] = "1"
        encodedBody = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            encodedBody = json.dumps(body).encode("utf-8")

        httpRequest = urlrequest.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data = encodedBody,
            headers = headers,
            method = method,
        )
        try:
            with urlrequest.urlopen(httpRequest, timeout = 10) as httpResponse:
                raw = httpResponse.read().decode("utf-8")
                contentType = httpResponse.headers.get("Content-Type", "")
                if "application/json" in contentType:
                    return httpResponse.status, json.loads(raw)
                return httpResponse.status, raw
        except urlerror.HTTPError as httpError:
            with httpError:
                raw = httpError.read().decode("utf-8")
                return httpError.code, json.loads(raw)

    def testHealthAndStaticAssets(self) -> None:
        """Verify /api/health and static HTML/JS/CSS delivery."""

        status, health = self._request("GET", "/api/health")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(health["engine"], "local")

        htmlStatus, htmlBody = self._request("GET", "/")
        self.assertEqual(htmlStatus, HTTPStatus.OK)
        self.assertIn("OPTMentor", htmlBody)

        jsStatus, jsBody = self._request("GET", "/js/lexer.js")
        self.assertEqual(jsStatus, HTTPStatus.OK)
        self.assertIn("highlightPython", jsBody)

    def testCsrfHeaderEnforcedOnPost(self) -> None:
        """Verify POST requests without X-OPTMentor header are rejected with 403."""

        status, payload = self._request(
            "POST",
            "/api/run",
            body = {"code": "print(1)"},
            includeHeader = False,
        )
        self.assertEqual(status, HTTPStatus.FORBIDDEN)
        self.assertIn("X-OPTMentor", payload["error"])

    def testTraceRunTestsCompleteInspectEndpoints(self) -> None:
        """Verify execution, testing, completion, and inspection API routes."""

        status, traceRes = self._request(
            "POST",
            "/api/trace",
            body = {"code": "def foo(x):\n    return x + 1\n\ny = foo(2)\nprint(y)"},
        )
        self.assertEqual(status, HTTPStatus.OK)
        lastStep = traceRes["trace"][-1]
        self.assertEqual(lastStep["stdout"], "3\n")
        fooRef = lastStep["globals"]["foo"]
        self.assertEqual(fooRef[0], "REF")
        heapItem = lastStep["heap"][str(fooRef[1])]
        self.assertEqual(heapItem, ["FUNCTION", "foo(x)", None])

        status, runRes = self._request("POST", "/api/run", body = {"code": "print(3 + 4)"})
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(runRes["stdout"], "7\n")

        status, testRes = self._request(
            "POST",
            "/api/tests",
            body = {"code": "val = 5", "testCases": ["assert val == 5"]},
        )
        self.assertEqual(status, HTTPStatus.OK)
        self.assertTrue(testRes["results"][0]["passed"])

        status, compRes = self._request(
            "POST",
            "/api/complete",
            body = {"code": "items = [1]\nitems.ap", "line": 2, "column": 8},
        )
        self.assertEqual(status, HTTPStatus.OK)
        self.assertTrue(len(compRes["suggestions"]) > 0)

        status, inspRes = self._request(
            "POST",
            "/api/inspect",
            body = {"code": "print(1)", "line": 1, "column": 2},
        )
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(inspRes["symbol"]["name"], "print")

    def testSnippetCrudLifecycle(self) -> None:
        """Verify creating, listing, updating, and deleting saved snippets."""

        status, created = self._request(
            "POST",
            "/api/snippets",
            body = {"title": "demo.py", "code": "print('hi')", "rawInputs": [], "testCases": []},
        )
        self.assertEqual(status, HTTPStatus.CREATED)
        snippetId = created["snippet"]["id"]

        status, listed = self._request("GET", "/api/snippets")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(len(listed["snippets"]), 1)

        status, updated = self._request(
            "PUT",
            f"/api/snippets/{snippetId}",
            body = {"title": "demo_v2.py", "code": "print('v2')"},
        )
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(updated["snippet"]["title"], "demo_v2.py")

        status, deleted = self._request("DELETE", f"/api/snippets/{snippetId}")
        self.assertEqual(status, HTTPStatus.OK)
        self.assertEqual(deleted["deleted"], snippetId)

    def testEventLogAppendsPerSession(self) -> None:
        """Verify event batches append to one JSON-lines file and unsafe ids are refused."""

        sessionId = "20261207-153012-k3f9"
        firstBatch = [
            {"ms": 1, "type": "keydown", "key": "a"},
            {"ms": 2, "type": "input", "data": "中"},
        ]
        secondBatch = [{"ms": 3, "type": "mark", "code": "print(1)\n"}]

        for eachBatch in (firstBatch, secondBatch):
            status, payload = self._request(
                "POST",
                "/api/eventlog",
                body = {"session": sessionId, "entries": eachBatch},
            )
            self.assertEqual(status, HTTPStatus.OK)
            self.assertEqual(payload["written"], len(eachBatch))

        logText = (self.eventLogFolder / f"{sessionId}.jsonl").read_text(encoding = "utf-8")
        loggedEntries = []
        for eachLine in logText.splitlines():
            loggedEntries.append(json.loads(eachLine))
        self.assertEqual(loggedEntries, firstBatch + secondBatch)

        status, _ = self._request(
            "POST",
            "/api/eventlog",
            body = {"session": "../escape", "entries": []},
        )
        self.assertEqual(status, HTTPStatus.BAD_REQUEST)

        status, _ = self._request(
            "POST",
            "/api/eventlog",
            body = {"session": sessionId, "entries": "not a list"},
        )
        self.assertEqual(status, HTTPStatus.BAD_REQUEST)


if __name__ == "__main__":
    unittest.main()
