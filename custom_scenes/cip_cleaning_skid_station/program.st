(* =====================================================================
   cip_cleaning_skid_station : 食品製藥級 CIP 原位清洗撬裝工作站
   單元: CipSequence / PumpSet / CausticHeater

   安全聲明:
   - 急停由認證安全繼電器(硬接線)實作; 本程式僅為功能層備援, 不可取代。
   - 低液位與超溫保護為 PLC 功能層備援(非安全等級)。

   ASSUMPTIONS (未回覆之開放問題; 下列為本程式暫行做法, 須經簽核確認)
   A01 鹼洗階段逾時自進入階段起算。升溫逾時 30 s + 接觸 20 s 超過 45 s
       的衝突未解決, 簽核數值均原樣保留, 待確認應調整何者。
   A02 各階段秒數是否為縮時值及正式生產值未知; 沿用簽核值。
   A03 接觸/沖洗時間自進入階段起算, 不暫停不歸零; 時間完成且條件
       同時合格才換步。是否改為合格後才累計, 待確認。
   A04 回差: 鹼洗 >=45 合格, <42 取消; 酸洗 >=25 合格, <23 取消;
       沖洗 <2 合格, >2.5 取消。
   A05 切換秒數未給定: 暫沿用 RETURN_PUMP_STOP_DELAY (2 s), 期間液閥
       全關、供液泵停、回流泵抽回, 排放閥保持前一階段位置。
       是否需另行排空酸鹼液, 待確認。
   A06 無回流分向閥; 循環液與排放液之管路分流及最終回收方式待確認。
   A07 停止按鈕(非故障): 回 IDLE 亮黃燈, 不需復歸即可再啟動。
       故障仍存在時按復歸僅消音, 保持紅燈。
   A08 C_CycleCount 未宣告 RETAIN, 本程式不清零; 保持與清零權限待確認。
   A09 停電復電後由初值回 IDLE, 不自動續行; 是否須進 ALARM 待確認。
   A10 安全繼電器切斷之輸出迴路及其復歸方式待確認。
   A11 清水/酸鹼、排放/酸鹼、急停排放閥三項互鎖尚未回覆確認,
       依規格所列條件實作。
   A12 INTER_RINSE 依簽核回答不監控流量; 是否遺漏待確認。
   A13 吹掃階段供液泵停止(避免乾轉), 回流泵全程運轉排空。
   A14 泵接觸器過載/故障/運轉回授未列於 I/O 表, 未接入; 過載保護
       方式待確認。Q_SupplyPump 狀態以輸出命令代表。
   A15 蒸氣閥失電失氣型式待確認。
   A16 獨立安全溫控開關動作值與接線待確認; 未接入本 PLC。
   A17 加熱: <=73 開, >=75 關; 達溫合格為 >=75, <73 取消。
   A18 超溫或溫度訊號超出 0..100 時整機進入 ALARM。超溫降至 <=88
       才可復歸。
   ===================================================================== *)

TYPE E_CellState : (
    IDLE         := 0,
    PRE_RINSE    := 10,
    STAGE_SWITCH := 15,
    CAUSTIC_WASH := 20,
    INTER_RINSE  := 30,
    ACID_WASH    := 40,
    FINAL_RINSE  := 50,
    AIR_PURGE    := 60,
    COMPLETE     := 70,
    ALARM        := 90
);
END_TYPE

PROGRAM CIP_Cleaning_Skid

VAR_INPUT
    I_StartPB         AT %I0.0 : BOOL;   (* 啟動 NO *)
    I_StopOk          AT %I0.1 : BOOL;   (* 停止 NC *)
    I_ResetPB         AT %I0.2 : BOOL;   (* 復歸/消音 NO *)
    I_EStopOk         AT %I0.3 : BOOL;   (* 急停 NC *)
    I_TankLevelOk     AT %I0.4 : BOOL;   (* 液位正常 *)
    I_FlowOk          AT %I0.5 : BOOL;   (* 供液流量確認 *)
    AI_ConductivityMS : REAL;            (* %IW112, 0..100 mS/cm *)
    AI_SupplyTempC    : REAL;            (* %IW114, 0..100 degC *)
END_VAR

VAR_OUTPUT
    Q_WaterValve    AT %Q0.0 : BOOL;
    Q_CausticValve  AT %Q0.1 : BOOL;
    Q_AcidValve     AT %Q0.2 : BOOL;
    Q_DrainValve    AT %Q0.3 : BOOL;
    Q_AirPurgeValve AT %Q0.4 : BOOL;
    Q_TowerRed      AT %Q0.5 : BOOL;
    Q_TowerYellow   AT %Q0.6 : BOOL;
    Q_TowerGreen    AT %Q0.7 : BOOL;
    Q_Buzzer        AT %Q1.0 : BOOL;
    Q_SupplyPump    AT %Q1.1 : BOOL;
    Q_ReturnPump    AT %Q8.0 : BOOL;
    Q_HeatValve     AT %Q8.1 : BOOL;
END_VAR

VAR CONSTANT
    CAUSTIC_COND_LIMIT     : REAL := 45.0;
    CAUSTIC_COND_HYS       : REAL := 3.0;
    ACID_COND_LIMIT        : REAL := 25.0;
    ACID_COND_HYS          : REAL := 2.0;
    RINSE_COND_LIMIT       : REAL := 2.0;
    RINSE_COND_HYS         : REAL := 0.5;
    CAUSTIC_TEMP_SP        : REAL := 75.0;
    CAUSTIC_TEMP_HYS       : REAL := 2.0;
    SUPPLY_TEMP_HIGH_LIMIT : REAL := 90.0;
    SUPPLY_TEMP_HIGH_HYS   : REAL := 2.0;

    PRE_RINSE_TIME         : TIME := T#10s;
    PRE_RINSE_TIMEOUT      : TIME := T#25s;
    CAUSTIC_WASH_TIME      : TIME := T#20s;
    CAUSTIC_WASH_TIMEOUT   : TIME := T#45s;
    INTER_RINSE_TIME       : TIME := T#10s;
    INTER_RINSE_TIMEOUT    : TIME := T#25s;
    ACID_WASH_TIME         : TIME := T#15s;
    ACID_WASH_TIMEOUT      : TIME := T#35s;
    FINAL_RINSE_TIME       : TIME := T#10s;
    FINAL_RINSE_TIMEOUT    : TIME := T#25s;
    AIR_PURGE_TIME         : TIME := T#8s;
    AIR_PURGE_TIMEOUT      : TIME := T#20s;

    FLOW_ESTABLISH_TIMEOUT  : TIME := T#5s;
    FLOW_LOSS_DELAY         : TIME := T#3s;
    RETURN_PUMP_START_DELAY : TIME := T#1s;
    RETURN_PUMP_STOP_DELAY  : TIME := T#2s;
    HEAT_UP_TIMEOUT         : TIME := T#30s;
END_VAR

VAR
    state       : E_CellState;
    nextState   : E_CellState;
    AlarmCode   : INT;
    C_CycleCount : DINT;
    alarmActive : BOOL;
    blink       : BOOL;

    rtStart : R_TRIG;
    rtReset : R_TRIG;

    condSignalFault : BOOL;
    tempSignalFault : BOOL;
    overTemp        : BOOL;
    faultPresent    : BOOL;
    newFault        : INT;

    rinseOk       : BOOL;
    causticCondOk : BOOL;
    acidCondOk    : BOOL;
    tempOk        : BOOL;
    tempReached   : BOOL;
    heatRequest   : BOOL;

    liquidStage   : BOOL;
    flowMonitored : BOOL;
    flowSeen      : BOOL;
    drainHold     : BOOL;
    buzzerMuted   : BOOL;

    tPreRinse     : TON;
    tPreRinseTo   : TON;
    tCaustic      : TON;
    tCausticTo    : TON;
    tInterRinse   : TON;
    tInterRinseTo : TON;
    tAcid         : TON;
    tAcidTo       : TON;
    tFinalRinse   : TON;
    tFinalRinseTo : TON;
    tAirPurge     : TON;
    tAirPurgeTo   : TON;
    tSwitch       : TON;
    tFlowEstab    : TON;
    tFlowLoss     : TON;
    tReturnStart  : TON;
    tHeatUp       : TON;
END_VAR

(* ---------- 1. 按鈕邊緣 ---------- *)
rtStart(CLK := I_StartPB);
rtReset(CLK := I_ResetPB);

(* ---------- 2. 類比訊號診斷 ---------- *)
condSignalFault := (AI_ConductivityMS < 0.0) OR (AI_ConductivityMS > 100.0);
tempSignalFault := (AI_SupplyTempC < 0.0) OR (AI_SupplyTempC > 100.0);

IF AI_SupplyTempC >= SUPPLY_TEMP_HIGH_LIMIT THEN
    overTemp := TRUE;
ELSIF AI_SupplyTempC <= (SUPPLY_TEMP_HIGH_LIMIT - SUPPLY_TEMP_HIGH_HYS) THEN
    overTemp := FALSE;
END_IF;

faultPresent := (NOT I_EStopOk) OR (NOT I_TankLevelOk) OR condSignalFault
                OR tempSignalFault OR overTemp;

(* ---------- 3. 合格判定(含回差) ---------- *)
IF (state = E_CellState#PRE_RINSE) OR (state = E_CellState#INTER_RINSE)
   OR (state = E_CellState#FINAL_RINSE) THEN
    IF AI_ConductivityMS < RINSE_COND_LIMIT THEN
        rinseOk := TRUE;
    ELSIF AI_ConductivityMS > (RINSE_COND_LIMIT + RINSE_COND_HYS) THEN
        rinseOk := FALSE;
    END_IF;
ELSE
    rinseOk := FALSE;
END_IF;

IF state = E_CellState#CAUSTIC_WASH THEN
    IF AI_ConductivityMS >= CAUSTIC_COND_LIMIT THEN
        causticCondOk := TRUE;
    ELSIF AI_ConductivityMS < (CAUSTIC_COND_LIMIT - CAUSTIC_COND_HYS) THEN
        causticCondOk := FALSE;
    END_IF;

    IF AI_SupplyTempC >= CAUSTIC_TEMP_SP THEN
        tempOk := TRUE;
        tempReached := TRUE;
        heatRequest := FALSE;
    ELSIF AI_SupplyTempC <= (CAUSTIC_TEMP_SP - CAUSTIC_TEMP_HYS) THEN
        heatRequest := TRUE;
    END_IF;
    IF AI_SupplyTempC < (CAUSTIC_TEMP_SP - CAUSTIC_TEMP_HYS) THEN
        tempOk := FALSE;
    END_IF;
ELSE
    causticCondOk := FALSE;
    tempOk := FALSE;
    tempReached := FALSE;
    heatRequest := FALSE;
END_IF;

IF state = E_CellState#ACID_WASH THEN
    IF AI_ConductivityMS >= ACID_COND_LIMIT THEN
        acidCondOk := TRUE;
    ELSIF AI_ConductivityMS < (ACID_COND_LIMIT - ACID_COND_HYS) THEN
        acidCondOk := FALSE;
    END_IF;
ELSE
    acidCondOk := FALSE;
END_IF;

flowMonitored := (state = E_CellState#PRE_RINSE) OR (state = E_CellState#CAUSTIC_WASH)
                 OR (state = E_CellState#ACID_WASH) OR (state = E_CellState#FINAL_RINSE);
IF NOT flowMonitored THEN
    flowSeen := FALSE;
ELSIF I_FlowOk THEN
    flowSeen := TRUE;
END_IF;

liquidStage := (state = E_CellState#PRE_RINSE) OR (state = E_CellState#CAUSTIC_WASH)
               OR (state = E_CellState#INTER_RINSE) OR (state = E_CellState#ACID_WASH)
               OR (state = E_CellState#FINAL_RINSE);

(* ---------- 4. 計時器(每步獨立) ---------- *)
tPreRinse(IN := state = E_CellState#PRE_RINSE, PT := PRE_RINSE_TIME);
tPreRinseTo(IN := state = E_CellState#PRE_RINSE, PT := PRE_RINSE_TIMEOUT);
tCaustic(IN := state = E_CellState#CAUSTIC_WASH, PT := CAUSTIC_WASH_TIME);
tCausticTo(IN := state = E_CellState#CAUSTIC_WASH, PT := CAUSTIC_WASH_TIMEOUT);
tInterRinse(IN := state = E_CellState#INTER_RINSE, PT := INTER_RINSE_TIME);
tInterRinseTo(IN := state = E_CellState#INTER_RINSE, PT := INTER_RINSE_TIMEOUT);
tAcid(IN := state = E_CellState#ACID_WASH, PT := ACID_WASH_TIME);
tAcidTo(IN := state = E_CellState#ACID_WASH, PT := ACID_WASH_TIMEOUT);
tFinalRinse(IN := state = E_CellState#FINAL_RINSE, PT := FINAL_RINSE_TIME);
tFinalRinseTo(IN := state = E_CellState#FINAL_RINSE, PT := FINAL_RINSE_TIMEOUT);
tAirPurge(IN := state = E_CellState#AIR_PURGE, PT := AIR_PURGE_TIME);
tAirPurgeTo(IN := state = E_CellState#AIR_PURGE, PT := AIR_PURGE_TIMEOUT);
tSwitch(IN := state = E_CellState#STAGE_SWITCH, PT := RETURN_PUMP_STOP_DELAY);
tFlowEstab(IN := flowMonitored AND (NOT flowSeen), PT := FLOW_ESTABLISH_TIMEOUT);
tFlowLoss(IN := flowMonitored AND flowSeen AND (NOT I_FlowOk), PT := FLOW_LOSS_DELAY);
tReturnStart(IN := liquidStage, PT := RETURN_PUMP_START_DELAY);
tHeatUp(IN := (state = E_CellState#CAUSTIC_WASH) AND (NOT tempReached), PT := HEAT_UP_TIMEOUT);

(* ---------- 5. 故障與停止(優先於順序) ---------- *)
newFault := 0;
IF NOT I_EStopOk THEN
    newFault := 1;
ELSIF (NOT I_TankLevelOk) AND (liquidStage OR (state = E_CellState#STAGE_SWITCH)) THEN
    newFault := 2;
ELSIF tempSignalFault THEN
    newFault := 3;
ELSIF overTemp THEN
    newFault := 4;
ELSIF condSignalFault THEN
    newFault := 5;
ELSIF flowMonitored AND tFlowEstab.Q THEN
    newFault := 6;
ELSIF flowMonitored AND tFlowLoss.Q THEN
    newFault := 7;
ELSIF (state = E_CellState#CAUSTIC_WASH) AND tHeatUp.Q AND (NOT tempReached) THEN
    newFault := 8;
END_IF;

IF (newFault <> 0) AND (state <> E_CellState#ALARM) THEN
    AlarmCode := newFault;
    state := E_CellState#ALARM;
    buzzerMuted := FALSE;
ELSIF (NOT I_StopOk) AND (state <> E_CellState#ALARM) THEN
    state := E_CellState#IDLE;
END_IF;

(* ---------- 6. 主順序 ---------- *)
CASE state OF
    E_CellState#IDLE:
        IF rtStart.Q AND I_StopOk AND (NOT faultPresent) THEN
            AlarmCode := 0;
            state := E_CellState#PRE_RINSE;
        END_IF;

    E_CellState#PRE_RINSE:
        IF tPreRinse.Q AND rinseOk THEN
            drainHold := TRUE;
            nextState := E_CellState#CAUSTIC_WASH;
            state := E_CellState#STAGE_SWITCH;
        ELSIF tPreRinseTo.Q THEN
            AlarmCode := 11;
            buzzerMuted := FALSE;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#STAGE_SWITCH:
        IF tSwitch.Q THEN
            state := nextState;
        END_IF;

    E_CellState#CAUSTIC_WASH:
        IF tCaustic.Q AND tempOk AND causticCondOk THEN
            drainHold := FALSE;
            nextState := E_CellState#INTER_RINSE;
            state := E_CellState#STAGE_SWITCH;
        ELSIF tCausticTo.Q THEN
            AlarmCode := 12;
            buzzerMuted := FALSE;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#INTER_RINSE:
        IF tInterRinse.Q AND rinseOk THEN
            drainHold := TRUE;
            nextState := E_CellState#ACID_WASH;
            state := E_CellState#STAGE_SWITCH;
        ELSIF tInterRinseTo.Q THEN
            AlarmCode := 13;
            buzzerMuted := FALSE;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#ACID_WASH:
        IF tAcid.Q AND acidCondOk THEN
            drainHold := FALSE;
            nextState := E_CellState#FINAL_RINSE;
            state := E_CellState#STAGE_SWITCH;
        ELSIF tAcidTo.Q THEN
            AlarmCode := 14;
            buzzerMuted := FALSE;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#FINAL_RINSE:
        IF tFinalRinse.Q AND rinseOk THEN
            drainHold := TRUE;
            nextState := E_CellState#AIR_PURGE;
            state := E_CellState#STAGE_SWITCH;
        ELSIF tFinalRinseTo.Q THEN
            AlarmCode := 15;
            buzzerMuted := FALSE;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#AIR_PURGE:
        IF tAirPurge.Q THEN
            state := E_CellState#COMPLETE;
        ELSIF tAirPurgeTo.Q THEN
            AlarmCode := 16;
            buzzerMuted := FALSE;
            state := E_CellState#ALARM;
        END_IF;

    E_CellState#COMPLETE:
        C_CycleCount := C_CycleCount + 1;
        state := E_CellState#IDLE;

    E_CellState#ALARM:
        IF rtReset.Q THEN
            buzzerMuted := TRUE;
            IF NOT faultPresent THEN
                AlarmCode := 0;
                state := E_CellState#IDLE;
            END_IF;
        END_IF;
END_CASE;

(* ---------- 7. 輸出(每掃描由狀態決定, 含互鎖) ---------- *)
liquidStage := (state = E_CellState#PRE_RINSE) OR (state = E_CellState#CAUSTIC_WASH)
               OR (state = E_CellState#INTER_RINSE) OR (state = E_CellState#ACID_WASH)
               OR (state = E_CellState#FINAL_RINSE);

Q_WaterValve := I_EStopOk AND ((state = E_CellState#PRE_RINSE)
                OR (state = E_CellState#INTER_RINSE)
                OR (state = E_CellState#FINAL_RINSE));

Q_CausticValve := I_EStopOk AND (state = E_CellState#CAUSTIC_WASH);

Q_AcidValve := I_EStopOk AND (state = E_CellState#ACID_WASH);

Q_AirPurgeValve := I_EStopOk AND (state = E_CellState#AIR_PURGE);

Q_DrainValve := I_EStopOk AND ((state = E_CellState#PRE_RINSE)
                OR (state = E_CellState#INTER_RINSE)
                OR (state = E_CellState#FINAL_RINSE)
                OR (state = E_CellState#AIR_PURGE)
                OR ((state = E_CellState#STAGE_SWITCH) AND drainHold));

Q_SupplyPump := liquidStage AND I_TankLevelOk AND I_EStopOk;

Q_ReturnPump := I_EStopOk AND ((liquidStage AND tReturnStart.Q)
                OR ((state = E_CellState#STAGE_SWITCH) AND (NOT tSwitch.Q))
                OR (state = E_CellState#AIR_PURGE));

Q_HeatValve := (state = E_CellState#CAUSTIC_WASH) AND heatRequest
               AND Q_SupplyPump AND I_FlowOk AND I_TankLevelOk AND I_EStopOk
               AND (NOT tempSignalFault) AND (NOT overTemp)
               AND (AI_SupplyTempC < SUPPLY_TEMP_HIGH_LIMIT);

(* ---------- 8. 燈塔與蜂鳴器 ---------- *)
alarmActive := state = E_CellState#ALARM;
blink := FALSE;   (* 規格未要求閃爍 *)

Q_TowerRed    := alarmActive;
Q_TowerYellow := state = E_CellState#IDLE;
Q_TowerGreen  := (state <> E_CellState#IDLE) AND (NOT alarmActive);
Q_Buzzer      := alarmActive AND (NOT buzzerMuted);

END_PROGRAM