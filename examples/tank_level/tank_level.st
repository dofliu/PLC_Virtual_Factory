(* 虛擬工廠示範程式 #2：工業製程液位槽自動批次控制 (Tank Level Control)
   多模組 S7-1200 配置：CPU 1214C DC/DC/DC + SM 1231 AI4 (類比液位) + SM 1232 AQ2 (比例排水閥)

   控制流程：
   1. 按下啟動 (I_StartPB) -> 進入 FILLING，開啟進水幫浦 (Q_InletPump) 補水至高液位 (I_HighFloat 或 I_LevelPct >= 80.0)。
   2. 達高液位 -> 進入 MIXING，啟動攪拌馬達 (Q_Mixer) 攪拌 4 秒。
   3. 攪拌完成 -> 進入 DRAINING，開啟比例排水閥 (Q_DrainValve, Q_DrainValvePct := 85.0) 排至低液位 (I_LowFloat 或 I_LevelPct <= 25.0)，批次計數 C_BatchCount + 1 後自動循環。
   4. 警報碼 (AlarmCode)：
      - 1: 急停觸發 (NOT I_EStopOk)
      - 2: 幫浦馬達過載 (NOT I_MotorOlOk)
      - 3: 補水超時 / 幫浦空轉 (> 12 s 未達高液位)
      - 4: 排水超時 (> 12 s 未達低液位)
      - 5: 高高液位溢流保護 (I_LevelPct >= 96.0)
*)

TYPE E_TankState : (
    IDLE := 0,
    FILLING := 10,
    MIXING := 20,
    DRAINING := 30,
    ALARM := 90
); END_TYPE

PROGRAM TankLevelControl
VAR_INPUT
    I_StartPB : BOOL;      (* %IX0.0 啟動按鈕 (NO) *)
    I_StopOk : BOOL;       (* %IX0.1 停止按鈕 (NC: 未按 = TRUE) *)
    I_ResetPB : BOOL;      (* %IX0.2 警報復歸按鈕 (NO) *)
    I_EStopOk : BOOL;      (* %IX0.3 急停安全迴路 (NC: 正常 = TRUE) *)
    I_MotorOlOk : BOOL;    (* %IX0.4 幫浦馬達過載保護 (NC: 正常 = TRUE) *)
    I_HighFloat : BOOL;    (* %IX0.5 高液位浮球開關 LS-H *)
    I_LowFloat : BOOL;     (* %IX0.6 低液位浮球開關 LS-L *)
    I_LevelPct : REAL;     (* %IW64 類比液位感測器 LT-01 (0.0..100.0 %) *)
END_VAR

VAR_OUTPUT
    Q_InletPump : BOOL;      (* %QX0.0 進水幫浦接觸器 P-01 *)
    Q_Mixer : BOOL;          (* %QX0.1 攪拌馬達接觸器 M-01 *)
    Q_DrainValve : BOOL;     (* %QX0.2 排水電磁閥 V-02 *)
    Q_TowerGreen : BOOL;     (* %QX0.3 三色燈塔 - 綠燈 *)
    Q_TowerYellow : BOOL;    (* %QX0.4 三色燈塔 - 黃燈 *)
    Q_TowerRed : BOOL;       (* %QX0.5 三色燈塔 - 紅燈 *)
    Q_Buzzer : BOOL;         (* %QX0.6 警報蜂鳴器 *)
    Q_DrainValvePct : REAL;  (* %QW80 比例排水閥開度命令 (0.0..100.0 %) *)
END_VAR

VAR
    state : E_TankState;
    AlarmCode : INT;
    C_BatchCount : DINT;
    alarmActive : BOOL;
    canReset : BOOL;
    blink : BOOL;

    rtStart : R_TRIG;
    rtReset : R_TRIG;
    tmrMix : TON;
    tmrFillTimeout : TON;
    tmrDrainTimeout : TON;
    tmrBlink : TON;
END_VAR

rtStart(CLK := I_StartPB);
rtReset(CLK := I_ResetPB);

tmrMix(IN := (state = E_TankState#MIXING), PT := T#4s);
tmrFillTimeout(IN := (state = E_TankState#FILLING), PT := T#12s);
tmrDrainTimeout(IN := (state = E_TankState#DRAINING), PT := T#12s);
tmrBlink(IN := NOT tmrBlink.Q, PT := T#500ms);
IF tmrBlink.Q THEN
    blink := NOT blink;
END_IF;

(* 故障與警報鎖存 *)
IF NOT I_EStopOk THEN
    alarmActive := TRUE;
    AlarmCode := 1;
ELSIF NOT I_MotorOlOk THEN
    alarmActive := TRUE;
    AlarmCode := 2;
ELSIF I_LevelPct >= 96.0 THEN
    alarmActive := TRUE;
    AlarmCode := 5;
ELSIF tmrFillTimeout.Q THEN
    alarmActive := TRUE;
    AlarmCode := 3;
ELSIF tmrDrainTimeout.Q THEN
    alarmActive := TRUE;
    AlarmCode := 4;
END_IF;

canReset := I_EStopOk AND I_MotorOlOk AND (I_LevelPct < 94.0);
IF alarmActive AND rtReset.Q AND canReset THEN
    alarmActive := FALSE;
    AlarmCode := 0;
END_IF;

IF alarmActive THEN
    state := E_TankState#ALARM;
END_IF;

(* 批次液位控制狀態機 *)
CASE state OF
    E_TankState#IDLE:
        IF rtStart.Q AND I_StopOk AND I_EStopOk AND I_MotorOlOk THEN
            state := E_TankState#FILLING;
        END_IF;

    E_TankState#FILLING:
        IF NOT I_StopOk THEN
            state := E_TankState#IDLE;
        ELSIF I_HighFloat OR (I_LevelPct >= 80.0) THEN
            state := E_TankState#MIXING;
        END_IF;

    E_TankState#MIXING:
        IF NOT I_StopOk THEN
            state := E_TankState#IDLE;
        ELSIF tmrMix.Q THEN
            state := E_TankState#DRAINING;
        END_IF;

    E_TankState#DRAINING:
        IF NOT I_StopOk THEN
            state := E_TankState#IDLE;
        ELSIF I_LowFloat OR (I_LevelPct <= 25.0) THEN
            C_BatchCount := C_BatchCount + 1;
            state := E_TankState#FILLING;
        END_IF;

    E_TankState#ALARM:
        IF NOT alarmActive THEN
            state := E_TankState#IDLE;
        END_IF;
END_CASE;

(* 集中輸出指派 *)
Q_InletPump := (state = E_TankState#FILLING);
Q_Mixer := (state = E_TankState#MIXING);
Q_DrainValve := (state = E_TankState#DRAINING);
IF state = E_TankState#DRAINING THEN
    Q_DrainValvePct := 85.0;
ELSE
    Q_DrainValvePct := 0.0;
END_IF;

Q_TowerGreen := (state = E_TankState#FILLING) OR (state = E_TankState#MIXING) OR (state = E_TankState#DRAINING);
Q_TowerYellow := (state = E_TankState#IDLE) OR (state = E_TankState#MIXING);
Q_TowerRed := alarmActive AND blink;
Q_Buzzer := alarmActive;
END_PROGRAM
