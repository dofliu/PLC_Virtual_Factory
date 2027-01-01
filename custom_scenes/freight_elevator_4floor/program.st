(* FreightElevator4Floor - 四層貨梯與載重門禁互鎖工作站
   ASSUMPTIONS / TBD (現場試車前須由業主確認):
   1. AI_CarLoadKg / AI_CarHeightM 依 I/O 表為 REAL 工程量(kg、m)。規格另註記 RAW 0..27648 換算,
      兩者型別衝突,本程式不做二次換算;請確認 I/O 組態。
   2. TBD 首次啟動:在樓層時先服務待辦呼叫,否則往下一巡迴站;停在兩層之間時以低速續行原目標,無原目標則回 F1。
   3. TBD 呼叫:每層一個鎖存,依目前樓層起的巡迴順序服務;行駛中不更換目標。
   4. TBD 一般停止:立即停車並保留呼叫;在樓層關門中則重新開門;開門/停留中完成開門後回 IDLE;須重新按啟動。
   5. TBD UNLOAD_DWELL_TIME 各層共用,開門時間到後起算,超載時重新起算。
   6. TBD 無開門到位、防夾、變頻器、煞車及靜止回授;開門與停妥暫以 1.2 s 計時判定。
   7. TBD 關門逾時、行走逾時、平層誤差超限、行走中失鎖:鎖存 ALARM,以 I_ResetPB 復歸後須重新啟動。
   8. TBD 超載:在樓層時開門並暫停出車;行駛中不中斷行程。
   9. TBD 感測器僅偵測超量程,訊號停滯未偵測。
  10. TBD C_TripCount 僅計確認到層的行程,不斷電保持、不提供清零。C_CycleCount 與趟次同步。
  11. 急停動力切斷與煞車鎖固由認證安全繼電器硬線完成;本程式的急停、門鎖、超程邏輯僅為功能備援。
*)
TYPE E_CellState : (
    IDLE := 0,
    DOOR_CLOSING := 10,
    MOVING_UP := 20,
    MOVING_DOWN := 30,
    LEVELING_BRAKE := 40,
    DOOR_OPENING := 50,
    UNLOAD_DWELL := 60,
    ALARM := 90
);
END_TYPE

PROGRAM FreightElevator4Floor

VAR_INPUT
    I_StartPB          AT %I0.0 : BOOL;
    I_StopOk           AT %I0.1 : BOOL;
    I_ResetPB          AT %I0.2 : BOOL;
    I_EStopOk          AT %I0.3 : BOOL;
    I_DoorLockClosedOk AT %I0.4 : BOOL;
    I_OvertravelOk     AT %I0.5 : BOOL;
    I_CallF1PB         AT %I0.6 : BOOL;
    I_CallF2PB         AT %I0.7 : BOOL;
    I_CallF3PB         AT %I1.0 : BOOL;
    I_CallF4PB         AT %I1.1 : BOOL;
    AI_CarLoadKg       : REAL;
    AI_CarHeightM      : REAL;
END_VAR

VAR_OUTPUT
    Q_MotorUp        AT %Q0.0 : BOOL;
    Q_MotorDown      AT %Q0.1 : BOOL;
    Q_BrakeRelease   AT %Q0.2 : BOOL;
    Q_DoorCloseCmd   AT %Q0.3 : BOOL;
    Q_DoorOpenCmd    AT %Q0.4 : BOOL;
    Q_OverloadBuzzer AT %Q0.5 : BOOL;
    Q_TowerGreen     AT %Q0.6 : BOOL;
    Q_TowerYellow    AT %Q0.7 : BOOL;
    Q_TowerRed       AT %Q1.0 : BOOL;
    Q_Buzzer         : BOOL;
    AQ_DriveSpeedPct : REAL;
END_VAR

VAR CONSTANT
    CAR_LOAD_MIN_KG     : REAL := 0.0;
    CAR_LOAD_MAX_KG     : REAL := 2500.0;
    OVERLOAD_LIMIT_KG   : REAL := 2000.0;
    CAR_HEIGHT_MIN_M    : REAL := 0.0;
    CAR_HEIGHT_MAX_M    : REAL := 12.0;
    F1_HEIGHT_M         : REAL := 0.0;
    F2_HEIGHT_M         : REAL := 3.0;
    F3_HEIGHT_M         : REAL := 6.0;
    F4_HEIGHT_M         : REAL := 9.0;
    LEVEL_TOLERANCE_M   : REAL := 0.08;
    SLOWDOWN_DISTANCE_M : REAL := 0.6;
    DRIVE_SPEED_MIN_PCT : REAL := 0.0;
    DRIVE_SPEED_MAX_PCT : REAL := 100.0;
    DRIVE_CRUISE_PCT    : REAL := 85.0;
    DRIVE_LEVEL_PCT     : REAL := 20.0;
    DRIVE_STOP_PCT      : REAL := 0.0;
    UNLOAD_DWELL_TIME   : TIME := T#1500ms;
    DOOR_CLOSE_TIME     : TIME := T#1200ms;
    TRAVEL_TIMEOUT      : TIME := T#15s;
    DOOR_OPEN_TIME      : TIME := T#1200ms; (* TBD *)
    STOP_SETTLE_TIME    : TIME := T#1200ms; (* TBD *)
    BLINK_TIME          : TIME := T#500ms;  (* 僅供警報蜂鳴閃爍 *)
END_VAR

VAR
    state          : E_CellState := E_CellState#IDLE;
    AlarmCode      : INT := 0;
    C_CycleCount   : DINT := 0;
    C_TripCount    : DINT := 0;
    alarmActive    : BOOL;
    blink          : BOOL;
    targetFloor    : INT := 1;
    currentFloor   : INT := 0;
    targetHeight   : REAL := 0.0;
    loadValid      : BOOL;
    heightValid    : BOOL;
    overload       : BOOL;
    movePermit     : BOOL;
    callF1         : BOOL;
    callF2         : BOOL;
    callF3         : BOOL;
    callF4         : BOOL;
    selectReq      : BOOL;
    resumeValid    : BOOL;
    slowOnly       : BOOL;
    stopPending    : BOOL;
    trStart        : R_TRIG;
    trReset        : R_TRIG;
    trCall1        : R_TRIG;
    trCall2        : R_TRIG;
    trCall3        : R_TRIG;
    trCall4        : R_TRIG;
    tDoorClose     : TON;
    tTravelUp      : TON;
    tTravelDown    : TON;
    tStopSettle    : TON;
    tDoorOpen      : TON;
    tUnloadDwell   : TON;
    tBlink         : TON;
END_VAR

(* 輸入評估 *)
loadValid := (AI_CarLoadKg >= CAR_LOAD_MIN_KG) AND (AI_CarLoadKg <= CAR_LOAD_MAX_KG);
heightValid := (AI_CarHeightM >= CAR_HEIGHT_MIN_M) AND (AI_CarHeightM <= CAR_HEIGHT_MAX_M);
overload := AI_CarLoadKg >= OVERLOAD_LIMIT_KG;
selectReq := FALSE;

IF ABS(AI_CarHeightM - F1_HEIGHT_M) <= LEVEL_TOLERANCE_M THEN
    currentFloor := 1;
ELSIF ABS(AI_CarHeightM - F2_HEIGHT_M) <= LEVEL_TOLERANCE_M THEN
    currentFloor := 2;
ELSIF ABS(AI_CarHeightM - F3_HEIGHT_M) <= LEVEL_TOLERANCE_M THEN
    currentFloor := 3;
ELSIF ABS(AI_CarHeightM - F4_HEIGHT_M) <= LEVEL_TOLERANCE_M THEN
    currentFloor := 4;
ELSE
    currentFloor := 0;
END_IF;

IF targetFloor = 2 THEN
    targetHeight := F2_HEIGHT_M;
ELSIF targetFloor = 3 THEN
    targetHeight := F3_HEIGHT_M;
ELSIF targetFloor = 4 THEN
    targetHeight := F4_HEIGHT_M;
ELSE
    targetHeight := F1_HEIGHT_M;
END_IF;

(* 邊緣偵測 *)
trStart(CLK := I_StartPB);
trReset(CLK := I_ResetPB);
trCall1(CLK := I_CallF1PB);
trCall2(CLK := I_CallF2PB);
trCall3(CLK := I_CallF3PB);
trCall4(CLK := I_CallF4PB);

(* 每個計時步驟使用獨立 TON *)
tDoorClose(IN := (state = E_CellState#DOOR_CLOSING) AND (NOT overload) AND (NOT I_DoorLockClosedOk),
           PT := DOOR_CLOSE_TIME);
tTravelUp(IN := state = E_CellState#MOVING_UP, PT := TRAVEL_TIMEOUT);
tTravelDown(IN := state = E_CellState#MOVING_DOWN, PT := TRAVEL_TIMEOUT);
tStopSettle(IN := state = E_CellState#LEVELING_BRAKE, PT := STOP_SETTLE_TIME);
tDoorOpen(IN := state = E_CellState#DOOR_OPENING, PT := DOOR_OPEN_TIME);
tUnloadDwell(IN := (state = E_CellState#UNLOAD_DWELL) AND (NOT overload), PT := UNLOAD_DWELL_TIME);

tBlink(IN := NOT tBlink.Q, PT := BLINK_TIME);
IF tBlink.Q THEN
    blink := NOT blink;
END_IF;

(* 呼叫鎖存 *)
IF state <> E_CellState#ALARM THEN
    IF trCall1.Q THEN
        callF1 := TRUE;
    END_IF;
    IF trCall2.Q THEN
        callF2 := TRUE;
    END_IF;
    IF trCall3.Q THEN
        callF3 := TRUE;
    END_IF;
    IF trCall4.Q THEN
        callF4 := TRUE;
    END_IF;
END_IF;

(* 跳脫偵測 *)
IF state <> E_CellState#ALARM THEN
    IF NOT I_EStopOk THEN
        AlarmCode := 1;
        state := E_CellState#ALARM;
    ELSIF NOT I_OvertravelOk THEN
        AlarmCode := 2;
        state := E_CellState#ALARM;
    ELSIF (NOT loadValid) OR (NOT heightValid) THEN
        AlarmCode := 3;
        state := E_CellState#ALARM;
    ELSIF ((state = E_CellState#MOVING_UP) OR (state = E_CellState#MOVING_DOWN))
          AND (NOT I_DoorLockClosedOk) THEN
        AlarmCode := 4;
        state := E_CellState#ALARM;
    END_IF;
END_IF;

(* 一般停止 *)
IF NOT I_StopOk THEN
    IF (state = E_CellState#MOVING_UP) OR (state = E_CellState#MOVING_DOWN) THEN
        resumeValid := TRUE;
        state := E_CellState#IDLE;
    ELSIF state = E_CellState#DOOR_CLOSING THEN
        resumeValid := TRUE;
        IF currentFloor <> 0 THEN
            stopPending := TRUE;
            state := E_CellState#DOOR_OPENING;
        ELSE
            state := E_CellState#IDLE;
        END_IF;
    ELSIF (state = E_CellState#LEVELING_BRAKE) OR (state = E_CellState#DOOR_OPENING)
          OR (state = E_CellState#UNLOAD_DWELL) THEN
        stopPending := TRUE;
    END_IF;
END_IF;

(* 順序狀態機 *)
CASE state OF
    E_CellState#IDLE:
        stopPending := FALSE;
        IF trStart.Q AND I_StopOk AND I_EStopOk AND I_OvertravelOk THEN
            IF currentFloor = 0 THEN
                slowOnly := TRUE;
                IF NOT resumeValid THEN
                    targetFloor := 1;
                END_IF;
            ELSIF (NOT resumeValid) OR (targetFloor = currentFloor) THEN
                selectReq := TRUE;
            END_IF;
            state := E_CellState#DOOR_CLOSING;
        END_IF;

    E_CellState#DOOR_CLOSING:
        IF I_DoorLockClosedOk AND (NOT overload) THEN
            IF AI_CarHeightM < (targetHeight - LEVEL_TOLERANCE_M) THEN
                state := E_CellState#MOVING_UP;
            ELSIF AI_CarHeightM > (targetHeight + LEVEL_TOLERANCE_M) THEN
                state := E_CellState#MOVING_DOWN;
            ELSE
                resumeValid := FALSE;
                slowOnly := FALSE;
                state := E_CellState#DOOR_OPENING;
            END_IF;
        ELSIF tDoorClose.Q THEN
            AlarmCode := 5;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#MOVING_UP:
        IF AI_CarHeightM >= (targetHeight - LEVEL_TOLERANCE_M) THEN
            state := E_CellState#LEVELING_BRAKE;
        ELSIF tTravelUp.Q THEN
            AlarmCode := 6;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#MOVING_DOWN:
        IF AI_CarHeightM <= (targetHeight + LEVEL_TOLERANCE_M) THEN
            state := E_CellState#LEVELING_BRAKE;
        ELSIF tTravelDown.Q THEN
            AlarmCode := 6;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#LEVELING_BRAKE:
        IF tStopSettle.Q THEN
            IF ABS(AI_CarHeightM - targetHeight) <= LEVEL_TOLERANCE_M THEN
                C_TripCount := C_TripCount + 1;
                C_CycleCount := C_CycleCount + 1;
                resumeValid := FALSE;
                slowOnly := FALSE;
                state := E_CellState#DOOR_OPENING;
            ELSE
                AlarmCode := 7;
                state := E_CellState#ALARM;
            END_IF;
        END_IF;

    E_CellState#DOOR_OPENING:
        IF tDoorOpen.Q THEN
            state := E_CellState#UNLOAD_DWELL;
        END_IF;

    E_CellState#UNLOAD_DWELL:
        IF stopPending THEN
            state := E_CellState#IDLE;
        ELSIF tUnloadDwell.Q AND (NOT overload) THEN
            selectReq := TRUE;
            state := E_CellState#DOOR_CLOSING;
        END_IF;

    E_CellState#ALARM:
        callF1 := FALSE;
        callF2 := FALSE;
        callF3 := FALSE;
        callF4 := FALSE;
        resumeValid := FALSE;
        slowOnly := FALSE;
        stopPending := FALSE;
        IF trReset.Q AND I_EStopOk AND I_OvertravelOk AND loadValid AND heightValid
           AND (NOT I_StartPB) THEN
            AlarmCode := 0;
            state := E_CellState#IDLE;
        END_IF;

ELSE
    AlarmCode := 8;
    state := E_CellState#ALARM;
END_CASE;

(* 清除正在服務樓層的呼叫 *)
IF (state = E_CellState#DOOR_OPENING) OR (state = E_CellState#UNLOAD_DWELL) THEN
    IF currentFloor = 1 THEN
        callF1 := FALSE;
    ELSIF currentFloor = 2 THEN
        callF2 := FALSE;
    ELSIF currentFloor = 3 THEN
        callF3 := FALSE;
    ELSIF currentFloor = 4 THEN
        callF4 := FALSE;
    END_IF;
END_IF;

(* 下一目標:待辦呼叫優先,否則依巡迴順序 *)
IF selectReq THEN
    CASE currentFloor OF
        1:
            IF callF2 THEN
                targetFloor := 2;
            ELSIF callF3 THEN
                targetFloor := 3;
            ELSIF callF4 THEN
                targetFloor := 4;
            ELSE
                targetFloor := 2;
            END_IF;
        2:
            IF callF3 THEN
                targetFloor := 3;
            ELSIF callF4 THEN
                targetFloor := 4;
            ELSIF callF1 THEN
                targetFloor := 1;
            ELSE
                targetFloor := 3;
            END_IF;
        3:
            IF callF4 THEN
                targetFloor := 4;
            ELSIF callF1 THEN
                targetFloor := 1;
            ELSIF callF2 THEN
                targetFloor := 2;
            ELSE
                targetFloor := 4;
            END_IF;
        4:
            IF callF1 THEN
                targetFloor := 1;
            ELSIF callF2 THEN
                targetFloor := 2;
            ELSIF callF3 THEN
                targetFloor := 3;
            ELSE
                targetFloor := 1;
            END_IF;
    ELSE
        targetFloor := 1;
    END_CASE;
END_IF;

(* 輸出與最終互鎖 *)
alarmActive := state = E_CellState#ALARM;
movePermit := I_EStopOk AND I_StopOk AND I_OvertravelOk AND I_DoorLockClosedOk
              AND loadValid AND heightValid;

Q_MotorUp := (state = E_CellState#MOVING_UP) AND movePermit;
Q_MotorDown := (state = E_CellState#MOVING_DOWN) AND movePermit AND (NOT Q_MotorUp);
Q_BrakeRelease := (Q_MotorUp OR Q_MotorDown) AND I_DoorLockClosedOk;

IF Q_MotorUp OR Q_MotorDown THEN
    IF slowOnly OR (ABS(targetHeight - AI_CarHeightM) <= SLOWDOWN_DISTANCE_M) THEN
        AQ_DriveSpeedPct := LIMIT(DRIVE_SPEED_MIN_PCT, DRIVE_LEVEL_PCT, DRIVE_SPEED_MAX_PCT);
    ELSE
        AQ_DriveSpeedPct := LIMIT(DRIVE_SPEED_MIN_PCT, DRIVE_CRUISE_PCT, DRIVE_SPEED_MAX_PCT);
    END_IF;
ELSE
    AQ_DriveSpeedPct := DRIVE_STOP_PCT;
END_IF;

Q_DoorCloseCmd := (state = E_CellState#DOOR_CLOSING) AND (NOT overload)
                  AND I_EStopOk AND I_StopOk AND I_OvertravelOk;
Q_DoorOpenCmd := ((state = E_CellState#DOOR_OPENING)
                  OR (state = E_CellState#UNLOAD_DWELL)
                  OR ((state = E_CellState#DOOR_CLOSING) AND overload))
                 AND (currentFloor <> 0) AND I_EStopOk AND I_OvertravelOk
                 AND (NOT Q_DoorCloseCmd);

Q_OverloadBuzzer := overload;
Q_Buzzer := overload OR (alarmActive AND blink);
Q_TowerRed := alarmActive OR overload;
Q_TowerGreen := (state <> E_CellState#IDLE) AND (NOT Q_TowerRed);
Q_TowerYellow := (state = E_CellState#IDLE) AND (NOT Q_TowerRed);

END_PROGRAM