<div align="center">

<img src="web/favicon.svg" alt="OPTMentor" width="140" />

# OPTMentor

Type Python and watch stack frames, variables, heap objects, output, and tests update live as you type, on desktop, tablet, and phone.

**English** · [繁體中文 (香港)](README-zh-hk.md)

[![Python](https://img.shields.io/badge/Python-3.10%2B-A8D5E5?style=for-the-badge&logo=python&logoColor=1F2725)](https://www.python.org/)
[![Pyodide](https://img.shields.io/badge/Pyodide-WASM-C9E4C5?style=for-the-badge&logo=webassembly&logoColor=1F2725)](https://pyodide.org/)
[![Dependencies](https://img.shields.io/badge/Dependencies-Zero-F6D6A8?style=for-the-badge)](server.py)
[![License](https://img.shields.io/badge/License-MIT-E3D4F3?style=for-the-badge)](README.md)

[Features](#features) · [Quick Start](#quick-start) · [GitHub Pages](#deploy-to-github-pages) · [Shortcuts](#keyboard-shortcuts) · [Testing](#testing)

</div>

---

## Features

- **Live Preview**: Traces Python execution automatically (~0.4s after you pause typing) and lets you scrub backward or forward across every execution step. Move the preview to the right, left, bottom, or top with `Alt+Arrow`.
- **Interactive Memory Graph**: Inspects Global scope, call stack frames, closure frames, changed variables, and SVG reference arrows between variables and heap objects (lists, dicts, tuples, sets, classes, instances, generators).
- **Dual Runtime Architecture**: Runs against your local Python interpreter via `server.py` (with LAN phone/tablet support and SQLite persistence) or falls back silently to browser-side Pyodide WebAssembly when hosted statically on GitHub Pages.
- **Responsive Desktop & Mobile Studio**: Desktop provides Chrome-style multi-file tabs, line breakpoints, rectangular `Alt+Drag` column selection, and an iPad-friendly 120FPS split divider; mobile uses a single-row icon header, file switcher dropdown, live Output dock, and virtual-keyboard quick keys.
- **Full Python 3.12+ Syntax Lexer**: Character-level tokenizer supporting f-string interpolation expressions, raw/byte/triple strings, decorators, numeric bases, built-in exceptions, dunder names, `#break` markers, and matching brackets.
- **Deep Customization**: Press `Ctrl+Shift+Alt+S` (or open Options) to tune light/dark mode, 10 Japanese traditional color palettes, custom JSON theme import, custom WOFF2/TTF/OTF font upload, code size (8–100 px), weight, line height, and indentation.

---

## Quick Start

### Option A — Use Directly on GitHub Pages

1. Push this repository to GitHub with Pages enabled (`GitHub Actions`).
2. Open your published `https://<username>.github.io/<repo>/` URL.
3. No backend installation is required — OPTMentor switches directly to the in-browser Pyodide WASM worker.

> [!NOTE]
> The first trace in static GitHub Pages mode downloads the Pyodide WebAssembly runtime once; subsequent runs execute locally inside your browser worker.

### Option B — Run Locally with Python

Requires **Python 3.10 or newer** with zero third-party packages.

Double-click `start.cmd` on Windows, or run:

```bash
python server.py --open
```

The startup banner prints both your local URL (`http://localhost:8080/`) and your LAN URL (`http://<LAN-IP>:8080/`) so you can open the same Studio session on your iPad or phone.

> [!TIP]
> Scripts saved locally (`Ctrl+S`) are stored in SQLite (`data/snippets.sqlite3`) and synced across devices on your local network. In static GitHub Pages mode, saved scripts live in browser `localStorage`.

---

## Deploy to GitHub Pages

Two static paths work out of the box:

| Method | Configuration | Behavior |
| --- | --- | --- |
| **GitHub Actions (Recommended)** | Repo Settings › Pages › Source: **GitHub Actions** | `.github/workflows/pages.yml` publishes `web/` cleanly as site root |
| **Branch Root** | Repo Settings › Pages › Source: **Deploy from a branch** (`main / root`) | Root `index.html` redirects cleanly to `./web/` while preserving query/hash routes |

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+R` / `Ctrl+E` | Reload trace / Stop execution |
| `Ctrl+S` / `Ctrl+T` | Save script / New tab |
| `Ctrl+O` / `Ctrl+Shift+O` | Open `.py` files / Open folder |
| `Ctrl+J` / `Ctrl+K` | Delete line / Duplicate line down |
| `Alt+Up/Down/Left/Right` | Move preview pane side (hold `Alt+Drag` in editor for rectangular selection) |
| `Ctrl+Shift+Alt+S` / `` Ctrl+` `` | Open Customize drawer / Quick theme switcher |

---

## Project Structure

```text
OPT_Mentor/
├── .github/workflows/pages.yml   # GitHub Pages deployment workflow (publishes web/)
├── index.html                    # Root static redirect fallback to ./web/
├── server.py                     # Zero-dependency local HTTP server & API
├── start.cmd                     # Windows one-click launcher
├── optmentor/
│   ├── runner.py                 # Isolated Python subprocess runner
│   └── store.py                  # Thread-safe SQLite snippet repository
├── tests/                        # Unit & HTTP integration tests
└── web/                          # Self-contained frontend & Pyodide worker assets
    ├── app.css
    ├── index.html
    ├── js/
    └── py/
```

---

## Testing

Run the full unit and server integration test suite without creating bytecode cache directories:

```bash
python -B -W error::SyntaxWarning -W error::ResourceWarning -m unittest discover -s tests -v
```

---

## Support

<div align="center">

[![Star History Chart](https://api.star-history.com/svg?repos=ShingWong08/OPT_Mentor&type=Date)](https://www.star-history.com/#ShingWong08/OPT_Mentor&Date)

</div>

---

## License

MIT
