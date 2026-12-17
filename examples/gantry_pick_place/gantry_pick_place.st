(* 虛擬工廠示範程式 #3：三軸龍門取放工作站 (3-Axis Gantry Pick & Place Cell)
   模板外實驗產線 — 3D 場景完全由 skills/threejs-industrial-cell 規範外掛熱載入
   多模組 S7-1200 配置：CPU 1214C DC/DC/DC + SM 1221 DI8 + SM 1231 AI4 (X/Z 軸位置回饋)

   自動取放閉環流程：
   1. 按下啟動 (I_StartPB) -> 進入 MOVE_PICK，X 軸移動至進料站 ST-A (I_XAtPickLS)。
   2. 確認進料站有工件 (I_PartAtInfeed) 且棧板未滿 (NOT I_PalletFull) -> 進入 LOWER_PICK，Z 軸下降 (Q_ZLower) 至下限 (I_ZDownLS)。
   3. 進入 GRIP，閉合氣動夾爪 (Q_GripClose) 等待夾緊檢知 (I_GripClosedLS & I_PartHeld) 與穩定時間 0.35s。
   4. 進入 LIFT_PICK，Z 軸上升至上限 (I_ZUpLS) -> 進入 MOVE_PLACE，X 軸移動至棧板站 ST-B (I_XAtPlaceLS)。
   5. 進入 LOWER_PLACE -> Z 軸下降 -> RELEASE 放料 0.30s -> LIFT_PLACE 回升 -> 棧板計數 C_PlacedCount + 1 並自動循環。
   6. 警報碼 (AlarmCode)：
      - 1: 急停觸發 (NOT I_EStopOk)
      - 2: 龍門伺服馬達過載 (NOT I_ServoOlOk)
      - 3: Z 軸升降超時 / 機構卡阻 (> 3.5 s)
      - 4: 夾爪搬運中掉料檢知 (搬運階段 I_PartHeld 遺失)
      - 5: X 軸移動超時 (> 4.5 s)
*)

TYPE E_GantryState : (
    IDLE := 0,
    MOVE_PICK := 10,
    LOWER_PICK := 20,
    GRIP := 30,
    LIFT_PICK := 40,
    MOVE_PLACE := 50,
    LOWER_PLACE := 60,
    RELEASE := 70,
    LIFT_PLACE := 80,
    ALARM := 90
); END_TYPE

PROGRAM GantryPickPlaceControl
VAR_INPUT
    I_StartPB : BOOL;       (* %IX0.0 啟動按鈕 (NO) *)
    I_StopOk : BOOL;        (* %IX0.1 停止按鈕 (NC: 未按 = TRUE) *)
    I_ResetPB : BOOL;       (* %IX0.2 警報復歸按鈕 (NO) *)
    I_EStopOk : BOOL;       (* %IX0.3 急停安全迴路 (NC: 正常 = TRUE) *)
    I_ServoOlOk : BOOL;     (* %IX0.4 伺服驅動過載保護 (NC: 正常 = TRUE) *)
    I_PartAtInfeed : BOOL;  (* %IX0.5 進料站 ST-A 工件光電檢知 *)
    I_XAtPickLS : BOOL;     (* %IX0.6 X 軸取料位到位極限 *)
    I_XAtPlaceLS : BOOL;    (* %IX0.7 X 軸放料位到位極限 *)
    I_ZUpLS : BOOL;         (* %IX1.0 Z 軸上限位極限 *)
    I_ZDownLS : BOOL;       (* %IX1.1 Z 軸下限位極限 *)
    I_GripClosedLS : BOOL;  (* %IX1.2 氣動夾爪閉合極限 *)
    I_PartHeld : BOOL;      (* %IX1.3 夾爪工件夾持真空/壓力確認 *)
    I_PalletFull : BOOL;    (* %IX1.4 棧板 2x2 滿載檢知 *)
    I_XPosMm : REAL;        (* %IW64 SM 1231 AI4 · X 軸編碼器位置 0..1600 mm *)
    I_ZPosMm : REAL;        (* %IW66 SM 1231 AI4 · Z 軸編碼器位置 0..550 mm *)
END_VAR

VAR_OUTPUT
    Q_MoveToPick : BOOL;    (* %QX0.0 X 軸伺服往取料站 ST-A *)
    Q_MoveToPlace : BOOL;   (* %QX0.1 X 軸伺服往棧板站 ST-B *)
    Q_ZLower : BOOL;        (* %QX0.2 Z 軸下降電磁閥/伺服 (FALSE=自動回升) *)
    Q_GripClose : BOOL;     (* %QX0.3 氣動雙指夾爪閉合電磁閥 *)
    Q_TowerGreen : BOOL;    (* %QX0.4 三色燈塔 - 綠燈 *)
    Q_TowerYellow : BOOL;   (* %QX0.5 三色燈塔 - 黃燈 *)
    Q_TowerRed : BOOL;      (* %QX0.6 三色燈塔 - 紅燈 *)
    Q_Buzzer : BOOL;        (* %QX0.7 警報蜂鳴器 *)
END_VAR

VAR
    state : E_GantryState;
    AlarmCode : INT;
    C_PlacedCount : DINT;
    alarmActive : BOOL;
    canReset : BOOL;
    blink : BOOL;
    zMoving : BOOL;
    xMoving : BOOL;
    carryingPart : BOOL;

    rtStart : R_TRIG;
    rtReset : R_TRIG;
    tmrGrip : TON;
    tmrRelease : TON;
    tmrZTimeout : TON;
    tmrXTimeout : TON;
    tmrBlink : TON;
END_VAR

rtStart(CLK := I_StartPB);
rtReset(CLK := I_ResetPB);

zMoving := (state = E_GantryState#LOWER_PICK) OR (state = E_GantryState#LIFT_PICK)
        OR (state = E_GantryState#LOWER_PLACE) OR (state = E_GantryState#LIFT_PLACE);
xMoving := (state = E_GantryState#MOVE_PICK) OR (state = E_GantryState#MOVE_PLACE);
carryingPart := (state = E_GantryState#LIFT_PICK) OR (state = E_GantryState#MOVE_PLACE)
             OR (state = E_GantryState#LOWER_PLACE);

tmrGrip(IN := (state = E_GantryState#GRIP) AND I_GripClosedLS AND I_PartHeld, PT := T#350ms);
tmrRelease(IN := (state = E_GantryState#RELEASE) AND (NOT I_GripClosedLS), PT := T#300ms);
tmrZTimeout(IN := zMoving, PT := T#3500ms);
tmrXTimeout(IN := xMoving, PT := T#4500ms);
tmrBlink(IN := NOT tmrBlink.Q, PT := T#500ms);
IF tmrBlink.Q THEN
    blink := NOT blink;
END_IF;

(* 故障與安全聯鎖監控 *)
IF NOT I_EStopOk THEN
    alarmActive := TRUE;
    AlarmCode := 1;
ELSIF NOT I_ServoOlOk THEN
    alarmActive := TRUE;
    AlarmCode := 2;
ELSIF tmrZTimeout.Q THEN
    alarmActive := TRUE;
    AlarmCode := 3;
ELSIF carryingPart AND (NOT I_PartHeld) THEN
    alarmActive := TRUE;
    AlarmCode := 4;
ELSIF tmrXTimeout.Q THEN
    alarmActive := TRUE;
    AlarmCode := 5;
END_IF;

canReset := I_EStopOk AND I_ServoOlOk;
IF alarmActive AND rtReset.Q AND canReset THEN
    alarmActive := FALSE;
    AlarmCode := 0;
END_IF;

IF alarmActive THEN
    state := E_GantryState#ALARM;
END_IF;

(* 三軸龍門取放主狀態機 *)
CASE state OF
    E_GantryState#IDLE:
        IF rtStart.Q AND I_StopOk AND I_EStopOk AND I_ServoOlOk THEN
            state := E_GantryState#MOVE_PICK;
        END_IF;

    E_GantryState#MOVE_PICK:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF I_ZUpLS AND I_XAtPickLS AND I_PartAtInfeed AND (NOT I_PalletFull) THEN
            state := E_GantryState#LOWER_PICK;
        END_IF;

    E_GantryState#LOWER_PICK:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF I_ZDownLS THEN
            state := E_GantryState#GRIP;
        END_IF;

    E_GantryState#GRIP:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF tmrGrip.Q THEN
            state := E_GantryState#LIFT_PICK;
        END_IF;

    E_GantryState#LIFT_PICK:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF I_ZUpLS THEN
            state := E_GantryState#MOVE_PLACE;
        END_IF;

    E_GantryState#MOVE_PLACE:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF I_ZUpLS AND I_XAtPlaceLS THEN
            state := E_GantryState#LOWER_PLACE;
        END_IF;

    E_GantryState#LOWER_PLACE:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF I_ZDownLS THEN
            state := E_GantryState#RELEASE;
        END_IF;

    E_GantryState#RELEASE:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF tmrRelease.Q THEN
            C_PlacedCount := C_PlacedCount + 1;
            state := E_GantryState#LIFT_PLACE;
        END_IF;

    E_GantryState#LIFT_PLACE:
        IF NOT I_StopOk THEN
            state := E_GantryState#IDLE;
        ELSIF I_ZUpLS THEN
            state := E_GantryState#MOVE_PICK;
        END_IF;

    E_GantryState#ALARM:
        IF NOT alarmActive THEN
            state := E_GantryState#IDLE;
        END_IF;
END_CASE;

(* 集中輸出指派 *)
Q_MoveToPick := (state = E_GantryState#MOVE_PICK) AND I_ZUpLS AND (NOT I_XAtPickLS);
Q_MoveToPlace := (state = E_GantryState#MOVE_PLACE) AND I_ZUpLS AND (NOT I_XAtPlaceLS);
Q_ZLower := (state = E_GantryState#LOWER_PICK) OR (state = E_GantryState#GRIP)
         OR (state = E_GantryState#LOWER_PLACE) OR (state = E_GantryState#RELEASE);
Q_GripClose := (state = E_GantryState#GRIP) OR (state = E_GantryState#LIFT_PICK)
            OR (state = E_GantryState#MOVE_PLACE) OR (state = E_GantryState#LOWER_PLACE);

Q_TowerGreen := (state <> E_GantryState#IDLE) AND (state <> E_GantryState#ALARM);
Q_TowerYellow := (state = E_GantryState#IDLE) OR I_PalletFull;
Q_TowerRed := alarmActive AND blink;
Q_Buzzer := alarmActive;
END_PROGRAM
