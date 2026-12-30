TYPE E_CellState : (
    IDLE := 0,
    STEP1 := 10,
    STEP2 := 20,
    STEP3 := 30,
    STEP4 := 40,
    ALARM := 90
); END_TYPE

PROGRAM SolarTrackerPowerStation
VAR_INPUT
    I_StartPB AT %I0.0 : BOOL;
    I_StopOk AT %I0.1 : BOOL;
    I_ResetPB AT %I0.2 : BOOL;
    I_EStopOk AT %I0.3 : BOOL;
    I_StowReqPB AT %I0.4 : BOOL;
    I_InverterFaultOk AT %I0.5 : BOOL;
    I_EastLimitOk AT %I0.6 : BOOL;
    I_WestLimitOk AT %I0.7 : BOOL;
    I_TiltMaxLimitOk AT %I1.0 : BOOL;
    I_StowHomeLS AT %I1.1 : BOOL;
    AI_SolarIrradianceWm2 : REAL;
    AI_WindSpeedMs : REAL;
    AI_AzimuthDeg : REAL;
    AI_ElevationDeg : REAL;
END_VAR

VAR_OUTPUT
    Q_AzimuthFwd AT %Q0.0 : BOOL;
    Q_AzimuthRev AT %Q0.1 : BOOL;
    Q_TiltUp AT %Q0.2 : BOOL;
    Q_TiltDown AT %Q0.3 : BOOL;
    Q_InverterEnable AT %Q0.4 : BOOL;
    Q_TowerGreen AT %Q0.5 : BOOL;
    Q_TowerYellow AT %Q0.6 : BOOL;
    Q_TowerRed AT %Q0.7 : BOOL;
    Q_Buzzer AT %Q1.0 : BOOL;
END_VAR

VAR CONSTANT
    SOLAR_TRACK_START_THRESHOLD_WM2 : REAL := 150.0;
    SOLAR_TRACK_STOP_THRESHOLD_WM2 : REAL := 80.0;
    WIND_STOW_THRESHOLD_MS : REAL := 18.0;
    WIND_RECOVERY_DELAY_S : TIME := T#6s;
    PRECHECK_DELAY_S : TIME := T#3s;
    STOW_TIMEOUT_S : TIME := T#12s;
    SOLAR_START_HYST_WM2 : REAL := 30.0;
    SOLAR_STOP_HYST_WM2 : REAL := 20.0;
    WIND_HYST_MS : REAL := 3.0;
    AZ_DEADBAND_DEG : REAL := 1.5;
    EL_DEADBAND_DEG : REAL := 1.5;
END_VAR

VAR
    state : E_CellState;
    AlarmCode : INT;
    C_CycleCount : DINT;
    alarmActive : BOOL;
    blink : BOOL;

    rtStart : R_TRIG;
    rtReset : R_TRIG;

    tBlinkOn : TON;
    tBlinkOff : TON;
    tPrecheck : TON;
    tWindRecover : TON;
    tStowTimeout : TON;

    solarWm2 : REAL;
    windMs : REAL;
    azimuthDeg : REAL;
    elevationDeg : REAL;

    targetAzimuthDeg : REAL;
    targetElevationDeg : REAL;

    stopTrip : BOOL;
    precheckOk : BOOL;
    stowRequest : BOOL;
    windRecovered : BOOL;
    solarStartOk : BOOL;
    solarStopReq : BOOL;
    azAtZero : BOOL;
    elAtStow : BOOL;
    stowComplete : BOOL;
    cycleCountedThisNight : BOOL;

    cmdAzFwd : BOOL;
    cmdAzRev : BOOL;
    cmdTiltUp : BOOL;
    cmdTiltDown : BOOL;
END_VAR

rtStart(CLK := I_StartPB);
rtReset(CLK := I_ResetPB);

tBlinkOn(IN := NOT blink, PT := T#500ms);
tBlinkOff(IN := blink, PT := T#500ms);
IF NOT blink THEN
    IF tBlinkOn.Q THEN
        blink := TRUE;
    END_IF;
ELSE
    IF tBlinkOff.Q THEN
        blink := FALSE;
    END_IF;
END_IF;

solarWm2 := AI_SolarIrradianceWm2;
windMs := AI_WindSpeedMs;
azimuthDeg := AI_AzimuthDeg;
elevationDeg := AI_ElevationDeg;

IF solarWm2 < 0.0 THEN
    solarWm2 := 0.0;
END_IF;
IF solarWm2 > 1200.0 THEN
    solarWm2 := 1200.0;
END_IF;

IF windMs < 0.0 THEN
    windMs := 0.0;
END_IF;
IF windMs > 35.0 THEN
    windMs := 35.0;
END_IF;

IF azimuthDeg < -90.0 THEN
    azimuthDeg := -90.0;
END_IF;
IF azimuthDeg > 90.0 THEN
    azimuthDeg := 90.0;
END_IF;

IF elevationDeg < 0.0 THEN
    elevationDeg := 0.0;
END_IF;
IF elevationDeg > 85.0 THEN
    elevationDeg := 85.0;
END_IF;

stopTrip := (NOT I_StopOk) OR (NOT I_EStopOk);
stowRequest := I_StowReqPB OR (windMs >= WIND_STOW_THRESHOLD_MS);
precheckOk := I_StopOk AND I_EStopOk AND I_InverterFaultOk AND (windMs < WIND_STOW_THRESHOLD_MS);

tPrecheck(IN := (state = E_CellState#STEP1) AND precheckOk AND (solarWm2 >= SOLAR_TRACK_START_THRESHOLD_WM2) AND (NOT stowRequest), PT := PRECHECK_DELAY_S);
tWindRecover(IN := windMs <= (WIND_STOW_THRESHOLD_MS - WIND_HYST_MS), PT := WIND_RECOVERY_DELAY_S);
tStowTimeout(IN := (state = E_CellState#STEP3) AND (NOT stowComplete), PT := STOW_TIMEOUT_S);

windRecovered := tWindRecover.Q;

solarStartOk := solarWm2 >= SOLAR_TRACK_START_THRESHOLD_WM2;
solarStopReq := solarWm2 <= SOLAR_TRACK_STOP_THRESHOLD_WM2;

targetAzimuthDeg := 0.0;
targetElevationDeg := 0.0;

IF solarWm2 >= SOLAR_TRACK_START_THRESHOLD_WM2 THEN
    targetAzimuthDeg := ((solarWm2 - SOLAR_TRACK_START_THRESHOLD_WM2) * 180.0 / (1200.0 - SOLAR_TRACK_START_THRESHOLD_WM2)) - 90.0;
    IF targetAzimuthDeg < -90.0 THEN
        targetAzimuthDeg := -90.0;
    END_IF;
    IF targetAzimuthDeg > 90.0 THEN
        targetAzimuthDeg := 90.0;
    END_IF;

    targetElevationDeg := (solarWm2 - SOLAR_TRACK_START_THRESHOLD_WM2) * 85.0 / (1200.0 - SOLAR_TRACK_START_THRESHOLD_WM2);
    IF targetElevationDeg < 0.0 THEN
        targetElevationDeg := 0.0;
    END_IF;
    IF targetElevationDeg > 85.0 THEN
        targetElevationDeg := 85.0;
    END_IF;
END_IF;

azAtZero := (azimuthDeg >= -AZ_DEADBAND_DEG) AND (azimuthDeg <= AZ_DEADBAND_DEG);
elAtStow := I_StowHomeLS OR (elevationDeg <= EL_DEADBAND_DEG);
stowComplete := elAtStow AND azAtZero;

IF rtReset.Q THEN
    alarmActive := FALSE;
    AlarmCode := 0;
    IF state = E_CellState#ALARM THEN
        state := E_CellState#IDLE;
    END_IF;
END_IF;

IF stopTrip THEN
    state := E_CellState#IDLE;
END_IF;

CASE state OF
    E_CellState#IDLE:
        IF rtStart.Q THEN
            state := E_CellState#STEP1;
        END_IF;

    E_CellState#STEP1:
        IF stowRequest THEN
            state := E_CellState#STEP3;
        ELSIF tPrecheck.Q THEN
            state := E_CellState#STEP2;
        END_IF;

    E_CellState#STEP2:
        IF stowRequest THEN
            state := E_CellState#STEP3;
        ELSIF solarStopReq THEN
            state := E_CellState#STEP4;
        ELSIF NOT I_InverterFaultOk THEN
            state := E_CellState#ALARM;
            alarmActive := TRUE;
            AlarmCode := 2;
        END_IF;

    E_CellState#STEP3:
        IF tStowTimeout.Q THEN
            state := E_CellState#ALARM;
            alarmActive := TRUE;
            AlarmCode := 10;
        ELSIF stowComplete THEN
            IF solarStopReq THEN
                state := E_CellState#STEP4;
            ELSIF (NOT I_StowReqPB) AND windRecovered AND solarStartOk AND I_InverterFaultOk AND I_StopOk AND I_EStopOk THEN
                state := E_CellState#STEP1;
            END_IF;
        END_IF;

    E_CellState#STEP4:
        IF stowRequest THEN
            state := E_CellState#STEP3;
        ELSIF solarStartOk AND windRecovered AND I_InverterFaultOk AND I_StopOk AND I_EStopOk AND rtStart.Q THEN
            state := E_CellState#STEP1;
        END_IF;

    E_CellState#ALARM:
        IF rtReset.Q AND I_StopOk AND I_EStopOk THEN
            state := E_CellState#IDLE;
        END_IF;
END_CASE;

IF (state = E_CellState#STEP4) AND (NOT cycleCountedThisNight) THEN
    C_CycleCount := C_CycleCount + 1;
    cycleCountedThisNight := TRUE;
END_IF;

IF state = E_CellState#STEP2 THEN
    cycleCountedThisNight := FALSE;
END_IF;

cmdAzFwd := FALSE;
cmdAzRev := FALSE;
cmdTiltUp := FALSE;
cmdTiltDown := FALSE;

CASE state OF
    E_CellState#STEP2:
        IF azimuthDeg < (targetAzimuthDeg - AZ_DEADBAND_DEG) THEN
            IF I_EastLimitOk THEN
                cmdAzFwd := TRUE;
            END_IF;
        ELSIF azimuthDeg > (targetAzimuthDeg + AZ_DEADBAND_DEG) THEN
            IF I_WestLimitOk THEN
                cmdAzRev := TRUE;
            END_IF;
        END_IF;

        IF elevationDeg < (targetElevationDeg - EL_DEADBAND_DEG) THEN
            IF I_TiltMaxLimitOk THEN
                cmdTiltUp := TRUE;
            END_IF;
        ELSIF elevationDeg > (targetElevationDeg + EL_DEADBAND_DEG) THEN
            IF NOT I_StowHomeLS THEN
                cmdTiltDown := TRUE;
            END_IF;
        END_IF;

    E_CellState#STEP3:
        IF NOT elAtStow THEN
            cmdTiltDown := TRUE;
        END_IF;

        IF NOT azAtZero THEN
            IF azimuthDeg < -AZ_DEADBAND_DEG THEN
                IF I_WestLimitOk THEN
                    cmdAzRev := TRUE;
                END_IF;
            ELSIF azimuthDeg > AZ_DEADBAND_DEG THEN
                IF I_EastLimitOk THEN
                    cmdAzFwd := TRUE;
                END_IF;
            END_IF;
        END_IF;

    E_CellState#STEP4:
        IF NOT elAtStow THEN
            cmdTiltDown := TRUE;
        END_IF;

        IF NOT azAtZero THEN
            IF azimuthDeg < -AZ_DEADBAND_DEG THEN
                IF I_WestLimitOk THEN
                    cmdAzRev := TRUE;
                END_IF;
            ELSIF azimuthDeg > AZ_DEADBAND_DEG THEN
                IF I_EastLimitOk THEN
                    cmdAzFwd := TRUE;
                END_IF;
            END_IF;
        END_IF;
END_CASE;

IF cmdAzFwd AND cmdAzRev THEN
    cmdAzFwd := FALSE;
    cmdAzRev := FALSE;
END_IF;

IF cmdTiltUp AND cmdTiltDown THEN
    cmdTiltUp := FALSE;
    cmdTiltDown := FALSE;
END_IF;

IF NOT I_EastLimitOk THEN
    cmdAzFwd := FALSE;
END_IF;
IF NOT I_WestLimitOk THEN
    cmdAzRev := FALSE;
END_IF;
IF NOT I_TiltMaxLimitOk THEN
    cmdTiltUp := FALSE;
END_IF;

IF stopTrip OR alarmActive OR (state = E_CellState#ALARM) THEN
    cmdAzFwd := FALSE;
    cmdAzRev := FALSE;
    cmdTiltUp := FALSE;
    cmdTiltDown := FALSE;
END_IF;

Q_AzimuthFwd := cmdAzFwd;
Q_AzimuthRev := cmdAzRev;
Q_TiltUp := cmdTiltUp;
Q_TiltDown := cmdTiltDown;
Q_InverterEnable := (state = E_CellState#STEP2) AND I_StopOk AND I_EStopOk AND I_InverterFaultOk AND (NOT stowRequest);

IF Q_AzimuthFwd AND Q_AzimuthRev THEN
    Q_AzimuthFwd := FALSE;
    Q_AzimuthRev := FALSE;
END_IF;

IF Q_TiltUp AND Q_TiltDown THEN
    Q_TiltUp := FALSE;
    Q_TiltDown := FALSE;
END_IF;

IF NOT I_EastLimitOk THEN
    Q_AzimuthFwd := FALSE;
END_IF;
IF NOT I_WestLimitOk THEN
    Q_AzimuthRev := FALSE;
END_IF;
IF NOT I_TiltMaxLimitOk THEN
    Q_TiltUp := FALSE;
END_IF;

IF NOT I_StopOk THEN
    Q_InverterEnable := FALSE;
    Q_AzimuthFwd := FALSE;
    Q_AzimuthRev := FALSE;
    Q_TiltUp := FALSE;
    Q_TiltDown := FALSE;
END_IF;

IF NOT I_EStopOk THEN
    Q_InverterEnable := FALSE;
    Q_AzimuthFwd := FALSE;
    Q_AzimuthRev := FALSE;
    Q_TiltUp := FALSE;
    Q_TiltDown := FALSE;
END_IF;

IF NOT I_InverterFaultOk THEN
    Q_InverterEnable := FALSE;
END_IF;

Q_TowerGreen := FALSE;
Q_TowerYellow := FALSE;
Q_TowerRed := FALSE;
Q_Buzzer := FALSE;

CASE state OF
    E_CellState#IDLE:
        Q_TowerYellow := TRUE;

    E_CellState#STEP1:
        Q_TowerYellow := blink;

    E_CellState#STEP2:
        Q_TowerGreen := TRUE;

    E_CellState#STEP3:
        Q_TowerYellow := TRUE;
        Q_Buzzer := blink;

    E_CellState#STEP4:
        Q_TowerYellow := TRUE;

    E_CellState#ALARM:
        Q_TowerRed := blink;
        Q_Buzzer := blink;
END_CASE;

IF stopTrip THEN
    Q_TowerGreen := FALSE;
    Q_TowerYellow := FALSE;
    Q_TowerRed := TRUE;
    Q_Buzzer := FALSE;
END_IF;
END_PROGRAM