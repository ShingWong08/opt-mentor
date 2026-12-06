<div align="center">
  <img src="web/favicon.svg" alt="OPTMentor" width="96" />
  <h1>OPTMentor</h1>
  <p>邊寫 Python 邊即時查看變數、呼叫堆疊、物件參照與輸出。</p>
  <p><a href="README.md">English</a> · <strong>繁體中文 (香港)</strong></p>
</div>

## 快速開始

### 在本機執行

需要 **Python 3.10 或以上版本**，無需安裝任何第三方套件。

在 Windows 直接雙擊 `start.cmd`，或在終端機執行：

```bash
python server.py --open
```

啟動後會打開 `http://localhost:8080/`，並在終端機顯示區網網址（`http://<LAN-IP>:8080/`），方便同一個 Wi-Fi 內的手機或平板直接連線。可用參數：`--port <連接埠>`、`--host <位址>`。

### 直接在瀏覽器執行（GitHub Pages）

不需要伺服器，也不用安裝 Python。在 GitHub 倉庫進入 **Settings › Pages**，將來源設為 **Deploy from a branch**（`main` 及 `/ (root)`）並儲存即可。根目錄的 `index.html` 會自動跳轉至 `./web/`，並在瀏覽器透過 Pyodide WebAssembly 執行 Python。

### 本機模式與瀏覽器模式比較

| | 本機（`server.py`） | 瀏覽器（GitHub Pages） |
| --- | --- | --- |
| Python 執行環境 | 本機 Python（獨立子程序） | 瀏覽器 Worker 內的 Pyodide WebAssembly |
| 程式碼儲存位置 | SQLite（`data/snippets.sqlite3`），區網裝置共用 | 各裝置瀏覽器的 `localStorage` |
| 首次啟動 | 即時執行 | 首次需下載 Pyodide，之後直接在本機瀏覽器執行 |

使用本機模式時，也可以點右上角的執行環境標籤，隨時切換本機 Python 或瀏覽器 Pyodide。

## 主要功能

- **即時記憶體預覽**：停止打字片刻，畫面就會逐步顯示呼叫框架、變數、Heap 物件參照箭頭與輸出結果；可拖動時間軸單步檢視，或點擊行號加上斷點。
- **互動輸入與測試**：支援 `input()` 提示輸入，並可同時執行自訂測試案例。
- **範例與程式庫**：內置基礎語法、遞迴、資料結構、OOP 與測試範例，亦可儲存、搜尋、匯入及匯出 `.py` 檔案。
- **編輯器與版面**：支援多分頁、自動補全（`Ctrl+Space`）、程式碼格式化（`Ctrl+Shift+F`）、搜尋取代，並可按 `Alt+方向鍵` 將預覽擺在右、左、下、上方，電腦、平板及手機皆可使用。
- **主題與字型**：提供深淺色模式、16 款內置配色、自訂 JSON 主題及自訂字型，可在 **Customize**（`Ctrl+Shift+Alt+S`）調整。

## 常用快捷鍵

| 快捷鍵 | 功能 |
| --- | --- |
| `Ctrl+R` 或 `Ctrl+Enter` | 重新整理預覽 |
| `Ctrl+E` | 停止執行 |
| `Alt+,` / `Alt+.` | 上一步 / 下一步 |
| `Alt+方向鍵` | 移動預覽位置（右、左、下、上） |
| `Ctrl+S` | 儲存至程式庫 |
| `Ctrl+Shift+F` | 格式化程式碼 |
| `` Ctrl+` `` / `Ctrl+Shift+Alt+S` | 切換配色主題 / 開啟 Customize 設定 |

完整快捷鍵列表可在網頁內的 **Customize › Keyboard** 查看。

## 專案結構

```text
opt-mentor/
├── server.py        # 本機 HTTP 伺服器與 API（只用標準函式庫）
├── start.cmd        # Windows 一鍵啟動腳本
├── index.html       # GitHub Pages 跳轉頁（導向 ./web/）
├── optmentor/
│   ├── runner.py    # 在獨立子程序執行 Python 程式碼
│   └── store.py     # 用 SQLite 儲存程式碼
├── web/             # 靜態前端、Pyodide Worker 與 Python 追蹤器
└── tests/           # 單元測試與伺服器測試
```

## 測試

```bash
python -B -W error::SyntaxWarning -W error::ResourceWarning -m unittest discover -s tests -v
```

## 授權條款

MIT
