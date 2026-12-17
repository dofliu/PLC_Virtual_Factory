TYPE E_CellState :
(
    IDLE       := 0,
    FEED_ADV   := 10,
    FEED_RET   := 20,
    PRESS_DOWN := 30,
    HOLD_PRESS := 40,
    PRESS_UP   := 50,
    EJECT_ADV  := 60,
    EJECT_RET  := 70,
    ALARM      := 90
);
END_TYPE

PROGRAM HotFormingPressCell
VAR_INPUT
    (* 標準電控盤輸入 *)
    I_StartPB           : BOOL; (* 啟動按鈕 NO *)
    I_StopOk            : BOOL; (* 停止按鈕 NC: 未按=TRUE *)
    I_ResetPB           : BOOL; (* 復歸按鈕 NO *)
    I_EStopOk           : BOOL; (* 急停按鈕 NC: 正常=TRUE *)

    (* SM 1221 DI8 安全與機構極限感測器 *)
    I_LightCurtainOk    : BOOL; (* 安全光柵 NC: 無遮斷=TRUE *)
    I_HydPumpOverloadOk : BOOL; (* 液壓泵熱過載繼電器 NC: 正常=TRUE *)
    I_FeedHome          : BOOL; (* 前方進料氣缸原點極限 *)
    I_FeedEnd           : BOOL; (* 前方進料氣缸推入到位極限 *)
    I_PressUpLS         : BOOL; (* 雙導柱液壓上模上限位 *)
    I_PressDownLS       : BOOL; (* 雙導柱液壓上模下壓到位極限 *)
    I_EjectHome         : BOOL; (* 頂出氣缸原點極限 *)
    I_EjectEnd          : BOOL; (* 頂出氣缸推出至滑槽到位極限 *)

    (* SM 1231 AI4 類比回饋 *)
    I_HydPressureBar    : REAL; (* 液壓系統油壓壓力 bar *)
    I_MoldTempC         : REAL; (* 模具溫度 °C *)
END_VAR

VAR_OUTPUT
    (* 動力與電磁閥輸出 *)
    Q_HydPump           : BOOL; (* 液壓泵馬達啟動 *)
    Q_MoldHeater        : BOOL; (* 模具電熱管加熱輸出 *)
    Q_FeedFwd           : BOOL; (* 進料氣缸前進電磁閥 *)
    Q_FeedRet           : BOOL; (* 進料氣缸退回電磁閥 *)
    Q_PressDown         : BOOL; (* 液壓上模下壓比例/方向閥 *)
    Q_PressUp           : BOOL; (* 液壓上模回升方向閥 *)
    Q_EjectFwd          : BOOL; (* 頂出氣缸前進電磁閥 *)
    Q_EjectRet          : BOOL; (* 頂出氣缸退回電磁閥 *)

    (* 標準三色燈塔輸出 *)
    Q_TowerGreen        : BOOL; (* 綠燈：自動運行中 *)
    Q_TowerYellow       : BOOL; (* 黃燈：待機中 *)
    Q_TowerRed          : BOOL; (* 紅燈：異常警報 *)
    Q_Buzzer            : BOOL; (* 蜂鳴器：異常閃鳴 *)
END_VAR

VAR
    state               : E_CellState := E_CellState#IDLE;
    AlarmCode           : INT := 0;
    C_CycleCount        : DINT := 0;
    alarmActive         : BOOL := FALSE;
    blink               : BOOL := FALSE;

    autoRun             : BOOL := FALSE;
    heaterCmd           : BOOL := FALSE;

    rtStart             : R_TRIG;
    rtReset             : R_TRIG;

    (* 獨立步驟計時器與逾時保護計時器（嚴禁跨狀態共用） *)
    tonHoldPress        : TON;
    tonFeedAdvTout      : TON;
    tonFeedRetTout      : TON;
    tonPressDownTout    : TON;
    tonPressUpTout      : TON;
    tonEjectAdvTout     : TON;
    tonEjectRetTout     : TON;

    (* 閃爍時脈計時器 *)
    tonBlinkOn          : TON;
    tonBlinkOff         : TON;
END_VAR

(* 1. 邊緣偵測與閃爍時脈產生 *)
rtStart(CLK := I_StartPB);
rtReset(CLK := I_ResetPB);

tonBlinkOn(IN := NOT tonBlinkOff.Q, PT := T#500ms);
tonBlinkOff(IN := tonBlinkOn.Q, PT := T#500ms);
blink := tonBlinkOn.Q;

(* 2. 停止按鈕處理：解除連續自動循環標誌 *)
IF NOT I_StopOk THEN
    autoRun := FALSE;
END_IF;

(* 3. 全域安全與製程保護偵測 *)
IF NOT I_EStopOk THEN
    alarmActive := TRUE;
    IF AlarmCode = 0 THEN
        AlarmCode := 101; (* 急停觸發 *)
    END_IF;
    state := E_CellState#ALARM;
ELSIF (NOT I_LightCurtainOk) AND (autoRun OR (state <> E_CellState#IDLE)) THEN
    alarmActive := TRUE;
    IF AlarmCode = 0 THEN
        AlarmCode := 102; (* 作業中安全光柵遮斷急停 *)
    END_IF;
    state := E_CellState#ALARM;
ELSIF NOT I_HydPumpOverloadOk THEN
    alarmActive := TRUE;
    IF AlarmCode = 0 THEN
        AlarmCode := 103; (* 液壓泵馬達過載 *)
    END_IF;
    state := E_CellState#ALARM;
ELSIF I_MoldTempC > 220.0 THEN
    alarmActive := TRUE;
    IF AlarmCode = 0 THEN
        AlarmCode := 104; (* 模具超溫保護 > 220°C *)
    END_IF;
    state := E_CellState#ALARM;
ELSIF I_HydPressureBar > 250.0 THEN
    alarmActive := TRUE;
    IF AlarmCode = 0 THEN
        AlarmCode := 105; (* 液壓系統超壓保護 > 250 bar *)
    END_IF;
    state := E_CellState#ALARM;
END_IF;

(* 4. 各機構動作獨立逾時監控 *)
tonFeedAdvTout(IN := (state = E_CellState#FEED_ADV), PT := T#4000ms);
tonFeedRetTout(IN := (state = E_CellState#FEED_RET), PT := T#4000ms);
tonPressDownTout(IN := (state = E_CellState#PRESS_DOWN), PT := T#5000ms);
tonHoldPress(IN := (state = E_CellState#HOLD_PRESS), PT := T#1500ms);
tonPressUpTout(IN := (state = E_CellState#PRESS_UP), PT := T#5000ms);
tonEjectAdvTout(IN := (state = E_CellState#EJECT_ADV), PT := T#4000ms);
tonEjectRetTout(IN := (state = E_CellState#EJECT_RET), PT := T#4000ms);

IF NOT alarmActive THEN
    IF tonFeedAdvTout.Q THEN
        alarmActive := TRUE;
        AlarmCode := 201;
        state := E_CellState#ALARM;
    ELSIF tonFeedRetTout.Q THEN
        alarmActive := TRUE;
        AlarmCode := 202;
        state := E_CellState#ALARM;
    ELSIF tonPressDownTout.Q THEN
        alarmActive := TRUE;
        AlarmCode := 203;
        state := E_CellState#ALARM;
    ELSIF tonPressUpTout.Q THEN
        alarmActive := TRUE;
        AlarmCode := 204;
        state := E_CellState#ALARM;
    ELSIF tonEjectAdvTout.Q THEN
        alarmActive := TRUE;
        AlarmCode := 205;
        state := E_CellState#ALARM;
    ELSIF tonEjectRetTout.Q THEN
        alarmActive := TRUE;
        AlarmCode := 206;
        state := E_CellState#ALARM;
    END_IF;
END_IF;

(* 5. 主順序狀態機 *)
CASE state OF
    E_CellState#IDLE:
        IF rtStart.Q AND I_StopOk AND I_EStopOk AND I_LightCurtainOk AND I_HydPumpOverloadOk AND (NOT alarmActive) THEN
            autoRun := TRUE;
        END_IF;

        (* 確認三軸皆在原點且光柵安全後開始進料循環 *)
        IF autoRun AND I_FeedHome AND I_PressUpLS AND I_EjectHome AND I_LightCurtainOk THEN
            state := E_CellState#FEED_ADV;
        END_IF;

    E_CellState#FEED_ADV:
        (* 前方進料氣缸將金屬胚料推入下模 *)
        IF I_FeedEnd THEN
            state := E_CellState#FEED_RET;
        END_IF;

    E_CellState#FEED_RET:
        (* 進料氣缸退回原點，避免與上模干涉 *)
        IF I_FeedHome THEN
            IF I_LightCurtainOk THEN
                state := E_CellState#PRESS_DOWN;
            END_IF;
        END_IF;

    E_CellState#PRESS_DOWN:
        (* 安全光柵確認無遮斷下，雙導柱液壓上模下壓成型 *)
        IF I_PressDownLS THEN
            state := E_CellState#HOLD_PRESS;
        END_IF;

    E_CellState#HOLD_PRESS:
        (* 熱壓成型保壓 1.5 秒 *)
        IF tonHoldPress.Q THEN
            state := E_CellState#PRESS_UP;
        END_IF;

    E_CellState#PRESS_UP:
        (* 開模回升至上限位 *)
        IF I_PressUpLS THEN
            state := E_CellState#EJECT_ADV;
        END_IF;

    E_CellState#EJECT_ADV:
        (* 頂出氣缸將成品推至右側成品滑槽 *)
        IF I_EjectEnd THEN
            state := E_CellState#EJECT_RET;
        END_IF;

    E_CellState#EJECT_RET:
        (* 頂出氣缸退回原點，完成單次循環計數 *)
        IF I_EjectHome THEN
            C_CycleCount := C_CycleCount + 1;
            IF autoRun AND I_StopOk AND I_LightCurtainOk THEN
                state := E_CellState#FEED_ADV;
            ELSE
                autoRun := FALSE;
                state := E_CellState#IDLE;
            END_IF;
        END_IF;

    E_CellState#ALARM:
        autoRun := FALSE;
        (* 故障排除且按下 Reset 後復歸至 IDLE *)
        IF rtReset.Q AND I_EStopOk AND I_LightCurtainOk AND I_HydPumpOverloadOk AND (I_MoldTempC <= 210.0) AND (I_HydPressureBar <= 240.0) THEN
            alarmActive := FALSE;
            AlarmCode := 0;
            state := E_CellState#IDLE;
        END_IF;
END_CASE;

(* 6. 模具 180°C 恆溫遲滯控制 *)
IF alarmActive OR (NOT I_EStopOk) THEN
    heaterCmd := FALSE;
ELSE
    IF I_MoldTempC < 178.0 THEN
        heaterCmd := TRUE;
    ELSIF I_MoldTempC > 182.0 THEN
        heaterCmd := FALSE;
    END_IF;
END_IF;
Q_MoldHeater := heaterCmd;

(* 7. 機構致動器輸出驅動 *)
IF alarmActive OR (state = E_CellState#ALARM) THEN
    Q_HydPump   := FALSE;
    Q_FeedFwd   := FALSE;
    Q_FeedRet   := FALSE;
    Q_PressDown := FALSE;
    Q_PressUp   := FALSE;
    Q_EjectFwd  := FALSE;
    Q_EjectRet  := FALSE;
ELSE
    Q_HydPump   := autoRun OR (state <> E_CellState#IDLE) OR (NOT I_PressUpLS);

    Q_FeedFwd   := (state = E_CellState#FEED_ADV);
    Q_FeedRet   := (state = E_CellState#FEED_RET) OR ((state = E_CellState#IDLE) AND (NOT I_FeedHome));

    Q_PressDown := (state = E_CellState#PRESS_DOWN) OR (state = E_CellState#HOLD_PRESS);
    Q_PressUp   := (state = E_CellState#PRESS_UP) OR ((state = E_CellState#IDLE) AND (NOT I_PressUpLS));

    Q_EjectFwd  := (state = E_CellState#EJECT_ADV);
    Q_EjectRet  := (state = E_CellState#EJECT_RET) OR ((state = E_CellState#IDLE) AND (NOT I_EjectHome));
END_IF;

(* 8. 三色燈塔與蜂鳴器輸出 *)
Q_TowerGreen  := (NOT alarmActive) AND autoRun;
Q_TowerYellow := (NOT alarmActive) AND (NOT autoRun);
Q_TowerRed    := alarmActive;
Q_Buzzer      := alarmActive AND blink;

END_PROGRAM