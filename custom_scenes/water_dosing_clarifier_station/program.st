TYPE E_CellState :
(
    IDLE        := 0,
    FILL        := 10,
    FASTMIX     := 20,
    SLOWMIX     := 30,
    SCRAPE_FWD  := 40,
    SLUDGE      := 50,
    SCRAPE_REV  := 60,
    DISCHARGE   := 70,
    CYCLE_DONE  := 80,
    ALARM       := 90
);
END_TYPE

PROGRAM WaterDosingClarifierStation
VAR_INPUT
    I_StartPB       : BOOL;
    I_StopOk        : BOOL;
    I_ResetPB       : BOOL;
    I_EStopOk       : BOOL;
    I_PumpOlOk      : BOOL;
    I_ChemLevelOk   : BOOL;
    I_HighLevelOk   : BOOL;
    I_RawLevelPct   : REAL;
    I_TurbidityNTU  : REAL;
    I_ScraperFwdLim : BOOL;
    I_ScraperRevLim : BOOL;
END_VAR

VAR_OUTPUT
    Q_InletPump      : BOOL;
    Q_FastMixer      : BOOL;
    Q_PacPump        : BOOL;
    Q_PamPump        : BOOL;
    Q_SlowMixer      : BOOL;
    Q_ScraperFwd     : BOOL;
    Q_ScraperRev     : BOOL;
    Q_SludgeValve    : BOOL;
    Q_DischargeValve : BOOL;
    Q_TowerGreen     : BOOL;
    Q_TowerYellow    : BOOL;
    Q_TowerRed       : BOOL;
    Q_Buzzer         : BOOL;
END_VAR

VAR
    state         : E_CellState;
    AlarmCode     : INT;
    C_CycleCount  : DINT;
    alarmActive   : BOOL;
    blink         : BOOL;
    running       : BOOL;
    safeOk        : BOOL;
    startTrig     : R_TRIG;
    resetTrig     : R_TRIG;
    tFill         : TON;
    tFast         : TON;
    tSlow         : TON;
    tSludge       : TON;
    tDisch        : TON;
    tDone         : TON;
    tBlink        : TON;
    tScrapeFwdTo  : TON;
    tScrapeRevTo  : TON;
END_VAR

(* ===== Edge detection ===== *)
startTrig(CLK := I_StartPB);
resetTrig(CLK := I_ResetPB);

(* ===== Blink generator 0.5 s on / 0.5 s off ===== *)
tBlink(IN := NOT tBlink.Q, PT := T#500ms);
IF tBlink.Q THEN
    blink := NOT blink;
END_IF;

(* ===== Safety chain ===== *)
safeOk := I_StopOk AND I_EStopOk AND I_PumpOlOk AND I_ChemLevelOk AND I_HighLevelOk;

(* ===== Fault detection / latch ===== *)
IF NOT safeOk THEN
    IF NOT I_EStopOk THEN
        AlarmCode := 1;
    ELSIF NOT I_PumpOlOk THEN
        AlarmCode := 2;
    ELSIF NOT I_ChemLevelOk THEN
        AlarmCode := 3;
    ELSIF NOT I_HighLevelOk THEN
        AlarmCode := 4;
    ELSE
        AlarmCode := 5;
    END_IF;
    alarmActive := TRUE;
    running := FALSE;
    state := E_CellState#ALARM;
END_IF;

(* ===== Alarm reset: only when all safety conditions healthy ===== *)
IF alarmActive AND resetTrig.Q AND safeOk THEN
    alarmActive := FALSE;
    AlarmCode := 0;
    state := E_CellState#IDLE;
END_IF;

(* ===== Start command: latches automatic running ===== *)
IF startTrig.Q AND safeOk AND NOT alarmActive THEN
    running := TRUE;
    IF state = E_CellState#IDLE THEN
        state := E_CellState#FILL;
    END_IF;
END_IF;

(* ===== Timer enables: one dedicated TON per timed step ===== *)
tFill(IN := (state = E_CellState#FILL) AND safeOk, PT := T#600ms);
tFast(IN := (state = E_CellState#FASTMIX) AND safeOk, PT := T#1000ms);
tSlow(IN := (state = E_CellState#SLOWMIX) AND safeOk, PT := T#1000ms);
tScrapeFwdTo(IN := (state = E_CellState#SCRAPE_FWD) AND safeOk, PT := T#8s);
tSludge(IN := (state = E_CellState#SLUDGE) AND safeOk, PT := T#800ms);
tScrapeRevTo(IN := (state = E_CellState#SCRAPE_REV) AND safeOk, PT := T#8s);
tDisch(IN := (state = E_CellState#DISCHARGE) AND safeOk, PT := T#800ms);
tDone(IN := (state = E_CellState#CYCLE_DONE) AND safeOk, PT := T#200ms);

(* ===== Main sequence ===== *)
IF safeOk AND running AND NOT alarmActive THEN
    CASE state OF
        E_CellState#IDLE:
            state := E_CellState#FILL;

        E_CellState#FILL:
            IF tFill.Q AND (I_RawLevelPct >= 60.0) THEN
                state := E_CellState#FASTMIX;
            END_IF;

        E_CellState#FASTMIX:
            IF tFast.Q THEN
                state := E_CellState#SLOWMIX;
            END_IF;

        E_CellState#SLOWMIX:
            IF tSlow.Q THEN
                state := E_CellState#SCRAPE_FWD;
            END_IF;

        E_CellState#SCRAPE_FWD:
            IF I_ScraperFwdLim THEN
                state := E_CellState#SLUDGE;
            END_IF;

        E_CellState#SLUDGE:
            IF tSludge.Q THEN
                state := E_CellState#SCRAPE_REV;
            END_IF;

        E_CellState#SCRAPE_REV:
            IF I_ScraperRevLim THEN
                state := E_CellState#DISCHARGE;
            END_IF;

        E_CellState#DISCHARGE:
            IF tDisch.Q AND (I_TurbidityNTU < 5.0) THEN
                state := E_CellState#CYCLE_DONE;
            END_IF;

        E_CellState#CYCLE_DONE:
            IF tDone.Q THEN
                C_CycleCount := C_CycleCount + 1;
                state := E_CellState#FILL;
            END_IF;

        E_CellState#ALARM:
            state := E_CellState#IDLE;

        ELSE
            state := E_CellState#IDLE;
    END_CASE;
END_IF;

(* ===== Stop button: return to idle when stopped normally ===== *)
IF NOT I_StopOk AND NOT alarmActive THEN
    running := FALSE;
    state := E_CellState#IDLE;
END_IF;

(* ===== Outputs: default off, then drive by state (safety gated) ===== *)
Q_InletPump      := FALSE;
Q_FastMixer      := FALSE;
Q_PacPump        := FALSE;
Q_PamPump        := FALSE;
Q_SlowMixer      := FALSE;
Q_ScraperFwd     := FALSE;
Q_ScraperRev     := FALSE;
Q_SludgeValve    := FALSE;
Q_DischargeValve := FALSE;

IF safeOk AND NOT alarmActive THEN
    Q_InletPump      := (state = E_CellState#FILL);
    Q_FastMixer      := (state = E_CellState#FASTMIX);
    Q_PacPump        := (state = E_CellState#FASTMIX);
    Q_PamPump        := (state = E_CellState#FASTMIX);
    Q_SlowMixer      := (state = E_CellState#SLOWMIX);
    Q_ScraperFwd     := (state = E_CellState#SCRAPE_FWD);
    Q_SludgeValve    := (state = E_CellState#SLUDGE);
    Q_ScraperRev     := (state = E_CellState#SCRAPE_REV);
    Q_DischargeValve := (state = E_CellState#DISCHARGE);
END_IF;

(* ===== Tower light and buzzer ===== *)
Q_TowerRed    := alarmActive AND blink;
Q_Buzzer      := alarmActive AND blink;
Q_TowerGreen  := running AND safeOk AND NOT alarmActive;
Q_TowerYellow := (NOT running) AND (NOT alarmActive) AND safeOk;
END_PROGRAM