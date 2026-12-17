(*
    雙工位液壓熱壓成型沖床工作站
    PLC：Siemens S7-1200
    擴充模組：SM 1221 DI8、SM 1231 AI4
    語言：IEC 61131-3 Structured Text
    方言：PLC_ST_Auto

    機械配置：
    1. 雙工位共用液壓上模及雙導柱機構。
    2. 前方雙胚料同步進料氣缸。
    3. 右側雙工位成品同步頂出氣缸。
    4. 液壓壓力及模具溫度採工程單位 REAL 回饋。
    5. 每次完整循環完成兩件成品。

    自動循環：
    待機 -> 預熱 -> 進料伸出 -> 進料縮回 ->
    安全確認 -> 上模下壓 -> 建壓 -> 保壓 ->
    卸壓 -> 上模回升 -> 成品頂出 -> 頂出復位 ->
    循環計數 -> 自動重複。

    加熱設定：180.0 degC
    加熱下限：178.0 degC
    加熱上限：182.0 degC
    超溫保護：195.0 degC
    保壓時間：1500 ms

    重要安全設計：
    本程式為一般製程控制及安全狀態監視程式。
    標準 S7-1200、SM 1221 DI8 不得單獨承擔安全功能。
    急停、安全光柵、液壓安全閥組、上模防墜、
    加熱器獨立超溫切斷及安全復歸，必須由經驗證的
    安全繼電器或 F-CPU、F-DI、F-DO 獨立執行。
    Q_PressDown、Q_PressUp 等輸出僅為製程動作請求。
    實際液壓動作須通過獨立安全控制系統許可。
    安全遮斷後禁止自動重新啟動。
    異常停機後非原點狀態須由獨立安全手動模式復原。
    液壓壓力設定值及動作時間須依實際設備驗證。
    2.5~5.0 秒為預熱完成且機構回饋正常時的目標節拍，
    不以計時器模擬或取代真實到位及安全回饋。
*)

TYPE E_CellState :
(
    IDLE            := 0,
    PREHEAT         := 5,
    FEED_EXTEND     := 10,
    FEED_RETRACT    := 15,
    SAFETY_CHECK    := 20,
    PRESS_DOWN      := 25,
    PRESS_BUILD     := 30,
    PRESS_HOLD      := 35,
    PRESS_RELEASE   := 40,
    PRESS_UP        := 45,
    EJECT_EXTEND    := 50,
    EJECT_RETRACT   := 55,
    CYCLE_COMPLETE  := 60,
    ALARM           := 90
);
END_TYPE

PROGRAM PLC_PRG

VAR_INPUT
    (* 標準電控盤 *)
    I_StartPB               : BOOL;
    I_StopOk                : BOOL;
    I_ResetPB               : BOOL;
    I_EStopOk               : BOOL;

    (* CPU 本體數位輸入 *)
    I_LightCurtainOk        : BOOL;
    I_SafetyReady           : BOOL;
    I_PumpOverloadOk        : BOOL;
    I_HeaterOvertempOk      : BOOL;
    I_FeedHome              : BOOL;
    I_FeedExtended          : BOOL;
    I_PressTop              : BOOL;
    I_PressBottom           : BOOL;
    I_EjectHome             : BOOL;
    I_EjectExtended         : BOOL;

    (* SM 1221 DI8 *)
    I_BlankReadyA           : BOOL;
    I_BlankReadyB           : BOOL;
    I_BlankSeatedA          : BOOL;
    I_BlankSeatedB          : BOOL;
    I_ChuteClear            : BOOL;
    I_PumpRunning           : BOOL;
    I_HydraulicSafe         : BOOL;
    I_AnalogHealthy         : BOOL;

    (* SM 1231 AI4：已完成工程單位轉換 *)
    I_HydraulicPressure     : REAL;
    I_MoldTemperature       : REAL;
END_VAR

VAR_OUTPUT
    (* 標準三色燈塔及蜂鳴器 *)
    Q_TowerGreen            : BOOL;
    Q_TowerYellow           : BOOL;
    Q_TowerRed              : BOOL;
    Q_Buzzer                : BOOL;

    (* 進料氣缸 *)
    Q_FeedExtend            : BOOL;
    Q_FeedRetract           : BOOL;

    (* 液壓系統製程請求 *)
    Q_HydraulicPump         : BOOL;
    Q_PressDown             : BOOL;
    Q_PressUp               : BOOL;
    Q_PressHold             : BOOL;
    Q_PressRelease          : BOOL;

    (* 模具加熱控制 *)
    Q_MoldHeater            : BOOL;

    (* 成品頂出氣缸 *)
    Q_EjectExtend           : BOOL;
    Q_EjectRetract          : BOOL;

    (* HMI 狀態輸出 *)
    Q_AutoRunning           : BOOL;
    Q_Heating               : BOOL;
    Q_TemperatureReady      : BOOL;
    Q_PressureReady         : BOOL;
    Q_CycleComplete         : BOOL;
    Q_AlarmActive           : BOOL;
    Q_AlarmCode             : INT;
    Q_CycleCount            : DINT;
    Q_ProductCount          : DINT;
END_VAR

VAR
    (* 核心狀態 *)
    state                   : E_CellState;
    AlarmCode               : INT;
    C_CycleCount            : DINT;
    alarmActive             : BOOL;
    blink                   : BOOL;

    (* 自動運轉控制 *)
    autoRun                 : BOOL;
    initialized             : BOOL;
    startArmed              : BOOL;
    cyclePulse              : BOOL;
    heaterDemand            : BOOL;
    pressCycleActive        : BOOL;

    (* 安全及設備條件 *)
    safetyOk                : BOOL;
    motionPermit            : BOOL;
    homeReady               : BOOL;
    sensorConflict          : BOOL;
    analogValid             : BOOL;
    temperatureReady        : BOOL;
    pressureReady           : BOOL;
    pressureReleased        : BOOL;
    blanksReady             : BOOL;
    blanksSeated            : BOOL;
    pressInterlock          : BOOL;
    ejectInterlock          : BOOL;
    feedInterlock           : BOOL;
    resetPermitted          : BOOL;

    (* 工程參數 *)
    TempSetpoint            : REAL := 180.0;
    TempHeatOn              : REAL := 178.0;
    TempHeatOff             : REAL := 182.0;
    TempProcessMin          : REAL := 175.0;
    TempProcessMax          : REAL := 185.0;
    TempOverLimit           : REAL := 195.0;
    TempResetLimit          : REAL := 185.0;

    PressureSetpoint        : REAL := 100.0;
    PressureHoldMin         : REAL := 95.0;
    PressureHoldMax         : REAL := 110.0;
    PressureHighLimit       : REAL := 130.0;
    PressureReleaseLimit    : REAL := 5.0;

    (* 按鈕觸發 *)
    R_Start                 : R_TRIG;
    R_Reset                 : R_TRIG;

    (* 閃爍計時器 *)
    T_Blink                 : TON;

    (* 製程計時器 *)
    T_PreheatTimeout        : TON;
    T_TemperatureStable     : TON;
    T_PumpStartTimeout      : TON;
    T_FeedExtendTimeout     : TON;
    T_FeedRetractTimeout    : TON;
    T_SafetyConfirm         : TON;
    T_SeatTimeout           : TON;
    T_PressDownTimeout      : TON;
    T_PressBuildTimeout     : TON;
    T_PressureStable        : TON;
    T_PressHold             : TON;
    T_PressReleaseTimeout   : TON;
    T_PressUpTimeout        : TON;
    T_EjectExtendTimeout    : TON;
    T_EjectRetractTimeout   : TON;
    T_ChuteTimeout          : TON;
    T_CycleDelay            : TON;
    T_CycleTimeout          : TON;
END_VAR

(* ========================================================= *)
(* 01. 初始化                                                *)
(* ========================================================= *)

IF NOT initialized THEN
    state := E_CellState#IDLE;

    AlarmCode := 0;
    C_CycleCount := 0;
    alarmActive := FALSE;
    blink := FALSE;

    autoRun := FALSE;
    startArmed := FALSE;
    cyclePulse := FALSE;
    heaterDemand := FALSE;
    pressCycleActive := FALSE;

    initialized := TRUE;
END_IF;

(* ========================================================= *)
(* 02. 按鈕上升沿                                            *)
(* ========================================================= *)

R_Start(CLK := I_StartPB);
R_Reset(CLK := I_ResetPB);

cyclePulse := FALSE;

IF NOT I_StartPB THEN
    startArmed := TRUE;
END_IF;

(* ========================================================= *)
(* 03. 閃爍時基，500 ms 切換一次                             *)
(* ========================================================= *)

T_Blink(
    IN := NOT T_Blink.Q,
    PT := T#500ms
);

IF T_Blink.Q THEN
    blink := NOT blink;
END_IF;

(* ========================================================= *)
(* 04. 類比訊號及設備狀態                                    *)
(* ========================================================= *)

analogValid :=
    I_AnalogHealthy
    AND (I_HydraulicPressure >= 0.0)
    AND (I_HydraulicPressure <= 250.0)
    AND (I_MoldTemperature >= -20.0)
    AND (I_MoldTemperature <= 300.0);

temperatureReady :=
    analogValid
    AND (I_MoldTemperature >= TempHeatOn)
    AND (I_MoldTemperature <= TempHeatOff);

pressureReady :=
    analogValid
    AND (I_HydraulicPressure >= PressureSetpoint)
    AND (I_HydraulicPressure <= PressureHoldMax);

pressureReleased :=
    analogValid
    AND (I_HydraulicPressure <= PressureReleaseLimit);

blanksReady :=
    I_BlankReadyA
    AND I_BlankReadyB;

blanksSeated :=
    I_BlankSeatedA
    AND I_BlankSeatedB;

sensorConflict :=
    (I_FeedHome AND I_FeedExtended)
    OR (I_PressTop AND I_PressBottom)
    OR (I_EjectHome AND I_EjectExtended);

homeReady :=
    I_FeedHome
    AND NOT I_FeedExtended
    AND I_PressTop
    AND NOT I_PressBottom
    AND I_EjectHome
    AND NOT I_EjectExtended
    AND pressureReleased
    AND NOT sensorConflict;

(* ========================================================= *)
(* 05. 安全狀態監視                                          *)
(* ========================================================= *)

safetyOk :=
    I_EStopOk
    AND I_LightCurtainOk
    AND I_SafetyReady
    AND I_HydraulicSafe
    AND I_PumpOverloadOk
    AND I_HeaterOvertempOk
    AND analogValid
    AND NOT sensorConflict
    AND (I_MoldTemperature < TempOverLimit)
    AND (I_HydraulicPressure < PressureHighLimit);

resetPermitted :=
    safetyOk
    AND I_StopOk
    AND homeReady
    AND NOT I_StartPB
    AND (I_MoldTemperature <= TempResetLimit);

(* ========================================================= *)
(* 06. 動作互鎖條件                                          *)
(* ========================================================= *)

feedInterlock :=
    I_PressTop
    AND NOT I_PressBottom
    AND I_EjectHome
    AND NOT I_EjectExtended
    AND pressureReleased
    AND I_ChuteClear
    AND I_LightCurtainOk;

pressInterlock :=
    I_FeedHome
    AND NOT I_FeedExtended
    AND I_EjectHome
    AND NOT I_EjectExtended
    AND I_LightCurtainOk
    AND I_SafetyReady
    AND I_HydraulicSafe
    AND I_PumpRunning
    AND I_PumpOverloadOk;

ejectInterlock :=
    I_PressTop
    AND NOT I_PressBottom
    AND I_FeedHome
    AND NOT I_FeedExtended
    AND pressureReleased
    AND I_LightCurtainOk;

pressCycleActive :=
    (state = E_CellState#PRESS_DOWN)
    OR (state = E_CellState#PRESS_BUILD)
    OR (state = E_CellState#PRESS_HOLD);

(* ========================================================= *)
(* 07. 製程計時器，每個掃描週期均執行                        *)
(* ========================================================= *)

T_PreheatTimeout(
    IN := autoRun
          AND (state = E_CellState#PREHEAT)
          AND NOT temperatureReady,
    PT := T#600s
);

T_TemperatureStable(
    IN := autoRun
          AND temperatureReady,
    PT := T#200ms
);

T_PumpStartTimeout(
    IN := autoRun
          AND NOT I_PumpRunning,
    PT := T#3s
);

T_FeedExtendTimeout(
    IN := autoRun
          AND (state = E_CellState#FEED_EXTEND)
          AND NOT I_FeedExtended,
    PT := T#2s
);

T_FeedRetractTimeout(
    IN := autoRun
          AND (state = E_CellState#FEED_RETRACT)
          AND NOT I_FeedHome,
    PT := T#2s
);

T_SafetyConfirm(
    IN := autoRun
          AND (state = E_CellState#SAFETY_CHECK)
          AND safetyOk
          AND pressInterlock
          AND I_PressTop
          AND NOT I_PressBottom
          AND blanksSeated
          AND pressureReleased
          AND temperatureReady,
    PT := T#100ms
);

T_SeatTimeout(
    IN := autoRun
          AND (state = E_CellState#SAFETY_CHECK)
          AND NOT blanksSeated,
    PT := T#2s
);

T_PressDownTimeout(
    IN := autoRun
          AND (state = E_CellState#PRESS_DOWN)
          AND NOT I_PressBottom,
    PT := T#2s
);

T_PressBuildTimeout(
    IN := autoRun
          AND (state = E_CellState#PRESS_BUILD),
    PT := T#2s
);

T_PressureStable(
    IN := autoRun
          AND (state = E_CellState#PRESS_BUILD)
          AND I_PressBottom
          AND pressureReady,
    PT := T#100ms
);

T_PressHold(
    IN := autoRun
          AND (state = E_CellState#PRESS_HOLD)
          AND I_PressBottom
          AND NOT I_PressTop
          AND pressInterlock
          AND safetyOk
          AND (I_HydraulicPressure >= PressureHoldMin)
          AND (I_HydraulicPressure <= PressureHoldMax)
          AND (I_MoldTemperature >= TempProcessMin)
          AND (I_MoldTemperature <= TempProcessMax),
    PT := T#1500ms
);

T_PressReleaseTimeout(
    IN := autoRun
          AND (state = E_CellState#PRESS_RELEASE)
          AND NOT pressureReleased,
    PT := T#2s
);

T_PressUpTimeout(
    IN := autoRun
          AND (state = E_CellState#PRESS_UP)
          AND NOT I_PressTop,
    PT := T#2s
);

T_EjectExtendTimeout(
    IN := autoRun
          AND (state = E_CellState#EJECT_EXTEND)
          AND NOT I_EjectExtended,
    PT := T#2s
);

T_EjectRetractTimeout(
    IN := autoRun
          AND (state = E_CellState#EJECT_RETRACT)
          AND NOT I_EjectHome,
    PT := T#2s
);

T_ChuteTimeout(
    IN := autoRun
          AND NOT I_ChuteClear
          AND (
              (state = E_CellState#PREHEAT)
              OR (state = E_CellState#CYCLE_COMPLETE)
              OR (state = E_CellState#PRESS_UP)
          ),
    PT := T#5s
);

T_CycleDelay(
    IN := autoRun
          AND (state = E_CellState#CYCLE_COMPLETE),
    PT := T#100ms
);

T_CycleTimeout(
    IN := autoRun
          AND (state <> E_CellState#IDLE)
          AND (state <> E_CellState#PREHEAT)
          AND (state <> E_CellState#CYCLE_COMPLETE)
          AND (state <> E_CellState#ALARM),
    PT := T#10s
);

(* ========================================================= *)
(* 08. 全域安全異常監視與首發警報鎖存                        *)
(* ========================================================= *)

IF NOT alarmActive THEN

    IF NOT I_EStopOk THEN
        AlarmCode := 101;
        alarmActive := TRUE;

    ELSIF NOT I_LightCurtainOk THEN
        AlarmCode := 102;
        alarmActive := TRUE;

    ELSIF NOT I_SafetyReady THEN
        AlarmCode := 103;
        alarmActive := TRUE;

    ELSIF NOT I_PumpOverloadOk THEN
        AlarmCode := 104;
        alarmActive := TRUE;

    ELSIF NOT I_HeaterOvertempOk THEN
        AlarmCode := 105;
        alarmActive := TRUE;

    ELSIF NOT I_HydraulicSafe THEN
        AlarmCode := 106;
        alarmActive := TRUE;

    ELSIF NOT analogValid THEN
        AlarmCode := 107;
        alarmActive := TRUE;

    ELSIF I_MoldTemperature >= TempOverLimit THEN
        AlarmCode := 108;
        alarmActive := TRUE;

    ELSIF I_HydraulicPressure >= PressureHighLimit THEN
        AlarmCode := 109;
        alarmActive := TRUE;

    ELSIF sensorConflict THEN
        AlarmCode := 110;
        alarmActive := TRUE;

    ELSIF T_PumpStartTimeout.Q THEN
        AlarmCode := 111;
        alarmActive := TRUE;

    ELSIF T_PreheatTimeout.Q THEN
        AlarmCode := 112;
        alarmActive := TRUE;

    ELSIF T_FeedExtendTimeout.Q THEN
        AlarmCode := 201;
        alarmActive := TRUE;

    ELSIF T_FeedRetractTimeout.Q THEN
        AlarmCode := 202;
        alarmActive := TRUE;

    ELSIF T_SeatTimeout.Q THEN
        AlarmCode := 203;
        alarmActive := TRUE;

    ELSIF T_PressDownTimeout.Q THEN
        AlarmCode := 301;
        alarmActive := TRUE;

    ELSIF T_PressBuildTimeout.Q THEN
        AlarmCode := 302;
        alarmActive := TRUE;

    ELSIF T_PressReleaseTimeout.Q THEN
        AlarmCode := 303;
        alarmActive := TRUE;

    ELSIF T_PressUpTimeout.Q THEN
        AlarmCode := 304;
        alarmActive := TRUE;

    ELSIF T_EjectExtendTimeout.Q THEN
        AlarmCode := 401;
        alarmActive := TRUE;

    ELSIF T_EjectRetractTimeout.Q THEN
        AlarmCode := 402;
        alarmActive := TRUE;

    ELSIF T_ChuteTimeout.Q THEN
        AlarmCode := 403;
        alarmActive := TRUE;

    ELSIF T_CycleTimeout.Q THEN
        AlarmCode := 501;
        alarmActive := TRUE;

    END_IF;

END_IF;

(* ========================================================= *)
(* 09. 動態互鎖監視                                          *)
(* ========================================================= *)

IF autoRun AND NOT alarmActive THEN

    IF pressCycleActive AND NOT pressInterlock THEN
        AlarmCode := 305;
        alarmActive := TRUE;

    ELSIF pressCycleActive
          AND (
              (I_MoldTemperature < TempProcessMin)
              OR (I_MoldTemperature > TempProcessMax)
          ) THEN
        AlarmCode := 306;
        alarmActive := TRUE;

    ELSIF (state = E_CellState#PRESS_HOLD)
          AND (
              NOT I_PressBottom
              OR I_PressTop
          ) THEN
        AlarmCode := 307;
        alarmActive := TRUE;

    ELSIF (state = E_CellState#PRESS_HOLD)
          AND (
              (I_HydraulicPressure < PressureHoldMin)
              OR (I_HydraulicPressure > PressureHoldMax)
          ) THEN
        AlarmCode := 308;
        alarmActive := TRUE;

    ELSIF (state = E_CellState#PRESS_BUILD)
          AND NOT I_PressBottom THEN
        AlarmCode := 309;
        alarmActive := TRUE;

    ELSIF (
              (state = E_CellState#FEED_EXTEND)
              OR (state = E_CellState#FEED_RETRACT)
          )
          AND NOT feedInterlock THEN
        AlarmCode := 204;
        alarmActive := TRUE;

    ELSIF (
              (state = E_CellState#EJECT_EXTEND)
              OR (state = E_CellState#EJECT_RETRACT)
          )
          AND NOT ejectInterlock THEN
        AlarmCode := 404;
        alarmActive := TRUE;

    ELSIF (state = E_CellState#PRESS_DOWN)
          AND NOT blanksSeated THEN
        AlarmCode := 205;
        alarmActive := TRUE;

    ELSIF (
              (state = E_CellState#PRESS_RELEASE)
              OR (state = E_CellState#PRESS_UP)
          )
          AND NOT pressInterlock THEN
        AlarmCode := 310;
        alarmActive := TRUE;

    ELSIF (state = E_CellState#PRESS_UP)
          AND NOT pressureReleased THEN
        AlarmCode := 311;
        alarmActive := TRUE;

    END_IF;

END_IF;

(* ========================================================= *)
(* 10. 停止、急停及警報優先處理                              *)
(* ========================================================= *)

IF alarmActive THEN

    autoRun := FALSE;
    heaterDemand := FALSE;
    startArmed := FALSE;
    state := E_CellState#ALARM;

ELSIF NOT I_StopOk THEN

    autoRun := FALSE;
    heaterDemand := FALSE;
    startArmed := FALSE;
    state := E_CellState#IDLE;

END_IF;

(* ========================================================= *)
(* 11. 主循環狀態機                                          *)
(* ========================================================= *)

CASE state OF

    (* ----------------------------------------------------- *)
    (* 0：待機                                               *)
    (* ----------------------------------------------------- *)

    E_CellState#IDLE:

        autoRun := FALSE;
        heaterDemand := FALSE;

        IF R_Start.Q
           AND startArmed
           AND I_StopOk
           AND safetyOk
           AND NOT alarmActive THEN

            startArmed := FALSE;

            IF homeReady THEN
                autoRun := TRUE;
                AlarmCode := 0;
                state := E_CellState#PREHEAT;
            ELSE
                AlarmCode := 502;
                alarmActive := TRUE;
                state := E_CellState#ALARM;
            END_IF;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 5：模具預熱、泵浦啟動及等待雙工位胚料                *)
    (* ----------------------------------------------------- *)

    E_CellState#PREHEAT:

        IF NOT homeReady THEN
            AlarmCode := 503;
            alarmActive := TRUE;
            state := E_CellState#ALARM;

        ELSIF autoRun
              AND T_TemperatureStable.Q
              AND I_PumpRunning
              AND blanksReady
              AND NOT I_BlankSeatedA
              AND NOT I_BlankSeatedB
              AND I_ChuteClear
              AND feedInterlock THEN

            state := E_CellState#FEED_EXTEND;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 10：雙工位同步進料伸出                               *)
    (* ----------------------------------------------------- *)

    E_CellState#FEED_EXTEND:

        IF I_FeedExtended
           AND NOT I_FeedHome
           AND feedInterlock THEN

            state := E_CellState#FEED_RETRACT;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 15：進料氣缸縮回                                     *)
    (* ----------------------------------------------------- *)

    E_CellState#FEED_RETRACT:

        IF I_FeedHome
           AND NOT I_FeedExtended
           AND feedInterlock THEN

            state := E_CellState#SAFETY_CHECK;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 20：安全光柵、雙胚料及模具條件確認                   *)
    (* ----------------------------------------------------- *)

    E_CellState#SAFETY_CHECK:

        IF NOT I_PressTop
           OR I_PressBottom
           OR NOT I_FeedHome
           OR NOT I_EjectHome THEN

            AlarmCode := 206;
            alarmActive := TRUE;
            state := E_CellState#ALARM;

        ELSIF T_SafetyConfirm.Q
              AND safetyOk
              AND pressInterlock
              AND blanksSeated
              AND pressureReleased
              AND temperatureReady THEN

            state := E_CellState#PRESS_DOWN;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 25：液壓上模下壓                                     *)
    (* ----------------------------------------------------- *)

    E_CellState#PRESS_DOWN:

        IF I_PressBottom
           AND NOT I_PressTop
           AND pressInterlock THEN

            state := E_CellState#PRESS_BUILD;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 30：液壓建壓及壓力穩定確認                           *)
    (* ----------------------------------------------------- *)

    E_CellState#PRESS_BUILD:

        IF T_PressureStable.Q
           AND pressureReady
           AND I_PressBottom
           AND NOT I_PressTop
           AND pressInterlock THEN

            state := E_CellState#PRESS_HOLD;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 35：連續有效保壓 1.5 秒                              *)
    (* ----------------------------------------------------- *)

    E_CellState#PRESS_HOLD:

        IF T_PressHold.Q
           AND I_PressBottom
           AND pressInterlock
           AND (I_HydraulicPressure >= PressureHoldMin)
           AND (I_HydraulicPressure <= PressureHoldMax) THEN

            state := E_CellState#PRESS_RELEASE;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 40：液壓卸壓                                         *)
    (* ----------------------------------------------------- *)

    E_CellState#PRESS_RELEASE:

        IF pressureReleased
           AND pressInterlock THEN

            state := E_CellState#PRESS_UP;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 45：上模回升及開模確認                               *)
    (* ----------------------------------------------------- *)

    E_CellState#PRESS_UP:

        IF I_PressTop
           AND NOT I_PressBottom
           AND pressureReleased
           AND I_ChuteClear
           AND I_FeedHome
           AND I_EjectHome THEN

            state := E_CellState#EJECT_EXTEND;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 50：頂出成品至右側滑槽                               *)
    (* ----------------------------------------------------- *)

    E_CellState#EJECT_EXTEND:

        IF I_EjectExtended
           AND NOT I_EjectHome
           AND ejectInterlock THEN

            state := E_CellState#EJECT_RETRACT;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 55：頂出氣缸復位及成品離模確認                       *)
    (* ----------------------------------------------------- *)

    E_CellState#EJECT_RETRACT:

        IF I_EjectHome
           AND NOT I_EjectExtended
           AND ejectInterlock
           AND NOT I_BlankSeatedA
           AND NOT I_BlankSeatedB THEN

            IF C_CycleCount < 1073741823 THEN
                C_CycleCount := C_CycleCount + 1;
            END_IF;

            cyclePulse := TRUE;
            state := E_CellState#CYCLE_COMPLETE;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 60：完成一次雙工位循環，自動進入下一循環             *)
    (* ----------------------------------------------------- *)

    E_CellState#CYCLE_COMPLETE:

        IF NOT homeReady THEN

            AlarmCode := 504;
            alarmActive := TRUE;
            state := E_CellState#ALARM;

        ELSIF T_CycleDelay.Q
              AND autoRun
              AND safetyOk THEN

            IF T_TemperatureStable.Q
               AND I_PumpRunning
               AND blanksReady
               AND NOT I_BlankSeatedA
               AND NOT I_BlankSeatedB
               AND I_ChuteClear
               AND feedInterlock THEN

                state := E_CellState#FEED_EXTEND;

            ELSE
                state := E_CellState#PREHEAT;
            END_IF;

        END_IF;

    (* ----------------------------------------------------- *)
    (* 90：警報鎖存，人工復歸後回待機                       *)
    (* ----------------------------------------------------- *)

    E_CellState#ALARM:

        autoRun := FALSE;
        heaterDemand := FALSE;
        startArmed := FALSE;

        IF R_Reset.Q
           AND resetPermitted THEN

            alarmActive := FALSE;
            AlarmCode := 0;
            state := E_CellState#IDLE;

        END_IF;

    ELSE

        autoRun := FALSE;
        heaterDemand := FALSE;
        AlarmCode := 999;
        alarmActive := TRUE;
        state := E_CellState#ALARM;

END_CASE;

(* ========================================================= *)
(* 12. 狀態機異常最終鎖存                                    *)
(* ========================================================= *)

IF alarmActive THEN
    autoRun := FALSE;
    heaterDemand := FALSE;
    startArmed := FALSE;
    state := E_CellState#ALARM;
END_IF;

motionPermit :=
    autoRun
    AND I_StopOk
    AND safetyOk
    AND NOT alarmActive
    AND (state <> E_CellState#IDLE)
    AND (state <> E_CellState#ALARM);

(* ========================================================= *)
(* 13. 模具 180 degC 遲滯加熱控制                            *)
(* ========================================================= *)

IF motionPermit
   AND I_HeaterOvertempOk
   AND analogValid
   AND (I_MoldTemperature < TempOverLimit) THEN

    IF I_MoldTemperature <= TempHeatOn THEN
        heaterDemand := TRUE;

    ELSIF I_MoldTemperature >= TempHeatOff THEN
        heaterDemand := FALSE;

    END_IF;

ELSE
    heaterDemand := FALSE;
END_IF;

(* ========================================================= *)
(* 14. 所有製程輸出預設關閉                                  *)
(* ========================================================= *)

Q_FeedExtend := FALSE;
Q_FeedRetract := FALSE;

Q_HydraulicPump := FALSE;
Q_PressDown := FALSE;
Q_PressUp := FALSE;
Q_PressHold := FALSE;
Q_PressRelease := FALSE;

Q_MoldHeater := FALSE;

Q_EjectExtend := FALSE;
Q_EjectRetract := FALSE;

(* ========================================================= *)
(* 15. 根據目前狀態產生唯一動作請求                          *)
(* ========================================================= *)

IF motionPermit THEN

    Q_HydraulicPump :=
        I_PumpOverloadOk
        AND I_HydraulicSafe;

    Q_MoldHeater :=
        heaterDemand
        AND I_HeaterOvertempOk
        AND (I_MoldTemperature < TempHeatOff);

    CASE state OF

        E_CellState#PREHEAT:

            Q_FeedExtend := FALSE;
            Q_EjectExtend := FALSE;

        E_CellState#FEED_EXTEND:

            Q_FeedExtend :=
                feedInterlock
                AND NOT I_FeedExtended;

        E_CellState#FEED_RETRACT:

            Q_FeedRetract :=
                feedInterlock
                AND NOT I_FeedHome;

        E_CellState#SAFETY_CHECK:

            Q_PressDown := FALSE;
            Q_PressHold := FALSE;

        E_CellState#PRESS_DOWN:

            Q_PressDown :=
                pressInterlock
                AND blanksSeated
                AND NOT I_PressBottom
                AND (I_MoldTemperature >= TempProcessMin)
                AND (I_MoldTemperature <= TempProcessMax)
                AND (I_HydraulicPressure < PressureHighLimit);

        E_CellState#PRESS_BUILD:

            Q_PressHold :=
                pressInterlock
                AND I_PressBottom
                AND NOT I_PressTop
                AND (I_HydraulicPressure < PressureHighLimit);

        E_CellState#PRESS_HOLD:

            Q_PressHold :=
                pressInterlock
                AND I_PressBottom
                AND NOT I_PressTop
                AND (I_HydraulicPressure >= PressureHoldMin)
                AND (I_HydraulicPressure <= PressureHoldMax);

        E_CellState#PRESS_RELEASE:

            Q_PressRelease :=
                pressInterlock
                AND NOT pressureReleased;

        E_CellState#PRESS_UP:

            Q_PressUp :=
                pressInterlock
                AND pressureReleased
                AND NOT I_PressTop;

        E_CellState#EJECT_EXTEND:

            Q_EjectExtend :=
                ejectInterlock
                AND NOT I_EjectExtended;

        E_CellState#EJECT_RETRACT:

            Q_EjectRetract :=
                ejectInterlock
                AND NOT I_EjectHome;

        E_CellState#CYCLE_COMPLETE:

            Q_FeedExtend := FALSE;
            Q_EjectExtend := FALSE;

        ELSE

            Q_FeedExtend := FALSE;
            Q_FeedRetract := FALSE;
            Q_PressDown := FALSE;
            Q_PressUp := FALSE;
            Q_PressHold := FALSE;
            Q_PressRelease := FALSE;
            Q_EjectExtend := FALSE;
            Q_EjectRetract := FALSE;

    END_CASE;

END_IF;

(* ========================================================= *)
(* 16. 最終輸出交叉互鎖                                     *)
(* ========================================================= *)

IF Q_FeedExtend AND Q_FeedRetract THEN
    Q_FeedExtend := FALSE;
    Q_FeedRetract := FALSE;
END_IF;

IF Q_EjectExtend AND Q_EjectRetract THEN
    Q_EjectExtend := FALSE;
    Q_EjectRetract := FALSE;
END_IF;

IF Q_PressDown THEN
    Q_PressUp := FALSE;
    Q_PressHold := FALSE;
    Q_PressRelease := FALSE;
    Q_FeedExtend := FALSE;
    Q_FeedRetract := FALSE;
    Q_EjectExtend := FALSE;
    Q_EjectRetract := FALSE;
END_IF;

IF Q_PressHold THEN
    Q_PressDown := FALSE;
    Q_PressUp := FALSE;
    Q_PressRelease := FALSE;
    Q_FeedExtend := FALSE;
    Q_FeedRetract := FALSE;
    Q_EjectExtend := FALSE;
    Q_EjectRetract := FALSE;
END_IF;

IF Q_PressUp THEN
    Q_PressDown := FALSE;
    Q_PressHold := FALSE;
    Q_PressRelease := FALSE;
    Q_FeedExtend := FALSE;
    Q_FeedRetract := FALSE;
    Q_EjectExtend := FALSE;
    Q_EjectRetract := FALSE;
END_IF;

IF Q_PressRelease THEN
    Q_PressDown := FALSE;
    Q_PressUp := FALSE;
    Q_PressHold := FALSE;
    Q_FeedExtend := FALSE;
    Q_FeedRetract := FALSE;
    Q_EjectExtend := FALSE;
    Q_EjectRetract := FALSE;
END_IF;

(* ========================================================= *)
(* 17. 最終製程請求撤銷                                     *)
(* 實際安全停止及負載保持由獨立安全液壓系統執行。           *)
(* ========================================================= *)

IF NOT motionPermit
   OR NOT I_EStopOk
   OR NOT I_StopOk
   OR NOT I_LightCurtainOk
   OR NOT I_SafetyReady
   OR NOT I_HydraulicSafe
   OR NOT I_PumpOverloadOk
   OR NOT I_HeaterOvertempOk
   OR NOT analogValid
   OR alarmActive THEN

    Q_FeedExtend := FALSE;
    Q_FeedRetract := FALSE;

    Q_HydraulicPump := FALSE;
    Q_PressDown := FALSE;
    Q_PressUp := FALSE;
    Q_PressHold := FALSE;
    Q_PressRelease := FALSE;

    Q_MoldHeater := FALSE;

    Q_EjectExtend := FALSE;
    Q_EjectRetract := FALSE;

END_IF;

(* ========================================================= *)
(* 18. 三色燈塔及蜂鳴器                                     *)
(* 綠燈常亮：自動生產                                       *)
(* 黃燈常亮：待機                                           *)
(* 黃燈閃爍：預熱或等待胚料                                 *)
(* 紅燈常亮：警報                                           *)
(* 蜂鳴器間歇：警報提示                                     *)
(* ========================================================= *)

Q_TowerGreen := FALSE;
Q_TowerYellow := FALSE;
Q_TowerRed := FALSE;
Q_Buzzer := FALSE;

IF alarmActive
   OR (state = E_CellState#ALARM) THEN

    Q_TowerRed := TRUE;
    Q_Buzzer := blink;

ELSIF state = E_CellState#IDLE THEN

    Q_TowerYellow := TRUE;

ELSIF state = E_CellState#PREHEAT THEN

    Q_TowerYellow := blink;

ELSIF autoRun AND motionPermit THEN

    Q_TowerGreen := TRUE;

ELSE

    Q_TowerYellow := TRUE;

END_IF;

(* ========================================================= *)
(* 19. HMI 狀態及生產統計                                   *)
(* ========================================================= *)

Q_AutoRunning :=
    autoRun
    AND motionPermit;

Q_Heating := Q_MoldHeater;

Q_TemperatureReady :=
    temperatureReady
    AND T_TemperatureStable.Q;

Q_PressureReady := pressureReady;

Q_CycleComplete := cyclePulse;

Q_AlarmActive := alarmActive;
Q_AlarmCode := AlarmCode;

Q_CycleCount := C_CycleCount;
Q_ProductCount := C_CycleCount * 2;

(* ========================================================= *)
(* 20. 警報代碼表                                           *)
(* ========================================================= *)
(*
    000：正常

    101：緊急停止觸發
    102：安全光柵遮斷
    103：獨立安全控制系統未就緒
    104：液壓泵過載
    105：獨立模具超溫保護觸發
    106：液壓安全回路異常
    107：類比模組或感測訊號異常
    108：模具溫度超過上限
    109：液壓壓力超過上限
    110：氣缸或上模位置訊號矛盾
    111：液壓泵啟動逾時
    112：模具預熱逾時

    201：進料氣缸伸出逾時
    202：進料氣缸縮回逾時
    203：雙工位胚料未正確定位
    204：進料過程互鎖條件失效
    205：下壓期間胚料定位訊號消失
    206：下壓前機構位置異常

    301：液壓上模下壓逾時
    302：液壓建壓逾時
    303：液壓卸壓逾時
    304：液壓上模回升逾時
    305：下壓或保壓互鎖失效
    306：成型期間模具溫度超出允許範圍
    307：保壓期間下死點訊號異常
    308：保壓期間壓力超出允許範圍
    309：建壓期間下死點訊號消失
    310：卸壓或回升期間互鎖失效
    311：回升期間壓力異常

    401：頂出氣缸伸出逾時
    402：頂出氣缸縮回逾時
    403：右側成品滑槽堵塞
    404：頂出機構互鎖失效

    501：完整生產循環逾時
    502：啟動時設備未在安全原點
    503：預熱等待期間原點訊號異常
    504：循環結束時設備未在安全原點

    999：非法狀態或狀態機異常
*)

END_PROGRAM