# PLC Studio — 規格設計 × 3D 虛擬試車一體化平台（v3.0）

整合 **`PLC_ST_Auto`**（最新同步至 commit `5b055bd` · `vendor/plc_st_auto/`，含 E11 硬體型錄/類比引擎與 E13 控制規格模型）與 **`PLC_Virtual_Factory`**（Three.js 3D 數位孿生 × 四階段閉環 AI 建廠）之單一產品儲存庫。全程對上游 `PLC_ST_Auto` 維持 **100% 唯讀**。

## 核心整合架構（Single Product, Clean Decoupled Core）

1. **獨立自包含核心（`vendor/plc_st_auto/`）**：
   - 內建 `plc_st` 完整套件（`VirtualPLC`、`checker`、`safety_lint`、`spec`、`rack`、`analog`、`export`、`hw/s7_1200` 40 款 Blender 貼圖與範例）。
   - 日後 `PLC_ST_Auto` 有新功能時，只需執行單一唯讀同步指令即可升級：
     ```powershell
     python scripts/sync_plc_st_auto.py
     ```
2. **「規格與設計」工作區（E13 + E14 + E15 + E16）**：
   - **AI 規格訪談草稿**（`/api/spec/draft`）：由客戶自然語言需求拆解單元、I/O 與極性、互鎖、安全責任與待確認問題（未指定數值一律強制標 `source: "tbd"`，杜絕瞎編），並確定性推薦 S7-1200 機架。
   - **控制規格編輯與簽核鎖定**（Hash Lock）：完整度百分比、Q&A 回答與增量修訂（`/api/spec/refine`）、簽核雜湊（任何修改自動標示 `stale`）。
   - **確定性驗證與 E14 派生資產**：ST ↔ 規格一致性/接點極性/hardwired 檢查、極性點位表 CSV、情境骨架與逐週期不變式 JSON、安全責任檢核卡、Authoritative Prompt 區塊。
   - **一鍵多格式工業匯出**（`/api/export/bundle`）：支援 **Siemens SCL / PLCopen XML / Rockwell L5X / Mitsubishi GX / Omron Sysmac / IEC ST**（SCL/ST 自動附加安全責任註解）。
   - **帶規格進入 3D 虛擬試車**：直接將控制規格、ST 與推薦機架交給四階段 AI 建廠管線，自動寫入 `spec.json` 並於階段 1A 強制通過極性與常數驗證。
3. **「3D 虛擬試車」工作區**：

1. **物理引擎與渲染完全分離**：後端以 50 Hz（20ms 物理 tick = 2 × 10ms `VirtualPLC` scan）輸出標準公制 3D JSON（`SceneState`），前端無縫支援 **Three.js WebGL 3D 實景** 與 **2D 工程視圖** 即時切換。
2. **真實 S7-1200 多模組電控櫃（唯讀整合 `PLC_ST_Auto` E11）**：
   - 支援 40 款 S7-1200 CPU（含 `CPU 1214C` / `CPU 1215C`）、Signal Board（`SB 1231 AI1`）與 SM 擴充模組。
   - 支援 `0..27648` 原始類比整數 ↔ `mA/V` ↔ 工程單位即時換算，以及上溢 (`32767`) / 斷線 (`-32768`) 紅燈 `DIAG` 診斷。
   - **3D 機台 ↔ 底部 PLC 端子雙向點選高亮**，並內建 Live ST 編輯器與熱重載。
3. **四種工作模式並存（產線配置中心）**：
   - **模式 A（ST 自動接線）**：貼入既有 ST，自動解析 I/O 映射並套用標準樣板。
   - **模式 B（視覺參數微調）**：即時調整內建產線尺寸、速度、槽位與 Slot 2~3 硬體模組。
   - **模式 C-1（`PLC_ST_Auto` 專案匯入）**：一鍵載入官方範例（如 `mixer_1215c`）或匯入 `PLC_ST_Auto` 已驗證的 `rack.json` + `.st`，原封不動保留 ST 與真實機架。
   - **模式 C-2（AI 自由建廠）**：支援 Anthropic / OpenAI / Gemini 即時抓取最新模型，透過四階段自修復管線（ST 檢查 + 反模式稽核 → 接線 100% 綁定 → 600-tick 閉環/致動器/實體物料流稽核 → Three.js Skill 熱載入外掛）自動建置無樣板全新產線。

## 內建與已驗證自訂產線清單

- **內建標準產線**：`conveyor_sorting`（輸送帶分揀線）、`tank_level_control`（工業儲槽液位控制）、`gantry_pick_place`（3D 龍門取放工作站）。
- **已驗證自訂產線 (`custom_scenes/`)**：
  - `asrs_stacker_crane_2x3`：2×3 立體自動倉儲堆垛機（`gpt-6.3-astra`，17 狀態 / 28 警報碼，雙軸伺服 + 貨叉負載閉環）
  - `heated_mixer_tank_1215c`：從 `PLC_ST_Auto` 官方 `mixer_1215c` 匯入之加熱攪拌槽（`CPU 1215C + SB 1231 + SM 1223`）
  - `dual_station_hydraulic_hot_press`、`hydraulic_hot_forming_press`、`hot_press_forming_workstation`：多模型對比液壓熱壓成形站
  - `rotary_index_drill_station`：四工位旋轉分度盤鑽孔站

## 快速啟動

### 1. 一鍵啟動（後端託管已建置前端）

```powershell
cd d:\Project_CodingSimulation\researchTopic\PLC_Virtual_Factory
python run_factory.py --port 8866
```

開啟瀏覽器前往：`http://127.0.0.1:8866`

### 2. 搭配 `PLC_ST_Auto` Web UI 使用

```powershell
# 終端 1：啟動 PLC_ST_Auto（Port 8765）
cd d:\Project_CodingSimulation\researchTopic\PLC_ST_Auto
python -m plc_st serve

# 終端 2：啟動 Virtual Factory（Port 8866，可選 Direct 或 HTTP 模式）
cd d:\Project_CodingSimulation\researchTopic\PLC_Virtual_Factory
python run_factory.py --port 8866
```

### 3. 執行自動化測試

```powershell
pytest -v
```
