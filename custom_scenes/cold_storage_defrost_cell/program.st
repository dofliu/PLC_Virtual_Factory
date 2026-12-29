TYPE E_CellState : (
    IDLE := 0,
    STEP1 := 10,
    STEP2 := 20,
    STEP3 := 30,
    STEP4 := 40,
    STEP5 := 50,
    ALARM := 90
);
END_TYPE

PROGRAM ColdStorageDefrostCell
VAR_INPUT
    I_StartPB AT %I0.0 : BOOL;
    I_StopOk AT %I0.1 : BOOL;
    I_ResetPB AT %I0.2 : BOOL;
    I_EStopOk AT %I0.3 : BOOL;
    I_KlixonOvertempOk AT %I0.4 : BOOL;
    I_CompressorOlOk AT %I0.5 : BOOL;
    I_DoorClosedLS AT %I0.6 : BOOL;
    AI_RoomTempC : REAL;
    AI_CoilTempC : REAL;
    AI_SuctionPressBar : REAL;
END_VAR

VAR_OUTPUT
    Q_LiquidSolenoid AT %Q0.0 : BOOL;
    Q_CompressorRun AT %Q0.1 : BOOL;
    Q_DefrostHeater AT %Q0.2 : BOOL;
    Q_EvapFan AT %Q0.3 : BOOL;
    Q_AirCurtainFan AT %Q0.4 : BOOL;
    Q_TowerGreen AT %Q0.5 : BOOL;
    Q_TowerYellow AT %Q0.6 : BOOL;
    Q_TowerRed AT %Q0.7 : BOOL;
    Q_Buzzer AT %Q1.0 : BOOL;
END_VAR

VAR CONSTANT
    ROOM_TEMP_SP : REAL := -18.0;
    DEFROST_END_COIL_TEMP : REAL := 15.0;
    FAN_RESTART_COIL_TEMP : REAL := -2.0;
    COOLING_STAGE_TIME : INT := 12;
    PUMP_DOWN_TIME : INT := 4;
    DRIP_DELAY_TIME : INT := 4;
    MAX_DEFROST_TIME : INT := 25;
    LOW_SUCTION_PRESS_TRIP : REAL := 0.2;

    COOLING_STAGE_TIMEOUT : TIME := T#12s;
    PUMP_DOWN_TIMEOUT : TIME := T#4s;
    DRIP_DELAY_TIMEOUT : TIME := T#4s;
    MAX_DEFROST_TIMEOUT : TIME := T#25s;
END_VAR

VAR
    state : E_CellState;
    AlarmCode : INT;
    C_CycleCount : DINT;
    alarmActive : BOOL;
    blink : BOOL;

    autoRun : BOOL;
    coolDemand : BOOL;
    fanRequest : BOOL;
    startEdge : R_TRIG;
    resetEdge : R_TRIG;

    tBlink : TON;
    tCoolingStage : TON;
    tPumpDown : TON;
    tDefrost : TON;
    tDripDelay : TON;
    tLowPressTrip : TON;

    sensorFault : BOOL;
    stopRequest : BOOL;
    tripFault : BOOL;
END_VAR

startEdge(CLK := I_StartPB);
resetEdge(CLK := I_ResetPB);
tBlink(IN := NOT tBlink.Q, PT := T#500ms);
blink := tBlink.Q;

sensorFault := FALSE;
IF (AI_RoomTempC < -45.0) OR (AI_RoomTempC > 60.0) THEN
    sensorFault := TRUE;
END_IF;
IF (AI_CoilTempC < -45.0) OR (AI_CoilTempC > 60.0) THEN
    sensorFault := TRUE;
END_IF;
IF (AI_SuctionPressBar < -0.1) OR (AI_SuctionPressBar > 20.0) THEN
    sensorFault := TRUE;
END_IF;

stopRequest := (NOT I_StopOk) OR (NOT I_EStopOk);
tLowPressTrip(IN := ((AI_SuctionPressBar < LOW_SUCTION_PRESS_TRIP) AND autoRun AND (state <> E_CellState#STEP2)), PT := T#2s);

tripFault := FALSE;
IF NOT I_EStopOk THEN
    tripFault := TRUE;
    AlarmCode := 1;
ELSIF NOT I_KlixonOvertempOk THEN
    tripFault := TRUE;
    AlarmCode := 2;
ELSIF NOT I_CompressorOlOk THEN
    tripFault := TRUE;
    AlarmCode := 3;
ELSIF sensorFault THEN
    tripFault := TRUE;
    AlarmCode := 4;
ELSIF tLowPressTrip.Q THEN
    tripFault := TRUE;
    AlarmCode := 5;
ELSIF (state = E_CellState#STEP3) AND tDefrost.Q AND (AI_CoilTempC < DEFROST_END_COIL_TEMP) THEN
    tripFault := TRUE;
    AlarmCode := 6;
END_IF;

IF resetEdge.Q THEN
    IF I_StopOk AND I_EStopOk AND I_KlixonOvertempOk AND I_CompressorOlOk AND (NOT sensorFault) AND (AI_SuctionPressBar >= LOW_SUCTION_PRESS_TRIP) THEN
        alarmActive := FALSE;
        AlarmCode := 0;
        autoRun := FALSE;
        state := E_CellState#IDLE;
    END_IF;
END_IF;

IF tripFault THEN
    alarmActive := TRUE;
    autoRun := FALSE;
    state := E_CellState#ALARM;
END_IF;

IF stopRequest AND (NOT alarmActive) THEN
    autoRun := FALSE;
    state := E_CellState#IDLE;
END_IF;

IF startEdge.Q AND (NOT alarmActive) AND I_StopOk AND I_EStopOk AND I_KlixonOvertempOk AND I_CompressorOlOk AND (NOT sensorFault) THEN
    autoRun := TRUE;
    IF state = E_CellState#IDLE THEN
        state := E_CellState#STEP1;
    END_IF;
END_IF;

IF state = E_CellState#IDLE THEN
    IF autoRun THEN
        state := E_CellState#STEP1;
    END_IF;
END_IF;

tCoolingStage(IN := (state = E_CellState#STEP1), PT := COOLING_STAGE_TIMEOUT);
tPumpDown(IN := (state = E_CellState#STEP2), PT := PUMP_DOWN_TIMEOUT);
tDefrost(IN := (state = E_CellState#STEP3), PT := MAX_DEFROST_TIMEOUT);
tDripDelay(IN := (state = E_CellState#STEP4), PT := DRIP_DELAY_TIMEOUT);

coolDemand := FALSE;
IF state = E_CellState#STEP1 THEN
    IF AI_RoomTempC > (ROOM_TEMP_SP + 2.0) THEN
        coolDemand := TRUE;
    ELSIF AI_RoomTempC <= ROOM_TEMP_SP THEN
        coolDemand := FALSE;
    ELSE
        coolDemand := Q_CompressorRun;
    END_IF;
END_IF;

CASE state OF
    E_CellState#IDLE:
        ;
    E_CellState#STEP1:
        IF tCoolingStage.Q THEN
            state := E_CellState#STEP2;
        END_IF;
    E_CellState#STEP2:
        IF tPumpDown.Q OR (AI_SuctionPressBar <= 0.3) THEN
            state := E_CellState#STEP3;
        END_IF;
    E_CellState#STEP3:
        IF AI_CoilTempC >= DEFROST_END_COIL_TEMP THEN
            state := E_CellState#STEP4;
        END_IF;
    E_CellState#STEP4:
        IF tDripDelay.Q THEN
            state := E_CellState#STEP5;
        END_IF;
    E_CellState#STEP5:
        IF AI_CoilTempC <= FAN_RESTART_COIL_TEMP THEN
            C_CycleCount := C_CycleCount + 1;
            state := E_CellState#STEP1;
        END_IF;
    E_CellState#ALARM:
        ;
END_CASE;

Q_LiquidSolenoid := FALSE;
Q_CompressorRun := FALSE;
Q_DefrostHeater := FALSE;
Q_EvapFan := FALSE;
Q_AirCurtainFan := FALSE;

IF NOT I_DoorClosedLS THEN
    Q_AirCurtainFan := TRUE;
END_IF;

IF NOT alarmActive THEN
    CASE state OF
        E_CellState#IDLE:
            ;
        E_CellState#STEP1:
            Q_LiquidSolenoid := coolDemand;
            Q_CompressorRun := coolDemand;
            fanRequest := TRUE;
            IF I_DoorClosedLS AND fanRequest THEN
                Q_EvapFan := TRUE;
            END_IF;
        E_CellState#STEP2:
            Q_LiquidSolenoid := FALSE;
            Q_CompressorRun := TRUE;
        E_CellState#STEP3:
            Q_DefrostHeater := I_KlixonOvertempOk;
        E_CellState#STEP4:
            ;
        E_CellState#STEP5:
            Q_LiquidSolenoid := TRUE;
            Q_CompressorRun := TRUE;
            IF I_DoorClosedLS AND (AI_CoilTempC <= FAN_RESTART_COIL_TEMP) THEN
                Q_EvapFan := TRUE;
            END_IF;
        E_CellState#ALARM:
            ;
    END_CASE;
END_IF;

IF NOT I_DoorClosedLS THEN
    Q_EvapFan := FALSE;
END_IF;

IF NOT I_EStopOk THEN
    Q_CompressorRun := FALSE;
END_IF;

IF NOT I_KlixonOvertempOk THEN
    Q_DefrostHeater := FALSE;
END_IF;

IF AI_SuctionPressBar < LOW_SUCTION_PRESS_TRIP THEN
    IF state <> E_CellState#STEP2 THEN
        Q_CompressorRun := FALSE;
    END_IF;
END_IF;

Q_TowerGreen := autoRun AND (NOT alarmActive);
Q_TowerYellow := (state = E_CellState#IDLE) AND (NOT alarmActive);
Q_TowerRed := alarmActive;
Q_Buzzer := alarmActive AND blink;

END_PROGRAM