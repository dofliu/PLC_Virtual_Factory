TYPE E_CellState :
(
    IDLE           := 0,
    FEED_TO_FILL   := 10,
    FILLING        := 20,
    MOVE_TO_CAP    := 30,
    CAP_DOWN       := 40,
    CAP_SPIN       := 50,
    CAP_UP         := 60,
    DISCHARGE_EXIT := 70,
    ALARM          := 90
);
END_TYPE

PROGRAM Main
VAR_INPUT
    (* 標準電控盤輸入 *)
    I_StartPB      : BOOL;          (* 啟動按鈕 NO：按下=TRUE *)
    I_StopOk       : BOOL := TRUE;  (* 停止按鈕 NC：未按正常=TRUE *)
    I_ResetPB      : BOOL;          (* 復歸按鈕 NO：按下=TRUE *)
    I_EStopOk      : BOOL := TRUE;  (* 急停按鈕 NC：正常=TRUE *)

    (* 產線工位光電與極限感測器 *)
    I_BottleAtFill : BOOL;          (* 灌裝工位到位光電 NO *)
    I_BottleAtCap  : BOOL;          (* 旋蓋工位到位光電 NO *)
    I_ExitSensor   : BOOL;          (* 出口計數光電 NO *)
    I_CapUpLS      : BOOL := TRUE;  (* 旋蓋壓頭氣缸上限位感測器 NO *)
    I_CapDownLS    : BOOL;          (* 旋蓋壓頭氣缸下限位感測器 NO *)

    (* 儲槽警報與故障測試輸入 *)
    I_TankLevelLow : BOOL;          (* 原液槽液位過低警報感測器 NO *)
    I_FaultTest    : BOOL;          (* 缺蓋/溢液故障測試按鈕 NO *)

    (* SM 1231 AI4 類比輸入工程量（32-bit REAL 不綁定 16-bit %IW） *)
    AI_TankLevelPct : REAL := 85.0; (* 原液槽液位百分比 0.0 ~ 100.0 % *)
    AI_FillFlowLpm  : REAL := 0.0;  (* 灌裝即時流量 0.0 ~ 20.0 L/min *)
END_VAR

VAR_OUTPUT
    (* 標準三色警示燈塔與蜂鳴器 *)
    Q_TowerGreen        : BOOL;
    Q_TowerYellow       : BOOL;
    Q_TowerRed          : BOOL;
    Q_Buzzer            : BOOL;

    (* 飲品灌裝旋蓋輸送線執行器輸出 *)
    Q_ConveyorMotor     : BOOL;     (* 不鏽鋼輸送帶驅動馬達 *)
    Q_FillValve         : BOOL;     (* 龍門式不鏽鋼灌裝電磁閥 *)
    Q_CapPressDown      : BOOL;     (* 旋蓋壓頭下壓氣缸電磁閥 *)
    Q_CapSpinMotor      : BOOL;     (* 旋蓋旋轉馬達 *)

    (* 控制櫃面板指示燈（對應燈塔狀態） *)
    Q_GreenLamp         : BOOL;
    Q_YellowStandbyLamp : BOOL;
    Q_RedAlarm          : BOOL;

    (* 線上監控工程量回顯 *)
    AQ_MonitorLevelPct  : REAL;
    AQ_MonitorFlowLpm   : REAL;
END_VAR

VAR
    (* 系統核心狀態與統計變數 *)
    state               : E_CellState := E_CellState#IDLE;
    AlarmCode           : INT := 0;
    C_CycleCount        : DINT := 0;
    alarmActive         : BOOL := FALSE;
    blink               : BOOL := FALSE;

    (* 自保持運行標誌 *)
    autoRun             : BOOL := FALSE;

    (* 邊緣觸發器 *)
    rtrigStart          : R_TRIG;
    rtrigReset          : R_TRIG;

    (* 製程步驟獨立計時器（嚴禁相鄰狀態共用） *)
    tonFill             : TON;
    tonCapSpin          : TON;

    (* 各閉環機構動作逾時保護計時器 *)
    tonFeedFillTimeout  : TON;
    tonMoveCapTimeout   : TON;
    tonCapDownTimeout   : TON;
    tonCapUpTimeout     : TON;
    tonExitTimeout      : TON;

    (* 閃爍脈衝產生器 *)
    tonBlinkOn          : TON;
    tonBlinkOff         : TON;
END_VAR

(* 1. 按鈕邊緣檢測與閃爍時脈生成 *)
rtrigStart(CLK := I_StartPB);
rtrigReset(CLK := I_ResetPB);

tonBlinkOn(IN := NOT blink, PT := T#500ms);
IF tonBlinkOn.Q THEN
    blink := TRUE;
END_IF;
tonBlinkOff(IN := blink, PT := T#500ms);
IF tonBlinkOff.Q THEN
    blink := FALSE;
END_IF;

(* 2. 類比量即時監控映射 *)
AQ_MonitorLevelPct := AI_TankLevelPct;
AQ_MonitorFlowLpm  := AI_FillFlowLpm;

(* 3. 全域安全聯鎖與故障攔截 *)
IF NOT I_EStopOk THEN
    autoRun     := FALSE;
    alarmActive := TRUE;
    AlarmCode   := 1;   (* 急停觸發 *)
    state       := E_CellState#ALARM;
ELSIF I_TankLevelLow THEN
    autoRun     := FALSE;
    alarmActive := TRUE;
    AlarmCode   := 2;   (* 原液儲槽液位過低 *)
    state       := E_CellState#ALARM;
ELSIF I_FaultTest THEN
    autoRun     := FALSE;
    alarmActive := TRUE;
    AlarmCode   := 3;   (* 缺蓋或溢液異常測試 *)
    state       := E_CellState#ALARM;
END_IF;

(* 4. 啟動自保持與正常停機控制 *)
IF NOT I_StopOk THEN
    autoRun := FALSE;
    IF (state = E_CellState#FEED_TO_FILL) AND (NOT I_BottleAtFill) THEN
        state := E_CellState#IDLE;
    END_IF;
ELSIF rtrigStart.Q AND (NOT alarmActive) AND I_EStopOk THEN
    autoRun := TRUE;
END_IF;

(* 5. 各步驟專用計時器驅動（每步獨立實例） *)
tonFill(
    IN := (state = E_CellState#FILLING),
    PT := T#1800ms
);

tonCapSpin(
    IN := (state = E_CellState#CAP_SPIN),
    PT := T#1200ms
);

tonFeedFillTimeout(
    IN := (state = E_CellState#FEED_TO_FILL),
    PT := T#8000ms
);

tonMoveCapTimeout(
    IN := (state = E_CellState#MOVE_TO_CAP),
    PT := T#8000ms
);

tonCapDownTimeout(
    IN := (state = E_CellState#CAP_DOWN),
    PT := T#5000ms
);

tonCapUpTimeout(
    IN := (state = E_CellState#CAP_UP),
    PT := T#5000ms
);

tonExitTimeout(
    IN := (state = E_CellState#DISCHARGE_EXIT),
    PT := T#8000ms
);

(* 6. 灌裝旋蓋產線主狀態機 *)
CASE state OF

    E_CellState#IDLE:
        alarmActive := FALSE;
        IF autoRun AND I_CapUpLS THEN
            state := E_CellState#FEED_TO_FILL;
        ELSIF autoRun AND (NOT I_CapUpLS) THEN
            (* 若壓頭不在上位，先回原點上限位 *)
            state := E_CellState#CAP_UP;
        END_IF;

    E_CellState#FEED_TO_FILL:
        (* 步驟 1：輸送帶進瓶至灌裝工位光電 *)
        IF I_BottleAtFill THEN
            state := E_CellState#FILLING;
        ELSIF tonFeedFillTimeout.Q THEN
            autoRun     := FALSE;
            alarmActive := TRUE;
            AlarmCode   := 10;  (* 進瓶至灌裝工位逾時 *)
            state       := E_CellState#ALARM;
        END_IF;

    E_CellState#FILLING:
        (* 步驟 2：停止輸送帶，開啟灌裝閥定量注液 1.8 秒 *)
        IF tonFill.Q THEN
            state := E_CellState#MOVE_TO_CAP;
        END_IF;

    E_CellState#MOVE_TO_CAP:
        (* 步驟 3：輸送帶將已灌裝瓶送至旋蓋工位光電 *)
        IF I_BottleAtCap THEN
            state := E_CellState#CAP_DOWN;
        ELSIF tonMoveCapTimeout.Q THEN
            autoRun     := FALSE;
            alarmActive := TRUE;
            AlarmCode   := 11;  (* 移瓶至旋蓋工位逾時 *)
            state       := E_CellState#ALARM;
        END_IF;

    E_CellState#CAP_DOWN:
        (* 步驟 4：旋蓋壓頭氣缸下降，等待下限位感測器到位 *)
        IF I_CapDownLS THEN
            state := E_CellState#CAP_SPIN;
        ELSIF tonCapDownTimeout.Q THEN
            autoRun     := FALSE;
            alarmActive := TRUE;
            AlarmCode   := 12;  (* 旋蓋壓頭下壓逾時 *)
            state       := E_CellState#ALARM;
        END_IF;

    E_CellState#CAP_SPIN:
        (* 步驟 5：壓頭保持下壓並啟動旋蓋馬達旋轉鎖蓋 1.2 秒 *)
        IF tonCapSpin.Q THEN
            state := E_CellState#CAP_UP;
        END_IF;

    E_CellState#CAP_UP:
        (* 步驟 6：旋蓋完成，壓頭氣缸回升並等待上限位感測器到位 *)
        IF I_CapUpLS THEN
            IF autoRun OR I_BottleAtCap THEN
                state := E_CellState#DISCHARGE_EXIT;
            ELSE
                state := E_CellState#IDLE;
            END_IF;
        ELSIF tonCapUpTimeout.Q THEN
            autoRun     := FALSE;
            alarmActive := TRUE;
            AlarmCode   := 13;  (* 旋蓋壓頭回升逾時 *)
            state       := E_CellState#ALARM;
        END_IF;

    E_CellState#DISCHARGE_EXIT:
        (* 步驟 7：輸送帶送出成品瓶至出口光電並累計良品產量 *)
        IF I_ExitSensor THEN
            C_CycleCount := C_CycleCount + 1;
            IF autoRun THEN
                state := E_CellState#FEED_TO_FILL;
            ELSE
                state := E_CellState#IDLE;
            END_IF;
        ELSIF tonExitTimeout.Q THEN
            autoRun     := FALSE;
            alarmActive := TRUE;
            AlarmCode   := 14;  (* 成品出料感測逾時 *)
            state       := E_CellState#ALARM;
        END_IF;

    E_CellState#ALARM:
        (* 故障鎖定狀態：等待故障排除並按下復歸按鈕 *)
        autoRun     := FALSE;
        alarmActive := TRUE;
        IF rtrigReset.Q AND I_EStopOk AND I_StopOk AND (NOT I_TankLevelLow) AND (NOT I_FaultTest) THEN
            alarmActive := FALSE;
            AlarmCode   := 0;
            state       := E_CellState#IDLE;
        END_IF;

ELSE
    state := E_CellState#IDLE;
END_CASE;

(* 7. 執行器輸出邏輯集中賦值 *)
Q_ConveyorMotor := (NOT alarmActive) AND (
    (state = E_CellState#FEED_TO_FILL) OR
    (state = E_CellState#MOVE_TO_CAP) OR
    (state = E_CellState#DISCHARGE_EXIT)
);

Q_FillValve := (NOT alarmActive) AND (state = E_CellState#FILLING);

Q_CapPressDown := (NOT alarmActive) AND (
    (state = E_CellState#CAP_DOWN) OR
    (state = E_CellState#CAP_SPIN)
);

Q_CapSpinMotor := (NOT alarmActive) AND (state = E_CellState#CAP_SPIN);

(* 8. 三色燈塔與控制櫃面板指示燈 *)
Q_TowerGreen        := (NOT alarmActive) AND (state <> E_CellState#IDLE);
Q_TowerYellow       := (NOT alarmActive) AND (state = E_CellState#IDLE);
Q_TowerRed          := alarmActive AND blink;
Q_Buzzer            := alarmActive AND blink;

Q_GreenLamp         := Q_TowerGreen;
Q_YellowStandbyLamp := Q_TowerYellow;
Q_RedAlarm          := alarmActive;

END_PROGRAM