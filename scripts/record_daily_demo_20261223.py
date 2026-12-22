"""Record Daily HD Demo Video (2026-12-23):
Covers Unified Studio Navigation, Integrated PLC_ST_Auto 06c947d (E14/E15 Spec Studio),
Mode C/C+ LLM Configurator, Today's Core Enhancement (Modbus HIL HR 2000..2003 Internal
FSM State Mirror & RTT Diagnostics), S7-1200 Hardware LEDs & I/O Watch Table,
Live Illuminated Ladder, Interactive Waveform, and Today's New Automated Car Wash
Gantry 3D Station.

Output: demos/Daily_Demo_2026-12-23.mp4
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
OUT_MP4 = OUT_DIR / "Daily_Demo_2026-12-23.mp4"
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
    case_scene_id = sys.argv[1] if len(sys.argv) > 1 else "automated_car_wash_gantry"
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    wait_for_health(f"{VF_URL}/api/health")
    # Pre-warm live provider model catalog cache so Spec Studio renders providers immediately
    try:
        with urllib.request.urlopen(f"{VF_URL}/api/ai/providers", timeout=15) as _:
            pass
    except Exception:
        pass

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
            page.wait_for_timeout(1500)

            # 1. Unified Navigation & Integrated E14+E15 Spec Studio
            page.get_by_role("button", name="規格與設計", exact=True).click()
            ex_sel = page.locator('select[aria-label="載入範例規格"]')
            ex_sel.wait_for(state="visible", timeout=5000)
            page.wait_for_function(
                """(id) => {
                  const sel = document.querySelector('select[aria-label="載入範例規格"]');
                  return Boolean(sel && Array.from(sel.options).some(o => o.value === id));
                }""",
                arg=f"custom:{case_scene_id}",
                timeout=15000,
            )
            ex_sel.select_option(f"custom:{case_scene_id}")
            page.wait_for_selector(".spec-table tbody tr", timeout=10000)
            page.wait_for_timeout(500)
            set_caption(
                page,
                "1 · 規格與 LLM 介面 (06c947d)",
                "統一導覽列 · 整合上游 E14/E15 防幻覺規格訪談、三大 LLM 供應商與 S7-1200 機架推薦",
                pos="bottom",
            )
            page.wait_for_timeout(3400)

            # 2. Switch to 3D Virtual Commissioning & Mode C / C+ Configurator
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            page.wait_for_timeout(1100)
            page.locator('button:has-text("產線配置")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("模式 C")').first.click()
            set_caption(
                page,
                "2 · 產線配置 · 模式 C / C+",
                "支援 Anthropic / OpenAI / Gemini 模型即時選取、PLC_ST_Auto 匯入與增量修訂",
                pos="top",
            )
            page.wait_for_timeout(3200)
            page.locator('button:has-text("關閉"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(700)

            # 3. Load Today's New 3D Case: Automated Car Wash Gantry
            page.locator("select.scene-picker").select_option(case_scene_id)
            set_caption(
                page,
                "3 · 今日新案例 3D 實景",
                f"載入 {case_scene_id} · 27 點 I/O 綁定、CPU 1214C + SM 1222 DQ16 + SM 1231 AI4",
            )
            page.wait_for_timeout(2400)

            # 4. TODAY'S STEP 3 FEATURE: Modbus HIL HR 2000..2003 State Mirror & RTT Diagnostics
            page.locator(
                'button.hdr-tool:has-text("Direct"), button.hdr-tool:has-text("HIL"), button.hdr-tool:has-text("HTTP")'
            ).first.click()
            page.wait_for_timeout(700)
            page.locator('label.radio-opt:has-text("ModbusHilPLCAdapter")').first.click()
            page.wait_for_timeout(400)
            set_caption(
                page,
                "4 · 今日精進：Modbus HIL 狀態鏡像與診斷",
                "啟動測試閘道並切換雙向閉環，透過 HR 2000..2003 即時同步狀態枚舉與 RTTMin/Avg/Max",
                pos="bottom",
            )
            gw_btn = page.locator('button:has-text("啟動本機測試 Modbus PLC 閘道")')
            gw_btn.wait_for(state="visible", timeout=5000)
            gw_btn.click()
            page.wait_for_selector(".dialog-notice.ok", timeout=8000)
            page.wait_for_timeout(700)
            page.locator('button.dlg-btn.primary:has-text("套用設定")').click()
            page.wait_for_timeout(1400)

            # Start plant briefly while modal is open or right after closing to capture telemetry_synced in modal,
            # then close modal and observe 3D + HUD + Cabinet LEDs live!
            page.locator(".dialog .icon-close").first.click()
            page.wait_for_timeout(600)

            # 5. Run 3D Car Wash Gantry LIVE over Modbus TCP HIL + S7-1200 Rack LEDs
            set_caption(
                page,
                "5 · 3D 實景 × S7-1200 機架 × HIL 閉環",
                "Modbus HIL 同步顯示 PASS1→PASS2→PASS3→PASS4 狀態 · CPU/SM 燈號與電控櫃即時連動",
            )
            start_plant(page)
            page.wait_for_timeout(300)
            clear_btn = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn.count() > 0:
                clear_btn.click()
            page.wait_for_timeout(5200)

            # 6. Watch Table (DI/DQ/AI/AQ points)
            page.locator('button.wb-tab:has-text("變數與計時器監控表")').click()
            set_caption(
                page,
                "6 · DI / DQ / AI / AQ 點位與計時器監控",
                "即時追蹤高壓水泵、泡沫/洗劑、頂刷/側刷、烘乾風機與類比水壓/液位通道",
            )
            page.wait_for_timeout(3200)

            # 7. Live Illuminated Ladder View
            page.locator('button.wb-tab:has-text("階梯圖即時監控")').click()
            set_caption(
                page,
                "7 · 階梯圖即時亮燈 (50 Hz 同步)",
                "AST 確定性轉繪階梯圖 Rungs，綠燈即時呈現聯鎖接點與線圈通斷",
            )
            page.wait_for_timeout(3600)

            # 8. Interactive Digital & Analog Waveform Monitor (now showing live STATE timeline under Modbus HIL!)
            page.locator('button.wb-tab:has-text("數位波形圖")').click()
            set_caption(
                page,
                "8 · 數位波形圖 × HR 2000 狀態時間軸",
                "Modbus HIL 模式下同步繪製 STATE 狀態跳動與 DI/DQ/AI 波形（字幕置頂不遮擋）",
            )
            page.wait_for_timeout(4400)

            # 9. Final S7-1200 Rack + 3D Live Shot
            page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
            set_caption(
                page,
                "9 · S7-1200 電控櫃 × 洗車工作站總覽",
                "PLC_ST_Auto (06c947d) 100% 唯讀 · 全套測試通過",
            )
            page.wait_for_timeout(3500)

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
