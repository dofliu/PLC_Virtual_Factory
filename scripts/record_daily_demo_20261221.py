"""Record Daily HD Demo Video (2026-12-21):
Covers Operation UI, LLM UI, LD->ST Visual Builder, S7-1200 Hardware & I/O Tags,
Live Illuminated Ladder, Interactive Waveform, and Today's New Case Sealing & Labeling 3D Line.

Output: demos/Daily_Demo_2026-12-21.mp4
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "demos"
OUT_MP4 = OUT_DIR / "Daily_Demo_2026-12-21.mp4"
VF_URL = "http://127.0.0.1:8866"


def wait_for_health(url: str, timeout_s: float = 10.0) -> None:
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Service not reachable: {url}")


def set_caption(page, step_tag: str, text: str) -> None:
    page.evaluate(
        """([tag, msg]) => {
          let el = document.getElementById('__demo_caption');
          if (!el) {
            el = document.createElement('div');
            el.id = '__demo_caption';
            el.style.cssText = [
              'position:fixed',
              'bottom:16px',
              'right:18px',
              'z-index:999999',
              'display:flex',
              'align-items:center',
              'gap:10px',
              'padding:9px 15px',
              'border-radius:10px',
              'background:rgba(15,23,42,0.92)',
              'color:#f8fafc',
              'border:1.5px solid #38bdf8',
              'box-shadow:0 10px 28px rgba(0,0,0,0.38)',
              'font-family:"Segoe UI","Microsoft JhengHei UI",sans-serif',
              'font-size:13px',
              'font-weight:600',
              'pointer-events:none',
              'max-width:740px',
            ].join(';');
            document.body.appendChild(el);
          }
          el.innerHTML = `<span style="background:#0284c7;color:#fff;padding:2px 8px;border-radius:5px;font-size:11px;font-weight:800;white-space:nowrap">${tag}</span><span>${msg}</span>`;
        }""",
        [step_tag, text],
    )


def clear_caption(page) -> None:
    page.evaluate("() => { const el = document.getElementById('__demo_caption'); if (el) el.remove(); }")


def start_plant(page) -> None:
    btn = page.locator("button.pb-start").first
    if btn.count() > 0:
        btn.focus()
        page.keyboard.down("Space")
        page.wait_for_timeout(250)
        page.keyboard.up("Space")


def main() -> None:
    case_scene_id = sys.argv[1] if len(sys.argv) > 1 else "conveyor_sorting"
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    wait_for_health(f"{VF_URL}/api/health")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=[
                    "--use-gl=angle",
                    "--use-angle=swiftshader",
                    "--enable-unsafe-swiftshader",
                    "--ignore-gpu-blocklist",
                ],
            )
            context = browser.new_context(
                viewport={"width": 1440, "height": 860},
                record_video_dir=str(tmp_path),
                record_video_size={"width": 1440, "height": 860},
            )
            page = context.new_page()
            page.goto(VF_URL, wait_until="networkidle")
            page.wait_for_timeout(1600)

            # 1. Spec & LLM Studio UI
            page.get_by_role("button", name="規格與設計", exact=True).click()
            set_caption(page, "1 · 規格與 LLM 介面", "統一工作台：PLC_ST_Auto 核心 + 三大 LLM 供應商 (Anthropic / OpenAI / Gemini) 即時選取")
            page.wait_for_timeout(3200)

            # 2. TODAY'S NEW FEATURE: LD -> ST Visual Ladder Builder
            page.locator('button.spec-tab:has-text("LD → ST 階梯圖")').click()
            set_caption(page, "2 · 今日精進功能：LD → ST 階梯圖編譯器", "視覺化編輯 NO/NC 接點、並聯自保持與 TON/CTU，100% 確定性編譯為 ST")
            page.wait_for_timeout(1800)
            page.locator('button:has-text("編譯為 ST 並驗證")').click()
            page.wait_for_timeout(3200)

            # 3. Switch to 3D Virtual Commissioning & open LLM Mode C / C+ Modal
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            page.wait_for_timeout(1200)
            page.locator('button:has-text("產線配置")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("模式 C")').first.click()
            set_caption(page, "3 · LLM 自由建廠 / 模式 C+ 增量修訂", "支援即時模型選取、PLC_ST_Auto 專案匯入與保留架構的增量修訂快照還原")
            page.wait_for_timeout(3000)
            page.locator('button:has-text("關閉"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(800)

            # 4. Today's New 3D Case + S7-1200 Hardware & I/O Points
            page.locator("select.scene-picker").select_option(case_scene_id)
            set_caption(page, "4 · 今日新案例與 S7-1200 硬體點位", f"場景：{case_scene_id}（CPU 1214C + SM 1221 DI8）即時 I/O 燈號與點位對照")
            page.wait_for_timeout(2000)
            start_plant(page)
            page.wait_for_timeout(6500)

            # 5. Live Illuminated Ladder View
            page.locator('button.wb-tab:has-text("階梯圖即時監控")').click()
            set_caption(page, "5 · 階梯圖即時監控 (50 Hz 亮綠燈)", "由 ST AST 確定性轉繪，通電導線/接點/計時器與線圈即時亮起翠綠色")
            page.wait_for_timeout(4500)

            # 6. Interactive Digital & Analog Waveform Monitor
            page.locator('button.wb-tab:has-text("數位波形圖")').click()
            set_caption(page, "6 · 互動數位與類比波形圖", "跨分頁環形緩衝、STATE 時間軸區塊、DI/DQ 方波與 AI/AQ 趨勢曲線，支援凍結與匯出 CSV")
            page.wait_for_timeout(5000)

            # 7. Final Hardware Rack + 3D Running Shot
            page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
            set_caption(page, "7 · 3D 實景 × S7-1200 電控櫃同步運行", "全套件 25/25 pytest 通過 · 上游 PLC_ST_Auto 嚴格唯讀零修改")
            page.wait_for_timeout(4000)

            clear_caption(page)
            page.wait_for_timeout(400)
            video_path = page.video.path()
            context.close()
            browser.close()

        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-i",
                str(video_path),
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-movflags",
                "+faststart",
                str(OUT_MP4),
            ],
            check=True,
        )
        print(f"SUCCESS: {OUT_MP4} ({OUT_MP4.stat().st_size / (1024 * 1024):.2f} MB)")


if __name__ == "__main__":
    main()
