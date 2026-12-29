# PLC Studio（v3.5 整合版）— 系統功能架構圖與全流程總覽

> [!IMPORTANT]
> **單一產品儲存庫 + 嚴格上游唯讀**：`PLC_Virtual_Factory` 已完整收錄 `PLC_ST_Auto` 最新核心（commit `99f35a1` → `vendor/plc_st_auto/`，共 305 檔 / 2.45 MB），全程不修改上游 `PLC_ST_Auto` 內任何檔案。日後上游更新時只需執行 `python scripts/sync_plc_st_auto.py` 即可無痛同步。

---

## 1. 整體系統功能架構圖（v3.2 · 規格設計 × 3D 虛擬試車一體化）

```mermaid
flowchart TB
    subgraph UI["統一前端工作台（React + TypeScript + Three.js WebGL）"]
        direction TB
        HDR["頂部統一導覽列 (TopToolbar)<br/>規格與設計  |  3D 虛擬試車  |  場景切換 / 播放控制 / 2D·3D"]

        subgraph SPECUI["工作區 1：規格與設計中心 (SpecStudioView)"]
            T_SPEC["E13/E15 控制規格與 AI 訪談<br/>I/O 極性(NO/NC) · 設定值來源(user/doc/tbd)<br/>順序與硬互鎖 · 安全責任 · Q&A 重整 · Hash 簽核"]
            T_E14["E14 派生資產與六格式匯出<br/>極性點位 CSV · 安全檢核卡 · 情境骨架<br/>SCL / PLCopen / L5X / GX / Sysmac / ST"]
            T_SCEN["E4/E6/E7 情境與覆蓋率<br/>步驟 PASS/FAIL · CASE 覆蓋率 %<br/>4h 快轉模擬 · 設備回授統計"]
            T_RAG["E9 SOP 文件 RAG 中心<br/>廠內範例 SOP · 自訂文件<br/>TF-IDF 檢索 · 一鍵附入需求"]
            T_POU["E8b 多 POU 工作區<br/>TYPE / FB / PROGRAM 逐一驗證<br/>一鍵合併 (tank / lift4)"]
        end

        subgraph COMMUI["工作區 2：3D 虛擬試車 (Virtual Commissioning)"]
            VP["Three3DRenderer (3D 實景 / 過場遮罩)<br/>Canvas2DRenderer (2D 工程圖)<br/>熱載入 custom_scenes/*/cell_3d_plugin.js"]
            OP["OP-01 現場電控盤 + 故障注入<br/>(START/STOP/RESET/E-STOP + 動態快捷鍵)"]
            CFG["產線配置中心 (Mode A/B/C/C+)<br/>A 自動接線 · B 參數/SM 模組<br/>C-1 匯入 PLC_ST_Auto · C-2 AI 建廠 · C+ 增量修訂"]
            WB["底部監控工作台 (BottomWorkbench)<br/>1. S7-1200 CPU+SB+SM 燈號與紅燈 DIAG<br/>2. 變數/計時器監控表 · 3. Live ST<br/>4. 階梯圖即時監控 (50Hz 亮綠燈 · 點擊定位 3D)"]
        end
    end

    subgraph API["FastAPI + WebSocket 後端（Port 8866）"]
        direction TB
        subgraph SPECBE["設計與規格引擎 (spec_studio)"]
            SSVC["spec_service.py<br/>E13 完整度/極性/簽核 + E14 派生資產<br/>S7-1200 機架推薦 + 六格式匯出"]
            SGEN["spec_generator.py<br/>AI 規格草稿(TBD 防幻覺)<br/>Q&A 重整 · 依規格產生 ST + 自修"]
            ASVC["advanced_services.py<br/>E9 RAGService · E4-E7 Scenario<br/>E8b Multi-POU verify & merge"]
        end

        subgraph SIMBE["閉環模擬與建廠引擎"]
            RUNNER["SimulationRunner (50 Hz)<br/>20ms 物理 Tick = 2×10ms PLC Scan"]
            WIRING["WiringMap 宣告式映射<br/>(NO/NC 極性反相 · AI/AQ)"]
            LD["ladder/st_to_ladder.py<br/>AST 確定性 ST → 階梯圖 Rungs"]
            HWB["plc_adapter/hw_bridge.py<br/>40 款 S7-1200 · 0..27648 換算<br/>上溢(32767)/斷線(-32768) 診斷"]
            AIB["ai_builder (Multi-Provider LLM)<br/>custom_generator.py (四階段閉環+物料流稽核)<br/>scene_refiner.py (Mode C+ 影響分析+快照還原)"]
        end

        FS["持久化產線套件庫 custom_scenes/&lt;id&gt;/<br/>spec.json · rack.json · program.st · manifest.json<br/>wiring_map.json · physics.py · cell_3d_plugin.js<br/>.versions/vN_時間戳/"]
    end

    subgraph CORE["自包含唯讀核心 (vendor/plc_st_auto · 99f35a1)"]
        VPLC["VirtualPLC (10ms 引擎) · parser · checker · reach (QA1)<br/>safety_lint · spec/spec_edit/spec_answers (E13-E17)<br/>dialect · rack/analog (E11) · rag (E9) · scenario/coverage<br/>workspace (E8b) · export (6 格式) · 40 款 Blender 貼圖"]
    end

    %% Connections
    HDR --> SPECUI
    HDR --> COMMUI

    T_SPEC <--> SSVC
    T_SPEC <--> SGEN
    T_E14 <--> SSVC
    T_SCEN <--> ASVC
    T_RAG <--> ASVC
    T_POU <--> ASVC

    VP <--> RUNNER
    OP <--> RUNNER
    CFG <--> AIB
    WB <--> RUNNER
    WB <--> LD

    SGEN -.帶規格與機架進入 3D.-> AIB
    AIB <--> RUNNER
    AIB <--> FS
    FS -.熱載入 3D 外掛.-> VP

    RUNNER <--> WIRING
    RUNNER <--> HWB
    SSVC -.呼叫.-> CORE
    ASVC -.呼叫.-> CORE
    LD -.呼叫 parser.-> CORE
    HWB -.呼叫 rack/analog.-> CORE
    WIRING -.呼叫 VirtualPLC.-> CORE
```

---

## 2. 端到端工程生命週期流程圖（從客戶需求到 3D 試車與真機交付）

```mermaid
flowchart LR
    REQ(["1. 客戶需求 / 廠內 SOP<br/>(可搭配 E9 RAG 檢索)"]) --> DRAFT["2. AI 產生規格草稿<br/>(未定參數強制標 TBD<br/>推薦 S7-1200 機架)"]
    DRAFT --> QA["3. 業主回答 Q&A<br/>& 表格編輯極性/互鎖"]
    QA --> SIGN["4. 人工簽核鎖定<br/>(Hash Lock · 修改即 stale)"]

    SIGN --> GENST["5. 依規格產生 ST<br/>(靜態 + 安全 + 極性三重檢查)"]
    SIGN --> DERIVE["E14 確定性派生<br/>極性 CSV / 不變式情境骨架 / 安全檢核卡"]
    DERIVE --> SCEN["6. 非 3D 情境驗證<br/>(CASE 覆蓋率 + E6 快轉)"]
    GENST --> SCEN

    GENST --> EXPORT(["7A. 六格式真機交付<br/>SCL / PLCopen / L5X / GX / Sysmac"])
    GENST --> BUILD3D["7B. 四階段 3D 建廠閉環<br/>ST 檢查 → 100% 接線 →<br/>600-tick 動作&物料流稽核 → Three.js 外掛"]
    BUILD3D --> VC["8. 3D 虛擬試車<br/>故障注入 · S7-1200 燈號<br/>即時亮燈階梯圖 · 雙向點位定位"]
    VC --> REFINE["9. 模式 C+ 增量修訂<br/>自動判斷範圍 (3D/物理/邏輯/全)<br/>自動備份 .versions/ · 一鍵還原"]
    REFINE --> VC
```

---

## 3. 全模組功能完成度總覽表

| 領域 | 功能模組 | 狀態 | 核心檔案 |
| :--- | :--- | :---: | :--- |
| **核心整合** | `PLC_ST_Auto` 自包含核心同步（`99f35a1`，305 檔 / QA1+E16+E17） | ✅ 完成 | `vendor/plc_st_auto/`, `scripts/sync_plc_st_auto.py` |
| **規格與設計** | E13/E15 控制規格、AI 訪談（TBD 防幻覺）、Hash 簽核 | ✅ 完成（已真實 LLM 驗證） | `spec_service.py`, `spec_generator.py`, `SpecStudioView.tsx` |
| **規格與設計** | E14 派生資產（點位 CSV / 安全檢核卡 / 情境骨架 / Prompt） | ✅ 完成 | `spec_service.py`, `SpecStudioView.tsx` |
| **規格與設計** | 6 格式工業匯出（SCL / PLCopen / L5X / GX / Sysmac / ST） | ✅ 完成 | `spec_service.py`（`plc_st.export`） |
| **進階設計** | E9 RAG 廠內 SOP 文件中心 | ✅ 完成（單元測試通過） | `advanced_services.py`, `RAGDocsTab.tsx` |
| **進階設計** | E4/E6/E7 情境測試、`CASE` 覆蓋率與長時程快轉 | ✅ 完成（單元測試通過） | `advanced_services.py`, `ScenarioRunnerTab.tsx` |
| **進階設計** | E8b 多 POU 工作區（`tank` / `lift4` 範例驗證與合併） | ✅ 完成（單元測試通過） | `advanced_services.py`, `MultiPOUWorkspaceTab.tsx` |
| **3D 虛擬試車** | Three.js 3D/2D 雙模式、Rittal 電控櫃、過場遮罩、雙向定位 | ✅ 完成（已瀏覽器驗證） | `Three3DRenderer.ts`, `Canvas2DRenderer.ts`, `SceneViewport.tsx` |
| **3D 虛擬試車** | S7-1200 40 款模組燈號、`0..27648` 類比與紅燈 `DIAG` | ✅ 完成（已瀏覽器驗證） | `hw_bridge.py`, `PLCRackMonitor.tsx` |
| **類比診斷與防線** | S7-1200 類比工程量（CPU/SM 自動量程連動 + 通道診斷條）與 Stage 2 `REAL` 防線 | ✅ 完成（已實測驗證） | `spec_service.py`, `custom_generator.py`, `PLCRackMonitor.tsx` |
| **3D 虛擬試車** | 模式 A / B / C-1（匯入）/ C-2（AI 建廠 + 600-tick 物料流稽核） | ✅ 完成（已跨領域實測） | `custom_generator.py`, `SceneConfiguratorModal.tsx` |
| **3D 虛擬試車** | 模式 C+ 增量修訂 + 版本快照一鍵還原 | ✅ 完成（已真實 LLM 驗證） | `scene_refiner.py`, `RefineSceneCard.tsx` |
| **3D 虛擬試車** | 即時亮燈階梯圖監控（AST 確定性轉繪 · 50 Hz 亮綠燈） | ✅ 完成（已瀏覽器驗證） | `st_to_ladder.py`, `LiveLadderView.tsx` |
| **3D 虛擬試車** | 互動式數位波形圖與類比趨勢圖（釘選/篩選/凍結/匯出 CSV） | ✅ 完成（已瀏覽器驗證） | `WaveformMonitor.tsx`, `ScenarioRunnerTab.tsx` |
| **工程閉環** | TIA 修改版反向匯入驗收 & OPC UA/Modbus HIL 點位表 | ✅ 完成（已單元測試驗證） | `import_back.py`, `hil_bridge.py`, `ImportBackTab.tsx` |
| **階梯圖雙向** | 視覺化編輯階梯圖 → 確定性轉回 ST（LD → ST） | ✅ 完成（已瀏覽器驗證） | `ld_to_st.py`, `LadderBuilderTab.tsx` |
| **Live HIL** | Modbus TCP Live HIL 雙向驅動 + HR 2000 狀態鏡像 + RTT/工程單位波形 | ✅ 完成（已實測驗證） | `modbus_tcp.py`, `modbus_hil_adapter.py`, `WaveformMonitor.tsx` |
| **Live HIL** | OPC UA Live HIL 雙向驅動 + `ns=3` NodeID 狀態鏡像 + 內建測試閘道 | ✅ 完成（已實測驗證） | `opcua_hil_adapter.py`, `AdapterModal.tsx` |
| **長週期協調** | 規格 → 3D 時間縮放協調器（`0.1x..20x` 可逆加速） | ✅ 完成（已實測驗證） | `spec_service.py`, `custom_generator.py`, `sim_runner.py` |
| **廠區模式** | 大型廠區漫遊模式（Plant Scale Mode） | ✅ 完成（基礎宿主支援） | `Three3DRenderer.ts`, `skills/threejs-industrial-cell/SKILL.md` |
