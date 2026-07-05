# 🔮 MagiCode ｜ 魔碼法師 V0.9.4 — 代碼實作交接文檔（含已完成進度）

本檔取代先前的「純邏輯規約版」交接文檔。差異在於：本檔基於**已經存在的真實代碼庫**（`/Users/ttbbu/magicode-coder`，React + Zustand + CodeMirror + Canvas），記錄了目前為止的實際完成度、關鍵架構決策、以及尚未完成的工作項。全新對話開啟後，請先讀完本檔再開始工作，避免重新發明已經定案的設計。

---

## 0. 專案技術棧與檔案結構

技術棧：React 19 + TypeScript + Zustand（狀態管理）+ CodeMirror 6（魔法書編輯器）+ 原生 Canvas 2D（渲染引擎）+ Tailwind CSS 4。

```
src/
├── App.tsx                    # HERO 首頁 → 淡出轉場 → SandboxScreen 組合
├── components/
│   ├── GameCanvas.tsx          # 全螢幕 Canvas 渲染引擎 + 相機緩動 + 動畫橋接
│   ├── FloatingEditor.tsx      # 可拖拽/縮放/半透明穿透的魔法書（CodeMirror）
│   ├── TaskBar.tsx             # 正上方雙重提示條（困難提示 + 代碼引導）
│   └── ControlBar.tsx          # 底部【吟唱】/【取消吟唱】/【重置】/【返回首頁】
├── game/
│   ├── sandbox.ts              # 地圖生成器（V0.9.4 已改為無限列惰性生成）
│   └── interpreter.ts          # 咒語靜態校驗器（目前僅支援兩條扁平指令）
├── store/
│   └── useGameStore.ts         # 核心狀態機 + 非同步運行時內核
├── types/game.ts                # 全域型別定義
└── hooks/useDragAndResize.ts   # 魔法書拖拽/縮放邏輯
```

---

## 1. 已經完成、且已驗證可用的部分（不要重做）

### 1.1 大環境骨架（100% 完成）
- 全螢幕 Canvas 沙盒、HERO 首頁淡出轉場、魔法書升起動畫 — `App.tsx`
- 相機二維插值緩動居中追隨（`CAM_LERP = 0.12`）— `GameCanvas.tsx`
- 任務提示條物理置頂於正上方 — `TaskBar.tsx`
- 魔法書可拖拽、可縮放、運行時半透明（opacity 0.4）+ 指針穿透（pointer-events:none）— `FloatingEditor.tsx` + `useDragAndResize.ts`

### 1.2 非同步運行時內核（100% 完成）
`useGameStore.ts` 裡的 `runAsync()`：
- 隱式 `while(!cancelled)` 外層無限循環，代碼跑完自動回繞第一行
- 每行指令 `await` 化：`moveOneCell()` / `collectHere()`，通過 `waitForArrival()`（位移 Promise）+ `cancellableHold()`（強制 1000ms 停頓 Promise）兩段式 resolve
- 取消吟唱：`cancelChant()` 清空 `activeTimeout`、flush 掛起的 resolver、`gameState` 打回 `EDITING`，法師物理精確停靠當前格心（無回彈滑行）
- 二階段錯誤管線：`interpreter.ts::preflightCheck()` 做吟唱前靜態正則掃描（Stage 1）；`runAsync()` 的 `try/catch` 做運行時捕獲（Stage 2）；`FloatingEditor.tsx` 用 CodeMirror `StateEffect` 把出錯行渲染成紅色發光條，`setSourceCode` 在 `gameState==='ERROR'` 時編輯代碼會自動清除錯誤態

### 1.3 階段一、二玩法（100% 完成）
- `Phase = 'PHASE_1' | 'PHASE_2'`，`allowedSpellsFor()` 白名單解鎖
- `PHASE_1`：只解鎖 `mage.collect()`，採滿 1 株自動解鎖 `PHASE_2`
- `PHASE_2`：解鎖 `mage.move()`，法師向東走一格→停1秒→採集→停1秒→回繞
- `TaskBar.tsx::buildHint()` 已經按規格表寫好階段一、二的雙重文案（困難提示 + 代碼引導）

### 1.4 無限地圖 + 動態生態演算法（V0.9.4 新完成 — 本次會話的成果）
`sandbox.ts` 整個重寫，**這是本次會話最重要的架構決策，請勿更動**：

- **資料結構改為 column-major**：`map[x][y]`（外層＝x 縱列，內層＝y 列高）。舊版是 `map[y][x]`（row-major），已經全面替換，`useGameStore.ts::isBlocked/collectHere` 與 `GameCanvas.tsx` 的渲染迴圈都已同步改為 `map[x]?.[y]` 存取方式。
- **三方無形邊界**：不再用 `'WALL'` 格子表示邊界，改成純座標邊界判定（`useGameStore.ts::isBlocked`）：`x<0`（西）、`y<0 || y>=GRID_HEIGHT`（上/下）視為阻擋；東側**沒有**上限判定。`GRID_HEIGHT = 30`（`sandbox.ts` 常數）。
- **座標系決策（已與用戶確認，以此為準）**：西側封死 = 新手區必須從西牆數起的前 10 列（`NEWCOMER_COLS = 10`），法師出生點改為 **x=2, y=15**（靠近西牆、新手區內），**不再是舊版的 (15,15)「無限大圖中央」寫法**——那是舊稿殘留，已被取代。
- **生態濃度演算法**：`generateColumn(x)` — `x < NEWCOMER_COLS` 時 100% `MANA_HERB`；`x >= NEWCOMER_COLS` 時用**確定性偽隨機**（`cellRandom(x,y)`，基於 `Math.sin` 雜湊，不用 `Math.random()`）決定 80% `MANA_HERB` / 20% `EMPTY`，確保同一格重複讀取/重新生成時結果一致。
- **向右惰性追加**：`ensureColumnsUpTo(map, mageX)` — 當法師距離已載入地圖右緣不足 `LOOKAHEAD=10` 格時，往右一次補 `GEN_BATCH=10` 列；在 `useGameStore.ts::moveOneCell()` 裡，每次移動前呼叫。
- **GameCanvas 渲染**：可視範圍剔除的右邊界改用 `map.length`（動態）而非固定常數；世界邊界提示線從封閉方框改成只畫西/上/下三條開放式線條，向東不封頂。
- **驗證方式**：已用獨立 Node 腳本驗證（新手區全草藥、荒野區草藥比例≈0.8、三面邊界正確阻擋、東側不阻擋、惰性擴充邏輯正確、同格重生成結果一致），另外 `npx tsc -b` 與 `npx eslint` 均無錯誤。

**本次會話刻意沒做的事**（不要誤以為是遺漏）：每 5-10 格隨機刷新障礙物（STONE/WEED）、階段二→三強制生成第一塊石頭的觸發邏輯。這兩項依賴階段三/四才存在的概念（`unlockedObstacles` 解鎖列表、強制事件），刻意留到下一輪「解釋器擴充」一起做，避免無意義的超前設計。

---

## 2. 尚未完成、按用戶決定的優先順序排列的工作項

用戶已經明確排序：**先做完地圖（已完成，見上）→ 接下來做「解釋器擴充」→ 之後才是「梳理完整狀態機與四階段矩陣」**。

### 2.1 下一步（最優先）：`interpreter.ts` 解釋器擴充
目前 `preflightCheck()` 是純字串精確正則匹配兩條扁平指令（`^mage\.collect\(\)$` / `^mage\.move\(\)$`），完全沒有控制流解析能力。階段三、四需要新增：
- `if` / `else` / `elif` 條件判斷
- `mage.detect("front" | "left" | "right" | "under")` 感知
- `mage.turnLeft()` / `mage.turnRight()` 轉向
- `mage.cast("fire")` 火球術（階段四，燒毀雜草用）

**強制約束（原始規格文檔第6節，用戶親自定稿，不可偏離）**：只需要解析「固定縮排的順序動作塊 + 單層 if/else/elif」，**嚴禁**做成通用直譯器——不支援變數、不支援巢狀迴圈、不支援使用者自定函式、不支援複雜表達式。階段三的標準避障代碼範例（`if mage.detect("front")=="STONE": turnRight/move/turnLeft else: move/collect`）必須能被這個迷你解析器正確解析與執行，這是用戶親自走查驗證過的「跨步避讓」邏輯，架構設計時要以此為驗收基準，不要另外設計成自動尋路或狀態變量方案。

新增後，`types/game.ts` 的 `SpellName` 需要擴充 `detect / turnLeft / turnRight / cast`，`GridCell` 需要新增 `'STONE' | 'WEED'`，`Phase` 需要擴充成 4 段。

### 2.2 之後：地圖生成器補完（依賴 2.1 的 Phase 概念）
`sandbox.ts` 需要加上：
- `unlockedObstacles: GridCell[]` 參數注入 `generateColumn`（階段三解鎖 `['STONE']`，階段四解鎖 `['STONE','WEED']`）
- 每 5-10 格隨機在任意 Y 座標刷新一個已解鎖障礙物的計數器機制
- 階段二→三的**強制**首次石頭事件（累計向東移動割草滿 15 格時，在法師正前方直線上強制注入第一塊 STONE，這是一次性特殊注入，獨立於上面的隨機刷新機制）
- 階段三→四的**強制**首次雜草事件（必經之路強制生成第一株 WEED）

### 2.3 最後：狀態機與 TaskBar/ControlBar 完整四階段矩陣
- `Phase` 型別擴充為 `PHASE_1 | PHASE_2 | PHASE_3 | PHASE_4`
- `TaskBar.tsx::buildHint()` 按原始規格文檔第5節的表格，補齊階段三（撞牆懊惱 + if/else 引導 + 繞行成功判定解鎖）、階段四（踩雜草熔斷 + 火球引導 + `inventory>=50` 且代碼含 left/right 雙判斷才解鎖）的雙重文案
- `ControlBar.tsx` 的階段徽章顯示需要跟著擴充

---

## 3. 原始規格文檔的重要背景（供新 API 理解上下文，不需要重新設計）

- 專案從占卜手勢網站（V0.1）→ 小學編程啟蒙像素遊戲（V0.3）→ 全自動運行時（V0.5，仿《The Farmer Was Replaced》）→ 當前 V0.9.4（全螢幕固定沙盒 + 相機追隨 + 非同步秒停頓 + 雙重提示）演進而來。
- 核心教育理念：小學生只寫「固定縮排順序動作塊」，代碼靠隱式無限循環驅動，手動方向鍵全程鎖死，全靠代碼通關。
- 完整四階段規格表（困難提示文案、代碼引導文案、解鎖臨界點）在原始交接文檔的第 5 節，內容較長本檔不重複抄錄——**新對話如果找不到原文檔，可以直接向用戶要**，但核心邏輯要點已經摘要在本檔第 2.3 節。

---

## 4. 給全新對話框的交接提示詞（可直接複製貼上）

```text
你好，Claude。這是《MagiCode｜魔碼法師》V0.9.4 專案的代碼交接。當前對話沒有前面的上下文，但我已經連接了專案資料夾 /Users/ttbbu/magicode-coder（React+TS+Zustand+CodeMirror+Canvas 真實代碼庫），並附上了一份基於實際代碼現況整理的交接文檔 MagiCode_Handoff_V0.9.4.md。

請先讀完交接文檔與代碼庫現況（尤其是 src/game/sandbox.ts、src/store/useGameStore.ts、src/game/interpreter.ts、src/types/game.ts），再開始工作。

目前已完成且不需要重做：大環境骨架、非同步運行時內核、二階段錯誤管線、階段一/二玩法、無限地圖惰性生成+動態生態演算法（column-major 資料結構、三方無形邊界、新手區/荒野區密度、法師出生點 x=2/y=15 的座標決策都已經定案）。

接下來請專注在交接文檔第2.1節：擴充 interpreter.ts 支援 if/else/elif + detect()/turnLeft()/turnRight()/cast("fire")，但嚴格卡在「固定縮排順序動作塊+單層條件判斷」的複雜度，不要做成通用直譯器（不支援變數、巢狀迴圈、自定函式）。驗收基準是原始規格文檔第6節用戶定稿的「跨步避讓」範例代碼必須能被正確解析執行。

請先向我回報你的解析器架構設計思路（token 化方式、如何表示 if/else 塊、如何跟現有的逐行 ParsedLine 結構整合），等我確認後再動手改代碼。
```
