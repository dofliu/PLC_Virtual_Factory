"""Unit tests for Step 3 WaveformMonitor measurement & edge-navigation logic (`waveformMeasure.ts`)."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MEASURE_TS = ROOT / "frontend" / "src" / "utils" / "waveformMeasure.ts"


def test_waveform_measure_cursors_and_edge_navigation() -> None:
    assert MEASURE_TS.is_file()
    js_driver = f"""
import {{
  findNearestSample,
  findEdgeTimestamp,
  computeCursorMeasurement,
}} from {json.dumps(MEASURE_TS.as_uri())};

const samples = [
  {{ t_s: 0.0, values: {{ STATE: '0 IDLE', Q_Track: false, AI_WindMs: 4.0 }} }},
  {{ t_s: 0.5, values: {{ STATE: '1 PRECHECK', Q_Track: false, AI_WindMs: 8.0 }} }},
  {{ t_s: 1.0, values: {{ STATE: '2 TRACKING', Q_Track: true, AI_WindMs: 12.0 }} }},
  {{ t_s: 2.0, values: {{ STATE: '2 TRACKING', Q_Track: true, AI_WindMs: 18.0 }} }},
  {{ t_s: 3.0, values: {{ STATE: '3 WIND_STOW', Q_Track: false, AI_WindMs: 22.0 }} }},
  {{ t_s: 4.0, values: {{ STATE: '3 WIND_STOW', Q_Track: false, AI_WindMs: 14.0 }} }},
];

const near = findNearestSample(samples, 1.8);
if (!near || near.sample.t_s !== 2.0) throw new Error('nearest mismatch');

const riseEdge = findEdgeTimestamp(samples, 'Q_Track', 'bool', 0.2, 1, 'rising');
if (!riseEdge || riseEdge.t_s !== 1.0) throw new Error('rising edge mismatch: ' + JSON.stringify(riseEdge));

const fallEdge = findEdgeTimestamp(samples, 'Q_Track', 'bool', 3.5, -1, 'falling');
if (!fallEdge || fallEdge.t_s !== 3.0) throw new Error('falling edge mismatch: ' + JSON.stringify(fallEdge));

const stateNext = findEdgeTimestamp(samples, 'STATE', 'enum', 0.5, 1, 'any');
if (!stateNext || stateNext.t_s !== 1.0) throw new Error('enum transition mismatch');

const numCross = findEdgeTimestamp(samples, 'AI_WindMs', 'num', 0.0, 1, 'rising');
if (!numCross || numCross.t_s !== 2.0) throw new Error('analog cross mismatch: ' + JSON.stringify(numCross));

const measBool = computeCursorMeasurement(samples, 'Q_Track', 'bool', 1.0, 3.0);
if (Math.abs(measBool.dt - 2.0) > 1e-6) throw new Error('bool dt mismatch');
if (Math.abs(measBool.highDutyPct - 100.0) > 1e-3) throw new Error('bool duty mismatch: ' + measBool.highDutyPct);

const measBoolFull = computeCursorMeasurement(samples, 'Q_Track', 'bool', 0.0, 4.0);
if (measBoolFull.risingCount !== 1 || measBoolFull.fallingCount !== 1) throw new Error('bool edge count mismatch');
if (Math.abs(measBoolFull.highDutyPct - 50.0) > 1e-3) throw new Error('bool 50% duty mismatch: ' + measBoolFull.highDutyPct);

const measNum = computeCursorMeasurement(samples, 'AI_WindMs', 'num', 1.0, 3.0);
if (Math.abs(measNum.dy - 10.0) > 1e-6) throw new Error('analog dy mismatch');
if (Math.abs(measNum.slopePerSec - 5.0) > 1e-6) throw new Error('analog slope mismatch');

const measEnum = computeCursorMeasurement(samples, 'STATE', 'enum', 0.0, 4.0);
if (measEnum.transitions !== 3) throw new Error('enum transitions mismatch: ' + measEnum.transitions);

console.log('WAVEFORM_MEASURE_OK');
"""
    proc = subprocess.run(
        ["node", "--experimental-strip-types", "--input-type=module", "-e", js_driver],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert proc.returncode == 0, f"stderr={proc.stderr}\nstdout={proc.stdout}"
    assert "WAVEFORM_MEASURE_OK" in proc.stdout
