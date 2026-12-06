"""
SQLite storage for saved Python scripts, inputs, and test cases.
"""

import json
from pathlib import Path
import sqlite3
import threading
import time
import uuid

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DB_PATH = DATA_DIR / "snippets.sqlite3"

# Maximum saved title length in characters.
MAX_TITLE_LENGTH = 120
# Maximum saved script length in characters (512 KB of UTF-8 source).
MAX_CODE_LENGTH = 512 * 1024


class NotFound(Exception):
    """Raised when a requested saved script does not exist."""


class Invalid(Exception):
    """Raised when script payload validation fails."""


class SnippetStore:
    """
    Thread-safe SQLite repository for user Python snippets.
    """

    def __init__(
        self,
        dbPath: Path = DB_PATH,
    ) -> None:
        """
        Open or initialize the SQLite database file and schema.

        Parameters:
            Optional:
                - dbPath (Path): Location of the SQLite file.
            Default:
                - dbPath: DB_PATH
        """

        self.dbPath = Path(dbPath)
        self.dbPath.parent.mkdir(parents = True, exist_ok = True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self.dbPath), check_same_thread = False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode = WAL")
            self._conn.execute(
                """
                CREATE TABLE IF NOT EXISTS snippets (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    code TEXT NOT NULL,
                    inputs_json TEXT NOT NULL DEFAULT '[]',
                    tests_json TEXT NOT NULL DEFAULT '[]',
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                )
                """
            )
            self._conn.commit()

    def close(self) -> None:
        """
        Close the underlying SQLite connection.
        """

        with self._lock:
            self._conn.close()

    def listSnippets(self) -> list[dict]:
        """
        Return all saved scripts ordered by most recently updated first.

        Returns:
            list[dict]: List of snippet dictionaries.
        """

        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, title, code, inputs_json, tests_json, created_at, updated_at
                FROM snippets
                ORDER BY updated_at DESC
                """
            ).fetchall()

        items: list[dict] = []
        for eachRow in rows:
            items.append(_rowToDict(eachRow))
        return items

    def getSnippet(
        self,
        snippetId: str,
    ) -> dict:
        """
        Fetch a single saved script by ID.

        Parameters:
            Mandatory:
                - snippetId (str): Unique snippet ID.
        Returns:
            dict: Snippet record.
        Raises:
            NotFound: When no snippet matches snippetId.
        """

        with self._lock:
            row = self._conn.execute(
                """
                SELECT id, title, code, inputs_json, tests_json, created_at, updated_at
                FROM snippets
                WHERE id = ?
                """,
                (snippetId,),
            ).fetchone()

        if row is None:
            raise NotFound(snippetId)
        return _rowToDict(row)

    def saveSnippet(
        self,
        title: str,
        code: str,

        snippetId: str | None = None,
        rawInputs: list[str] | None = None,
        testCases: list[str] | None = None,
    ) -> dict:
        """
        Create or update a saved Python script record.

        Parameters:
            Mandatory:
                - title (str): Human-readable script title.
                - code (str): Python source code.
            Optional:
                - snippetId (str | None): Existing snippet ID to update, or None to create.
                - rawInputs (list[str] | None): Saved input() lines.
                - testCases (list[str] | None): Saved Python test snippets.
            Default:
                - snippetId: None
                - rawInputs: None
                - testCases: None
        Returns:
            dict: Saved snippet record.
        Raises:
            Invalid: When title or code fails validation.
            NotFound: When updating an ID that does not exist.
        """

        cleanedTitle = str(title or "").strip()[:MAX_TITLE_LENGTH]
        if not cleanedTitle:
            cleanedTitle = "untitled.py"

        cleanedCode = str(code or "").replace("\r\n", "\n")
        if len(cleanedCode) > MAX_CODE_LENGTH:
            raise Invalid("Script exceeds maximum allowed size.")

        cleanedInputs: list[str] = []
        if rawInputs:
            for eachInput in rawInputs:
                cleanedInputs.append(str(eachInput))

        cleanedTests: list[str] = []
        if testCases:
            for eachTest in testCases:
                cleanedTests.append(str(eachTest))

        now = time.time()
        inputsJson = json.dumps(cleanedInputs)
        testsJson = json.dumps(cleanedTests)

        with self._lock:
            if snippetId:
                existing = self._conn.execute(
                    "SELECT created_at FROM snippets WHERE id = ?",
                    (snippetId,),
                ).fetchone()
                if existing is None:
                    raise NotFound(snippetId)
                self._conn.execute(
                    """
                    UPDATE snippets
                    SET title = ?, code = ?, inputs_json = ?, tests_json = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (cleanedTitle, cleanedCode, inputsJson, testsJson, now, snippetId),
                )
                self._conn.commit()
                return {
                    "id": snippetId,
                    "title": cleanedTitle,
                    "code": cleanedCode,
                    "rawInputs": cleanedInputs,
                    "testCases": cleanedTests,
                    "createdAt": existing["created_at"],
                    "updatedAt": now,
                }

            newId = uuid.uuid4().hex[:12]
            self._conn.execute(
                """
                INSERT INTO snippets (id, title, code, inputs_json, tests_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (newId, cleanedTitle, cleanedCode, inputsJson, testsJson, now, now),
            )
            self._conn.commit()

        return {
            "id": newId,
            "title": cleanedTitle,
            "code": cleanedCode,
            "rawInputs": cleanedInputs,
            "testCases": cleanedTests,
            "createdAt": now,
            "updatedAt": now,
        }

    def deleteSnippet(
        self,
        snippetId: str,
    ) -> None:
        """
        Delete a saved script by ID.

        Parameters:
            Mandatory:
                - snippetId (str): Unique snippet ID.
        Raises:
            NotFound: When no snippet matches snippetId.
        """

        with self._lock:
            cursor = self._conn.execute(
                "DELETE FROM snippets WHERE id = ?",
                (snippetId,),
            )
            self._conn.commit()

        if cursor.rowcount == 0:
            raise NotFound(snippetId)


def _rowToDict(row: sqlite3.Row) -> dict:
    """
    Convert a SQLite snippet row into a camelCase JSON-ready dictionary.

    Parameters:
        Mandatory:
            - row (sqlite3.Row): Database row from snippets table.
    Returns:
        dict: Normalized snippet dictionary.
    """

    return {
        "id": row["id"],
        "title": row["title"],
        "code": row["code"],
        "rawInputs": json.loads(row["inputs_json"]),
        "testCases": json.loads(row["tests_json"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


_DEFAULT_STORE: SnippetStore | None = None


def defaultStore() -> SnippetStore:
    """
    Return the process-wide default SnippetStore instance.

    Returns:
        SnippetStore: Initialized SQLite snippet repository.
    """

    global _DEFAULT_STORE
    if _DEFAULT_STORE is None:
        _DEFAULT_STORE = SnippetStore()
    return _DEFAULT_STORE
