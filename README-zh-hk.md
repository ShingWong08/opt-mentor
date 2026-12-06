<div align="center">

<img src="web/favicon.svg" alt="OPTMentor" width="140" />

# OPTMentor

邊寫 Python 邊即時預覽記憶體狀態：停手一刻，變數、函式呼叫框架、Heap 物件參照、輸出與測試就會自動更新，電腦、平板與手機都能順暢使用。

[English](README.md) · **繁體中文 (香港)**

[![Python](https://img.shields.io/badge/Python-3.10%2B-A8D5E5?style=for-the-badge&logo=python&logoColor=1F2725)](https://www.python.org/)
[![Pyodide](https://img.shields.io/badge/Pyodide-WASM-C9E4C5?style=for-the-badge&logo=webassembly&logoColor=1F2725)](https://pyodide.org/)
[![Dependencies](https://img.shields.io/badge/Dependencies-Zero-F6D6A8?style=for-the-badge)](server.py)
[![License](https://img.shields.io/badge/License-MIT-E3D4F3?style=for-the-badge)](README-zh-hk.md)

[核心功能](#核心功能) · [快速開始](#快速開始) · [部署至 GitHub Pages](#部署至-github-pages) · [快捷鍵一覽](#快捷鍵一覽) · [測試](#測試)

</div>

---

## 核心功能

- **即時執行預覽（Live Preview）**：預設開啟自動追蹤，打字停頓約 0.4 秒即刷新記憶體步驟，可隨時拖動時間軸前後單步檢視；按 `Alt+方向鍵` 可將預覽擺在右、左、下、上方。
- **互動式記憶體圖譜**：逐步顯示 Global、Call Stack、Closure 框架與 Heap 物件參照箭頭（List、Dict、Tuple、Set、Class、Instance、Generator），支援變更變數高亮與數值行內顯示。
- **雙引擎執行架構**：在本機運行 `server.py` 時，直接以本機 Python 隔離子程序執行，並支援同區網手機及平板同步連線；部署至 GitHub Pages 等純靜態網頁時，自動切換成瀏覽器內建的 Pyodide WebAssembly Worker。
- **桌面與手機專屬體驗**：桌面版支援 Google Chrome 風格分頁列、行號斷點、按住 `Alt` 拖曳的方形欄選取，以及針對 iPad 觸控優化的寬版 120FPS 分隔線；手機版採用單行圖示導覽列、檔案下拉選單、底部即時 Output 抽屜與虛擬鍵盤捷徑列。
- **完整 Python 3.12+ 語法高亮**：手寫字元級狀態機 Lexer，支援 f-string 插值表達式、raw/byte/多行字串、裝飾器、數值進制、內建例外、Dunder 名稱、`#break` 標記與括號配對。
- **高度自訂外觀**：按 `Ctrl+Shift+Alt+S` 打開設定側欄，可切換深淺色、10 款日本傳統色系、匯入自訂 JSON 主題、上載自訂 `.woff2/.ttf/.otf` 字型，並調整程式碼字級（8–100 px）、字重、行距及縮排。

---

## 快速開始

### 方法 A — 直接經 GitHub Pages 在瀏覽器使用

1. 將專案推送至 GitHub 並啟用 Pages（建議選 **GitHub Actions**）。
2. 直接開啟你的 `https://<username>.github.io/<repo>/` 網址。
3. 無需安裝任何伺服器或套件，網頁會自動切換至瀏覽器內建的 Pyodide WASM 引擎運行 Python。

> [!NOTE]
> 在純靜態 GitHub Pages 模式下，首次追蹤需要載入一次 Pyodide WebAssembly 執行環境，之後即可在瀏覽器 Worker 內即時執行。

### 方法 B — 在本機以 Python 啟動

需要 **Python 3.10 或以上版本**，無需安裝任何第三方套件。

在 Windows 直接雙擊 `start.cmd`，或在專案資料夾執行：

```bash
python server.py --open
```

啟動後終端機視窗會同時顯示本機網址（預設 `http://localhost:8080/`）及同區網連線網址（`http://<LAN-IP>:8080/`），方便直接用 iPad 或手機於同一 Wi-Fi 內連線試寫。

> [!TIP]
> 在本機伺服器按 `Ctrl+S` 儲存的程式碼會寫入 SQLite（`data/snippets.sqlite3`），同一區網裝置可共用程式庫；而在 GitHub Pages 靜態模式下，則安全儲存於各裝置瀏覽器的 `localStorage`。

---

## 部署至 GitHub Pages

支援兩種零設定靜態部署方式：

| 方式 | 倉庫設定路徑 | 運作方式 |
| --- | --- | --- |
| **GitHub Actions（推薦）** | Settings › Pages › Source 選 **GitHub Actions** | 由 `.github/workflows/pages.yml` 直接將 `web/` 發佈為網站根目錄 |
| **分支根目錄部署** | Settings › Pages › Source 選 **Deploy from a branch**（`main / root`） | 根目錄的 `index.html` 會保留查詢參數與 Hash 並自動跳轉至 `./web/` |

---

## 快捷鍵一覽

| 快捷鍵 | 功能 |
| --- | --- |
| `Ctrl+R` / `Ctrl+E` | 手動重新追蹤 / 停止執行 |
| `Ctrl+S` / `Ctrl+T` | 儲存目前檔案 / 新增分頁 |
| `Ctrl+O` / `Ctrl+Shift+O` | 開啟 `.py` 檔案 / 開啟整個資料夾 |
| `Ctrl+J` / `Ctrl+K` | 刪除目前行 / 向下複製目前行 |
| `Alt+方向鍵` / `Alt+滑鼠拖曳` | 切換預覽分割方向 / 編輯器方形（Column）選取 |
| `Ctrl+Shift+Alt+S` / `` Ctrl+` `` | 開啟外觀設定面板 / 快速切換配色主題 |

---

## 專案結構

```text
OPT_Mentor/
├── .github/workflows/pages.yml   # GitHub Pages 自動部署工作流程（發佈 web/）
├── index.html                    # 根目錄靜態跳轉頁（自動導向 ./web/）
├── server.py                     # 零外部依賴本機 HTTP 伺服器與 API
├── start.cmd                     # Windows 一鍵啟動腳本
├── optmentor/
│   ├── runner.py                 # 隔離式 Python 子程序執行器
│   └── store.py                  # 執行緒安全 SQLite 程式庫儲存模組
├── tests/                        # 單元測試與 HTTP 整合測試
└── web/                          # 純靜態前端頁面與 Pyodide Worker 資源
    ├── app.css
    ├── index.html
    ├── js/
    └── py/
```

---

## 測試

執行完整單元測試與伺服器整合測試（加上 `-B` 可避免產生 `__pycache__` 快取資料夾）：

```bash
python -B -W error::SyntaxWarning -W error::ResourceWarning -m unittest discover -s tests -v
```

---

## 支持專案

<div align="center">

[![Star History Chart](https://api.star-history.com/svg?repos=ShingWong08/OPT_Mentor&type=Date)](https://www.star-history.com/#ShingWong08/OPT_Mentor&Date)

</div>

---

## 授權條款

MIT
