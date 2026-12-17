"""Record HD Demo Video of Mode B (Live 3D Parametric Resize/Speed/Position + SM Rack),
Mode C (Requirement Auto-Generate Tank Cell), and Top-Bar Scene Switching.

Outputs: demos/Mode_ABC_Parametric_Demo.mp4
"""

from __future__ import annotations

import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "demos"
OUT_MP4 = OUT_DIR / "Mode_ABC_Parametric_Demo.mp4"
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
              'max-width:650px',
            ].join(';');
            document.body.appendChild(el);
          }
          el.innerHTML = `<span style="background:#0284c7;color:#fff;padding:2px 8px;border-radius:5px;font-size:11px;font-weight:800;white-space:nowrap">${tag}</span><span>${msg}</span>`;
        }""",
        [step_tag, text],
    )


def set_range_value(page, locator, val: str) -> None:
    locator.evaluate(
        """(el, v) => {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
          setter.call(el, v);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }""",
        val,
    )


def main() -> None:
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
                    "--enable-webgl",
                    "--ignore-gpu-blocklist",
                ],
            )
            context = browser.new_context(
                viewport={"width": 1440, "height": 900},
                record_video_dir=str(tmp_path),
                record_video_size={"width": 1440, "height": 900},
            )
            page = context.new_page()

            # Reset to clean default CELL-01 Conveyor (4.0m, 0.65m/s, pusher 2.0m)
            page.request.post(f"{VF_URL}/api/scene/switch", data={"scene_id": "conveyor_sorting"})
            page.request.post(f"{VF_URL}/api/sim/start")
            page.request.post(f"{VF_URL}/api/sim/speed", data={"speed_scale": 1.0})

            page.goto(VF_URL, wait_until="networkidle")
            page.wait_for_timeout(1200)

            # ===== PART 1: Baseline 4.0m / 0.65 m/s Conveyor Running =====
            set_caption(page, "1 · 預設產線規格", "初始輸送帶 4.0m · 線速 0.65 m/s · 氣缸 x=2.0m · 單顆 CPU 1214C")
            page.locator('button[aria-label="START 啟動"]').focus()
            page.keyboard.press("Space")
            page.wait_for_timeout(3800)

            # ===== PART 2: Mode B — Stretch Belt to 5.2m, Speed 1.10 m/s, Pusher 2.8m + SM 1221 DI8 =====
            set_caption(page, "2 · 模式 B 即時改參數", "開啟「產線配置 → 模式 B」修改輸送帶長度、線速、氣缸位置與加掛 SM 模組")
            page.locator('button:has-text("產線配置")').first.click()
            page.wait_for_timeout(1000)

            sliders = page.locator('.param-row input[type="range"]')
            set_range_value(page, sliders.nth(0), "5.2")   # belt_length_m: 4.0 -> 5.2m
            page.wait_for_timeout(500)
            set_range_value(page, sliders.nth(1), "1.1")   # belt_speed_mps: 0.65 -> 1.10 m/s
            page.wait_for_timeout(500)
            set_range_value(page, sliders.nth(2), "2.8")   # pusher_x: 2.0 -> 2.8m
            page.wait_for_timeout(500)
            page.locator('.cfg-box select').first.select_option("SM 1221 DI8")
            page.wait_for_timeout(900)

            page.locator('button:has-text("即時套用至產線與機架")').click()
            page.wait_for_timeout(900)
            page.locator('.icon-close').first.click()
            page.wait_for_timeout(600)

            set_caption(page, "2 · 3D 即時變形結果", "3D 輸送帶拉長至 5.2m(5支腳)、氣缸/Bin A 右移至 2.8m、線速 1.10m/s、Slot 2 掛上 SM 1221")
            page.wait_for_timeout(6500)

            # ===== PART 3: Mode C — Natural Language Requirement -> Tank Cell + 3-Module S7-1200 =====
            set_caption(page, "3 · 模式 C 需求自動生成", "切換至「模式 C」，輸入液位槽需求自動產出產線與三模組 S7-1200 機架")
            page.locator('button:has-text("產線配置")').first.click()
            page.wait_for_timeout(600)
            page.locator('button.cfg-tab:has-text("模式 C")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("範例 2")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("自動生成產線配置")').click()
            page.wait_for_timeout(1800)
            page.locator('button:has-text("一鍵部署至虛擬工廠")').click()
            page.wait_for_timeout(900)
            page.locator('.icon-close').first.click()
            page.wait_for_timeout(700)

            set_caption(page, "3 · 3D 液位槽 + 3 模組機架", "按下 START：自動補水至 85% → 攪拌 4s → 比例閥排水，左下 3 顆 S7-1200 模組同步發光")
            page.locator('button.t-rate:has-text("2x")').click()
            page.wait_for_timeout(300)
            page.locator('button[aria-label="START 啟動"]').focus()
            page.keyboard.press("Space")
            page.wait_for_timeout(8500)

            # ===== PART 4: Top-Left Prominent Scene Switcher =====
            set_caption(page, "4 · 左上角一鍵切換場景", "點擊左上角「場景」下拉選單，隨時在 CELL-01 輸送帶與 CELL-02 液位槽之間即時切換")
            page.locator('select.scene-picker').select_option("conveyor_sorting")
            page.wait_for_timeout(2400)
            page.locator('select.scene-picker').select_option("tank_level")
            page.wait_for_timeout(2400)
            page.locator('select.scene-picker').select_option("conveyor_sorting")
            page.wait_for_timeout(2200)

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
        size_mb = OUT_MP4.stat().st_size / (1024 * 1024)
        print(f"SUCCESS: Saved {OUT_MP4} ({size_mb:.2f} MB)")


if __name__ == "__main__":
    main()
