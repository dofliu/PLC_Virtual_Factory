(* =====================================================================
   CarWashGantry : 龍門往復式全自動清洗烘乾工作站 (單機自動模式)
   ---------------------------------------------------------------------
   ASSUMPTIONS / 規格衝突與待確認事項 (投入實機前必須逐項確認)

   [規格衝突]
   C1. 依 CONTROL SPECIFICATION, 每次洗車都需啟動按鈕上升緣,
       因此不實作「按一次後自動重複循環」。
   C2. 3 次換向停頓共 4.5 s, 另加四趟行程。若單趟 1.2 s,
       到放行約 9.3 s, 含綠燈約 10.8 s, 無法在 6 s 內完成循環。
       本程式保留規格常數, 未縮短。12 s 測試須涵蓋此時間。
   C3. 水壓互鎖要求每週期成立, 本程式暫按「感測器在水泵入口
       (供水側)」實作。若實際在出口, 水泵將無法啟動,
       必須先修改互鎖與建壓旁路。
   C4. I/O 表指定 REAL 於 %IW112 / %IW114, 但 REAL 為 32 bit,
       %IW 為 16 bit, 兩者不相容。本程式保留名稱、REAL 型別與
       輸入方向, 不綁定 AT 位址, 由虛擬試車直接給工程值。
       實機前必須另加類比轉換層: 讀取 %IW112 / %IW114 的 INT
       原始值, 換算為 0-10 bar / 0-100 % 後寫入這兩個輸入。
       未加轉換層時實機讀值為 0, 水泵不會啟動。
       訊號型式 (4-20 mA / 0-10 V) 與 I/O 表修訂待確認。

   [暫定實作, 待客戶確認]
   A1. 建壓: Pass 1 等供水壓力合格才啟動水泵與龍門,
       超過 PRESSURE_BUILDUP_TIME 判故障。
   A2. 運轉中低水壓: 立即停泵, 同時暫停龍門/噴淋/刷子;
       持續 LOW_PRESSURE_DELAY 判故障, 期間恢復則續行。
       水壓回差: 低於 2.5 bar 判低, 回到 2.8 bar 判合格。
   A3. 水壓訊號斷線/超量程的判定與處理: 未定義, 本程式未實作。
   A4. 洗劑低液位: 僅黃燈警示, 不禁止啟動、不停機。
       噴蠟液位未監視。
   A5. PE_VehiclePos 僅作啟動條件, 循環中變 FALSE 不處理;
       未要求前車先離開。
   A6. 復歸: 急停正常、停止鈕未按、龍門在原點時, 按 I_ResetPB
       解除故障回 IDLE, 須重新按啟動。不自動回原點、不續行。
       龍門停在中途時須由核准的維修程序移回原點 (方式待確認)。
   A7. I_StartPB 與 PB_Start 任一可啟動; I_EStopOk 與 EStop_OK
       任一為 FALSE 即停機; I_StopOk = FALSE 於循環中視為中止
       並鎖存。
   A8. 急停由認證安全繼電器硬線切斷, 本程式僅為功能性備援。
   A9. LS_Home / LS_RearEnd 暫定 TRUE = 到位; NO/NC、斷線狀態、
       安全等級未確認。
   A10. 整個四行程完成後計數加一 (非每趟計數); 中止不計;
       未做斷電保持與歸零。
   A11. PASS_TRAVEL_DESIGN_TIME = TBD (宣告為 T#0s, 不使用)。
       1.2 s 是否為設計值、1.5 s 是否適用實機、實機逾時值、
       Pass 4 緩速是否可在 1.5 s 內完成, 均待確認。
   A12. 塔燈: 綠=運轉/放行, 黃=待機或洗劑低, 紅(閃)與蜂鳴=故障。
       BLINK_TIME 僅為指示用, 非製程參數。是否需要 HMI 待確認。
   A13. 闖入偵測、碰撞/過載保護、超行程硬體極限、馬達/變頻器
       故障回授: 需求與權責未確認, 本程式未涵蓋。
   A14. 龍門驅動方式未確認, 緩速暫以數位點 Gantry_SlowCmd 給定;
       Pass 3 暫定沿用同一台高壓水泵。
   A15. 虛擬試車的極限開關、水壓、液位訊號由誰模擬, 以及 12 s
       是否含建壓與綠燈時間, 待確認。

   AlarmCode: 1=急停 2=停止鈕中止 3=建壓逾時 4=運轉低水壓
              11..14=Pass 1..4 行程逾時
   ===================================================================== *)

TYPE E_CellState : (
    IDLE    := 0,
    PASS1   := 10,
    DWELL1  := 20,
    PASS2   := 30,
    DWELL2  := 40,
    PASS3   := 50,
    DWELL3  := 60,
    PASS4   := 70,
    RELEASE := 80,
    ALARM   := 90
);
END_TYPE

PROGRAM CarWashGantry
VAR_INPUT
    I_StartPB : BOOL;                       (* 盤面啟動 NO *)
    I_StopOk  : BOOL;                       (* 盤面停止 NC, 未按=TRUE *)
    I_ResetPB : BOOL;                       (* 盤面復歸 NO *)
    I_EStopOk : BOOL;                       (* 盤面急停 NC, 正常=TRUE *)

    PB_Start         AT %I0.0 : BOOL;       (* 啟動按鈕 NO *)
    EStop_OK         AT %I0.1 : BOOL;       (* 急停回授 NC, TRUE=未動作 *)
    PE_VehiclePos    AT %I0.2 : BOOL;       (* 車輛定位光電 NO *)
    LS_Home          AT %I0.3 : BOOL;       (* 原點極限 *)
    LS_RearEnd       AT %I0.4 : BOOL;       (* 後端極限 *)
    PT_WaterPressure : REAL;                (* 水壓 0-10 bar, 來源 IW112, 見 C4 *)
    LT_Detergent     : REAL;                (* 洗劑液位 0-100 %, 來源 IW114, 見 C4 *)
END_VAR

VAR_OUTPUT
    Gantry_Fwd        AT %Q0.0 : BOOL;
    Gantry_Rev        AT %Q0.1 : BOOL;
    Gantry_SlowCmd    AT %Q0.2 : BOOL;
    Pump_HighPressure AT %Q0.3 : BOOL;
    Valve_Foam        AT %Q0.4 : BOOL;
    Valve_Rinse       AT %Q0.5 : BOOL;
    Valve_Wax         AT %Q0.6 : BOOL;
    Brush_Left        AT %Q0.7 : BOOL;
    Brush_Right       AT %Q1.0 : BOOL;
    Brush_Top         AT %Q1.1 : BOOL;
    Fan_Dryer         AT %Q8.0 : BOOL;
    Lamp_Green        AT %Q8.1 : BOOL;

    Q_TowerGreen  : BOOL;
    Q_TowerYellow : BOOL;
    Q_TowerRed    : BOOL;
    Q_Buzzer      : BOOL;
END_VAR

VAR CONSTANT
    MIN_WATER_PRESSURE      : REAL := 2.5;       (* bar *)
    WATER_PRESSURE_HYST     : REAL := 0.3;       (* bar *)
    MIN_DETERGENT_LEVEL     : REAL := 20.0;      (* % *)
    DETERGENT_LEVEL_HYST    : REAL := 5.0;       (* % *)

    PASS_TRAVEL_MAX_TIME    : TIME := T#1500ms;
    PASS_TRAVEL_DESIGN_TIME : TIME := T#0s;      (* TBD: not confirmed *)
    PRESSURE_BUILDUP_TIME   : TIME := T#1500ms;
    LOW_PRESSURE_DELAY      : TIME := T#1500ms;
    DIRECTION_CHANGE_DWELL  : TIME := T#1500ms;
    GREEN_LAMP_TIME         : TIME := T#1500ms;
    BLINK_TIME              : TIME := T#500ms;   (* 指示燈閃爍半週期 *)
END_VAR

VAR
    state        : E_CellState;
    AlarmCode    : INT;
    C_CycleCount : DINT;
    alarmActive  : BOOL;
    blink        : BOOL;

    estopOk      : BOOL;
    startCmd     : BOOL;
    waterOk      : BOOL;
    detergentLow : BOOL;
    pumpReq      : BOOL;
    pumpPrimed   : BOOL;
    runEnable    : BOOL;

    rtStart : R_TRIG;
    rtReset : R_TRIG;

    tonBuild   : TON;
    tonLow     : TON;
    tonTravel1 : TON;
    tonTravel2 : TON;
    tonTravel3 : TON;
    tonTravel4 : TON;
    tonDwell1  : TON;
    tonDwell2  : TON;
    tonDwell3  : TON;
    tonGreen   : TON;
    tonBlink   : TON;
END_VAR

(* ---------- 輸入處理 ---------- *)
estopOk  := EStop_OK AND I_EStopOk;
startCmd := PB_Start OR I_StartPB;
rtStart(CLK := startCmd);
rtReset(CLK := I_ResetPB);

IF PT_WaterPressure < MIN_WATER_PRESSURE THEN
    waterOk := FALSE;
ELSIF PT_WaterPressure >= (MIN_WATER_PRESSURE + WATER_PRESSURE_HYST) THEN
    waterOk := TRUE;
END_IF;

IF LT_Detergent < MIN_DETERGENT_LEVEL THEN
    detergentLow := TRUE;
ELSIF LT_Detergent >= (MIN_DETERGENT_LEVEL + DETERGENT_LEVEL_HYST) THEN
    detergentLow := FALSE;
END_IF;

pumpReq := (state = E_CellState#PASS1) OR (state = E_CellState#DWELL1)
        OR (state = E_CellState#PASS2) OR (state = E_CellState#DWELL2)
        OR (state = E_CellState#PASS3);

IF NOT pumpReq THEN
    pumpPrimed := FALSE;
ELSIF waterOk THEN
    pumpPrimed := TRUE;
END_IF;

(* ---------- 計時器 (每步獨立實例) ---------- *)
tonBuild(IN := (state = E_CellState#PASS1) AND NOT pumpPrimed, PT := PRESSURE_BUILDUP_TIME);
tonLow(IN := pumpReq AND pumpPrimed AND NOT waterOk, PT := LOW_PRESSURE_DELAY);

tonTravel1(IN := (state = E_CellState#PASS1) AND waterOk, PT := PASS_TRAVEL_MAX_TIME);
tonTravel2(IN := (state = E_CellState#PASS2) AND waterOk, PT := PASS_TRAVEL_MAX_TIME);
tonTravel3(IN := (state = E_CellState#PASS3) AND waterOk, PT := PASS_TRAVEL_MAX_TIME);
tonTravel4(IN := state = E_CellState#PASS4, PT := PASS_TRAVEL_MAX_TIME);

tonDwell1(IN := state = E_CellState#DWELL1, PT := DIRECTION_CHANGE_DWELL);
tonDwell2(IN := state = E_CellState#DWELL2, PT := DIRECTION_CHANGE_DWELL);
tonDwell3(IN := state = E_CellState#DWELL3, PT := DIRECTION_CHANGE_DWELL);
tonGreen(IN := state = E_CellState#RELEASE, PT := GREEN_LAMP_TIME);

tonBlink(IN := NOT tonBlink.Q, PT := BLINK_TIME);
IF tonBlink.Q THEN
    blink := NOT blink;
END_IF;

(* ---------- 主順序 ---------- *)
CASE state OF
    E_CellState#IDLE:
        IF rtStart.Q AND estopOk AND I_StopOk AND NOT alarmActive
           AND LS_Home AND PE_VehiclePos THEN
            state := E_CellState#PASS1;
        END_IF;

    E_CellState#PASS1:
        IF LS_RearEnd AND pumpPrimed THEN
            state := E_CellState#DWELL1;
        ELSIF tonBuild.Q AND NOT pumpPrimed THEN
            AlarmCode := 3;
            alarmActive := TRUE;
        ELSIF tonTravel1.Q THEN
            AlarmCode := 11;
            alarmActive := TRUE;
        END_IF;

    E_CellState#DWELL1:
        IF tonDwell1.Q THEN
            state := E_CellState#PASS2;
        END_IF;

    E_CellState#PASS2:
        IF LS_Home THEN
            state := E_CellState#DWELL2;
        ELSIF tonTravel2.Q THEN
            AlarmCode := 12;
            alarmActive := TRUE;
        END_IF;

    E_CellState#DWELL2:
        IF tonDwell2.Q THEN
            state := E_CellState#PASS3;
        END_IF;

    E_CellState#PASS3:
        IF LS_RearEnd THEN
            state := E_CellState#DWELL3;
        ELSIF tonTravel3.Q THEN
            AlarmCode := 13;
            alarmActive := TRUE;
        END_IF;

    E_CellState#DWELL3:
        IF tonDwell3.Q THEN
            state := E_CellState#PASS4;
        END_IF;

    E_CellState#PASS4:
        IF LS_Home THEN
            C_CycleCount := C_CycleCount + 1;
            state := E_CellState#RELEASE;
        ELSIF tonTravel4.Q THEN
            AlarmCode := 14;
            alarmActive := TRUE;
        END_IF;

    E_CellState#RELEASE:
        IF rtStart.Q AND estopOk AND I_StopOk AND LS_Home AND PE_VehiclePos THEN
            state := E_CellState#PASS1;
        ELSIF tonGreen.Q THEN
            state := E_CellState#IDLE;
        END_IF;

    E_CellState#ALARM:
        IF rtReset.Q AND estopOk AND I_StopOk AND LS_Home THEN
            alarmActive := FALSE;
            AlarmCode := 0;
            state := E_CellState#IDLE;
        END_IF;
END_CASE;

(* ---------- 異常停止與鎖存 ---------- *)
IF tonLow.Q AND NOT waterOk AND NOT alarmActive THEN
    AlarmCode := 4;
    alarmActive := TRUE;
END_IF;

IF NOT estopOk THEN
    IF NOT alarmActive THEN
        AlarmCode := 1;
    END_IF;
    alarmActive := TRUE;
ELSIF NOT I_StopOk AND NOT alarmActive
      AND (state <> E_CellState#IDLE) AND (state <> E_CellState#RELEASE) THEN
    AlarmCode := 2;
    alarmActive := TRUE;
END_IF;

IF alarmActive THEN
    state := E_CellState#ALARM;
END_IF;

(* ---------- 輸出 (依本掃描最終狀態, 含互鎖) ---------- *)
runEnable := estopOk AND NOT alarmActive;

pumpReq := (state = E_CellState#PASS1) OR (state = E_CellState#DWELL1)
        OR (state = E_CellState#PASS2) OR (state = E_CellState#DWELL2)
        OR (state = E_CellState#PASS3);

Pump_HighPressure := runEnable AND pumpReq AND waterOk
                     AND (PT_WaterPressure >= MIN_WATER_PRESSURE);

Gantry_Fwd := runEnable AND waterOk AND NOT LS_RearEnd
              AND ((state = E_CellState#PASS1) OR (state = E_CellState#PASS3));

Gantry_Rev := runEnable AND NOT LS_Home AND NOT Gantry_Fwd
              AND (((state = E_CellState#PASS2) AND waterOk) OR (state = E_CellState#PASS4));

Gantry_SlowCmd := Gantry_Rev AND (state = E_CellState#PASS4);

Valve_Foam  := Pump_HighPressure AND (state = E_CellState#PASS1) AND NOT LS_RearEnd;
Valve_Rinse := Pump_HighPressure AND (state = E_CellState#PASS3) AND NOT LS_RearEnd;
Valve_Wax   := Pump_HighPressure AND (state = E_CellState#PASS3) AND NOT LS_RearEnd;

Brush_Left  := Pump_HighPressure AND (state = E_CellState#PASS2) AND NOT LS_Home;
Brush_Right := Brush_Left;
Brush_Top   := Brush_Left;

Fan_Dryer := runEnable AND (state = E_CellState#PASS4) AND NOT LS_Home
             AND NOT (Pump_HighPressure OR Valve_Foam OR Valve_Rinse OR Valve_Wax);

Lamp_Green := runEnable AND (state = E_CellState#RELEASE);

(* ---------- 三色燈塔 ---------- *)
Q_TowerGreen  := NOT alarmActive AND (state <> E_CellState#IDLE);
Q_TowerYellow := NOT alarmActive AND ((state = E_CellState#IDLE) OR detergentLow);
Q_TowerRed    := alarmActive AND blink;
Q_Buzzer      := alarmActive;

END_PROGRAM