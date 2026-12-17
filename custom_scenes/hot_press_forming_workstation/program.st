TYPE E_CellState :
(
    IDLE        := 0,
    FEED_FWD    := 10,
    FEED_BACK   := 20,
    PRESS_DOWN  := 30,
    PRESS_HOLD  := 40,
    PRESS_UP    := 50,
    EJECT_FWD   := 60,
    EJECT_BACK  := 70,
    ALARM       := 90
);
END_TYPE

PROGRAM HotPressWorkstation
VAR_INPUT
    I_StartPB      : BOOL;   (* 啟動 NO *)
    I_StopOk       : BOOL;   (* 停止 NC：未按=TRUE *)
    I_ResetPB      : BOOL;   (* 復歸 NO *)
    I_EStopOk      : BOOL;   (* 急停 NC：正常=TRUE *)
    I_LightCurtain : BOOL;   (* 安全光柵 NC：無遮斷=TRUE *)
    I_PumpOverload : BOOL;   (* 液壓泵過載跳脫 NC：正常=TRUE *)
    I_FeedHome     : BOOL;   (* 進料缸後限 *)
    I_FeedEnd      : BOOL;   (* 進料缸前限 *)
    I_PressUpLS    : BOOL;   (* 上模上限 *)
    I_PressDownLS  : BOOL;   (* 上模下限 *)
    I_EjectHome    : BOOL;   (* 頂出缸後限 *)
    I_EjectEnd     : BOOL;   (* 頂出缸前限 *)
    I_OilPressure  : REAL;   (* AI 油壓 bar *)
    I_DieTemp      : REAL;   (* AI 模具溫度 °C *)
END_VAR

VAR_OUTPUT
    Q_FeedFwd      : BOOL;
    Q_PressDown    : BOOL;
    Q_PressUp      : BOOL;
    Q_EjectFwd     : BOOL;
    Q_Heater       : BOOL;
    Q_PumpRun      : BOOL;
    Q_TowerGreen   : BOOL;
    Q_TowerYellow  : BOOL;
    Q_TowerRed     : BOOL;
    Q_Buzzer       : BOOL;
END_VAR

VAR
    state          : E_CellState;
    AlarmCode      : INT;
    C_CycleCount   : DINT;
    alarmActive    : BOOL;
    blink          : BOOL;
    running        : BOOL;
    safeOk         : BOOL;
    overTemp       : BOOL;
    overPress      : BOOL;
    tempReady      : BOOL;
    tStepFault     : TON;
    tHold          : TON;
    tBlink         : TON;
    rStart         : R_TRIG;
    rReset         : R_TRIG;
    fStop          : F_TRIG;
    rAlarm         : R_TRIG;
END_VAR

(* 邊緣偵測 *)
rStart(CLK := I_StartPB);
rReset(CLK := I_ResetPB);
fStop(CLK := I_StopOk);

(* 閃爍 0.5 s *)
tBlink(IN := NOT tBlink.Q, PT := T#500ms);
IF tBlink.Q THEN
    blink := NOT blink;
END_IF;

(* 安全與製程條件 *)
safeOk    := I_EStopOk AND I_LightCurtain AND I_PumpOverload;
overTemp  := I_DieTemp > 200.0;
overPress := I_OilPressure > 250.0;
tempReady := (I_DieTemp >= 170.0) AND (I_DieTemp <= 190.0);

(* 保護觸發 -> 警報 *)
IF NOT alarmActive THEN
    IF NOT I_EStopOk THEN
        alarmActive := TRUE;
        AlarmCode   := 1;
    ELSIF NOT I_LightCurtain THEN
        alarmActive := TRUE;
        AlarmCode   := 2;
    ELSIF NOT I_PumpOverload THEN
        alarmActive := TRUE;
        AlarmCode   := 3;
    ELSIF overTemp THEN
        alarmActive := TRUE;
        AlarmCode   := 4;
    ELSIF overPress THEN
        alarmActive := TRUE;
        AlarmCode   := 5;
    ELSIF tStepFault.Q THEN
        alarmActive := TRUE;
        AlarmCode   := 6;
    END_IF;
END_IF;

rAlarm(CLK := alarmActive);
IF rAlarm.Q THEN
    state   := E_CellState#ALARM;
    running := FALSE;
END_IF;

(* 警報復歸：需安全條件恢復、溫度回落 *)
IF alarmActive AND rReset.Q AND safeOk AND (NOT overTemp) AND (NOT overPress) THEN
    alarmActive := FALSE;
    AlarmCode   := 0;
    running     := FALSE;
    state       := E_CellState#IDLE;
END_IF;

(* 停止按鈕 *)
IF fStop.Q THEN
    running := FALSE;
    IF NOT alarmActive THEN
        state := E_CellState#IDLE;
    END_IF;
END_IF;

(* 啟動 *)
IF rStart.Q AND I_StopOk AND (NOT alarmActive) AND safeOk THEN
    running := TRUE;
END_IF;

(* 狀態機 *)
IF alarmActive THEN
    state := E_CellState#ALARM;
ELSE
    CASE state OF
        E_CellState#IDLE:
            IF running AND I_FeedHome AND I_PressUpLS AND I_EjectHome AND tempReady THEN
                state := E_CellState#FEED_FWD;
            END_IF;

        E_CellState#FEED_FWD:
            IF I_FeedEnd THEN
                state := E_CellState#FEED_BACK;
            END_IF;

        E_CellState#FEED_BACK:
            IF I_FeedHome THEN
                state := E_CellState#PRESS_DOWN;
            END_IF;

        E_CellState#PRESS_DOWN:
            IF I_PressDownLS THEN
                state := E_CellState#PRESS_HOLD;
            END_IF;

        E_CellState#PRESS_HOLD:
            IF tHold.Q THEN
                state := E_CellState#PRESS_UP;
            END_IF;

        E_CellState#PRESS_UP:
            IF I_PressUpLS THEN
                state := E_CellState#EJECT_FWD;
            END_IF;

        E_CellState#EJECT_FWD:
            IF I_EjectEnd THEN
                state := E_CellState#EJECT_BACK;
            END_IF;

        E_CellState#EJECT_BACK:
            IF I_EjectHome THEN
                C_CycleCount := C_CycleCount + 1;
                IF running THEN
                    state := E_CellState#FEED_FWD;
                ELSE
                    state := E_CellState#IDLE;
                END_IF;
            END_IF;

        E_CellState#ALARM:
            state := E_CellState#ALARM;
    END_CASE;
END_IF;

(* 保壓計時器：僅在 PRESS_HOLD 且下限到位時計時 *)
tHold(IN := (state = E_CellState#PRESS_HOLD) AND I_PressDownLS, PT := T#1500ms);

(* 單步逾時監控：任一行程步驟超過 8 s 未到位 -> 警報 *)
tStepFault(IN := ((state = E_CellState#FEED_FWD) OR (state = E_CellState#FEED_BACK)
                 OR (state = E_CellState#PRESS_DOWN) OR (state = E_CellState#PRESS_UP)
                 OR (state = E_CellState#EJECT_FWD) OR (state = E_CellState#EJECT_BACK)),
           PT := T#8s);

(* 輸出 *)
Q_FeedFwd   := (state = E_CellState#FEED_FWD) AND safeOk;
Q_PressDown := ((state = E_CellState#PRESS_DOWN) OR (state = E_CellState#PRESS_HOLD)) AND safeOk;
Q_PressUp   := (state = E_CellState#PRESS_UP) AND safeOk;
Q_EjectFwd  := (state = E_CellState#EJECT_FWD) AND safeOk;
Q_PumpRun   := running AND safeOk AND (NOT alarmActive);

(* 模具加熱：滯回控制 175~185 °C，超溫/警報時強制關閉 *)
IF alarmActive OR overTemp OR (NOT I_EStopOk) THEN
    Q_Heater := FALSE;
ELSIF I_DieTemp < 175.0 THEN
    Q_Heater := TRUE;
ELSIF I_DieTemp > 185.0 THEN
    Q_Heater := FALSE;
END_IF;

(* 燈塔 *)
Q_TowerRed    := alarmActive;
Q_Buzzer      := alarmActive AND blink;
Q_TowerGreen  := running AND (NOT alarmActive);
Q_TowerYellow := (NOT alarmActive) AND ((NOT running) OR (running AND (NOT tempReady))) AND blink;

END_PROGRAM