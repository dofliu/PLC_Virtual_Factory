# PLC Virtual Factory — 下一階段開發路線圖（Roadmap）

## P0 · 核心優先項目

### 1. 模式 C+ · 增量修訂與疊代引擎（Refine Existing Scene） ✅ 已完成
- **目標**：開啟任一既有自訂產線專案後，使用者可直接透過自然語言提出局部或結構性修改（例如「加一站視覺檢測」、「增加感測器點位與 SM 模組」、「改運作邏輯」、「調整 3D 配色與護欄」），在原架構與原程式碼上進行**增量修訂**，無須重頭生成。
- **核心設計**：
  - `Impact Analyzer` 依修改指令自動判定受影響層級（僅 3D / 僅物理 / 僅 ST / 全四件套）。
  - 將既有 5 檔（`program.st`, `rack.json`, `wiring_map.json`, `physics.py`, `cell_3d_plugin.js`）作為基準上下文進行增量 Patch，並重跑對應層級之閉環、致動器與實體物料流稽核。
  - 內建版本快照（`v1 → v2`）、差異檢視（Diff）與一鍵還原（Rollback）。

### 2. 即時亮燈階梯圖監控視圖（Live Ladder View & LD↔ST） ✅ 已完成
- **目標**：於底部 PLC 監控工作台與 `Live ST` 並排提供**即時動畫階梯圖**（通電接點與導線即時亮綠燈），讓現場電控與維護人員一眼看懂安全回路與聯鎖狀態。
- **分階段實作**：
  - **Phase 1（Live Ladder Monitor）**：從 `PLC_ST_Auto` AST 確定性抽取布林聯鎖、比較指令與 `TON/TOF/CTU` 網路，以 SVG 渲染標準階梯圖 Rungs 並與 50 Hz 即時點位同步亮燈；複雜 `CASE` 狀態機以 SFC/FB 區塊呈現。✅
  - **Phase 2（LD ↔ ST 雙向工作流）**：提供視覺化階梯圖編輯器（`LadderBuilderTab.tsx` + `ld_to_st.py`），確定性編譯為 IEC 61131-3 ST 交由 `VirtualPLC` 執行。✅

---

## P1 · 產品化與跨領域擴充

### 3. 大型廠區與能源流程模式（Plant Scale Mode） ✅ 基礎宿主支援
- 於 `skills/threejs-industrial-cell/SKILL.md` 新增「廠區縮尺 / 漫遊模式」（`scale_mode: "plant"`），`Three3DRenderer` 依 `manifest.json` 動態擴張地面、陰影範圍、霧距與鏡頭預設，支援多機組連續製程與類比 PID 趨勢圖。

### 4. 雙系統產品化整合（Unified Studio Shell） ✅ 已完成
- 保留 `PLC_ST_Auto` 與 `PLC_Virtual_Factory` 底層雙模組解耦架構，於最上層建立統一桌面/Web 產品殼層，提供「設計視角（Design Studio）」與「3D 虛擬試車視角（Virtual Commissioning）」一鍵無縫切換。

### 5. Live HIL 硬體在環整合 ✅ 已完成
- **Modbus TCP Live HIL（Control / Monitor + HR 2000 狀態鏡像 + RTT / 工程單位波形）**：✅ 已完成。
- **OPC UA Live HIL 連線驅動 3D（`asyncua` Control / Monitor + `ns=3;s="<scene>"."<tag>"` + 狀態鏡像 + 內建測試閘道）**：✅ 已完成。
