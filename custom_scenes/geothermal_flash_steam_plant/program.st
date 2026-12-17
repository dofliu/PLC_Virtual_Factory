TYPE E_CellState :
(
    IDLE := 0,
    START_AUX := 10,
    WARMUP_VALVE := 20,
    RAMP_TURBINE := 30,
    CLOSE_BREAKER := 40,
    STEADY_GEN := 50,
    SEPARATOR_BALANCE := 60,
    SAFE_SHUTDOWN := 70,
    ALARM := 90
);
END_TYPE

PROGRAM Main
VAR_INPUT
    (* 標準電控盤輸入 *)
    I_StartPB : BOOL;               (* 啟動按鈕 NO *)
    I_StopOk : BOOL := TRUE;        (* 停止按鈕 NC：未按=TRUE *)
    I_ResetPB : BOOL;               (* 復歸按鈕 NO *)
    I_EStopOk : BOOL := TRUE;       (* 急停按鈕 NC：正常=TRUE *)

    (* 現場設備實體回饋與保護感測器 DI *)
    I_CoolingFanRunning : BOOL;     (* 冷卻水塔風扇運轉接觸器回饋 *)
    I_CoolingFanOverloadOk : BOOL := TRUE; (* 冷卻塔風扇過載保護 NC：正常=TRUE *)
    I_ReinjPumpRunning : BOOL;      (* 熱水回注泵浦運轉回饋 *)
    I_SteamValveOpenLS : BOOL;      (* 主蒸氣電動閥開啟到位極限 *)
    I_SteamValveClosedLS : BOOL := TRUE; (* 主蒸氣電動閥關閉到位極限 *)
    I_BreakerClosed : BOOL;         (* 升壓變壓器併網斷路器閉合回饋 *)

    (* 數位孿生快捷測試與故障注入輸入 *)
    I_QuickLoadBoost : BOOL;        (* 快捷測試：負載提升請求 *)
    I_QuickSafetyRelief : BOOL;     (* 快捷測試：安全洩壓請求 *)
    I_FaultValveStuck : BOOL;       (* 故障注入：主蒸氣閥卡死 *)
    I_FaultPressSensor : BOOL;      (* 故障注入：壓力感測器異常 *)

    (* SM 1231 AI4 類比感測輸入 *)
    I_WellPressureBar : REAL := 10.5; (* 地熱生產井口壓力 bar *)
    I_SteamTempC : REAL := 180.0;     (* 分離器蒸氣溫度 °C *)
    I_TurbineRpm : REAL := 0.0;       (* 蒸氣渦輪轉速 RPM *)
    I_PowerMW : REAL := 0.0;          (* 發電機輸出功率 MW *)
END_VAR

VAR_OUTPUT
    (* 現場致動器控制輸出 DO *)
    Q_CoolingFanRun : BOOL;         (* 冷卻水塔頂部風扇啟動 *)
    Q_ReinjPumpRun : BOOL;          (* 熱水回注泵浦啟動 *)
    Q_SteamIsoValveOpen : BOOL;     (* 井口主蒸氣電動閥開啟 *)
    Q_GridBreakerClose : BOOL;      (* 升壓變壓器併網斷路器閉合 *)
    Q_SafetyReliefValve : BOOL;     (* 安全洩壓電磁閥開啟 *)

    (* SM 1232 AQ2 類比控制輸出 *)
    Q_SteamValvePct : REAL;         (* 主蒸氣調節閥開度 0.0..100.0 % *)
    Q_ReinjFlowPct : REAL;          (* 回注水調節閥開度 0.0..100.0 % *)

    (* 標準三色燈塔輸出 *)
    Q_TowerGreen : BOOL;
    Q_TowerYellow : BOOL;
    Q_TowerRed : BOOL;
    Q_Buzzer : BOOL;
END_VAR

VAR
    (* 必要核心狀態與計數變數 *)
    state : E_CellState := E_CellState#IDLE;
    AlarmCode : INT := 0;
    C_CycleCount : DINT := 0;
    alarmActive : BOOL := FALSE;
    blink : BOOL := FALSE;

    (* 邊緣觸發器 *)
    rStart : R_TRIG;
    rReset : R_TRIG;

    (* 閃爍產生器獨立計時器 *)
    tonBlinkOn : TON;
    tonBlinkOff : TON;

    (* 各步驟專屬獨立閉環驗證與超時保護計時器 *)
    tonAuxStabilize : TON;
    tonAuxTimeout : TON;
    tonWarmupDone : TON;
    tonValveTimeout : TON;
    tonSyncStable : TON;
    tonRampTimeout : TON;
    tonGenVerify : TON;
    tonBreakerTimeout : TON;
    tonSteadyPeriod : TON;
    tonBalanceCheck : TON;
    tonShutdownTimeout : TON;

    (* 內部輔助旗標 *)
    pressSensorBad : BOOL := FALSE;
    processRunning : BOOL := FALSE;
    canReset : BOOL := FALSE;
END_VAR

(* 1. 邊緣偵測與閃爍時脈 *)
rStart(CLK := I_StartPB);
rReset(CLK := I_ResetPB);

tonBlinkOn(IN := NOT tonBlinkOff.Q, PT := T#500MS);
tonBlinkOff(IN := tonBlinkOn.Q, PT := T#500MS);
blink := tonBlinkOn.Q;

(* 2. 狀態輔助判斷 *)
processRunning := (state = E_CellState#START_AUX)
               OR (state = E_CellState#WARMUP_VALVE)
               OR (state = E_CellState#RAMP_TURBINE)
               OR (state = E_CellState#CLOSE_BREAKER)
               OR (state = E_CellState#STEADY_GEN)
               OR (state = E_CellState#SEPARATOR_BALANCE);

pressSensorBad := I_FaultPressSensor
               OR (I_WellPressureBar < -0.5)
               OR (I_WellPressureBar > 28.0)
               OR (((state = E_CellState#RAMP_TURBINE)
                 OR (state = E_CellState#CLOSE_BREAKER)
                 OR (state = E_CellState#STEADY_GEN)
                 OR (state = E_CellState#SEPARATOR_BALANCE))
                AND (I_WellPressureBar < 1.0));

(* 3. 各步驟獨立 TON 計時器（嚴格一態一器，杜絕共用） *)
tonAuxStabilize(
    IN := (state = E_CellState#START_AUX) AND I_CoolingFanRunning AND I_ReinjPumpRunning,
    PT := T#600MS
);
tonAuxTimeout(
    IN := (state = E_CellState#START_AUX) AND (NOT (I_CoolingFanRunning AND I_ReinjPumpRunning)),
    PT := T#4000MS
);

tonWarmupDone(
    IN := (state = E_CellState#WARMUP_VALVE)
          AND I_SteamValveOpenLS
          AND (I_WellPressureBar >= 2.5)
          AND (I_SteamTempC >= 110.0),
    PT := T#900MS
);
tonValveTimeout(
    IN := (state = E_CellState#WARMUP_VALVE) AND (NOT I_SteamValveOpenLS),
    PT := T#4000MS
);

tonSyncStable(
    IN := (state = E_CellState#RAMP_TURBINE) AND (I_TurbineRpm >= 2920.0),
    PT := T#800MS
);
tonRampTimeout(
    IN := (state = E_CellState#RAMP_TURBINE) AND (I_TurbineRpm < 2920.0),
    PT := T#6000MS
);

tonGenVerify(
    IN := (state = E_CellState#CLOSE_BREAKER) AND I_BreakerClosed AND (I_PowerMW >= 3.5),
    PT := T#500MS
);
tonBreakerTimeout(
    IN := (state = E_CellState#CLOSE_BREAKER) AND (NOT I_BreakerClosed),
    PT := T#3500MS
);

tonSteadyPeriod(
    IN := (state = E_CellState#STEADY_GEN)
          AND I_BreakerClosed
          AND I_CoolingFanRunning
          AND I_ReinjPumpRunning,
    PT := T#1800MS
);

tonBalanceCheck(
    IN := (state = E_CellState#SEPARATOR_BALANCE)
          AND I_BreakerClosed
          AND I_SteamValveOpenLS
          AND I_CoolingFanRunning
          AND I_ReinjPumpRunning,
    PT := T#600MS
);

tonShutdownTimeout(
    IN := (state = E_CellState#SAFE_SHUTDOWN),
    PT := T#3500MS
);

(* 4. 全域安全保護與故障注入攔截 *)
IF NOT I_EStopOk THEN
    state := E_CellState#ALARM;
    IF AlarmCode = 0 THEN
        AlarmCode := 999; (* 緊急停止觸發 *)
    END_IF;
ELSIF state <> E_CellState#ALARM THEN
    IF I_TurbineRpm > 3300.0 THEN
        state := E_CellState#ALARM;
        AlarmCode := 103; (* 渦輪超速跳機 Overspeed Trip > 3300 RPM *)
    ELSIF NOT I_CoolingFanOverloadOk THEN
        state := E_CellState#ALARM;
        AlarmCode := 102; (* 冷卻水塔風扇過載 *)
    ELSIF pressSensorBad THEN
        state := E_CellState#ALARM;
        AlarmCode := 104; (* 井口壓力感測器異常 *)
    ELSIF I_FaultValveStuck AND processRunning THEN
        state := E_CellState#ALARM;
        AlarmCode := 101; (* 主蒸氣閥卡死故障注入 *)
    ELSIF (NOT I_StopOk) AND processRunning THEN
        state := E_CellState#SAFE_SHUTDOWN;
    END_IF;
END_IF;

(* 5. 主流程閉環狀態機 *)
CASE state OF
    E_CellState#IDLE:
        AlarmCode := 0;
        IF (rStart.Q OR I_StartPB) AND I_StopOk AND I_EStopOk THEN
            state := E_CellState#START_AUX;
        END_IF;

    E_CellState#START_AUX:
        (* 啟動冷卻塔風扇與熱水回注泵浦，等待實體運轉回饋 *)
        IF tonAuxTimeout.Q THEN
            state := E_CellState#ALARM;
            AlarmCode := 105; (* 輔機啟動回饋超時 *)
        ELSIF tonAuxStabilize.Q THEN
            state := E_CellState#WARMUP_VALVE;
        END_IF;

    E_CellState#WARMUP_VALVE:
        (* 緩開井口主蒸氣電動閥暖機升壓，等待開閥極限與蒸氣溫壓條件 *)
        IF tonValveTimeout.Q THEN
            state := E_CellState#ALARM;
            AlarmCode := 101; (* 主蒸氣閥卡死未到位 *)
        ELSIF tonWarmupDone.Q THEN
            state := E_CellState#RAMP_TURBINE;
        END_IF;

    E_CellState#RAMP_TURBINE:
        (* 提升調節閥開度，將蒸氣渦輪加速至額定轉速 3000 RPM 同步區間 *)
        IF NOT I_SteamValveOpenLS THEN
            state := E_CellState#ALARM;
            AlarmCode := 101; (* 主蒸氣閥位置異常丟失 *)
        ELSIF tonRampTimeout.Q THEN
            state := E_CellState#ALARM;
            AlarmCode := 106; (* 渦輪升速同步超時 *)
        ELSIF tonSyncStable.Q THEN
            state := E_CellState#CLOSE_BREAKER;
        END_IF;

    E_CellState#CLOSE_BREAKER:
        (* 閉合升壓變壓器併網斷路器，建立額定 4.5 MW 發電功率 *)
        IF tonBreakerTimeout.Q THEN
            state := E_CellState#ALARM;
            AlarmCode := 107; (* 併網斷路器閉合超時 *)
        ELSIF tonGenVerify.Q THEN
            state := E_CellState#STEADY_GEN;
        END_IF;

    E_CellState#STEADY_GEN:
        (* 穩態併網發電：輸出 4.5 MW，支援負載提升與安全洩壓線上測試 *)
        IF NOT I_SteamValveOpenLS THEN
            state := E_CellState#ALARM;
            AlarmCode := 101;
        ELSIF NOT I_BreakerClosed THEN
            state := E_CellState#ALARM;
            AlarmCode := 107;
        ELSIF tonSteadyPeriod.Q THEN
            state := E_CellState#SEPARATOR_BALANCE;
        END_IF;

    E_CellState#SEPARATOR_BALANCE:
        (* 氣液分離器回注流量平衡校驗與發電週期結算 *)
        IF NOT I_SteamValveOpenLS THEN
            state := E_CellState#ALARM;
            AlarmCode := 101;
        ELSIF NOT I_BreakerClosed THEN
            state := E_CellState#ALARM;
            AlarmCode := 107;
        ELSIF tonBalanceCheck.Q THEN
            C_CycleCount := C_CycleCount + 1;
            state := E_CellState#STEADY_GEN;
        END_IF;

    E_CellState#SAFE_SHUTDOWN:
        (* 正常停機解列：先分斷併網斷路器並關閉主蒸氣閥，確認關閉到位後停輔機 *)
        IF ((NOT I_BreakerClosed) AND I_SteamValveClosedLS) OR tonShutdownTimeout.Q THEN
            state := E_CellState#IDLE;
        END_IF;

    E_CellState#ALARM:
        (* 緊急跳機狀態：待所有故障條件解除並按下復歸按鈕後回到待機 *)
        canReset := I_EStopOk
                    AND I_CoolingFanOverloadOk
                    AND (NOT I_FaultValveStuck)
                    AND (NOT I_FaultPressSensor)
                    AND (I_TurbineRpm <= 3200.0)
                    AND (I_WellPressureBar >= -0.5)
                    AND (I_WellPressureBar <= 28.0);
        IF rReset.Q AND canReset THEN
            AlarmCode := 0;
            state := E_CellState#IDLE;
        END_IF;
END_CASE;

(* 6. 輸出驅動邏輯（集中更新 DO / AQ） *)
alarmActive := (state = E_CellState#ALARM);

CASE state OF
    E_CellState#IDLE:
        Q_CoolingFanRun := FALSE;
        Q_ReinjPumpRun := FALSE;
        Q_SteamIsoValveOpen := FALSE;
        Q_GridBreakerClose := FALSE;
        Q_SafetyReliefValve := FALSE;
        Q_SteamValvePct := 0.0;
        Q_ReinjFlowPct := 0.0;

    E_CellState#START_AUX:
        Q_CoolingFanRun := TRUE;
        Q_ReinjPumpRun := TRUE;
        Q_SteamIsoValveOpen := FALSE;
        Q_GridBreakerClose := FALSE;
        Q_SafetyReliefValve := FALSE;
        Q_SteamValvePct := 0.0;
        Q_ReinjFlowPct := 35.0;

    E_CellState#WARMUP_VALVE:
        Q_CoolingFanRun := TRUE;
        Q_ReinjPumpRun := TRUE;
        Q_SteamIsoValveOpen := TRUE;
        Q_GridBreakerClose := FALSE;
        Q_SafetyReliefValve := FALSE;
        Q_SteamValvePct := 35.0;
        Q_ReinjFlowPct := 50.0;

    E_CellState#RAMP_TURBINE:
        Q_CoolingFanRun := TRUE;
        Q_ReinjPumpRun := TRUE;
        Q_SteamIsoValveOpen := TRUE;
        Q_GridBreakerClose := FALSE;
        Q_SafetyReliefValve := FALSE;
        Q_SteamValvePct := 75.0;
        Q_ReinjFlowPct := 65.0;

    E_CellState#CLOSE_BREAKER:
        Q_CoolingFanRun := TRUE;
        Q_ReinjPumpRun := TRUE;
        Q_SteamIsoValveOpen := TRUE;
        Q_GridBreakerClose := TRUE;
        Q_SafetyReliefValve := FALSE;
        Q_SteamValvePct := 85.0;
        Q_ReinjFlowPct := 75.0;

    E_CellState#STEADY_GEN:
        Q_CoolingFanRun := TRUE;
        Q_ReinjPumpRun := TRUE;
        Q_SteamIsoValveOpen := TRUE;
        Q_GridBreakerClose := TRUE;
        IF I_QuickSafetyRelief THEN
            Q_SafetyReliefValve := TRUE;
            Q_SteamValvePct := 55.0;
            Q_ReinjFlowPct := 60.0;
        ELSIF I_QuickLoadBoost THEN
            Q_SafetyReliefValve := FALSE;
            Q_SteamValvePct := 98.0;
            Q_ReinjFlowPct := 92.0;
        ELSE
            Q_SafetyReliefValve := FALSE;
            Q_SteamValvePct := 85.0;
            Q_ReinjFlowPct := 78.0;
        END_IF;

    E_CellState#SEPARATOR_BALANCE:
        Q_CoolingFanRun := TRUE;
        Q_ReinjPumpRun := TRUE;
        Q_SteamIsoValveOpen := TRUE;
        Q_GridBreakerClose := TRUE;
        IF I_QuickSafetyRelief THEN
            Q_SafetyReliefValve := TRUE;
            Q_SteamValvePct := 55.0;
            Q_ReinjFlowPct := 65.0;
        ELSIF I_QuickLoadBoost THEN
            Q_SafetyReliefValve := FALSE;
            Q_SteamValvePct := 98.0;
            Q_ReinjFlowPct := 95.0;
        ELSE
            Q_SafetyReliefValve := FALSE;
            Q_SteamValvePct := 85.0;
            Q_ReinjFlowPct := 82.0;
        END_IF;

    E_CellState#SAFE_SHUTDOWN:
        Q_CoolingFanRun := TRUE;
        Q_ReinjPumpRun := TRUE;
        Q_SteamIsoValveOpen := FALSE;
        Q_GridBreakerClose := FALSE;
        Q_SafetyReliefValve := FALSE;
        Q_SteamValvePct := 0.0;
        Q_ReinjFlowPct := 40.0;

    E_CellState#ALARM:
        Q_CoolingFanRun := FALSE;
        Q_ReinjPumpRun := FALSE;
        Q_SteamIsoValveOpen := FALSE;
        Q_GridBreakerClose := FALSE;
        Q_SteamValvePct := 0.0;
        Q_ReinjFlowPct := 0.0;
        (* 超速跳機或井口高壓時自動開啟安全洩壓閥保護管線 *)
        IF (AlarmCode = 103) OR (I_TurbineRpm > 3100.0) OR (I_WellPressureBar > 22.0) THEN
            Q_SafetyReliefValve := TRUE;
        ELSE
            Q_SafetyReliefValve := FALSE;
        END_IF;
END_CASE;

(* 7. 三色燈塔與蜂鳴器狀態指示 *)
Q_TowerRed := alarmActive;
Q_Buzzer := alarmActive AND blink;
Q_TowerGreen := ((state = E_CellState#STEADY_GEN) OR (state = E_CellState#SEPARATOR_BALANCE))
                OR (((state = E_CellState#START_AUX)
                  OR (state = E_CellState#WARMUP_VALVE)
                  OR (state = E_CellState#RAMP_TURBINE)
                  OR (state = E_CellState#CLOSE_BREAKER)) AND blink);
Q_TowerYellow := (state = E_CellState#IDLE)
                 OR (state = E_CellState#SAFE_SHUTDOWN)
                 OR (I_QuickSafetyRelief AND (NOT alarmActive));

END_PROGRAM