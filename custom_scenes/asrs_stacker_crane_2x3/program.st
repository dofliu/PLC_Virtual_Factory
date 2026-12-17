TYPE E_CellState :
(
    IDLE            := 0,
    CHECK_HOME      := 5,
    WAIT_BOX        := 10,
    PICK_EXTEND     := 15,
    PICK_LIFT       := 20,
    PICK_RETRACT    := 25,
    MOVE_TO_DEST    := 30,
    PLACE_EXTEND    := 35,
    PLACE_LOWER     := 40,
    PLACE_RETRACT   := 45,
    RETURN_HOME     := 50,
    RACK_FULL       := 60,
    CLEAR_PREPARE   := 65,
    CLEAR_MOVE      := 70,
    CLEAR_DISCHARGE := 75,
    CLEAR_FINISH    := 80,
    ALARM           := 90
);
END_TYPE

PROGRAM ASRS_StackerCrane

VAR_INPUT
    (* 標準電控盤 *)
    I_StartPB : BOOL;
    I_StopOk : BOOL;
    I_ResetPB : BOOL;
    I_EStopOk : BOOL;

    (* 操作面板 *)
    I_ClearRackPB : BOOL;

    (* CPU 本體數位輸入 *)
    I_InfeedPE : BOOL;
    I_ForkHome : BOOL;
    I_ForkEnd : BOOL;
    I_ForkLoad : BOOL;
    I_ServoReady : BOOL;
    I_ServoOverload : BOOL;
    I_LiftJam : BOOL;
    I_OutfeedReady : BOOL;
    I_AxisStandstill : BOOL;

    (* SM 1221 DI8：儲位占用及安全聯鎖回饋 *)
    I_Slot1Occupied : BOOL;
    I_Slot2Occupied : BOOL;
    I_Slot3Occupied : BOOL;
    I_Slot4Occupied : BOOL;
    I_Slot5Occupied : BOOL;
    I_Slot6Occupied : BOOL;
    I_SafetyReady : BOOL;
    I_LiftBrakeReady : BOOL;

    (* SM 1231 AI4：已換算成工程單位的編碼器回饋 *)
    I_XPosition_mm : REAL;
    I_ZHeight_mm : REAL;

    (* 類比模組通道診斷 *)
    I_XEncoderValid : BOOL;
    I_ZEncoderValid : BOOL;
END_VAR

VAR_OUTPUT
    (* 標準三色燈塔 *)
    Q_TowerGreen : BOOL;
    Q_TowerYellow : BOOL;
    Q_TowerRed : BOOL;
    Q_Buzzer : BOOL;

    (* 入庫輸送台：正轉入庫、反轉出庫 *)
    Q_InfeedConveyor : BOOL;
    Q_OutfeedConveyor : BOOL;

    (* 水平及垂直定位伺服介面 *)
    Q_ServoEnable : BOOL;
    Q_XMoveEnable : BOOL;
    Q_ZMoveEnable : BOOL;
    Q_XTarget_mm : REAL;
    Q_ZTarget_mm : REAL;

    (* 貨叉伸縮控制 *)
    Q_ForkExtend : BOOL;
    Q_ForkRetract : BOOL;

    (* 升降軸煞車釋放請求 *)
    Q_LiftBrakeRelease : BOOL;

    (* 工作站狀態介面 *)
    Q_AutoRunning : BOOL;
    Q_RackFull : BOOL;
    Q_RackEmpty : BOOL;
    Q_ClearActive : BOOL;
    Q_AlarmActive : BOOL;
    Q_AlarmCode : INT;
    Q_TargetSlot : INT;
    Q_StoredCount : INT;
    Q_CycleCount : DINT;
    Q_ClearCount : DINT;
    Q_StateNo : INT;

    (* 儲位占用狀態 *)
    Q_Slot1Occupied : BOOL;
    Q_Slot2Occupied : BOOL;
    Q_Slot3Occupied : BOOL;
    Q_Slot4Occupied : BOOL;
    Q_Slot5Occupied : BOOL;
    Q_Slot6Occupied : BOOL;
END_VAR

VAR
    (* ========================================================= *)
    (* 核心狀態與統計                                             *)
    (* ========================================================= *)
    state : E_CellState;
    savedState : E_CellState;
    AlarmCode : INT;
    C_CycleCount : DINT;
    alarmActive : BOOL;
    blink : BOOL;

    C_ClearCount : DINT;
    storedCount : INT;
    actualCount : INT;
    targetSlot : INT;

    initialized : BOOL;
    runLatch : BOOL;
    paused : BOOL;
    clearMode : BOOL;
    clearRequest : BOOL;
    inventoryValid : BOOL;
    inventoryMatch : BOOL;
    inventoryIndependent : BOOL;
    targetOccupied : BOOL;
    targetValid : BOOL;

    (* ========================================================= *)
    (* 按鈕邊緣偵測                                               *)
    (* ========================================================= *)
    rtStart : R_TRIG;
    rtReset : R_TRIG;
    rtClear : R_TRIG;

    (* ========================================================= *)
    (* 安全及動作許可                                             *)
    (* ========================================================= *)
    safetyOK : BOOL;
    encoderOK : BOOL;
    positionRangeOK : BOOL;
    motionPermit : BOOL;
    processEnable : BOOL;
    forkRetracted : BOOL;
    forkExtended : BOOL;
    forkConflict : BOOL;
    travelState : BOOL;
    transferState : BOOL;
    loadedTravelState : BOOL;
    emptyTravelState : BOOL;
    transferAlignmentOK : BOOL;
    sourceAlignmentOK : BOOL;
    destAlignmentOK : BOOL;
    sourceReady : BOOL;
    destinationReady : BOOL;
    sourceReleased : BOOL;
    destinationReceived : BOOL;

    (* ========================================================= *)
    (* 機械座標，單位 mm                                         *)
    (*                                                           *)
    (* 入庫台：X=0，Z=100                                        *)
    (* 第一層：1=400/100，2=800/100，3=1200/100                  *)
    (* 第二層：4=400/500，5=800/500，6=1200/500                  *)
    (* 貨叉取放升降差：60 mm                                     *)
    (*                                                           *)
    (* 滿架後按清空鍵，以 6 至 1 的順序實際取出料箱，             *)
    (* 搬回左側輸送台並反轉送出，不直接清除儲位記憶。             *)
    (* ========================================================= *)
    homeX : REAL;
    homeZ : REAL;
    liftOffset : REAL;
    xTolerance : REAL;
    zTolerance : REAL;

    rackX : REAL;
    rackZ : REAL;
    sourceX : REAL;
    sourceZ : REAL;
    destX : REAL;
    destZ : REAL;

    requestedX : REAL;
    requestedZ : REAL;

    atHomeX : BOOL;
    atHomeZ : BOOL;
    atHome : BOOL;
    atSourceX : BOOL;
    atSourceLow : BOOL;
    atSourceHigh : BOOL;
    atDestX : BOOL;
    atDestLow : BOOL;
    atDestHigh : BOOL;

    (* ========================================================= *)
    (* 內部動作請求                                               *)
    (* ========================================================= *)
    cmdXMove : BOOL;
    cmdZMove : BOOL;
    cmdExtend : BOOL;
    cmdRetract : BOOL;
    cmdInfeed : BOOL;
    cmdOutfeed : BOOL;
    cmdServo : BOOL;
    cmdBrakeRelease : BOOL;

    (* ========================================================= *)
    (* 各步驟獨立最短穩定時間                                     *)
    (* 不以計時器取代位置、貨叉及料箱實體感測回饋。                 *)
    (* 標準入庫循環最短動作時間約 2.9 秒。                         *)
    (* ========================================================= *)
    tHomeStable : TON;
    tBoxStable : TON;
    tPickExtendStable : TON;
    tPickLiftStable : TON;
    tPickRetractStable : TON;
    tMoveDestStable : TON;
    tPlaceExtendStable : TON;
    tPlaceLowerStable : TON;
    tPlaceRetractStable : TON;
    tReturnStable : TON;
    tClearPrepareStable : TON;
    tClearMoveStable : TON;
    tDischargeStable : TON;
    tClearFinishStable : TON;

    (* ========================================================= *)
    (* 各步驟獨立逾時計時器                                       *)
    (* ========================================================= *)
    tHomeTimeout : TON;
    tPickExtendTimeout : TON;
    tPickLiftTimeout : TON;
    tPickRetractTimeout : TON;
    tMoveDestTimeout : TON;
    tPlaceExtendTimeout : TON;
    tPlaceLowerTimeout : TON;
    tPlaceRetractTimeout : TON;
    tReturnTimeout : TON;
    tClearMoveTimeout : TON;
    tDischargeTimeout : TON;
    tClearFinishTimeout : TON;

    (* 診斷及燈塔計時 *)
    tBlink : TON;
    tServoReadyTimeout : TON;
    tInventoryMismatch : TON;
    tForkConflict : TON;
    tLoadLost : TON;
    tLiftBrakeTimeout : TON;
END_VAR


(* ============================================================= *)
(* 01. 固定機械參數                                               *)
(* ============================================================= *)

homeX := 0.0;
homeZ := 100.0;
liftOffset := 60.0;
xTolerance := 3.0;
zTolerance := 3.0;


(* ============================================================= *)
(* 02. 按鈕邊緣偵測                                               *)
(* ============================================================= *)

rtStart(CLK := I_StartPB);
rtReset(CLK := I_ResetPB);
rtClear(CLK := I_ClearRackPB);


(* ============================================================= *)
(* 03. 燈塔閃爍時基                                               *)
(* ============================================================= *)

tBlink(
    IN := NOT tBlink.Q,
    PT := T#500ms
);

IF tBlink.Q THEN
    blink := NOT blink;
END_IF;


(* ============================================================= *)
(* 04. 儲位實體占用回饋                                           *)
(* ============================================================= *)

actualCount := 0;

IF I_Slot1Occupied THEN
    actualCount := actualCount + 1;
END_IF;

IF I_Slot2Occupied THEN
    actualCount := actualCount + 1;
END_IF;

IF I_Slot3Occupied THEN
    actualCount := actualCount + 1;
END_IF;

IF I_Slot4Occupied THEN
    actualCount := actualCount + 1;
END_IF;

IF I_Slot5Occupied THEN
    actualCount := actualCount + 1;
END_IF;

IF I_Slot6Occupied THEN
    actualCount := actualCount + 1;
END_IF;


(* 儲位必須由 1 至 6 依序連續占用。 *)

inventoryValid :=
    ((NOT I_Slot2Occupied) OR I_Slot1Occupied)
    AND ((NOT I_Slot3Occupied) OR I_Slot2Occupied)
    AND ((NOT I_Slot4Occupied) OR I_Slot3Occupied)
    AND ((NOT I_Slot5Occupied) OR I_Slot4Occupied)
    AND ((NOT I_Slot6Occupied) OR I_Slot5Occupied);


(* ============================================================= *)
(* 05. 首次掃描初始化                                             *)
(* ============================================================= *)

IF NOT initialized THEN
    state := E_CellState#IDLE;
    savedState := E_CellState#IDLE;

    AlarmCode := 0;
    alarmActive := FALSE;

    C_CycleCount := 0;
    C_ClearCount := 0;

    storedCount := actualCount;
    targetSlot := 1;

    runLatch := FALSE;
    paused := FALSE;
    clearMode := FALSE;
    clearRequest := FALSE;

    initialized := TRUE;
END_IF;


(* ============================================================= *)
(* 06. 安全回饋與編碼器診斷                                       *)
(* ============================================================= *)

encoderOK :=
    I_XEncoderValid
    AND I_ZEncoderValid;

positionRangeOK :=
    (I_XPosition_mm >= -20.0)
    AND (I_XPosition_mm <= 1250.0)
    AND (I_ZHeight_mm >= 50.0)
    AND (I_ZHeight_mm <= 600.0);

forkConflict :=
    I_ForkHome AND I_ForkEnd;

forkRetracted :=
    I_ForkHome AND NOT I_ForkEnd;

forkExtended :=
    I_ForkEnd AND NOT I_ForkHome;

safetyOK :=
    I_EStopOk
    AND I_SafetyReady
    AND NOT I_ServoOverload
    AND NOT I_LiftJam
    AND encoderOK
    AND positionRangeOK
    AND NOT forkConflict;

atHomeX :=
    ABS(I_XPosition_mm - homeX) <= xTolerance;

atHomeZ :=
    ABS(I_ZHeight_mm - homeZ) <= zTolerance;

atHome :=
    atHomeX
    AND atHomeZ
    AND I_AxisStandstill;


(* ============================================================= *)
(* 07. 操作控制                                                   *)
(* ============================================================= *)

IF NOT I_StopOk THEN
    IF runLatch THEN
        paused := TRUE;
    END_IF;

    runLatch := FALSE;
END_IF;


(* 停止後須重新按啟動，不允許自行恢復運轉。 *)

IF rtStart.Q
    AND I_StopOk
    AND safetyOK
    AND NOT alarmActive THEN

    IF state = E_CellState#IDLE THEN

        IF inventoryValid
            AND forkRetracted
            AND NOT I_ForkLoad THEN

            storedCount := actualCount;
            clearMode := FALSE;
            clearRequest := FALSE;

            runLatch := TRUE;
            paused := FALSE;

            state := E_CellState#CHECK_HOME;

        ELSE

            IF NOT inventoryValid THEN
                AlarmCode := 110;
            ELSIF NOT forkRetracted THEN
                AlarmCode := 104;
            ELSE
                AlarmCode := 111;
            END_IF;

            alarmActive := TRUE;

        END_IF;

    ELSIF state <> E_CellState#ALARM THEN

        runLatch := TRUE;
        paused := FALSE;

    END_IF;

END_IF;


(* 清空操作僅允許在滿架待機狀態發起。 *)

IF rtClear.Q
    AND (state = E_CellState#RACK_FULL)
    AND I_StopOk
    AND safetyOK
    AND NOT alarmActive
    AND forkRetracted
    AND NOT I_ForkLoad
    AND inventoryValid
    AND (actualCount = 6) THEN

    clearRequest := TRUE;
    clearMode := TRUE;
    runLatch := TRUE;
    paused := FALSE;

    targetSlot := 6;

    state := E_CellState#CLEAR_PREPARE;

END_IF;


(* ============================================================= *)
(* 08. 依據目前工作模式選擇儲位                                   *)
(* ============================================================= *)

IF NOT clearMode THEN

    IF (state = E_CellState#WAIT_BOX)
        OR (state = E_CellState#CHECK_HOME)
        OR (state = E_CellState#IDLE) THEN

        IF storedCount < 6 THEN
            targetSlot := storedCount + 1;
        ELSE
            targetSlot := 6;
        END_IF;

    END_IF;

ELSE

    IF state = E_CellState#CLEAR_PREPARE THEN

        IF storedCount > 0 THEN
            targetSlot := storedCount;
        END_IF;

    END_IF;

END_IF;


(* ============================================================= *)
(* 09. 2 層 × 3 列儲位座標映射                                   *)
(* ============================================================= *)

targetValid := TRUE;
targetOccupied := FALSE;

rackX := 400.0;
rackZ := 100.0;

CASE targetSlot OF

    1:
        rackX := 400.0;
        rackZ := 100.0;
        targetOccupied := I_Slot1Occupied;

    2:
        rackX := 800.0;
        rackZ := 100.0;
        targetOccupied := I_Slot2Occupied;

    3:
        rackX := 1200.0;
        rackZ := 100.0;
        targetOccupied := I_Slot3Occupied;

    4:
        rackX := 400.0;
        rackZ := 500.0;
        targetOccupied := I_Slot4Occupied;

    5:
        rackX := 800.0;
        rackZ := 500.0;
        targetOccupied := I_Slot5Occupied;

    6:
        rackX := 1200.0;
        rackZ := 500.0;
        targetOccupied := I_Slot6Occupied;

ELSE

    targetValid := FALSE;

END_CASE;


(* ============================================================= *)
(* 10. 入庫／清空模式來源與目的地交換                             *)
(* ============================================================= *)

IF clearMode THEN

    sourceX := rackX;
    sourceZ := rackZ;

    destX := homeX;
    destZ := homeZ;

    sourceReady :=
        targetOccupied
        AND NOT I_ForkLoad;

    destinationReady :=
        NOT I_InfeedPE
        AND I_OutfeedReady;

    sourceReleased :=
        NOT targetOccupied;

    destinationReceived :=
        I_InfeedPE;

ELSE

    sourceX := homeX;
    sourceZ := homeZ;

    destX := rackX;
    destZ := rackZ;

    sourceReady :=
        I_InfeedPE
        AND NOT I_ForkLoad;

    destinationReady :=
        NOT targetOccupied;

    sourceReleased :=
        NOT I_InfeedPE;

    destinationReceived :=
        targetOccupied;

END_IF;


(* ============================================================= *)
(* 11. 位置閉環判斷                                               *)
(* ============================================================= *)

atSourceX :=
    ABS(I_XPosition_mm - sourceX) <= xTolerance;

atSourceLow :=
    ABS(I_ZHeight_mm - sourceZ) <= zTolerance;

atSourceHigh :=
    ABS(I_ZHeight_mm - (sourceZ + liftOffset)) <= zTolerance;

atDestX :=
    ABS(I_XPosition_mm - destX) <= xTolerance;

atDestLow :=
    ABS(I_ZHeight_mm - destZ) <= zTolerance;

atDestHigh :=
    ABS(I_ZHeight_mm - (destZ + liftOffset)) <= zTolerance;


sourceAlignmentOK :=
    atSourceX
    AND (I_ZHeight_mm >= (sourceZ - zTolerance))
    AND (I_ZHeight_mm <= (sourceZ + liftOffset + zTolerance));

destAlignmentOK :=
    atDestX
    AND (I_ZHeight_mm >= (destZ - zTolerance))
    AND (I_ZHeight_mm <= (destZ + liftOffset + zTolerance));


(* ============================================================= *)
(* 12. 狀態分類及機構安全互鎖                                     *)
(* ============================================================= *)

travelState :=
    (state = E_CellState#CHECK_HOME)
    OR (state = E_CellState#MOVE_TO_DEST)
    OR (state = E_CellState#RETURN_HOME)
    OR (state = E_CellState#CLEAR_MOVE)
    OR (state = E_CellState#CLEAR_FINISH);

transferState :=
    (state = E_CellState#PICK_LIFT)
    OR (state = E_CellState#PLACE_LOWER);

loadedTravelState :=
    (state = E_CellState#MOVE_TO_DEST)
    OR (state = E_CellState#PLACE_EXTEND);

emptyTravelState :=
    (state = E_CellState#CHECK_HOME)
    OR (state = E_CellState#RETURN_HOME)
    OR (state = E_CellState#CLEAR_MOVE)
    OR (state = E_CellState#CLEAR_FINISH);

transferAlignmentOK :=
    ((state = E_CellState#PICK_LIFT)
        AND sourceAlignmentOK)
    OR
    ((state = E_CellState#PLACE_LOWER)
        AND destAlignmentOK);


(* ============================================================= *)
(* 13. 儲位一致性診斷                                             *)
(* 取放期間允許目標儲位占用狀態改變，其餘儲位不可異常改變。       *)
(* ============================================================= *)

inventoryMatch :=
    inventoryValid
    AND (actualCount = storedCount);

inventoryIndependent := TRUE;

IF targetSlot <> 1 THEN
    IF I_Slot1Occupied <> (storedCount >= 1) THEN
        inventoryIndependent := FALSE;
    END_IF;
END_IF;

IF targetSlot <> 2 THEN
    IF I_Slot2Occupied <> (storedCount >= 2) THEN
        inventoryIndependent := FALSE;
    END_IF;
END_IF;

IF targetSlot <> 3 THEN
    IF I_Slot3Occupied <> (storedCount >= 3) THEN
        inventoryIndependent := FALSE;
    END_IF;
END_IF;

IF targetSlot <> 4 THEN
    IF I_Slot4Occupied <> (storedCount >= 4) THEN
        inventoryIndependent := FALSE;
    END_IF;
END_IF;

IF targetSlot <> 5 THEN
    IF I_Slot5Occupied <> (storedCount >= 5) THEN
        inventoryIndependent := FALSE;
    END_IF;
END_IF;

IF targetSlot <> 6 THEN
    IF I_Slot6Occupied <> (storedCount >= 6) THEN
        inventoryIndependent := FALSE;
    END_IF;
END_IF;


(* ============================================================= *)
(* 14. 動作許可                                                   *)
(* ============================================================= *)

motionPermit :=
    runLatch
    AND I_StopOk
    AND safetyOK
    AND NOT alarmActive
    AND (state <> E_CellState#ALARM);

processEnable :=
    motionPermit
    AND I_ServoReady;


(* ============================================================= *)
(* 15. 診斷計時器                                                 *)
(* ============================================================= *)

tServoReadyTimeout(
    IN := motionPermit
        AND NOT I_ServoReady
        AND (state <> E_CellState#IDLE)
        AND (state <> E_CellState#RACK_FULL),
    PT := T#3s
);

tInventoryMismatch(
    IN := motionPermit
        AND (state <> E_CellState#IDLE)
        AND NOT inventoryIndependent,
    PT := T#150ms
);

tForkConflict(
    IN := forkConflict,
    PT := T#50ms
);

tLoadLost(
    IN := processEnable
        AND loadedTravelState
        AND NOT I_ForkLoad,
    PT := T#50ms
);

tLiftBrakeTimeout(
    IN := processEnable
        AND NOT I_LiftBrakeReady
        AND (travelState OR transferState),
    PT := T#2s
);


(* ============================================================= *)
(* 16. 各動作步驟獨立最短時間計時器                               *)
(* 每一個 TON 實例僅由自己的狀態驅動。                            *)
(* ============================================================= *)

tHomeStable(
    IN := processEnable
        AND (state = E_CellState#CHECK_HOME)
        AND atHome
        AND forkRetracted,
    PT := T#100ms
);

tBoxStable(
    IN := processEnable
        AND (state = E_CellState#WAIT_BOX)
        AND I_InfeedPE
        AND atHome
        AND forkRetracted,
    PT := T#100ms
);

tPickExtendStable(
    IN := processEnable
        AND (state = E_CellState#PICK_EXTEND),
    PT := T#300ms
);

tPickLiftStable(
    IN := processEnable
        AND (state = E_CellState#PICK_LIFT),
    PT := T#300ms
);

tPickRetractStable(
    IN := processEnable
        AND (state = E_CellState#PICK_RETRACT),
    PT := T#300ms
);

tMoveDestStable(
    IN := processEnable
        AND (state = E_CellState#MOVE_TO_DEST),
    PT := T#500ms
);

tPlaceExtendStable(
    IN := processEnable
        AND (state = E_CellState#PLACE_EXTEND),
    PT := T#300ms
);

tPlaceLowerStable(
    IN := processEnable
        AND (state = E_CellState#PLACE_LOWER),
    PT := T#300ms
);

tPlaceRetractStable(
    IN := processEnable
        AND (state = E_CellState#PLACE_RETRACT),
    PT := T#300ms
);

tReturnStable(
    IN := processEnable
        AND (state = E_CellState#RETURN_HOME),
    PT := T#500ms
);

tClearPrepareStable(
    IN := processEnable
        AND (state = E_CellState#CLEAR_PREPARE)
        AND atHome
        AND forkRetracted
        AND NOT I_InfeedPE
        AND I_OutfeedReady,
    PT := T#150ms
);

tClearMoveStable(
    IN := processEnable
        AND (state = E_CellState#CLEAR_MOVE),
    PT := T#500ms
);

tDischargeStable(
    IN := processEnable
        AND (state = E_CellState#CLEAR_DISCHARGE)
        AND NOT I_InfeedPE
        AND forkRetracted,
    PT := T#250ms
);

tClearFinishStable(
    IN := processEnable
        AND (state = E_CellState#CLEAR_FINISH)
        AND atHome
        AND forkRetracted
        AND NOT I_InfeedPE,
    PT := T#200ms
);


(* ============================================================= *)
(* 17. 各步驟獨立逾時保護                                         *)
(* ============================================================= *)

tHomeTimeout(
    IN := processEnable
        AND (state = E_CellState#CHECK_HOME),
    PT := T#5s
);

tPickExtendTimeout(
    IN := processEnable
        AND (state = E_CellState#PICK_EXTEND),
    PT := T#2s
);

tPickLiftTimeout(
    IN := processEnable
        AND (state = E_CellState#PICK_LIFT),
    PT := T#2s
);

tPickRetractTimeout(
    IN := processEnable
        AND (state = E_CellState#PICK_RETRACT),
    PT := T#2s
);

tMoveDestTimeout(
    IN := processEnable
        AND (state = E_CellState#MOVE_TO_DEST),
    PT := T#5s
);

tPlaceExtendTimeout(
    IN := processEnable
        AND (state = E_CellState#PLACE_EXTEND),
    PT := T#2s
);

tPlaceLowerTimeout(
    IN := processEnable
        AND (state = E_CellState#PLACE_LOWER),
    PT := T#2s
);

tPlaceRetractTimeout(
    IN := processEnable
        AND (state = E_CellState#PLACE_RETRACT),
    PT := T#2s
);

tReturnTimeout(
    IN := processEnable
        AND (state = E_CellState#RETURN_HOME),
    PT := T#5s
);

tClearMoveTimeout(
    IN := processEnable
        AND (state = E_CellState#CLEAR_MOVE),
    PT := T#5s
);

tDischargeTimeout(
    IN := processEnable
        AND (state = E_CellState#CLEAR_DISCHARGE)
        AND I_OutfeedReady,
    PT := T#5s
);

tClearFinishTimeout(
    IN := processEnable
        AND (state = E_CellState#CLEAR_FINISH),
    PT := T#5s
);


(* ============================================================= *)
(* 18. 全域警報與異常保護                                         *)
(* ============================================================= *)

IF NOT alarmActive THEN

    IF NOT I_EStopOk THEN

        AlarmCode := 101;
        alarmActive := TRUE;

    ELSIF I_ServoOverload THEN

        AlarmCode := 102;
        alarmActive := TRUE;

    ELSIF I_LiftJam THEN

        AlarmCode := 103;
        alarmActive := TRUE;

    ELSIF runLatch
        AND travelState
        AND NOT forkRetracted THEN

        AlarmCode := 104;
        alarmActive := TRUE;

    ELSIF tForkConflict.Q THEN

        AlarmCode := 105;
        alarmActive := TRUE;

    ELSIF NOT encoderOK THEN

        AlarmCode := 106;
        alarmActive := TRUE;

    ELSIF NOT positionRangeOK THEN

        AlarmCode := 107;
        alarmActive := TRUE;

    ELSIF tServoReadyTimeout.Q THEN

        AlarmCode := 108;
        alarmActive := TRUE;

    ELSIF NOT I_SafetyReady THEN

        AlarmCode := 109;
        alarmActive := TRUE;

    ELSIF tInventoryMismatch.Q THEN

        AlarmCode := 110;
        alarmActive := TRUE;

    ELSIF runLatch
        AND emptyTravelState
        AND I_ForkLoad THEN

        AlarmCode := 111;
        alarmActive := TRUE;

    ELSIF tLoadLost.Q THEN

        AlarmCode := 112;
        alarmActive := TRUE;

    ELSIF runLatch
        AND transferState
        AND NOT forkExtended THEN

        AlarmCode := 113;
        alarmActive := TRUE;

    ELSIF runLatch
        AND transferState
        AND NOT transferAlignmentOK THEN

        AlarmCode := 114;
        alarmActive := TRUE;

    ELSIF tLiftBrakeTimeout.Q THEN

        AlarmCode := 115;
        alarmActive := TRUE;

    ELSIF runLatch
        AND NOT targetValid THEN

        AlarmCode := 116;
        alarmActive := TRUE;

    ELSIF tHomeTimeout.Q THEN

        AlarmCode := 201;
        alarmActive := TRUE;

    ELSIF tPickExtendTimeout.Q THEN

        AlarmCode := 202;
        alarmActive := TRUE;

    ELSIF tPickLiftTimeout.Q THEN

        AlarmCode := 203;
        alarmActive := TRUE;

    ELSIF tPickRetractTimeout.Q THEN

        AlarmCode := 204;
        alarmActive := TRUE;

    ELSIF tMoveDestTimeout.Q THEN

        AlarmCode := 205;
        alarmActive := TRUE;

    ELSIF tPlaceExtendTimeout.Q THEN

        AlarmCode := 206;
        alarmActive := TRUE;

    ELSIF tPlaceLowerTimeout.Q THEN

        AlarmCode := 207;
        alarmActive := TRUE;

    ELSIF tPlaceRetractTimeout.Q THEN

        AlarmCode := 208;
        alarmActive := TRUE;

    ELSIF tReturnTimeout.Q THEN

        AlarmCode := 209;
        alarmActive := TRUE;

    ELSIF tClearMoveTimeout.Q THEN

        AlarmCode := 210;
        alarmActive := TRUE;

    ELSIF tDischargeTimeout.Q THEN

        AlarmCode := 211;
        alarmActive := TRUE;

    ELSIF tClearFinishTimeout.Q THEN

        AlarmCode := 212;
        alarmActive := TRUE;

    END_IF;

END_IF;


(* ============================================================= *)
(* 19. 警報鎖存與手動復歸                                         *)
(* 復歸只解除警報，不直接重新啟動。                               *)
(* ============================================================= *)

IF alarmActive
    AND (state <> E_CellState#ALARM) THEN

    savedState := state;
    state := E_CellState#ALARM;

    runLatch := FALSE;
    paused := TRUE;

END_IF;


IF (state = E_CellState#ALARM)
    AND rtReset.Q
    AND I_StopOk
    AND safetyOK
    AND I_AxisStandstill THEN

    IF savedState = E_CellState#IDLE THEN

        IF inventoryValid
            AND forkRetracted
            AND NOT I_ForkLoad THEN

            storedCount := actualCount;

            AlarmCode := 0;
            alarmActive := FALSE;
            paused := FALSE;
            runLatch := FALSE;

            clearMode := FALSE;
            clearRequest := FALSE;

            state := E_CellState#IDLE;

        END_IF;

    ELSIF savedState = E_CellState#RACK_FULL THEN

        IF inventoryValid
            AND (actualCount = 6)
            AND forkRetracted
            AND NOT I_ForkLoad THEN

            storedCount := 6;

            AlarmCode := 0;
            alarmActive := FALSE;
            paused := FALSE;
            runLatch := FALSE;

            state := E_CellState#RACK_FULL;

        END_IF;

    ELSE

        IF inventoryIndependent THEN

            AlarmCode := 0;
            alarmActive := FALSE;
            paused := TRUE;
            runLatch := FALSE;

            state := savedState;

        END_IF;

    END_IF;

END_IF;


(* ============================================================= *)
(* 20. 每次掃描初始化動作請求                                     *)
(* ============================================================= *)

cmdXMove := FALSE;
cmdZMove := FALSE;
cmdExtend := FALSE;
cmdRetract := FALSE;
cmdInfeed := FALSE;
cmdOutfeed := FALSE;
cmdServo := FALSE;
cmdBrakeRelease := FALSE;

requestedX := I_XPosition_mm;
requestedZ := I_ZHeight_mm;

motionPermit :=
    runLatch
    AND I_StopOk
    AND safetyOK
    AND NOT alarmActive
    AND (state <> E_CellState#ALARM);

processEnable :=
    motionPermit
    AND I_ServoReady;

IF motionPermit
    AND (state <> E_CellState#IDLE)
    AND (state <> E_CellState#RACK_FULL) THEN

    cmdServo := TRUE;

END_IF;


(* ============================================================= *)
(* 21. 主循環狀態機                                               *)
(* ============================================================= *)

CASE state OF

    (* --------------------------------------------------------- *)
    E_CellState#IDLE:
    (* --------------------------------------------------------- *)

        runLatch := FALSE;
        paused := FALSE;

        clearMode := FALSE;
        clearRequest := FALSE;

        IF inventoryValid THEN
            storedCount := actualCount;
        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#CHECK_HOME:
    (* 啟動後確認空貨叉縮回、水平及升降軸返回入庫位置。           *)
    (* --------------------------------------------------------- *)

        requestedX := homeX;
        requestedZ := homeZ;

        IF processEnable THEN

            IF forkRetracted
                AND NOT I_ForkLoad THEN

                cmdXMove := NOT atHomeX;
                cmdZMove := NOT atHomeZ;
                cmdBrakeRelease := NOT atHomeZ;

                IF tHomeStable.Q
                    AND atHome
                    AND inventoryMatch THEN

                    IF storedCount >= 6 THEN

                        state := E_CellState#RACK_FULL;
                        runLatch := FALSE;

                    ELSE

                        targetSlot := storedCount + 1;
                        state := E_CellState#WAIT_BOX;

                    END_IF;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#WAIT_BOX:
    (* 等待入庫料箱，光電感測到位後停止輸送。                     *)
    (* --------------------------------------------------------- *)

        requestedX := homeX;
        requestedZ := homeZ;

        IF processEnable THEN

            IF storedCount >= 6 THEN

                state := E_CellState#RACK_FULL;
                runLatch := FALSE;

            ELSIF NOT inventoryMatch THEN

                AlarmCode := 110;
                alarmActive := TRUE;

            ELSIF NOT atHome THEN

                AlarmCode := 117;
                alarmActive := TRUE;

            ELSIF NOT forkRetracted THEN

                AlarmCode := 104;
                alarmActive := TRUE;

            ELSIF I_ForkLoad THEN

                AlarmCode := 111;
                alarmActive := TRUE;

            ELSIF targetOccupied THEN

                AlarmCode := 118;
                alarmActive := TRUE;

            ELSE

                cmdInfeed := NOT I_InfeedPE;

                IF tBoxStable.Q
                    AND sourceReady
                    AND destinationReady
                    AND targetValid
                    AND atHome
                    AND forkRetracted THEN

                    cmdInfeed := FALSE;
                    state := E_CellState#PICK_EXTEND;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#PICK_EXTEND:
    (* 貨叉於來源位置低位伸出，必須取得伸出極限。                 *)
    (* --------------------------------------------------------- *)

        requestedX := sourceX;
        requestedZ := sourceZ;

        IF processEnable THEN

            IF NOT atSourceX
                OR NOT atSourceLow
                OR NOT I_AxisStandstill THEN

                AlarmCode := 119;
                alarmActive := TRUE;

            ELSIF NOT sourceReady THEN

                AlarmCode := 120;
                alarmActive := TRUE;

            ELSE

                cmdExtend := NOT forkExtended;

                IF tPickExtendStable.Q
                    AND forkExtended
                    AND atSourceX
                    AND atSourceLow
                    AND sourceReady THEN

                    cmdExtend := FALSE;
                    state := E_CellState#PICK_LIFT;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#PICK_LIFT:
    (* 貨叉完全伸出後，僅允許來源位置的受限垂直取料動作。         *)
    (* --------------------------------------------------------- *)

        requestedX := sourceX;
        requestedZ := sourceZ + liftOffset;

        IF processEnable THEN

            IF forkExtended
                AND sourceAlignmentOK THEN

                cmdBrakeRelease := NOT atSourceHigh;
                cmdZMove := NOT atSourceHigh;

                IF tPickLiftStable.Q
                    AND atSourceHigh
                    AND atSourceX
                    AND I_AxisStandstill
                    AND forkExtended
                    AND I_ForkLoad THEN

                    cmdZMove := FALSE;
                    cmdBrakeRelease := FALSE;

                    state := E_CellState#PICK_RETRACT;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#PICK_RETRACT:
    (* 帶料縮回，確認貨叉原點、貨叉有料及來源位置已清空。         *)
    (* --------------------------------------------------------- *)

        requestedX := sourceX;
        requestedZ := sourceZ + liftOffset;

        IF processEnable THEN

            IF NOT atSourceX
                OR NOT atSourceHigh
                OR NOT I_AxisStandstill THEN

                AlarmCode := 119;
                alarmActive := TRUE;

            ELSIF NOT I_ForkLoad THEN

                AlarmCode := 112;
                alarmActive := TRUE;

            ELSE

                cmdRetract := NOT forkRetracted;

                IF tPickRetractStable.Q
                    AND forkRetracted
                    AND I_ForkLoad
                    AND sourceReleased
                    AND destinationReady THEN

                    cmdRetract := FALSE;

                    state := E_CellState#MOVE_TO_DEST;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#MOVE_TO_DEST:
    (* 貨叉完全縮回後，水平軸與升降軸同步定位至目的地高位。       *)
    (* --------------------------------------------------------- *)

        requestedX := destX;
        requestedZ := destZ + liftOffset;

        IF processEnable THEN

            IF NOT forkRetracted THEN

                AlarmCode := 104;
                alarmActive := TRUE;

            ELSIF NOT destinationReady THEN

                AlarmCode := 121;
                alarmActive := TRUE;

            ELSIF I_ForkLoad THEN

                cmdXMove := NOT atDestX;
                cmdZMove := NOT atDestHigh;
                cmdBrakeRelease := NOT atDestHigh;

                IF tMoveDestStable.Q
                    AND atDestX
                    AND atDestHigh
                    AND I_AxisStandstill
                    AND forkRetracted
                    AND I_ForkLoad
                    AND destinationReady THEN

                    cmdXMove := FALSE;
                    cmdZMove := FALSE;
                    cmdBrakeRelease := FALSE;

                    state := E_CellState#PLACE_EXTEND;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#PLACE_EXTEND:
    (* 在目的地高位伸出帶料貨叉。                                 *)
    (* --------------------------------------------------------- *)

        requestedX := destX;
        requestedZ := destZ + liftOffset;

        IF processEnable THEN

            IF NOT atDestX
                OR NOT atDestHigh
                OR NOT I_AxisStandstill THEN

                AlarmCode := 122;
                alarmActive := TRUE;

            ELSIF NOT I_ForkLoad THEN

                AlarmCode := 112;
                alarmActive := TRUE;

            ELSE

                cmdExtend := NOT forkExtended;

                IF tPlaceExtendStable.Q
                    AND forkExtended
                    AND atDestX
                    AND atDestHigh
                    AND I_ForkLoad THEN

                    cmdExtend := FALSE;

                    state := E_CellState#PLACE_LOWER;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#PLACE_LOWER:
    (* 貨叉完全伸出後，受限下降完成卸料。                         *)
    (* 必須同時確認目的地收到料箱及貨叉已無負載。                 *)
    (* --------------------------------------------------------- *)

        requestedX := destX;
        requestedZ := destZ;

        IF processEnable THEN

            IF forkExtended
                AND destAlignmentOK THEN

                cmdBrakeRelease := NOT atDestLow;
                cmdZMove := NOT atDestLow;

                IF tPlaceLowerStable.Q
                    AND atDestLow
                    AND atDestX
                    AND I_AxisStandstill
                    AND forkExtended
                    AND NOT I_ForkLoad
                    AND destinationReceived THEN

                    cmdZMove := FALSE;
                    cmdBrakeRelease := FALSE;

                    state := E_CellState#PLACE_RETRACT;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#PLACE_RETRACT:
    (* 空貨叉縮回後，才提交本次庫存變更。                         *)
    (* --------------------------------------------------------- *)

        requestedX := destX;
        requestedZ := destZ;

        IF processEnable THEN

            IF NOT atDestX
                OR NOT atDestLow
                OR NOT I_AxisStandstill THEN

                AlarmCode := 122;
                alarmActive := TRUE;

            ELSIF I_ForkLoad THEN

                AlarmCode := 123;
                alarmActive := TRUE;

            ELSIF NOT destinationReceived THEN

                AlarmCode := 124;
                alarmActive := TRUE;

            ELSE

                cmdRetract := NOT forkRetracted;

                IF tPlaceRetractStable.Q
                    AND forkRetracted
                    AND NOT I_ForkLoad
                    AND destinationReceived
                    AND inventoryValid THEN

                    cmdRetract := FALSE;

                    IF clearMode THEN

                        IF (storedCount > 0)
                            AND (actualCount = (storedCount - 1))
                            AND NOT targetOccupied
                            AND I_InfeedPE THEN

                            storedCount := storedCount - 1;

                            state := E_CellState#CLEAR_DISCHARGE;

                        END_IF;

                    ELSE

                        IF (storedCount < 6)
                            AND (actualCount = (storedCount + 1))
                            AND targetOccupied
                            AND (targetSlot = (storedCount + 1)) THEN

                            storedCount := storedCount + 1;

                            state := E_CellState#RETURN_HOME;

                        END_IF;

                    END_IF;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#RETURN_HOME:
    (* 空貨叉返回入庫台，完成一次完整入庫循環。                   *)
    (* --------------------------------------------------------- *)

        requestedX := homeX;
        requestedZ := homeZ;

        IF processEnable THEN

            IF forkRetracted
                AND NOT I_ForkLoad THEN

                cmdXMove := NOT atHomeX;
                cmdZMove := NOT atHomeZ;
                cmdBrakeRelease := NOT atHomeZ;

                IF tReturnStable.Q
                    AND atHome
                    AND forkRetracted
                    AND NOT I_ForkLoad
                    AND inventoryMatch THEN

                    cmdXMove := FALSE;
                    cmdZMove := FALSE;
                    cmdBrakeRelease := FALSE;

                    C_CycleCount := C_CycleCount + 1;

                    IF storedCount >= 6 THEN

                        targetSlot := 6;

                        runLatch := FALSE;
                        paused := FALSE;

                        state := E_CellState#RACK_FULL;

                    ELSE

                        targetSlot := storedCount + 1;

                        state := E_CellState#WAIT_BOX;

                    END_IF;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#RACK_FULL:
    (* 六格已滿，黃燈常亮，停止入庫並等待一鍵清空。               *)
    (* --------------------------------------------------------- *)

        runLatch := FALSE;
        paused := FALSE;

        requestedX := homeX;
        requestedZ := homeZ;

        IF NOT inventoryValid
            OR (actualCount <> 6) THEN

            AlarmCode := 125;
            alarmActive := TRUE;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#CLEAR_PREPARE:
    (* 清空前確認輸送台無料、下游可接收及貨叉位於安全原點。       *)
    (* --------------------------------------------------------- *)

        requestedX := homeX;
        requestedZ := homeZ;

        IF processEnable THEN

            IF NOT clearRequest THEN

                AlarmCode := 126;
                alarmActive := TRUE;

            ELSIF NOT inventoryMatch THEN

                AlarmCode := 110;
                alarmActive := TRUE;

            ELSIF storedCount <= 0 THEN

                state := E_CellState#CLEAR_FINISH;

            ELSIF NOT forkRetracted THEN

                AlarmCode := 104;
                alarmActive := TRUE;

            ELSIF I_ForkLoad THEN

                AlarmCode := 111;
                alarmActive := TRUE;

            ELSIF NOT atHome THEN

                AlarmCode := 117;
                alarmActive := TRUE;

            ELSE

                targetSlot := storedCount;

                IF tClearPrepareStable.Q
                    AND I_OutfeedReady
                    AND NOT I_InfeedPE
                    AND targetOccupied
                    AND forkRetracted
                    AND NOT I_ForkLoad THEN

                    state := E_CellState#CLEAR_MOVE;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#CLEAR_MOVE:
    (* 空貨叉前往最高編號的已占用位置，依 6 至 1 逆序取料。       *)
    (* --------------------------------------------------------- *)

        requestedX := sourceX;
        requestedZ := sourceZ;

        IF processEnable THEN

            IF NOT targetOccupied THEN

                AlarmCode := 127;
                alarmActive := TRUE;

            ELSIF I_InfeedPE THEN

                AlarmCode := 128;
                alarmActive := TRUE;

            ELSIF forkRetracted
                AND NOT I_ForkLoad THEN

                cmdXMove := NOT atSourceX;
                cmdZMove := NOT atSourceLow;
                cmdBrakeRelease := NOT atSourceLow;

                IF tClearMoveStable.Q
                    AND atSourceX
                    AND atSourceLow
                    AND I_AxisStandstill
                    AND forkRetracted
                    AND sourceReady
                    AND destinationReady THEN

                    cmdXMove := FALSE;
                    cmdZMove := FALSE;
                    cmdBrakeRelease := FALSE;

                    state := E_CellState#PICK_EXTEND;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#CLEAR_DISCHARGE:
    (* 料箱已回到左側輸送台，反轉輸送直到光電確認離開。           *)
    (* --------------------------------------------------------- *)

        requestedX := homeX;
        requestedZ := homeZ;

        IF processEnable THEN

            IF NOT atHome THEN

                AlarmCode := 117;
                alarmActive := TRUE;

            ELSIF NOT forkRetracted THEN

                AlarmCode := 104;
                alarmActive := TRUE;

            ELSIF I_ForkLoad THEN

                AlarmCode := 111;
                alarmActive := TRUE;

            ELSE

                cmdOutfeed :=
                    I_OutfeedReady
                    AND I_InfeedPE;

                IF tDischargeStable.Q
                    AND NOT I_InfeedPE
                    AND inventoryMatch
                    AND forkRetracted
                    AND NOT I_ForkLoad THEN

                    cmdOutfeed := FALSE;

                    C_ClearCount := C_ClearCount + 1;

                    IF storedCount > 0 THEN

                        targetSlot := storedCount;

                        state := E_CellState#CLEAR_PREPARE;

                    ELSE

                        state := E_CellState#CLEAR_FINISH;

                    END_IF;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#CLEAR_FINISH:
    (* 六個儲位及入庫台均已清空，自動恢復入庫循環。               *)
    (* --------------------------------------------------------- *)

        requestedX := homeX;
        requestedZ := homeZ;

        IF processEnable THEN

            IF forkRetracted
                AND NOT I_ForkLoad THEN

                cmdXMove := NOT atHomeX;
                cmdZMove := NOT atHomeZ;
                cmdBrakeRelease := NOT atHomeZ;

                IF tClearFinishStable.Q
                    AND atHome
                    AND forkRetracted
                    AND NOT I_ForkLoad
                    AND NOT I_InfeedPE
                    AND (actualCount = 0)
                    AND (storedCount = 0) THEN

                    cmdXMove := FALSE;
                    cmdZMove := FALSE;
                    cmdBrakeRelease := FALSE;

                    clearMode := FALSE;
                    clearRequest := FALSE;

                    targetSlot := 1;

                    state := E_CellState#WAIT_BOX;

                END_IF;

            END_IF;

        END_IF;


    (* --------------------------------------------------------- *)
    E_CellState#ALARM:
    (* --------------------------------------------------------- *)

        runLatch := FALSE;

        cmdServo := FALSE;
        cmdXMove := FALSE;
        cmdZMove := FALSE;

        cmdExtend := FALSE;
        cmdRetract := FALSE;

        cmdInfeed := FALSE;
        cmdOutfeed := FALSE;

        cmdBrakeRelease := FALSE;


ELSE

    AlarmCode := 999;
    alarmActive := TRUE;

END_CASE;


(* ============================================================= *)
(* 22. 狀態機內部異常立即鎖存                                     *)
(* ============================================================= *)

IF alarmActive
    AND (state <> E_CellState#ALARM) THEN

    savedState := state;
    state := E_CellState#ALARM;

    runLatch := FALSE;
    paused := TRUE;

END_IF;


(* ============================================================= *)
(* 23. 最終輸出安全互鎖                                           *)
(*                                                               *)
(* 水平移動：貨叉必須完全縮回。                                   *)
(* 一般垂直移動：貨叉必須完全縮回。                               *)
(* 取放垂直移動：只允許貨叉完全伸出且位於指定取放區間。           *)
(* 貨叉伸縮：水平及垂直機構必須停止。                             *)
(* 正反轉輸送命令互斥。                                           *)
(* ============================================================= *)

motionPermit :=
    runLatch
    AND I_StopOk
    AND safetyOK
    AND NOT alarmActive
    AND (state <> E_CellState#ALARM)
    AND (state <> E_CellState#IDLE)
    AND (state <> E_CellState#RACK_FULL);

Q_ServoEnable :=
    cmdServo
    AND motionPermit;

Q_XTarget_mm := requestedX;
Q_ZTarget_mm := requestedZ;


(* 水平伺服移動互鎖 *)

Q_XMoveEnable :=
    cmdXMove
    AND Q_ServoEnable
    AND I_ServoReady
    AND forkRetracted
    AND NOT cmdExtend
    AND NOT cmdRetract
    AND NOT transferState
    AND ((NOT loadedTravelState) OR I_ForkLoad);


(* 升降煞車由具備受控停止及防墜功能的驅動器執行。 *)

Q_LiftBrakeRelease :=
    cmdBrakeRelease
    AND Q_ServoEnable
    AND I_ServoReady
    AND NOT I_LiftJam
    AND NOT cmdExtend
    AND NOT cmdRetract
    AND
    (
        forkRetracted
        OR
        (
            transferState
            AND forkExtended
            AND transferAlignmentOK
        )
    );


(* 垂直伺服移動互鎖 *)

Q_ZMoveEnable :=
    cmdZMove
    AND Q_ServoEnable
    AND I_ServoReady
    AND I_LiftBrakeReady
    AND Q_LiftBrakeRelease
    AND NOT I_LiftJam
    AND NOT cmdExtend
    AND NOT cmdRetract
    AND
    (
        (
            forkRetracted
            AND NOT transferState
        )
        OR
        (
            forkExtended
            AND transferState
            AND transferAlignmentOK
        )
    );


(* 貨叉伸出互鎖 *)

Q_ForkExtend :=
    cmdExtend
    AND motionPermit
    AND I_ServoReady
    AND I_AxisStandstill
    AND NOT I_ForkEnd
    AND NOT cmdRetract
    AND NOT Q_XMoveEnable
    AND NOT Q_ZMoveEnable
    AND
    (
        (
            (state = E_CellState#PICK_EXTEND)
            AND atSourceX
            AND atSourceLow
        )
        OR
        (
            (state = E_CellState#PLACE_EXTEND)
            AND atDestX
            AND atDestHigh
        )
    );


(* 貨叉縮回互鎖 *)

Q_ForkRetract :=
    cmdRetract
    AND motionPermit
    AND I_ServoReady
    AND I_AxisStandstill
    AND NOT I_ForkHome
    AND NOT cmdExtend
    AND NOT Q_XMoveEnable
    AND NOT Q_ZMoveEnable
    AND
    (
        (
            (state = E_CellState#PICK_RETRACT)
            AND atSourceX
            AND atSourceHigh
        )
        OR
        (
            (state = E_CellState#PLACE_RETRACT)
            AND atDestX
            AND atDestLow
        )
    );


(* 入庫輸送台正轉 *)

Q_InfeedConveyor :=
    cmdInfeed
    AND motionPermit
    AND NOT clearMode
    AND (state = E_CellState#WAIT_BOX)
    AND atHome
    AND forkRetracted
    AND NOT I_ForkLoad
    AND NOT I_InfeedPE
    AND NOT cmdOutfeed
    AND (storedCount < 6);


(* 清空輸送台反轉 *)

Q_OutfeedConveyor :=
    cmdOutfeed
    AND motionPermit
    AND clearMode
    AND (state = E_CellState#CLEAR_DISCHARGE)
    AND atHome
    AND forkRetracted
    AND NOT I_ForkLoad
    AND I_OutfeedReady
    AND NOT cmdInfeed;


(* ============================================================= *)
(* 24. 警報或停止時撤銷所有運動請求                               *)
(* 實機急停、STO、升降防墜及安全門須由獨立安全回路執行。          *)
(* ============================================================= *)

IF NOT motionPermit THEN

    Q_ServoEnable := FALSE;

    Q_XMoveEnable := FALSE;
    Q_ZMoveEnable := FALSE;

    Q_ForkExtend := FALSE;
    Q_ForkRetract := FALSE;

    Q_InfeedConveyor := FALSE;
    Q_OutfeedConveyor := FALSE;

    Q_LiftBrakeRelease := FALSE;

    IF encoderOK AND positionRangeOK THEN

        Q_XTarget_mm := I_XPosition_mm;
        Q_ZTarget_mm := I_ZHeight_mm;

    ELSE

        Q_XTarget_mm := homeX;
        Q_ZTarget_mm := homeZ;

    END_IF;

END_IF;


(* ============================================================= *)
(* 25. 狀態輸出及累計計數                                         *)
(* ============================================================= *)

Q_AutoRunning :=
    motionPermit
    AND NOT paused;

Q_RackFull :=
    (actualCount = 6)
    AND inventoryValid;

Q_RackEmpty :=
    actualCount = 0;

Q_ClearActive :=
    clearMode;

Q_AlarmActive :=
    alarmActive;

Q_AlarmCode :=
    AlarmCode;

Q_TargetSlot :=
    targetSlot;

Q_StoredCount :=
    storedCount;

Q_CycleCount :=
    C_CycleCount;

Q_ClearCount :=
    C_ClearCount;

Q_Slot1Occupied := I_Slot1Occupied;
Q_Slot2Occupied := I_Slot2Occupied;
Q_Slot3Occupied := I_Slot3Occupied;
Q_Slot4Occupied := I_Slot4Occupied;
Q_Slot5Occupied := I_Slot5Occupied;
Q_Slot6Occupied := I_Slot6Occupied;


(* ============================================================= *)
(* 26. HMI 狀態編號                                               *)
(* ============================================================= *)

CASE state OF

    E_CellState#IDLE:
        Q_StateNo := 0;

    E_CellState#CHECK_HOME:
        Q_StateNo := 5;

    E_CellState#WAIT_BOX:
        Q_StateNo := 10;

    E_CellState#PICK_EXTEND:
        Q_StateNo := 15;

    E_CellState#PICK_LIFT:
        Q_StateNo := 20;

    E_CellState#PICK_RETRACT:
        Q_StateNo := 25;

    E_CellState#MOVE_TO_DEST:
        Q_StateNo := 30;

    E_CellState#PLACE_EXTEND:
        Q_StateNo := 35;

    E_CellState#PLACE_LOWER:
        Q_StateNo := 40;

    E_CellState#PLACE_RETRACT:
        Q_StateNo := 45;

    E_CellState#RETURN_HOME:
        Q_StateNo := 50;

    E_CellState#RACK_FULL:
        Q_StateNo := 60;

    E_CellState#CLEAR_PREPARE:
        Q_StateNo := 65;

    E_CellState#CLEAR_MOVE:
        Q_StateNo := 70;

    E_CellState#CLEAR_DISCHARGE:
        Q_StateNo := 75;

    E_CellState#CLEAR_FINISH:
        Q_StateNo := 80;

    E_CellState#ALARM:
        Q_StateNo := 90;

ELSE

    Q_StateNo := 999;

END_CASE;


(* ============================================================= *)
(* 27. 三色燈塔及蜂鳴器                                           *)
(*                                                               *)
(* 綠燈常亮：正常自動入庫                                         *)
(* 綠燈閃爍：自動清空料架                                         *)
(* 黃燈常亮：料架已滿或初始待機                                   *)
(* 黃燈閃爍：停止暫停、等待啟動                                   *)
(* 紅燈常亮：警報鎖存                                             *)
(* 蜂鳴間歇：設備異常                                             *)
(* ============================================================= *)

Q_TowerGreen := FALSE;
Q_TowerYellow := FALSE;
Q_TowerRed := FALSE;
Q_Buzzer := FALSE;

IF alarmActive
    OR (state = E_CellState#ALARM) THEN

    Q_TowerRed := TRUE;
    Q_Buzzer := blink;

ELSIF state = E_CellState#RACK_FULL THEN

    Q_TowerYellow := TRUE;

ELSIF paused
    OR NOT I_StopOk THEN

    Q_TowerYellow := blink;

ELSIF state = E_CellState#IDLE THEN

    Q_TowerYellow := TRUE;

ELSIF runLatch AND clearMode THEN

    Q_TowerGreen := blink;
    Q_TowerYellow := TRUE;

ELSIF runLatch THEN

    Q_TowerGreen := TRUE;

ELSE

    Q_TowerYellow := TRUE;

END_IF;


(* ============================================================= *)
(* 警報代碼表                                                     *)
(* ============================================================= *)
(* 101：急停回路斷開                                             *)
(* 102：堆垛機伺服過載                                           *)
(* 103：垂直升降機構卡阻                                         *)
(* 104：貨叉未完全縮回，禁止移載                                 *)
(* 105：貨叉伸出與縮回極限訊號衝突                               *)
(* 106：水平或垂直編碼器診斷異常                                 *)
(* 107：水平或垂直位置超出機械範圍                               *)
(* 108：伺服驅動器就緒逾時                                       *)
(* 109：安全回路未就緒                                           *)
(* 110：實體儲位與庫存資料不一致                                 *)
(* 111：空載動作期間貨叉異常有料                                 *)
(* 112：搬運期間料箱遺失                                         *)
(* 113：取放升降期間貨叉未完全伸出                               *)
(* 114：取放升降超出允許位置範圍                                 *)
(* 115：升降煞車就緒逾時                                         *)
(* 116：目標儲位編號無效                                         *)
(* 117：堆垛機未位於入庫原點                                     *)
(* 118：入庫目標儲位已被占用                                     *)
(* 119：來源取料位置偏移                                         *)
(* 120：來源料箱未就緒                                           *)
(* 121：目的地不可接收料箱                                       *)
(* 122：目的地放料位置偏移                                       *)
(* 123：卸料後貨叉仍有負載                                       *)
(* 124：目的地料箱感測訊號遺失                                   *)
(* 125：滿架待機期間儲位異常變更                                 *)
(* 126：清空請求狀態異常                                         *)
(* 127：清空目標儲位無料                                         *)
(* 128：清空期間出庫輸送台被占用                                 *)
(* 201：初始返回原點逾時                                         *)
(* 202：取料貨叉伸出逾時                                         *)
(* 203：取料升降或負載確認逾時                                   *)
(* 204：取料貨叉縮回或來源清空逾時                               *)
(* 205：目的地伺服定位逾時                                       *)
(* 206：放料貨叉伸出逾時                                         *)
(* 207：放料下降或卸料確認逾時                                   *)
(* 208：放料貨叉縮回或庫存確認逾時                               *)
(* 209：入庫循環返回原點逾時                                     *)
(* 210：清空取料位置定位逾時                                     *)
(* 211：出庫輸送逾時                                             *)
(* 212：清空完成原點確認逾時                                     *)
(* 999：未知狀態                                                 *)
(* ============================================================= *)

END_PROGRAM