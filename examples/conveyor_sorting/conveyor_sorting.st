(* 虛擬工廠示範程式：輸送帶分揀線控制 (Conveyor Sorting Line)
   相容於 PLC_ST_Auto VirtualPLC (IEC 61131-3 Structured Text)

   控制流程：
   1. 按下啟動 (I_StartPB) 且安全/過載/後極限正常 -> 進入 RUNNING，主輸送帶運轉 (綠燈)。
   2. 進料光電 (I_EntryPE) 計數總進料 (C_EntryCount)。
   3. 金屬感測器 (I_MetalSens) 位於分揀位上游，偵測金屬件後鎖存 metalLatched。
   4. 工件到達分揀光電 (I_SortPE)：
      - 若為金屬件 (metalLatched) -> 暫停輸送帶、伸出推桿 (PUSHING) 直到前極限 (I_PusherExtLS)，
        計數 C_MetalCount 後縮回 (RETRACTING) 直到後極限 (I_PusherRetLS)，再恢復運轉。
      - 若為塑膠/非金屬件 -> 直接通過輸送帶，到達出料光電 (I_ExitPE) 計數 C_PassCount。
   5. 故障保護與警報碼 (AlarmCode)：
      - 1: 急停觸發 (NOT I_EStopOk, NC)
      - 2: 馬達過載 (NOT I_MotorOlOk, NC)
      - 3: 輸送帶卡料 / 光電持續遮斷超時 (> 3 s)
      - 4: 氣缸伸出卡死超時 (> 2 s 未達前極限)
      - 5: 氣缸縮回卡死超時 (> 2 s 未達後極限)
   6. 警報保持 (紅燈 1 Hz 閃爍 + 蜂鳴器)，排除原因後按復歸 (I_ResetPB 上升緣) 回到 IDLE。
*)

TYPE E_SortState : (
    IDLE := 0,
    RUNNING := 10,
    PUSHING := 20,
    RETRACTING := 30,
    ALARM := 90
); END_TYPE

PROGRAM ConveyorSortingLine
VAR_INPUT
    I_StartPB : BOOL;      (* %IX0.0 啟動按鈕 (NO) *)
    I_StopOk : BOOL;       (* %IX0.1 停止按鈕 (NC: 未按 = TRUE) *)
    I_ResetPB : BOOL;      (* %IX0.2 警報復歸按鈕 (NO) *)
    I_EStopOk : BOOL;      (* %IX0.3 急停安全迴路 (NC: 正常 = TRUE) *)
    I_MotorOlOk : BOOL;    (* %IX0.4 馬達過載保護 (NC: 正常 = TRUE) *)
    I_EntryPE : BOOL;      (* %IX0.5 進料光電感測器 *)
    I_SortPE : BOOL;       (* %IX0.6 分揀區到位光電 *)
    I_MetalSens : BOOL;    (* %IX0.7 金屬種類電感感測器 *)
    I_ExitPE : BOOL;       (* %IX1.0 出料光電感測器 *)
    I_PusherRetLS : BOOL;  (* %IX1.1 氣缸縮回極限開關 (後極限) *)
    I_PusherExtLS : BOOL;  (* %IX1.2 氣缸伸出極限開關 (前極限) *)
END_VAR

VAR_OUTPUT
    Q_BeltMotor : BOOL;    (* %QX0.0 主輸送帶馬達接觸器 *)
    Q_PusherExtend : BOOL; (* %QX0.1 分揀氣缸伸出電磁閥 *)
    Q_TowerGreen : BOOL;   (* %QX0.2 三色燈塔 - 綠燈 *)
    Q_TowerYellow : BOOL;  (* %QX0.3 三色燈塔 - 黃燈 *)
    Q_TowerRed : BOOL;     (* %QX0.4 三色燈塔 - 紅燈 *)
    Q_Buzzer : BOOL;       (* %QX0.5 警報蜂鳴器 *)
END_VAR

VAR
    state : E_SortState;
    AlarmCode : INT;
    C_EntryCount : DINT;
    C_MetalCount : DINT;
    C_PassCount : DINT;
    metalLatched : BOOL;
    alarmActive : BOOL;
    canReset : BOOL;
    blink : BOOL;

    rtStart : R_TRIG;
    rtReset : R_TRIG;
    rtEntry : R_TRIG;
    rtSort : R_TRIG;
    rtExit : R_TRIG;
    rtMetal : R_TRIG;

    tmrJamSort : TON;
    tmrJamExit : TON;
    tmrCylExt : TON;
    tmrCylRet : TON;
    tmrBlink : TON;
END_VAR

(* 1. 邊緣偵測與計時器在主流程外每週期呼叫 *)
rtStart(CLK := I_StartPB);
rtReset(CLK := I_ResetPB);
rtEntry(CLK := I_EntryPE);
rtSort(CLK := I_SortPE);
rtExit(CLK := I_ExitPE);
rtMetal(CLK := I_MetalSens);

tmrJamSort(IN := (state = E_SortState#RUNNING) AND I_SortPE, PT := T#3s);
tmrJamExit(IN := (state = E_SortState#RUNNING) AND I_ExitPE, PT := T#3s);
tmrCylExt(IN := (state = E_SortState#PUSHING) AND NOT I_PusherExtLS, PT := T#2s);
tmrCylRet(IN := (state = E_SortState#RETRACTING) AND NOT I_PusherRetLS, PT := T#2s);

tmrBlink(IN := NOT tmrBlink.Q, PT := T#500ms);
IF tmrBlink.Q THEN
    blink := NOT blink;
END_IF;

(* 2. 工件進出計數 *)
IF rtEntry.Q AND (state <> E_SortState#ALARM) THEN
    C_EntryCount := C_EntryCount + 1;
END_IF;
IF rtExit.Q AND (state = E_SortState#RUNNING) THEN
    C_PassCount := C_PassCount + 1;
END_IF;

(* 3. 金屬種類偵測鎖存 *)
IF (state = E_SortState#RUNNING) AND rtMetal.Q THEN
    metalLatched := TRUE;
END_IF;

(* 4. 故障偵測與警報鎖存 *)
IF NOT I_EStopOk THEN
    alarmActive := TRUE;
    AlarmCode := 1;
ELSIF NOT I_MotorOlOk THEN
    alarmActive := TRUE;
    AlarmCode := 2;
ELSIF tmrJamSort.Q OR tmrJamExit.Q THEN
    alarmActive := TRUE;
    AlarmCode := 3;
ELSIF tmrCylExt.Q THEN
    alarmActive := TRUE;
    AlarmCode := 4;
ELSIF tmrCylRet.Q THEN
    alarmActive := TRUE;
    AlarmCode := 5;
END_IF;

canReset := I_EStopOk AND I_MotorOlOk AND I_PusherRetLS
            AND ((AlarmCode <> 3) OR (NOT I_SortPE AND NOT I_ExitPE));

IF alarmActive AND rtReset.Q AND canReset THEN
    alarmActive := FALSE;
    AlarmCode := 0;
    metalLatched := FALSE;
END_IF;

IF alarmActive THEN
    state := E_SortState#ALARM;
END_IF;

(* 5. 主狀態機 *)
CASE state OF
    E_SortState#IDLE:
        metalLatched := FALSE;
        IF rtStart.Q AND I_StopOk AND I_EStopOk AND I_MotorOlOk AND I_PusherRetLS THEN
            state := E_SortState#RUNNING;
        END_IF;

    E_SortState#RUNNING:
        IF NOT I_StopOk THEN
            state := E_SortState#IDLE;
        ELSIF rtSort.Q AND (metalLatched OR I_MetalSens) THEN
            metalLatched := FALSE;
            state := E_SortState#PUSHING;
        END_IF;

    E_SortState#PUSHING:
        IF I_PusherExtLS THEN
            C_MetalCount := C_MetalCount + 1;
            state := E_SortState#RETRACTING;
        END_IF;

    E_SortState#RETRACTING:
        IF I_PusherRetLS THEN
            IF I_StopOk THEN
                state := E_SortState#RUNNING;
            ELSE
                state := E_SortState#IDLE;
            END_IF;
        END_IF;

    E_SortState#ALARM:
        IF NOT alarmActive THEN
            state := E_SortState#IDLE;
        END_IF;
END_CASE;

(* 6. 輸出集中指派 (單一賦值點) *)
Q_BeltMotor := (state = E_SortState#RUNNING);
Q_PusherExtend := (state = E_SortState#PUSHING);
Q_TowerGreen := (state = E_SortState#RUNNING) OR (state = E_SortState#PUSHING) OR (state = E_SortState#RETRACTING);
Q_TowerYellow := (state = E_SortState#IDLE) OR (state = E_SortState#PUSHING) OR (state = E_SortState#RETRACTING);
Q_TowerRed := alarmActive AND blink;
Q_Buzzer := alarmActive;
END_PROGRAM
