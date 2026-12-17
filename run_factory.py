"""One-command launcher for PLC Virtual Factory."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import uvicorn  # noqa: E402
from virtual_factory.server import create_app  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="PLC Virtual Factory Server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8866, help="Bind port (default: 8866)")
    parser.add_argument(
        "--adapter",
        choices=["direct", "http"],
        default="direct",
        help="PLC_ST_Auto adapter mode: direct (in-process read-only VirtualPLC) or http",
    )
    parser.add_argument(
        "--plc-http-url",
        default="http://127.0.0.1:8765",
        help="PLC_ST_Auto HTTP API base URL when --adapter=http",
    )
    parser.add_argument(
        "--paused",
        action="store_true",
        help="Start simulation clock paused instead of running immediately",
    )
    args = parser.parse_args()

    app = create_app(
        scene_id="conveyor_sorting",
        adapter_mode=args.adapter,
        http_url=args.plc_http_url,
        auto_start=not args.paused,
    )
    print(f"PLC Virtual Factory listening on http://{args.host}:{args.port} (adapter={args.adapter})")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
