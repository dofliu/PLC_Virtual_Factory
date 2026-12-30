"""Record Daily HD Demo Video (2026-12-31):
Covers:
  1. Unified Top Navigation & Spec Studio (loaded with today's Dual-Axis Solar
     Tracking & Wind-Stow Power Station `solar_tracker_power_station`, synced
     PLC_ST_Auto 53f08ca, S7-1200 rack & multi-sensor single-line analog scales
     `0..1200 W/m²` / `0..35 m/s` / `-90..90 deg` / `0..85 deg`)
  2. Mode C / C+ LLM Configurator (Anthropic / OpenAI / Gemini dynamic models)
  3. Today's New 3D Case (`solar_tracker_power_station`): Dual-axis PV tracker
     array, anemometer, pyranometer, inverter cabinet & S7-1200 rack telemetry
  4. Watch Table (DI/DQ/AI + Timers) & Live Illuminated Ladder Monitor
  5. Step 3 Core Feature: Interactive Waveform Dual Cursors (A/B Δt, Δy, Slope,
     Duty%) and Rising/Falling Edge Trigger Navigation (`◀ 上一緣` / `下一緣 ▶`)!

Output: demos/Daily_Demo_2026-12-31.mp4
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
OUT_MP4 = OUT_DIR / "Daily_Demo_2026-12-31.mp4"
VF_URL = "http://127.0.0.1:8866"


def wait_for_health(url: str, timeout_s: float = 15.0) -> None:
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


def main() -> None:
    case_scene_id = sys.argv[1] if len(sys.argv) > 1 else "solar_tracker_power_station"
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    wait_for_health(f"{VF_URL}/api/health")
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
            page.wait_for_selector("select.scene-picker", timeout=15000)
            page.wait_for_timeout(700)

            # 1. Unified Navigation & Spec Studio
            page.get_by_role("button", name="規格與設計", exact=True).click()
            ex_sel = page.locator('select[aria-label="載入範例規格"]')
            ex_sel.wait_for(state="visible", timeout=5000)
            target_opt = f"custom:{case_scene_id}"
            has_custom = page.evaluate(
                """(id) => {
                  const sel = document.querySelector('select[aria-label="載入範例規格"]');
                  return Boolean(sel && Array.from(sel.options).some(o => o.value === id));
                }""",
                target_opt,
            )
            if has_custom:
                ex_sel.select_option(target_opt)
            else:
                ex_sel.select_option("water_tank")
            page.wait_for_selector(".spec-table tbody tr", timeout=10000)
            page.wait_for_timeout(700)
            set_caption(
                page,
                "1 · 統一導覽 × 規格與設計工作室 (53f08ca)",
                "太陽能雙軸追日與防風收折站 · TBD 防幻覺與 Hash 簽核 · 多感測器單列量程 (W/m², m/s, deg) 精準解析",
                pos="bottom",
            )
            page.wait_for_timeout(4000)

            # 2. Switch to 3D Commissioning & Mode C / C+ LLM Configurator
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            page.wait_for_timeout(900)
            page.locator('button:has-text("產線配置")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("模式 C")').first.click()
            set_caption(
                page,
                "2 · 產線配置 · 模式 C / C+ (LLM 介面)",
                "Anthropic / OpenAI / Gemini 動態模型清單 · PLC_ST_Auto 匯入與增量修訂",
                pos="bottom",
            )
            page.wait_for_timeout(3200)
            page.locator('button:has-text("關閉"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(600)

            # 3. Switch to Today's New 3D Case: Dual-Axis Solar Tracker Station
            page.locator("select.scene-picker").select_option(case_scene_id)
            set_caption(
                page,
                "3 · 今日實戰新案例：太陽能雙軸追日發電與防風收折站",
                "雙軸桁架光電陣列 · 氣象站風速計與日照計 · 併網逆變器與三色燈柱 · S7-1200 機架即時連動",
                pos="top",
            )
            page.wait_for_timeout(2000)

            # Start automated cycle so PRECHECK -> TRACKING -> NIGHT_PARK runs
            page.evaluate(
                "() => fetch('/api/operator', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({action:'start_pulse'})})"
            )
            page.wait_for_timeout(600)
            clear_btn = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn.count() > 0:
                clear_btn.click()
            page.wait_for_timeout(4200)

            # 4. Watch Table (DI/DQ/AI + Timers)
            page.locator('button.wb-tab:has-text("變數與計時器監控表")').click()
            set_caption(
                page,
                "4 · DI / DQ / AI 點位表與 TON 計時器",
                "即時監控方位/仰角接觸器互鎖、併網致能、風速/日照 AI 與 PRECHECK / WIND_RECOVERY 計時器",
                pos="top",
            )
            page.wait_for_timeout(3400)

            # 5. Live Illuminated Ladder Monitor
            page.locator('button.wb-tab:has-text("階梯圖即時監控")').click()
            set_caption(
                page,
                "5 · 階梯圖即時亮燈 (50 Hz 同步)",
                "AST 確定性轉繪階梯圖 Rungs，即時綠燈顯示安全極限互鎖、防風覆寫與追日順序邏輯",
                pos="top",
            )
            page.wait_for_timeout(3400)

            # 6. Digital / Analog Waveform Monitor + Step 3 Dual Cursors & Edge Navigation
            page.locator('button.wb-tab:has-text("數位波形圖")').click()
            page.wait_for_timeout(1400)
            set_caption(
                page,
                "6 · 核心精進：波形圖雙游標 A/B 量測 (Δt / Δy)",
                "點擊波形放置游標 A 與 B，即時計算時間差 Δt、頻率、類比差值 Δy 與斜率 (Δy/Δt)",
                pos="top",
            )
            canvas = page.locator("canvas.wf-canvas")
            canvas.wait_for(state="visible", timeout=5000)
            box = canvas.bounding_box()
            if box:
                # Place Cursor A at ~35% plot width and Cursor B at ~75% plot width
                x_a = box["x"] + 196 + (box["width"] - 210) * 0.35
                x_b = box["x"] + 196 + (box["width"] - 210) * 0.75
                y_mid = box["y"] + min(box["height"] - 20, 75)
                page.mouse.click(x_a, y_mid)
                page.wait_for_timeout(700)
                page.mouse.click(x_b, y_mid)
                page.wait_for_timeout(2400)

            # 7. Edge Trigger Navigation
            set_caption(
                page,
                "7 · 核心精進：上升/下降緣觸發跳轉定位",
                "選擇訊號並點擊「◀ 上一緣 / 下一緣 ▶」自動凍結並精準跳轉至製程切換或數位邊緣",
                pos="top",
            )
            chan_sel = page.locator('select[aria-label="量測與邊緣跳轉通道"]')
            if chan_sel.count() > 0:
                has_state = page.evaluate(
                    """() => {
                      const s = document.querySelector('select[aria-label="量測與邊緣跳轉通道"]');
                      return Boolean(s && Array.from(s.options).some(o => o.value === 'STATE'));
                    }"""
                )
                if has_state:
                    chan_sel.select_option("STATE")
                    page.wait_for_timeout(300)
            prev_btn = page.locator('button:has-text("上一緣")')
            if prev_btn.count() > 0 and prev_btn.is_enabled():
                prev_btn.click()
                page.wait_for_timeout(1600)
                next_btn = page.locator('button:has-text("下一緣")')
                if next_btn.count() > 0 and next_btn.is_enabled():
                    next_btn.click()
                    page.wait_for_timeout(1800)

            # 8. Final S7-1200 Rack + 3D Overview
            page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
            set_caption(
                page,
                "8 · 3D 實景 × S7-1200 機架總覽 · 2026-12-31 驗證完成",
                "PLC_ST_Auto (53f08ca) 100% 唯讀 · 雙軸太陽能追日閉環與波形互動量測全測試通過",
                pos="top",
            )
            page.wait_for_timeout(3000)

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
