# PLC Virtual Factory（虛擬工廠 3D 數位孿生模擬平台 v2.0）

完全獨立的虛擬工廠數位孿生與驗證平台，透過**嚴格唯讀的 `PLCAdapter` 與 `hw_bridge.py`** 對接同層的 `PLC_ST_Auto`（`VirtualPLC`、`plc_st.checker`、S7-1200 E11 硬體與類比引擎），**絕不修改 `PLC_ST_Auto` 內任何檔案**。

## 核心架構特色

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
