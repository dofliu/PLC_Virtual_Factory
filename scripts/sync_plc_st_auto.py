#!/usr/bin/env python3
"""Read-only sync script: copy latest PLC_ST_Auto core into vendor/plc_st_auto.

Strictly read-only on the source PLC_ST_Auto directory. Run whenever
PLC_ST_Auto receives upstream updates so PLC_Virtual_Factory remains a
self-contained, reproducible integrated product repository.

Usage:
    python scripts/sync_plc_st_auto.py
    python scripts/sync_plc_st_auto.py --source d:/Project_CodingSimulation/researchTopic/PLC_ST_Auto
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
VENDOR_DIR = PROJECT_ROOT / "vendor" / "plc_st_auto"
DEFAULT_SOURCE = PROJECT_ROOT.parent / "PLC_ST_Auto"

IGNORE_PATTERNS = shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", ".DS_Store")


def _git_info(repo: Path) -> dict[str, str]:
    info: dict[str, str] = {"commit": "unknown", "subject": "", "date": ""}
    try:
        r = subprocess.run(
            ["git", "-C", str(repo), "log", "-1", "--format=%H%n%s%n%cI"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if r.returncode == 0:
            lines = r.stdout.strip().splitlines()
            if lines:
                info["commit"] = lines[0]
                info["short_commit"] = lines[0][:7]
            if len(lines) > 1:
                info["subject"] = lines[1]
            if len(lines) > 2:
                info["date"] = lines[2]
    except Exception:
        pass
    return info


def sync(source: Path) -> None:
    source = source.resolve()
    if not (source / "plc_st").is_dir():
        raise FileNotFoundError(f"Source PLC_ST_Auto package not found at: {source / 'plc_st'}")

    # Clean only our local vendor destination (never touches source)
    if VENDOR_DIR.exists():
        shutil.rmtree(VENDOR_DIR)
    VENDOR_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Copy plc_st Python package + bundled hardware assets & samples
    shutil.copytree(source / "plc_st", VENDOR_DIR / "plc_st", ignore=IGNORE_PATTERNS)

    # 2. Copy curated example suites used by integrated Studio (spec / rack / multiaxis)
    examples_dst = VENDOR_DIR / "examples"
    examples_dst.mkdir(parents=True, exist_ok=True)
    for sub in ("spec", "rack", "multiaxis"):
        src_sub = source / "examples" / sub
        if src_sub.is_dir():
            shutil.copytree(src_sub, examples_dst / sub, ignore=IGNORE_PATTERNS)

    # 3. Copy LICENSE for clean attribution
    lic = source / "LICENSE"
    if lic.is_file():
        shutil.copy2(lic, VENDOR_DIR / "LICENSE")

    git_meta = _git_info(source)
    file_count = sum(1 for p in VENDOR_DIR.rglob("*") if p.is_file())
    total_bytes = sum(p.stat().st_size for p in VENDOR_DIR.rglob("*") if p.is_file())

    meta = {
        "upstream_repo": "dofliu/PLC_ST_Auto",
        "upstream_commit": git_meta.get("commit", "unknown"),
        "upstream_short_commit": git_meta.get("short_commit", "unknown"),
        "upstream_subject": git_meta.get("subject", ""),
        "upstream_date": git_meta.get("date", ""),
        "synced_at": datetime.now(timezone.utc).isoformat(),
        "file_count": file_count,
        "total_bytes": total_bytes,
    }
    (VENDOR_DIR / "SYNC_META.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(
        f"Synced PLC_ST_Auto ({meta['upstream_short_commit']}) -> {VENDOR_DIR} "
        f"({file_count} files, {total_bytes / (1024 * 1024):.2f} MB)"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Read-only sync of PLC_ST_Auto into vendor/plc_st_auto")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Path to PLC_ST_Auto repo")
    args = parser.parse_args()
    sync(args.source)


if __name__ == "__main__":
    main()
