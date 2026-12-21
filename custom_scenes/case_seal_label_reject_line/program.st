TYPE E_CellState :
(
    IDLE        := 0,
    FEED        := 10,
    GATE_CLOSE  := 20,
    LABEL_DOWN  := 30,
    LABEL_UP    := 40,
    GATE_OPEN   := 50,
    INSPECT     := 60,
    REJECT_FWD  := 70,
    REJECT_BACK := 80,
    ALARM       := 90
);
END_TYPE

PROGRAM CaseSealLabelLine
VAR_INPUT
    I_StartPB      : BOOL;   // Start NO
    I_StopOk       : BOOL;   // Stop NC (TRUE = not pressed)
    I_ResetPB      : BOOL;   // Reset NO
    I_EStopOk      : BOOL;   // E-Stop NC (TRUE = normal)
    I_BoxAtGate    : BOOL;   // Carton arrived at stop gate
    I_GateClosedLS : BOOL;   // Stop gate closed limit
    I_GateOpenLS   : BOOL;   // Stop gate open limit
    I_LabelDownLS  : BOOL;   // Labeler head down limit
    I_LabelUpLS    : BOOL;   // Labeler head up limit
    I_LabelOkPE    : BOOL;   // Label verification photo-eye (TRUE = label present)
    I_RejectFwdLS  : BOOL;   // Reject pusher extended limit
    I_RejectBackLS : BOOL;   // Reject pusher retracted limit
    I_GoodOutPE    : BOOL;   // Good carton exit photo-eye
    I_MotorOL      : BOOL;   // Conveyor motor overload (TRUE = overload)
END_VAR
VAR_OUTPUT
    Q_ConveyorMotor : BOOL;
    Q_GateCyl       : BOOL;  // TRUE = gate closed (blocking)
    Q_LabelerDown   : BOOL;  // Labeler head down
    Q_LabelApply    : BOOL;  // Labeling trigger
    Q_RejectPush    : BOOL;  // Reject pusher extend
    Q_TowerGreen    : BOOL;
    Q_TowerYellow   : BOOL;
    Q_TowerRed      : BOOL;
    Q_Buzzer        : BOOL;
END_VAR
VAR
    state         : E_CellState;
    AlarmCode     : INT;
    C_CycleCount  : DINT;
    alarmActive   : BOOL;
    blink         : BOOL;

    runLatch      : BOOL;
    safeOk        : BOOL;
    startTrig     : R_TRIG;
    resetTrig     : R_TRIG;
    goodTrig      : R_TRIG;
    startEdge     : BOOL;
    resetEdge     : BOOL;

    C_GoodCount   : DINT;
    C_RejectCount : DINT;
    boxSeq        : INT;
    boxIsBad      : BOOL;
    labelMissed   : BOOL;

    // Independent TON per step (no shared timers)
    tBlink        : TON;
    tFeed         : TON;
    tGateClose    : TON;
    tLabelDown    : TON;
    tLabelUp      : TON;
    tGateOpen     : TON;
    tInspect      : TON;
    tRejFwd       : TON;
    tRejBack      : TON;
    tOverload     : TON;
END_VAR

// ---------------- Edges / safety ----------------
startTrig(CLK := I_StartPB);
resetTrig(CLK := I_ResetPB);
startEdge := startTrig.Q;
resetEdge := resetTrig.Q;
goodTrig(CLK := I_GoodOutPE);

safeOk := I_EStopOk AND I_StopOk;

// ---------------- Blink generator (500 ms half-period) ----------------
tBlink(IN := NOT tBlink.Q, PT := T#500ms);
IF tBlink.Q THEN
    blink := NOT blink;
END_IF;

// ---------------- Run latch ----------------
IF startEdge AND safeOk AND NOT alarmActive THEN
    runLatch := TRUE;
END_IF;
IF NOT safeOk THEN
    runLatch := FALSE;
END_IF;

// ---------------- Fault detection ----------------
tOverload(IN := I_MotorOL, PT := T#300ms);

// Per-step timers (IN only active in own step; timeout = jam/stuck fault)
tFeed(IN := (state = E_CellState#FEED) AND NOT alarmActive, PT := T#2500ms);
tGateClose(IN := (state = E_CellState#GATE_CLOSE) AND NOT alarmActive, PT := T#2000ms);
tLabelDown(IN := (state = E_CellState#LABEL_DOWN) AND NOT alarmActive, PT := T#2000ms);
tLabelUp(IN := (state = E_CellState#LABEL_UP) AND NOT alarmActive, PT := T#2000ms);
tGateOpen(IN := (state = E_CellState#GATE_OPEN) AND NOT alarmActive, PT := T#2000ms);
tInspect(IN := (state = E_CellState#INSPECT) AND NOT alarmActive, PT := T#2500ms);
tRejFwd(IN := (state = E_CellState#REJECT_FWD) AND NOT alarmActive, PT := T#2000ms);
tRejBack(IN := (state = E_CellState#REJECT_BACK) AND NOT alarmActive, PT := T#2000ms);

// ---------------- Alarm latch ----------------
IF NOT I_EStopOk THEN
    alarmActive := TRUE;
    AlarmCode := 1;
    state := E_CellState#ALARM;
ELSIF tOverload.Q THEN
    alarmActive := TRUE;
    AlarmCode := 4;           // Motor overload
    state := E_CellState#ALARM;
ELSIF tFeed.Q THEN
    alarmActive := TRUE;
    AlarmCode := 2;           // Carton jam / not arrived
    state := E_CellState#ALARM;
ELSIF tGateClose.Q OR tGateOpen.Q THEN
    alarmActive := TRUE;
    AlarmCode := 2;           // Gate stuck / jam
    state := E_CellState#ALARM;
ELSIF tLabelDown.Q OR tLabelUp.Q THEN
    alarmActive := TRUE;
    AlarmCode := 5;           // Labeler fault
    state := E_CellState#ALARM;
ELSIF tRejFwd.Q OR tRejBack.Q THEN
    alarmActive := TRUE;
    AlarmCode := 3;           // Reject pusher stuck
    state := E_CellState#ALARM;
ELSIF tInspect.Q THEN
    alarmActive := TRUE;
    AlarmCode := 2;           // Carton lost / jam at inspection
    state := E_CellState#ALARM;
END_IF;

// ---------------- Reset ----------------
IF resetEdge AND I_EStopOk AND I_StopOk AND NOT I_MotorOL THEN
    alarmActive := FALSE;
    AlarmCode := 0;
    runLatch := FALSE;
    state := E_CellState#IDLE;
END_IF;

// ---------------- Main state machine ----------------
IF NOT alarmActive THEN
    CASE state OF

        E_CellState#IDLE:
            IF runLatch AND safeOk THEN
                state := E_CellState#FEED;
            END_IF;

        E_CellState#FEED:
            // Conveyor feeds carton until it reaches gate photo-eye
            IF I_BoxAtGate THEN
                state := E_CellState#GATE_CLOSE;
            END_IF;

        E_CellState#GATE_CLOSE:
            // Gate cylinder closes; wait for closed limit
            IF I_GateClosedLS THEN
                state := E_CellState#LABEL_DOWN;
            END_IF;

        E_CellState#LABEL_DOWN:
            // Labeler head lowers and applies label; wait down limit
            IF I_LabelDownLS THEN
                state := E_CellState#LABEL_UP;
            END_IF;

        E_CellState#LABEL_UP:
            // Labeler head retracts; wait up limit
            IF I_LabelUpLS THEN
                state := E_CellState#GATE_OPEN;
            END_IF;

        E_CellState#GATE_OPEN:
            // Gate releases carton; wait open limit
            IF I_GateOpenLS THEN
                state := E_CellState#INSPECT;
            END_IF;

        E_CellState#INSPECT:
            // Carton passes label verification photo-eye / exit sensor
            IF I_LabelOkPE THEN
                // Label present -> good carton flows out
                IF goodTrig.Q THEN
                    C_GoodCount := C_GoodCount + 1;
                    C_CycleCount := C_CycleCount + 1;
                    state := E_CellState#FEED;
                END_IF;
            ELSE
                // Label missing -> reject
                IF NOT I_BoxAtGate THEN
                    state := E_CellState#REJECT_FWD;
                END_IF;
            END_IF;

        E_CellState#REJECT_FWD:
            IF I_RejectFwdLS THEN
                state := E_CellState#REJECT_BACK;
            END_IF;

        E_CellState#REJECT_BACK:
            IF I_RejectBackLS THEN
                C_RejectCount := C_RejectCount + 1;
                C_CycleCount := C_CycleCount + 1;
                state := E_CellState#FEED;
            END_IF;

        E_CellState#ALARM:
            ;

    END_CASE;
END_IF;

// Return to IDLE if run released
IF NOT runLatch AND NOT alarmActive AND state <> E_CellState#IDLE THEN
    state := E_CellState#IDLE;
END_IF;

// ---------------- Outputs ----------------
Q_ConveyorMotor := (state = E_CellState#FEED) OR (state = E_CellState#GATE_OPEN)
                   OR (state = E_CellState#INSPECT);
Q_GateCyl       := (state = E_CellState#GATE_CLOSE) OR (state = E_CellState#LABEL_DOWN)
                   OR (state = E_CellState#LABEL_UP);
Q_LabelerDown   := (state = E_CellState#LABEL_DOWN);
Q_LabelApply    := (state = E_CellState#LABEL_DOWN) AND I_LabelDownLS;
Q_RejectPush    := (state = E_CellState#REJECT_FWD);

IF alarmActive THEN
    Q_ConveyorMotor := FALSE;
    Q_GateCyl := FALSE;
    Q_LabelerDown := FALSE;
    Q_LabelApply := FALSE;
    Q_RejectPush := FALSE;
END_IF;

// ---------------- Tower light & buzzer ----------------
Q_TowerGreen  := runLatch AND NOT alarmActive;
Q_TowerYellow := (NOT runLatch) AND (NOT alarmActive) AND blink;
Q_TowerRed    := alarmActive;
Q_Buzzer      := alarmActive AND blink;

END_PROGRAM