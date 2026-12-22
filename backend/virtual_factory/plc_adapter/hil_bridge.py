"""Hardware-in-the-Loop (HIL) Tag Map Exporter for OPC UA & Modbus TCP.

Generates standard register maps directly from the active Virtual Factory
scene's WiringMap so a real Siemens S7-1200 PLC (via OPC UA server),
CODESYS Control Win, or Modbus TCP gateway can drive the 3D Digital Twin
without touching any code inside `PLC_ST_Auto`.
"""

from __future__ import annotations

import csv
import io
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ..wiring.mapper import WiringMap


def build_hil_tag_map(wiring_map: WiringMap, scene_id: str) -> dict[str, Any]:
    """Build deterministic Modbus TCP + OPC UA register map for the active scene."""
    rows: list[dict[str, Any]] = []
    di_idx = 0
    co_idx = 0
    ir_idx = 0
    hr_idx = 0

    for entry in wiring_map.entries:
        is_in = entry.direction == "plant_to_plc"
        is_analog = entry.data_type.upper() in ("INT", "UINT", "DINT", "REAL", "WORD")

        if is_in and not is_analog:
            mb_area = "Discrete Input (1x)"
            mb_addr = 10001 + di_idx
            hil_rw_coil = 1000 + di_idx
            hil_rw_hr = None
            word_cnt = 0
            di_idx += 1
        elif not is_in and not is_analog:
            mb_area = "Coil (0x)"
            mb_addr = 1 + co_idx
            hil_rw_coil = co_idx
            hil_rw_hr = None
            word_cnt = 0
            co_idx += 1
        elif is_in and is_analog:
            word_cnt = 2 if entry.data_type.upper() in ("REAL", "DINT") else 1
            mb_area = "Input Register (3x)"
            mb_addr = 30001 + ir_idx
            hil_rw_coil = None
            hil_rw_hr = 1000 + ir_idx
            ir_idx += word_cnt
        else:
            word_cnt = 2 if entry.data_type.upper() in ("REAL", "DINT") else 1
            mb_area = "Holding Register (4x)"
            mb_addr = 40001 + hr_idx
            hil_rw_coil = None
            hil_rw_hr = hr_idx
            hr_idx += word_cnt

        opc_node = f'ns=3;s="{scene_id}"."{entry.plc_tag}"'
        rows.append(
            {
                "plc_tag": entry.plc_tag,
                "plant_signal": entry.plant_signal,
                "direction": entry.direction,
                "data_type": entry.data_type,
                "plc_address": entry.address,
                "contact": entry.contact,
                "invert": entry.invert,
                "modbus_area": mb_area,
                "modbus_address": mb_addr,
                "hil_rw_coil_addr": hil_rw_coil,
                "hil_rw_hr_addr": hil_rw_hr,
                "word_count": word_cnt,
                "opcua_node_id": opc_node,
                "description": entry.description,
            }
        )

    buf = io.StringIO()
    cols = [
        "plc_tag",
        "plant_signal",
        "direction",
        "data_type",
        "plc_address",
        "contact",
        "modbus_area",
        "modbus_address",
        "opcua_node_id",
        "description",
    ]
    w = csv.DictWriter(buf, fieldnames=cols, extrasaction="ignore", lineterminator="\n")
    w.writeheader()
    for r in rows:
        w.writerow(r)

    return {
        "ok": True,
        "scene_id": scene_id,
        "count": len(rows),
        "protocol_notes": {
            "opc_ua": "建議 S7-1200 FW 4.4+ 啟用內建 OPC UA Server，依 opcua_node_id 雙向輪詢（100~200ms 適用於 3D 負載抽樣）。",
            "modbus_tcp": "亦可透過 MB_SERVER / MB_CLIENT 將 3D 虛擬感測器寫入 Discrete/Input Register，讀取 Coil/Holding Register。",
        },
        "rows": rows,
        "csv": buf.getvalue(),
    }
