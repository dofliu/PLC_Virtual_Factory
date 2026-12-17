"""Integration test for HttpPLCAdapter against PLC_ST_Auto's stdlib HTTP server."""

import importlib
import sys
import threading

from virtual_factory.config import get_plc_st_auto_path
from virtual_factory.plc_adapter import HttpPLCAdapter
from virtual_factory.scenes.conveyor_sorting import ConveyorSortingScene


def test_http_adapter_against_plc_st_auto_server():
    plc_path = str(get_plc_st_auto_path())
    if plc_path not in sys.path:
        sys.path.insert(0, plc_path)
    plc_web = importlib.import_module("plc_st.web")

    server = plc_web.make_server(host="127.0.0.1", port=0)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        adapter = HttpPLCAdapter(base_url=f"http://127.0.0.1:{port}")
        ver = adapter.health_check()
        assert "version" in ver

        scene = ConveyorSortingScene()
        code = scene.default_st_code()
        issues = adapter.check(code)
        assert not [i for i in issues if i.severity == "error"]

        meta = adapter.load(code, scan_ms=10)
        assert any(m.name == "Q_BeltMotor" for m in meta)

        # Keep NC safety OK & pulse StartPB
        adapter.write_inputs(
            {
                "I_StopOk": True,
                "I_EStopOk": True,
                "I_MotorOlOk": True,
                "I_PusherRetLS": True,
                "I_StartPB": True,
            }
        )
        res = adapter.step(2)
        assert res.cycles == 2
        assert res.snapshot["Q_BeltMotor"] is True
        assert res.snapshot["Q_TowerGreen"] is True
        adapter.close()
    finally:
        server.shutdown()
        server.server_close()
