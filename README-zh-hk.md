<div align="center">
  <img src="web/favicon.svg" alt="OPTMentor" width="96" />
  <h1>OPTMentor</h1>
  <p>邊寫 Python 邊即時查看變數、呼叫堆疊、物件參照與輸出。</p>
  <p><a href="README.md">English</a> · <strong>繁體中文 (香港)</strong></p>
</div>

## 快速開始

### 在本機執行

需要 **Python 3.10 或以上版本**，無需安裝任何第三方套件。

在 Windows 執行 `.\start.ps1` 再選 `serve`（或在檔案總管對 `start.ps1` 按右鍵 →「用 PowerShell 執行」），或在終端機執行：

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

- **即時預覽**：停止打字片刻，就可以逐步檢視程式；可拖動時間軸單步檢視，或點擊行號加上斷點。**Output** 顯示到這一步為止印出的內容，亦有同樣的步驟控制列。
- **Steps 檢視**：即將執行的那一行會好像老師在黑板上計數一樣，一行一行計出結果（`if arr[j] > arr[j + 1]:` → `if 64 > 25:` → `if True:`）。下面列出每個函數呼叫的變數：list 是一排有編號的格，dict 和物件是表格。卡片每計出一個值，它來自的變數或項目就會亮起；上一行改過的值會註明原本是甚麼。`for` 那一行會標出今次取到的項目；出錯時會框住出錯的部分，並說明原因和可以怎樣改。
- **互動輸入與測試**：支援 `input()` 提示輸入，並可同時執行自訂測試案例。
- **範例與程式庫**：內置基礎語法、遞迴、資料結構、OOP 與測試範例，亦可儲存、搜尋、匯入及匯出 `.py` 檔案。
- **編輯器與版面**：支援多分頁、打字時自動補全（`Ctrl+Space` 隨時叫出；按 `Tab` 在每個游標插入選中的建議並取代整個名稱，`Esc` 關閉，`Enter` 一定是換行）、快速文件（`Ctrl+Q`，與 PyCharm 相同，顯示游標所在名稱的簽名及 docstring）、跳到定義（`Ctrl+B` 或 `Ctrl`+點擊）、程式碼格式化（`Ctrl+Shift+F`）、搜尋取代，並可按 `Alt+方向鍵` 將預覽擺在右、左、下、上方，電腦、平板及手機皆可使用。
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
| `Ctrl+Q` | 查看游標所在名稱的說明文件（再按一次或按 `Esc` 關閉） |
| `Ctrl+B` 或 `Ctrl`+點擊 | 跳到定義 |
| `` Ctrl+` `` / `Ctrl+Shift+Alt+S` | 切換配色主題 / 開啟 Customize 設定 |

完整快捷鍵列表可在網頁內的 **Customize › Keyboard** 查看。

## 事件記錄（追查編輯器 bug 用）

網頁會一直記錄按鍵、文字輸入、點擊、拖曳、捲動、焦點轉移、彈出視窗（自動補全連同建議內容、docstring、對話框、提示訊息）以及 JavaScript 錯誤。每一條記錄都附上游標所在的行與欄、該行的文字，以及當時開著哪些彈出視窗。如果編輯器把某個按鍵或點擊攔截了，記錄會標示 `"prevented": true`。

| 快捷鍵 | 功能 |
| --- | --- |
| `Ctrl+Alt+B` | 標記「bug 剛剛發生」，同時保存完整程式碼 |
| `Ctrl+Alt+L` | 下載這個頁面的記錄（`.jsonl`） |

執行 `server.py` 時，記錄亦會寫入 `data/eventlog/<日期>-<時間>-<id>.jsonl`，每次載入頁面一個檔案（同一區網的手機也包括在內）。Pyodide 模式只在記憶體保留最近 20,000 條，重新載入頁面前記得先下載。

## 專案結構

```text
opt-mentor/
├── server.py        # 本機 HTTP 伺服器與 API（只用標準函式庫）
├── start.ps1        # Windows 選單：serve、test、doctor
├── cleanup.ps1      # 刪除 __pycache__ 等暫存檔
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
