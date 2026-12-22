"""Record Daily HD Demo Video (2026-12-22):
Covers Unified Studio Navigation, LLM Studio & Mode C/C+, Today's Live Modbus TCP HIL
Connection Driver (built-in VirtualPLC Modbus Gateway), S7-1200 Hardware & I/O Tags,
Live Illuminated Ladder, Interactive Waveform, and Today's New Water Treatment Dosing
& Clarifier 3D Station.

Output: demos/Daily_Demo_2026-12-22.mp4
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "demos"
OUT_MP4 = OUT_DIR / "Daily_Demo_2026-12-22.mp4"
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


def set_caption(page, step_tag: str, text: str, pos: str = "top") -> None:
    page.evaluate(
        """([tag, msg, pos]) => {
          let el = document.getElementById('__demo_caption');
          if (!el) {
            el = document.createElement('div');
            el.id = '__demo_caption';
            el.style.cssText = [
              'position:fixed',
              'left:50%',
              'transform:translateX(-50%)',
              'z-index:999999',
              'display:flex',
              'align-items:center',
              'gap:10px',
              'padding:7px 14px',
              'border-radius:9px',
              'background:rgba(15,23,42,0.92)',
              'color:#f8fafc',
              'border:1.5px solid #38bdf8',
              'box-shadow:0 8px 24px rgba(0,0,0,0.34)',
              'font-family:"Segoe UI","Microsoft JhengHei UI",sans-serif',
              'font-size:12.5px',
              'font-weight:600',
              'pointer-events:none',
              'white-space:nowrap',
            ].join(';');
            document.body.appendChild(el);
          }
          if (pos === 'bottom') {
            el.style.top = 'auto';
            el.style.bottom = '16px';
          } else {
            el.style.bottom = 'auto';
            el.style.top = '56px';
          }
          el.innerHTML = `<span style="background:#0284c7;color:#fff;padding:2px 8px;border-radius:5px;font-size:11px;font-weight:800">${tag}</span><span>${msg}</span>`;
        }""",
        [step_tag, text, pos],
    )


def clear_caption(page) -> None:
    page.evaluate("() => { const el = document.getElementById('__demo_caption'); if (el) el.remove(); }")


def blur_active(page) -> None:
    page.evaluate("() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }")


def start_plant(page) -> None:
    btn = page.locator("button.pb-start").first
    if btn.count() > 0:
        btn.focus()
        page.keyboard.down("Space")
        page.wait_for_timeout(320)
        page.keyboard.up("Space")
        blur_active(page)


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

            # 1. Unified Navigation & LLM Spec Studio UI
            page.get_by_role("button", name="規格與設計", exact=True).click()
            set_caption(page, "1 · 規格與 LLM 介面", "統一頂部導覽列 · E13 控制規格 + 三大 LLM 供應商（Anthropic / OpenAI / Gemini）", pos="bottom")
            page.wait_for_timeout(3600)

            # 2. Switch to 3D Virtual Commissioning & open Mode C / C+ Modal
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            page.wait_for_timeout(1200)
            page.locator('button:has-text("產線配置")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("模式 C")').first.click()
            set_caption(page, "2 · 產線配置 · 模式 C / C+", "支援供應商/模型即時選取、PLC_ST_Auto 匯入與保留架構增量修訂")
            page.wait_for_timeout(3400)
            page.locator('button:has-text("關閉"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(800)

            # 3. Switch to Today's New 3D Case first
            page.locator("select.scene-picker").select_option(case_scene_id)
            set_caption(page, "3 · 今日新案例 3D 實景", f"載入場景：{case_scene_id} · S7-1200 機架與類比/數位點位同步初始化")
            page.wait_for_timeout(2400)

            # 4. TODAY'S CORE FEATURE: Live Modbus TCP HIL Driver
            page.locator('button.hdr-tool:has-text("Direct"), button.hdr-tool:has-text("HIL"), button.hdr-tool:has-text("HTTP")').first.click()
            page.wait_for_timeout(700)
            hil_radio = page.locator('label.radio-opt:has-text("ModbusHilPLCAdapter")').first
            hil_radio.click()
            page.wait_for_timeout(400)
            set_caption(page, "4 · 今日精進功能：即時 Modbus TCP HIL", "啟動內建 VirtualPLC Modbus TCP 閘道並切換為雙向閉環控制 (Control)", pos="bottom")
            gw_btn = page.locator('button:has-text("啟動本機測試 Modbus PLC 閘道")')
            gw_btn.wait_for(state="visible", timeout=5000)
            gw_btn.click()
            page.wait_for_selector('.dialog-notice.ok', timeout=8000)
            page.wait_for_timeout(900)
            page.locator('button.dlg-btn.primary:has-text("套用設定")').click()
            page.wait_for_timeout(1600)
            print("HIL_NOTICE:", page.locator('.dialog-notice').first.inner_text())
            page.locator('.dialog .icon-close').first.click()
            page.wait_for_timeout(700)
            print("ADAPTER_BTN_TEXT:", page.locator('button.hdr-tool').last.inner_text())

            # 5. Run the 3D Plant LIVE over Modbus TCP HIL + S7-1200 Hardware LEDs
            set_caption(page, "5 · S7-1200 機架燈號 & 即時 HIL 閉環運行", "頂部顯示即時 HIL RTT 延遲 · CPU/SB/SM LED 與 DI/DQ/AI/AQ 點位即時連動")
            start_plant(page)
            page.wait_for_timeout(300)
            clear_btn = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn.count() > 0:
                clear_btn.click()
            page.wait_for_timeout(6500)

            # 6. Live Illuminated Ladder View
            page.locator('button.wb-tab:has-text("階梯圖即時監控")').click()
            set_caption(page, "6 · 階梯圖即時監控 (50 Hz 亮綠燈)", "AST 確定性轉繪階梯圖，即時呈現通電接點、線圈與 TON/CTU 狀態")
            page.wait_for_timeout(4500)

            # 7. Interactive Digital & Analog Waveform Monitor
            page.locator('button.wb-tab:has-text("數位波形圖")').click()
            set_caption(page, "7 · 互動數位與類比波形圖", "STATE 時間軸區塊、DI/DQ 方波與 AI/AQ 趨勢曲線（字幕置頂不遮擋清單）")
            page.wait_for_timeout(5000)

            # 8. Final S7-1200 Cabinet + 3D Live Shot
            page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
            set_caption(page, "8 · 3D 實景 × S7-1200 電控櫃 × Modbus HIL", "上游 PLC_ST_Auto 100% 唯讀零修改 · 全套回歸測試通過")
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
