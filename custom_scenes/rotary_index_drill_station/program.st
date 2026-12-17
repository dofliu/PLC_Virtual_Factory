TYPE E_CellState :
(
    IDLE := 0,
    LOAD_CLAMP := 10,
    INDEX_ROTATE := 20,
    DRILLING := 30,
    BLOW_CHECK := 40,
    EJECT := 50,
    CYCLE_DONE := 80,
    ALARM := 90
);
END_TYPE

PROGRAM RotaryDrillStation
VAR_INPUT
    I_StartPB      : BOOL;   (* NO start *)
    I_StopOk       : BOOL;   (* NC stop, TRUE = not pressed *)
    I_ResetPB      : BOOL;   (* NO reset *)
    I_EStopOk      : BOOL;   (* NC E-stop, TRUE = normal *)
    I_PartPresent  : BOOL;   (* Station 1 part sensor *)
    I_ClampOn      : BOOL;   (* Clamp closed sensor *)
    I_IndexInPos   : BOOL;   (* Index table in position *)
    I_SpindleDown  : BOOL;   (* Spindle lower limit *)
    I_SpindleUp    : BOOL;   (* Spindle upper limit *)
    I_BlowOk       : BOOL;   (* Air-blow detect OK *)
    I_EjectBack    : BOOL;   (* Eject cylinder retracted *)
    I_SpindleRpm   : REAL;   (* SM1231 AI4 spindle rpm feedback *)
END_VAR

VAR_OUTPUT
    Q_ClampCyl     : BOOL;
    Q_IndexMotor   : BOOL;
    Q_SpindleRun   : BOOL;
    Q_SpindleFeed  : BOOL;
    Q_BlowValve    : BOOL;
    Q_EjectCyl     : BOOL;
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
    startTrig      : R_TRIG;
    resetTrig      : R_TRIG;
    tLoad          : TON;
    tIndex         : TON;
    tDrill         : TON;
    tBlow          : TON;
    tEject         : TON;
    tDone          : TON;
    tIndexJam      : TON;
    tOverload      : TON;
    tBlink         : TON;
    rpmOverload    : BOOL;
    indexJam       : BOOL;
END_VAR

(* ---- Edge detection ---- *)
startTrig(CLK := I_StartPB);
resetTrig(CLK := I_ResetPB);

(* ---- Blink generator (0.5 s toggle) ---- *)
tBlink(IN := NOT tBlink.Q, PT := T#500ms);
IF tBlink.Q THEN
    blink := NOT blink;
END_IF;

(* ---- Protection ---- *)
rpmOverload := (I_SpindleRpm > 6000.0) AND (state = E_CellState#DRILLING);
tOverload(IN := rpmOverload, PT := T#300ms);

indexJam := (state = E_CellState#INDEX_ROTATE) AND (NOT I_IndexInPos);
tIndexJam(IN := indexJam, PT := T#1500ms);

(* ---- Emergency / alarm entry ---- *)
IF (NOT I_EStopOk) THEN
    alarmActive := TRUE;
    AlarmCode := 1;
    state := E_CellState#ALARM;
    running := FALSE;
ELSIF tOverload.Q THEN
    alarmActive := TRUE;
    AlarmCode := 2;
    state := E_CellState#ALARM;
    running := FALSE;
ELSIF tIndexJam.Q THEN
    alarmActive := TRUE;
    AlarmCode := 3;
    state := E_CellState#ALARM;
    running := FALSE;
END_IF;

(* ---- Run latch ---- *)
IF startTrig.Q AND I_StopOk AND I_EStopOk AND (NOT alarmActive) THEN
    running := TRUE;
END_IF;
IF NOT I_StopOk THEN
    running := FALSE;
END_IF;

(* ---- Alarm reset ---- *)
IF alarmActive AND resetTrig.Q AND I_EStopOk AND (NOT rpmOverload) THEN
    alarmActive := FALSE;
    AlarmCode := 0;
    state := E_CellState#IDLE;
END_IF;

(* ---- State machine (timers fed per state) ---- *)
tLoad(IN := (state = E_CellState#LOAD_CLAMP), PT := T#600ms);
tIndex(IN := (state = E_CellState#INDEX_ROTATE), PT := T#700ms);
tDrill(IN := (state = E_CellState#DRILLING), PT := T#1000ms);
tBlow(IN := (state = E_CellState#BLOW_CHECK), PT := T#500ms);
tEject(IN := (state = E_CellState#EJECT), PT := T#500ms);
tDone(IN := (state = E_CellState#CYCLE_DONE), PT := T#200ms);

CASE state OF
    E_CellState#IDLE:
        IF running AND (NOT alarmActive) THEN
            state := E_CellState#LOAD_CLAMP;
        END_IF;

    E_CellState#LOAD_CLAMP:
        IF NOT running THEN
            state := E_CellState#IDLE;
        ELSIF tLoad.Q THEN
            state := E_CellState#INDEX_ROTATE;
        END_IF;

    E_CellState#INDEX_ROTATE:
        IF NOT running THEN
            state := E_CellState#IDLE;
        ELSIF tIndex.Q THEN
            state := E_CellState#DRILLING;
        END_IF;

    E_CellState#DRILLING:
        IF NOT running THEN
            state := E_CellState#IDLE;
        ELSIF tDrill.Q THEN
            state := E_CellState#BLOW_CHECK;
        END_IF;

    E_CellState#BLOW_CHECK:
        IF NOT running THEN
            state := E_CellState#IDLE;
        ELSIF tBlow.Q THEN
            state := E_CellState#EJECT;
        END_IF;

    E_CellState#EJECT:
        IF NOT running THEN
            state := E_CellState#IDLE;
        ELSIF tEject.Q THEN
            state := E_CellState#CYCLE_DONE;
        END_IF;

    E_CellState#CYCLE_DONE:
        IF tDone.Q THEN
            C_CycleCount := C_CycleCount + 1;
            IF running THEN
                state := E_CellState#LOAD_CLAMP;
            ELSE
                state := E_CellState#IDLE;
            END_IF;
        END_IF;

    E_CellState#ALARM:
        ;
END_CASE;

(* ---- Outputs ---- *)
Q_ClampCyl    := (state = E_CellState#LOAD_CLAMP)
                 OR (state = E_CellState#INDEX_ROTATE)
                 OR (state = E_CellState#DRILLING)
                 OR (state = E_CellState#BLOW_CHECK);
Q_IndexMotor  := (state = E_CellState#INDEX_ROTATE);
Q_SpindleRun  := (state = E_CellState#DRILLING);
Q_SpindleFeed := (state = E_CellState#DRILLING);
Q_BlowValve   := (state = E_CellState#BLOW_CHECK);
Q_EjectCyl    := (state = E_CellState#EJECT);

(* ---- Tower light ---- *)
Q_TowerGreen  := running AND (NOT alarmActive) AND (state <> E_CellState#IDLE);
Q_TowerYellow := (state = E_CellState#IDLE) AND (NOT alarmActive) AND blink;
Q_TowerRed    := alarmActive;
Q_Buzzer      := alarmActive AND blink;

END_PROGRAM