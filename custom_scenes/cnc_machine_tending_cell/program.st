(* ASSUMPTIONS (control spec CncTendingCell; confirm on site):
   - I_StartPB(%I0.0):NO 接點,TRUE = TRUE 表示按鈕按下
   - I_StopOk(%I0.1):NC 接點,TRUE = 正常,斷線時讀到 FALSE
   - I_ResetPB(%I0.2):NO 接點,TRUE = TRUE 表示按鈕按下
   - I_EStopOk(%I0.3):NC 接點,TRUE = 正常,斷線時讀到 FALSE,由安全迴路硬體處理(hardwired),程式只能讀取 / 備援
   - I_LightCurtainOk(%I0.4):NC 接點,TRUE = 正常,斷線時讀到 FALSE
   - I_DoorOpenLS(%I0.5):NO 接點
   - I_DoorClosedLS(%I0.6):NO 接點
   - I_ChuckClamped(%I0.7):NO 接點
   - I_SpindleZeroSpeed(%I1.0):NO 接點
   - I_ArmHome(%I1.1):NO 接點
   - I_ArmInPos(%I1.2):NO 接點
   - 安全責任「急停功能」:認證安全繼電器(點位 I_EStopOk);主控 PLC 程式只算功能層備援,不可取代
   - 安全責任「光柵防護功能」:認證安全繼電器(點位 I_LightCurtainOk);主控 PLC 程式只算功能層備援,不可取代
   - 安全責任「主軸未歸零禁止開門」:責任未定(TBD)(點位 I_SpindleZeroSpeed、Q_DoorOpen)
   - 控制規格 CncTendingCell 雜湊 b791c7e8536aeb83:Daily Engineer 2026-12-29 簽核
*)
PROGRAM CncTendingCell
(*
ASSUMPTIONS:
- AUTO cycle only; no manual/jog mode is implemented because none is specified.
- Q_DoorOpen is a single-command actuator: TRUE = command door open, FALSE = command door close/return.
- Q_GripperClose is a single-command gripper actuator: TRUE = close gripper, FALSE = open gripper.
- Q_ChuckClamp is a single-command chuck actuator: TRUE = clamp chuck.
- Missing dedicated blank-present / part-present sensors are not invented; the infeed conveyor is used as specified to supply blanks when auto standby is active.
- LOW_AIR_PRESSURE_ALARM is treated as inhibit-to-start and run fault requiring reset, per conservative safety behavior because detailed disposition is not otherwise specified.
- SPINDLE_OVERCURRENT_TRIP is treated as trip fault requiring reset.
- "主軸未歸零禁止開門" is implemented here as a functional interlock backup only.
*)

VAR_INPUT
    I_StartPB AT %I0.0 : BOOL;
    I_StopOk AT %I0.1 : BOOL;
    I_ResetPB AT %I0.2 : BOOL;
    I_EStopOk AT %I0.3 : BOOL;
    I_LightCurtainOk AT %I0.4 : BOOL;
    I_DoorOpenLS AT %I0.5 : BOOL;
    I_DoorClosedLS AT %I0.6 : BOOL;
    I_ChuckClamped AT %I0.7 : BOOL;
    I_SpindleZeroSpeed AT %I1.0 : BOOL;
    I_ArmHome AT %I1.1 : BOOL;
    I_ArmInPos AT %I1.2 : BOOL;
    AI_SpindleCurrent : REAL;
    AI_AirPressure : REAL;
END_VAR

VAR_OUTPUT
    Q_InfeedConvRun AT %Q0.0 : BOOL;
    Q_ArmExtend AT %Q0.1 : BOOL;
    Q_GripperClose AT %Q0.2 : BOOL;
    Q_DoorOpen AT %Q0.3 : BOOL;
    Q_ChuckClamp AT %Q0.4 : BOOL;
    Q_CncCycleStart AT %Q0.5 : BOOL;
    Q_OutfeedConvRun AT %Q0.6 : BOOL;
    Q_TowerGreen AT %Q0.7 : BOOL;
    Q_TowerYellow AT %Q1.0 : BOOL;
    Q_TowerRed AT %Q1.1 : BOOL;
END_VAR

VAR CONSTANT
    SPINDLE_MACHINING_TIME : REAL := 4.0;
    LOW_AIR_PRESSURE_ALARM : REAL := 4.5;
    DOOR_MOVE_TIMEOUT : REAL := 3.0;
    SPINDLE_OVERCURRENT_TRIP : REAL := 40.0;

    T_INFEED_STEP : TIME := T#1s;
    T_DOOR_OPEN_STEP : TIME := T#1s;
    T_LOAD_TO_CHUCK_STEP : TIME := T#1500ms;
    T_CLAMP_AND_RETRACT_STEP : TIME := T#1s;
    T_DOOR_CLOSE_STEP : TIME := T#1s;
    T_SPINDLE_MACHINING_STEP : TIME := T#4s;
    T_STOP_STABLE_AND_OPEN_STEP : TIME := T#1s;
    T_UNLOAD_TO_OUTFEED_STEP : TIME := T#1500ms;
    T_DOOR_MOVE_TIMEOUT : TIME := T#3s;
END_VAR

VAR
    step_no : INT := 0;
    AutoStandby : BOOL := FALSE;
    FaultLatched : BOOL := FALSE;
    FaultDoorOpenTimeout : BOOL := FALSE;
    FaultDoorCloseTimeout : BOOL := FALSE;
    FaultLowAirPressure : BOOL := FALSE;
    FaultSpindleOvercurrent : BOOL := FALSE;
    FaultSafetyChain : BOOL := FALSE;

    PartCount : DINT := 0;

    StartTrig : R_TRIG;
    ResetTrig : R_TRIG;

    TmInfeedStep : TON;
    TmDoorOpenStep : TON;
    TmLoadToChuckStep : TON;
    TmClampAndRetractStep : TON;
    TmDoorCloseStep : TON;
    TmSpindleMachiningStep : TON;
    TmStopStableAndOpenStep : TON;
    TmUnloadToOutfeedStep : TON;
    TmDoorOpenTimeout : TON;
    TmDoorCloseTimeout : TON;

    CondSafePermissive : BOOL;
    CondNoFault : BOOL;
    CondStartAllowed : BOOL;
END_VAR

StartTrig(CLK := I_StartPB);
ResetTrig(CLK := I_ResetPB);

CondSafePermissive := I_StopOk AND I_EStopOk AND I_LightCurtainOk;
CondNoFault := NOT FaultLatched;
CondStartAllowed := CondSafePermissive AND CondNoFault;

TmInfeedStep(IN := (step_no = 5), PT := T_INFEED_STEP);
TmDoorOpenStep(IN := (step_no = 10), PT := T_DOOR_OPEN_STEP);
TmLoadToChuckStep(IN := (step_no = 20), PT := T_LOAD_TO_CHUCK_STEP);
TmClampAndRetractStep(IN := (step_no = 30), PT := T_CLAMP_AND_RETRACT_STEP);
TmDoorCloseStep(IN := (step_no = 40), PT := T_DOOR_CLOSE_STEP);
TmSpindleMachiningStep(IN := (step_no = 50), PT := T_SPINDLE_MACHINING_STEP);
TmStopStableAndOpenStep(IN := (step_no = 60), PT := T_STOP_STABLE_AND_OPEN_STEP);
TmUnloadToOutfeedStep(IN := (step_no = 70), PT := T_UNLOAD_TO_OUTFEED_STEP);
TmDoorOpenTimeout(IN := (step_no = 10) OR (step_no = 60), PT := T_DOOR_MOVE_TIMEOUT);
TmDoorCloseTimeout(IN := (step_no = 40), PT := T_DOOR_MOVE_TIMEOUT);

IF NOT I_EStopOk OR NOT I_LightCurtainOk THEN
    FaultSafetyChain := TRUE;
END_IF;

IF AI_AirPressure < LOW_AIR_PRESSURE_ALARM THEN
    FaultLowAirPressure := TRUE;
END_IF;

IF AI_SpindleCurrent >= SPINDLE_OVERCURRENT_TRIP THEN
    FaultSpindleOvercurrent := TRUE;
END_IF;

IF ((step_no = 10) OR (step_no = 60)) AND TmDoorOpenTimeout.Q AND (NOT I_DoorOpenLS) THEN
    FaultDoorOpenTimeout := TRUE;
END_IF;

IF (step_no = 40) AND TmDoorCloseTimeout.Q AND (NOT I_DoorClosedLS) THEN
    FaultDoorCloseTimeout := TRUE;
END_IF;

FaultLatched := FaultDoorOpenTimeout OR FaultDoorCloseTimeout OR FaultLowAirPressure OR FaultSpindleOvercurrent OR FaultSafetyChain;

IF ResetTrig.Q AND I_StopOk AND I_EStopOk AND I_LightCurtainOk THEN
    FaultDoorOpenTimeout := FALSE;
    FaultDoorCloseTimeout := FALSE;
    FaultLowAirPressure := FALSE;
    FaultSpindleOvercurrent := FALSE;
    FaultSafetyChain := FALSE;
END_IF;

IF NOT I_StopOk THEN
    AutoStandby := FALSE;
    step_no := 0;
END_IF;

IF NOT I_EStopOk OR NOT I_LightCurtainOk THEN
    AutoStandby := FALSE;
    step_no := 0;
END_IF;

IF FaultLatched THEN
    AutoStandby := FALSE;
    step_no := 0;
END_IF;

IF StartTrig.Q AND CondStartAllowed THEN
    AutoStandby := TRUE;
END_IF;

Q_InfeedConvRun := FALSE;
Q_ArmExtend := FALSE;
Q_GripperClose := FALSE;
Q_DoorOpen := FALSE;
Q_ChuckClamp := FALSE;
Q_CncCycleStart := FALSE;
Q_OutfeedConvRun := FALSE;

CASE step_no OF
    0:
        IF AutoStandby AND CondStartAllowed THEN
            step_no := 5;
        END_IF;

    5:
        Q_InfeedConvRun := TRUE;
        IF NOT CondStartAllowed THEN
            step_no := 0;
        ELSIF TmInfeedStep.Q THEN
            step_no := 10;
        END_IF;

    10:
        IF I_SpindleZeroSpeed THEN
            Q_DoorOpen := TRUE;
            IF I_DoorOpenLS OR TmDoorOpenStep.Q THEN
                step_no := 20;
            END_IF;
        ELSE
            step_no := 0;
        END_IF;

    20:
        Q_DoorOpen := TRUE;
        Q_ArmExtend := TRUE;
        Q_GripperClose := TRUE;
        IF TmLoadToChuckStep.Q THEN
            step_no := 30;
        END_IF;

    30:
        Q_DoorOpen := TRUE;
        Q_ArmExtend := FALSE;
        Q_ChuckClamp := TRUE;
        IF NOT I_ChuckClamped THEN
            Q_GripperClose := TRUE;
        ELSE
            Q_GripperClose := FALSE;
        END_IF;
        IF I_ChuckClamped AND I_ArmHome AND TmClampAndRetractStep.Q THEN
            step_no := 40;
        END_IF;

    40:
        Q_ChuckClamp := TRUE;
        IF I_DoorClosedLS OR TmDoorCloseStep.Q THEN
            step_no := 50;
        END_IF;

    50:
        Q_InfeedConvRun := TRUE;
        Q_ChuckClamp := TRUE;
        Q_CncCycleStart := TRUE;
        IF TmSpindleMachiningStep.Q THEN
            step_no := 60;
        END_IF;

    60:
        Q_ChuckClamp := TRUE;
        IF I_SpindleZeroSpeed THEN
            Q_DoorOpen := TRUE;
            IF I_DoorOpenLS OR TmStopStableAndOpenStep.Q THEN
                step_no := 70;
            END_IF;
        END_IF;

    70:
        Q_DoorOpen := TRUE;
        Q_ChuckClamp := TRUE;
        Q_ArmExtend := TRUE;
        Q_OutfeedConvRun := TRUE;
        IF TmUnloadToOutfeedStep.Q THEN
            step_no := 80;
        END_IF;

    80:
        Q_DoorOpen := TRUE;
        Q_ChuckClamp := TRUE;
        Q_OutfeedConvRun := TRUE;
        Q_ArmExtend := FALSE;
        IF I_ArmHome THEN
            PartCount := PartCount + 1;
            step_no := 5;
        END_IF;

ELSE
    step_no := 0;
END_CASE;

Q_TowerGreen := AutoStandby AND (step_no <> 0) AND (NOT FaultLatched) AND I_StopOk AND I_EStopOk AND I_LightCurtainOk;
Q_TowerYellow := (step_no = 0) AND (NOT FaultLatched) AND I_StopOk AND I_EStopOk AND I_LightCurtainOk;
Q_TowerRed := FaultLatched OR (NOT I_StopOk) OR (NOT I_EStopOk) OR (NOT I_LightCurtainOk);

END_PROGRAM