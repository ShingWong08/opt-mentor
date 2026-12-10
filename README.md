<div align="center">
  <img src="web/favicon.svg" alt="OPTMentor" width="96" />
  <h1>OPTMentor</h1>
  <p>Write Python and watch variables, call stacks, objects, and output update as you type.</p>
  <p><strong>English</strong> · <a href="README-zh-hk.md">繁體中文 (香港)</a></p>
</div>

## Quick Start

### Run locally

Requires **Python 3.10+**. No third-party packages needed.

On Windows, run `.\start.ps1` and pick `serve` (or right-click `start.ps1` > Run with PowerShell), or run:

```bash
python server.py --open
```

The server starts on `http://localhost:8080/` and prints a LAN address (`http://<LAN-IP>:8080/`) so you can open the same session on a phone or tablet over Wi-Fi. Optional flags: `--port <port>` and `--host <address>`.

### Run in the browser (GitHub Pages)

No server or Python install required. In your GitHub repo, go to **Settings › Pages**, choose **Deploy from a branch** (`main` and `/ (root)`), and save. The root `index.html` redirects to `./web/` and runs Python inside a browser worker with Pyodide WebAssembly.

### Local vs. browser mode

| | Local (`server.py`) | Browser (GitHub Pages) |
| --- | --- | --- |
| Python runtime | Your local Python (isolated subprocess) | Pyodide WebAssembly in a browser worker |
| Saved scripts | SQLite (`data/snippets.sqlite3`), shared on LAN | Browser `localStorage` on each device |
| First run | Instant | Downloads Pyodide once, then runs locally |

When running locally, you can also toggle between Local Python and Browser Pyodide from the runtime badge in the top bar.

## What You Can Do

- **Live preview**: Pause typing and step through your program. Scrub the timeline or click line numbers to set breakpoints. **Output** shows what was printed up to the step shown, with the same step controls.
- **Steps view**: The line about to run is worked out row by row, the way a teacher does it on the board (`if arr[j] > arr[j + 1]:` → `if 64 > 25:` → `if True:`). Below it are the variables of each function call, with lists as numbered boxes and dicts and objects as tables. As each value appears on the card, the variable or item it came from lights up, and a value the line before changed says what it was. A `for` line marks the item it picked, and an error boxes the part that failed, with why and what to try.
- **Interactive input & tests**: Handle `input()` prompts and run custom test cases alongside your script.
- **Examples & Library**: Open built-in examples (basics, recursion, data structures, OOP, testing) or save, search, import, and export `.py` files.
- **Editor & layout**: Multi-tab editing, autocomplete as you type (`Ctrl+Space` asks at any time; `Tab` inserts the highlighted suggestion at every caret, replacing the whole name; `Esc` closes the list; `Enter` always starts a new line), Quick Documentation of the name at the caret (`Ctrl+Q`, PyCharm-style), go to definition (`Ctrl+B` or `Ctrl`+click), code formatting (`Ctrl+Shift+F`), undo and redo (`Ctrl+Z` / `Ctrl+Y`), VS Code-style multiple cursors (`Alt`+click adds or removes a caret; `Alt`+drag, `Shift+Alt`+drag or the middle button selects a column, stopping at each line's end; `Ctrl+Alt+Up` / `Down` adds a caret above or below; `Shift+Alt+I` puts one at the end of each selected line; typing, arrows, `Home` / `End`, copy and paste then work at every caret, and `Esc` goes back to one), find (`Ctrl+F`) and replace (`Ctrl+H`) with highlighted matches and multi-line search (`Shift+Enter` adds a line break), and a preview pane you can dock on any side (`Alt+Arrow`) on desktop, tablet, or phone.
- **Themes & fonts**: Light/dark mode, 16 built-in themes, custom JSON themes, and custom fonts under **Customize** (`Ctrl+Shift+Alt+S`).

## Common Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+R` or `Ctrl+Enter` | Refresh preview |
| `Ctrl+E` | Stop running code |
| `Alt+,` / `Alt+.` | Previous / next step |
| `Alt+Arrow` | Move preview pane (right, left, below, above) |
| `Ctrl+S` | Save script to Library |
| `Ctrl+Shift+F` | Format code |
| `Ctrl+Q` | Quick Documentation of the name at the caret (press again or `Esc` to close) |
| `Ctrl+B` or `Ctrl`+click | Go to definition |
| `` Ctrl+` `` / `Ctrl+Shift+Alt+S` | Switch theme / open Customize |

See the full list inside the app under **Customize › Keyboard**.

## Event Log (for Tracking Down Editor Bugs)

The page always records keys, text input, clicks, drags, scrolling, focus changes, popups (autocomplete with its suggestions, docstring, dialogs, toasts) and JavaScript errors. Each entry includes the caret line and column, the current line's text, and which popups were open. Entries also show `"prevented": true` when the editor swallowed a key or click.

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+B` | Mark "a bug just happened here", saving the full code with it |
| `Ctrl+Alt+L` | Download this page's log as `.jsonl` |

With `server.py` running, the log is also written to `data/eventlog/<date>-<time>-<id>.jsonl`, one file per page load (a phone on the LAN included). Pyodide mode keeps only the last 20,000 entries in memory, so download the log before you reload.

## Project Layout

```text
opt-mentor/
├── server.py        # Local HTTP server and API (stdlib only)
├── start.ps1        # Windows menu: serve, test, doctor
├── cleanup.ps1      # Deletes __pycache__ and other leftovers
├── index.html       # Redirects to ./web/ for GitHub Pages
├── optmentor/
│   ├── runner.py    # Runs Python code in isolated subprocesses
│   └── store.py     # SQLite storage for saved scripts
├── web/             # Static frontend, Pyodide worker, and Python tracer
└── tests/           # Unit and server tests
```

## Testing

```bash
python -B -W error::SyntaxWarning -W error::ResourceWarning -m unittest discover -s tests -v
```

## License

MIT
