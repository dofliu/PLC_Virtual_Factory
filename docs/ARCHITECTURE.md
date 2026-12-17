# PLC Virtual Factory — 系統運作架構與全模式流程圖（v2.0）

> [!IMPORTANT]
> **嚴格唯讀邊界**：`PLC_Virtual_Factory` 與 `PLC_ST_Auto` 之間採 **100% 唯讀對接**（`DirectPLCAdapter`、`HttpPLCAdapter`、`hw_bridge.py` 與唯讀硬體貼圖代理 `/api/hw/s7_1200/*`），全程不修改 `PLC_ST_Auto` 內任何檔案。

---

## 1. 整體分層系統架構圖（物理、PLC 核心、硬體橋接與 AI 建廠分離）

```mermaid
flowchart TB
    subgraph READONLY["PLC_ST_Auto（嚴格唯讀外部核心引擎）"]
        VPLC["VirtualPLC 執行引擎<br/>(plc_st · 10ms 確定性掃描)"]
        CHECKER["ST 靜態檢查器<br/>(plc_st.checker · IEC / TIA 規範)"]
        RACKLIB["S7-1200 E11 硬體與類比庫<br/>(plc_st.rack / plc_st.analog)<br/>40 款 CPU · SB 信號板 · SM 模組<br/>0..27648 換算 · 上溢/斷線診斷"]
        HWIMG["S7-1200 Blender 實體貼圖 + 官方範例<br/>(examples/rack/mixer_1215c 等)"]
    end

    subgraph BACKEND["Virtual Factory 後端（FastAPI + WebSocket · Port 8866）"]
        ADAPTER["唯讀 PLCAdapter 層<br/>(Direct / HTTP 雙模式)"]
        HWBRIDGE["E11 硬體橋接器 (hw_bridge.py)<br/>解析 rack.json · ST×機架交叉檢核<br/>eng_to_raw() / raw_to_eng()"]
        WIRING["宣告式 WiringMap 映射器<br/>(NO/NC 極性反相 · 類比 AI/AQ)"]
        RUNNER["SimulationRunner 閉環引擎<br/>(20ms 物理 Tick = 2×10ms PLC Scan)"]
        REGISTRY["動態場景註冊表 (registry.py)<br/>內建 CELL-01/02/03 + custom_scenes/*"]
        CUSTOMFS["持久化套件庫 custom_scenes/&lt;id&gt;/<br/>manifest.json · rack.json · program.st<br/>wiring_map.json · physics.py · cell_3d_plugin.js"]

        subgraph AIBUILDER["模式 C · 雙軌建廠引擎 (ai_builder)"]
            LLM["Multi-Provider LLM Client<br/>Anthropic / OpenAI / Gemini<br/>(即時抓取 /models API · Streaming)"]
            GEN["四階段閉環驗證 + 自修復管線<br/>(custom_generator.py)"]
            AUDIT["多層級品質稽核引擎<br/>1. ST 反模式稽核 (共用 TON)<br/>2. 600-tick (12s) 致動器覆蓋稽核<br/>3. 實體物料流與空載空跑偵測<br/>4. Node.js 3D 外掛契約檢查"]
            SKILL["skills/threejs-industrial-cell/<br/>SKILL.md 工業 3D 視覺與避讓規範"]
        end

        API["REST API + WebSocket /ws<br/>/api/state · /api/scenes · /api/ai/*<br/>/api/plc_st_auto/* · /api/custom_cell/{id}/plugin.js"]
    end

    subgraph FRONTEND["Virtual Factory 前端（React + TypeScript + Three.js WebGL）"]
        STATE["標準化公制 3D JSON<br/>(SceneState v1.1.0 + analog_channels + custom_meta)"]
        R3D["Three3DRenderer (3D 實景)<br/>工作室打光 · Rittal 電控櫃 · 三色燈塔<br/>動態熱載入 loadCustomPlugin(url)"]
        R2D["Canvas2DRenderer<br/>(2D 工程平面 / 遙測總覽)"]
        OP["OP-01 現場電控盤 + 故障注入<br/>(動態讀取 quick_actions / faults)"]
        WB["底部 PLC 監控工作台<br/>S7-1200 CPU+SB+SM 燈號 · 紅燈 DIAG 故障<br/>工程單位/mA/RAW 即時顯示 · 變數表 · Live ST"]
        CFG["產線配置中心 (四種工作模式)<br/>模式 A · 模式 B · 模式 C-1 匯入 · 模式 C-2 AI 建廠"]
    end

    ADAPTER -.唯讀呼叫.-> VPLC
    ADAPTER -.唯讀檢查.-> CHECKER
    HWBRIDGE -.唯讀匯入.-> RACKLIB
    API -.唯讀代理.-> HWIMG

    RUNNER <--> WIRING
    WIRING <--> ADAPTER
    RUNNER <--> HWBRIDGE
    RUNNER <--> REGISTRY
    REGISTRY <--> CUSTOMFS

    SKILL --> GEN
    LLM <--> GEN
    GEN <--> AUDIT
    GEN -->|ST 驗證| CHECKER
    GEN -->|rack.json 驗證| HWBRIDGE
    GEN -->|600-tick 閉環驗收| RUNNER
    GEN -->|原子上架| CUSTOMFS

    RUNNER -->|WebSocket 50Hz| API
    API <--> STATE
    STATE --> R3D
    STATE --> R2D
    STATE --> OP
    STATE --> WB
    CUSTOMFS -.熱載入 JS 外掛.-> R3D
    CFG <--> API
```

---

## 2. 四種執行模式完整工作流程（模式 A / B / C-1 / C-2）

```mermaid
flowchart TD
    START(["使用者開啟產線配置中心"]) --> MODE{"選擇建置模式"}

    %% Mode A
    MODE -->|"模式 A：ST 自動接線<br/>（已有 ST + 內建標準樣板）"| MA["靜態解析 VAR_INPUT / OUTPUT<br/>自動推斷接線映射 + S7-1200 機架"] --> DEPLOY["熱部署至 SimulationRunner"]

    %% Mode B
    MODE -->|"模式 B：視覺參數微調<br/>（調整內建樣板尺寸與模組）"| MB["調整輸送帶長度/速度/槽位<br/>與 Slot 2~3 SM 模組"] --> DEPLOY

    %% Mode C-1
    MODE -->|"模式 C-1：從 PLC_ST_Auto 匯入<br/>（已驗證 rack.json + .st 專案）"| C1A["一鍵載入官方範例（如 mixer_1215c）<br/>或上傳 PLC_ST_Auto 產出的 rack.json + .st"]
    C1A --> C1B["hw_bridge 解析真實機架<br/>(CPU + SB 信號板 + SM 模組 + 類比量程)<br/>執行 ST × rack.json 交叉檢核（原封不動保留 ST）"]
    C1B --> S1B

    %% Mode C-2
    MODE -->|"模式 C-2：AI 自由建廠<br/>（無樣板全新產線一條龍）"| PROV["選擇供應商與即時抓取最新模型<br/>Anthropic / OpenAI / Gemini"]
    PROV --> S1A["階段 1A：生成 IEC 61131-3 ST<br/>（若使用者貼入 ST 則保留原文）"]
    S1A --> V1A{"PLC_ST_Auto 靜態檢查 0 錯誤<br/>+ 無共用 TON 反模式？"}
    V1A -->|"失敗（最多重試 2 次）"| R1A["回傳行號與反模式診斷給 LLM 自修"] --> S1A
    V1A -->|"通過"| S1B

    %% Shared Stage 1B -> 4
    S1B["階段 1B：依精確 ST I/O 清單與機架<br/>生成 manifest.json + wiring_map.json"]
    S1B --> V1B{"接線 100% 綁定且<br/>機架/類比位址合法？"}
    V1B -->|"缺漏/錯位（最多重試 2 次）"| R1B["回傳未綁定點位給 LLM 自修"] --> S1B
    V1B -->|"通過"| S2["階段 2：生成 physics.py<br/>（繼承 DynamicCustomScene 基類<br/>若含 rack.json 自動支援 eng_to_raw / raw_to_eng）"]

    S2 --> V2{"600-tick (12s) 真實閉環驗證<br/>1. 待機 5 ticks 零誤報<br/>2. 0 例外 / 0 誤報 / 狀態流轉<br/>3. 核心致動器動作覆蓋稽核<br/>4. 實體物料流與空載空跑偵測"}
    V2 -->|"任一稽核未通過（最多重試 2 次）"| R2["回傳精確診斷（ticks 統計 / 空載原因）<br/>交由 LLM 自動修復"] --> S2
    V2 -->|"通過並擷取真實 world.custom 樣本"| S3["階段 3：注入 SKILL.md 工業 3D 規範<br/>生成 cell_3d_plugin.js（240~360 行）"]

    S3 --> V3{"Node.js 語法驗證 +<br/>無外部依賴 + buildCustomCell 契約？"}
    V3 -->|"失敗（最多重試 2 次）"| R3["回傳 Node.js 錯誤行號自修"] --> S3
    V3 -->|"通過"| S4["階段 4：原子發布至 custom_scenes/&lt;id&gt;/<br/>自動出現於場景下拉選單（免重啟）"]
    S4 --> LIVE(["瀏覽器熱載入 3D 外掛與 S7-1200 實體機架<br/>立即進行 60 FPS 閉環模擬與故障測試"])
```

---

## 3. 運行期即時閉環與類比診斷時序圖（20ms 物理 ↔ 10ms PLC ↔ 60 FPS 3D）

```mermaid
sequenceDiagram
    participant UI as 3D 畫面 / OP-01 / 底部 S7-1200 監控台
    participant WS as FastAPI WebSocket (/ws)
    participant RUN as SimulationRunner (20ms Tick)
    participant PHY as DynamicCustomScene (physics.py)
    participant HWB as hw_bridge (S7-1200 類比引擎)
    participant PLC as PLC_ST_Auto VirtualPLC (10ms Scan)
    participant P3D as Three3DRenderer + cell_3d_plugin.js

    UI->>WS: 點擊 START / 注入故障（含上溢/斷線）/ 點擊 3D 設備
    WS->>RUN: operator_action / set_fault
    loop 每 20ms 閉環週期 (50 Hz)
        RUN->>PHY: read_plant_signals()（按鈕 + 感測器 + 工程物理量）
        PHY->>HWB: eng_to_raw(%IWxx, eng / overflow / underflow)
        HWB-->>PHY: S7-1200 原始整數 (0..27648 / 32767 / -32768)
        PHY-->>RUN: 經 WiringMap (NO/NC 反相) 轉成 PLC Input
        RUN->>PLC: write_inputs() + step(2 cycles × 10ms)
        PLC-->>RUN: snapshot()（Inputs / Outputs / Internals / Timers）
        RUN->>PHY: apply_actuators() + step(0.02s)
        PHY->>HWB: raw_to_eng(%QWxx) 換算轉速/閥位
        PHY-->>RUN: build_world_state()（含 world.custom + analog_channels 診斷）
        RUN-->>WS: 廣播標準 SceneState JSON
    end
    WS-->>UI: 即時更新 CPU+SB+SM 燈號、紅燈 DIAG 故障與工程單位/mA 數值
    WS-->>P3D: syncStateToScene() + 60 FPS plugin.update(state, dt, elapsed)
    Note over UI,P3D: 點擊底部 I/O 端子或 3D 設備皆透過 device_bindings 雙向聚焦高亮
```

---

## 4. 四種模式適用情境對照表

| 模式 | 輸入來源 | ST 來源 | S7-1200 機架與類比精度 | 適用情境 |
| :--- | :--- | :--- | :--- | :--- |
| **模式 A（自動接線）** | 使用者貼入 ST | 既有 ST | 依標準樣板自動配接 | 快速驗證既有輸送帶 / 槽體 / 龍門 ST |
| **模式 B（參數微調）** | 視覺表單參數 | 內建標準 ST | 可自由調整長度、速度與 Slot 2~3 SM 模組 | 微調既有標準產線規格與硬體配置 |
| **模式 C-1（`PLC_ST_Auto` 匯入）** | `rack.json` + `.st`（或官方範例） | **`PLC_ST_Auto` 已驗證原碼** | **最高（完整 40 款 CPU + SB + SM + `0..27648` 上溢/斷線診斷）** | **正式工程交付前之 3D 物理閉環壓力測試** |
| **模式 C-2（AI 自由建廠）** | 一段自然語言需求 | LLM 生成 + `PLC_ST_Auto` 靜態/閉環驗證 | 標準 CPU 1214C + SM 模組（最多 3 槽） | **無樣板全新產線快速原型驗證、教學展示與多模型評測** |
