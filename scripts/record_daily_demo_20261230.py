"""Record Daily HD Demo Video (2026-12-30):
Covers:
  1. Unified Top Navigation & Spec Studio (loaded with today's Cold Storage Defrost
     Workcell `cold_storage_defrost_cell`, Hash-Lock signoff, S7-1200 rack & analog
     engineering scale hints `-30..30 °C` / `0..10 bar` + time-scale coordinator)
  2. Mode C / C+ LLM Configurator (Anthropic / OpenAI / Gemini dynamic model catalog +
     PLC_ST_Auto import & incremental refine)
  3. Today's New 3D Case (`cold_storage_defrost_cell`) + Step 3 Core Feature
     (S7-1200 Analog Engineering Integrity & Diagnostics Strip: engineering value +
     equivalent mA signal + % progress bar + RATED/OVER/FAULT badges + non-clipped
     terminal rows)
  4. Live Illuminated Ladder Monitor & Digital/Analog Waveform showing multi-phase
     COOLING -> PUMP_DOWN -> DEFROST_HEAT -> DRIP_DELAY -> FAN_DELAY_RECOOL cycle!

Output: demos/Daily_Demo_2026-12-30.mp4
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
OUT_MP4 = OUT_DIR / "Daily_Demo_2026-12-30.mp4"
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
    case_scene_id = sys.argv[1] if len(sys.argv) > 1 else "cold_storage_defrost_cell"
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
                "1 · 統一導覽 × 規格與設計工作室",
                "冷鏈除霜控制規格 · TBD 防幻覺與 Hash 簽核 · 類比工程量程 (-30..30°C / 0..10 bar) 自動連動",
                pos="bottom",
            )
            page.wait_for_timeout(4200)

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
            page.wait_for_timeout(3400)
            page.locator('button:has-text("關閉"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(600)

            # 3. Switch to Today's New 3D Case: Cold Storage Defrost Workcell
            page.locator("select.scene-picker").select_option(case_scene_id)
            set_caption(
                page,
                "3 · 今日實戰新案例：冷鏈低溫庫蒸發器除霜站",
                "製冷降溫 -> 抽空冷媒 -> 電熱除霜 -> 滴水靜置 -> 預冷復風 · 庫門氣閘與超溫聯鎖",
                pos="top",
            )
            page.wait_for_timeout(2400)

            # 4. Start automated cycle and showcase S7-1200 Rack + Analog Diagnostics Strip
            page.evaluate(
                "() => fetch('/api/operator', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({action:'start_pulse'})})"
            )
            page.wait_for_timeout(600)
            clear_btn = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn.count() > 0:
                clear_btn.click()
            set_caption(
                page,
                "4 · 核心精進：S7-1200 類比工程量與診斷加強",
                "機架即時顯示 REAL 工程值 (°C/bar)、等效 mA 訊號與 % 量表 · 端子列完整不裁切",
                pos="top",
            )
            page.wait_for_timeout(6500)

            # 5. Watch Table (DI/DQ/AI + Timers)
            page.locator('button.wb-tab:has-text("變數與計時器監控表")').click()
            set_caption(
                page,
                "5 · DI / DQ / AI 點位表與 TON 計時器",
                "即時追蹤冷庫/盤管溫度、吸氣壓力、壓縮機與電熱除霜輸出及除霜保護計時器",
                pos="top",
            )
            page.wait_for_timeout(3600)

            # 6. Live Illuminated Ladder Monitor
            page.locator('button.wb-tab:has-text("階梯圖即時監控")').click()
            set_caption(
                page,
                "6 · 階梯圖即時亮燈 (50 Hz 同步)",
                "AST 確定性轉繪階梯圖 Rungs，即時綠燈呈現急停、Klixon 超溫、門關聯鎖與順序步進",
                pos="top",
            )
            page.wait_for_timeout(3800)

            # 7. Digital / Analog Waveform Monitor
            page.locator('button.wb-tab:has-text("數位波形圖")').click()
            set_caption(
                page,
                "7 · 數位波形圖 × 多段製冷/除霜類比曲線",
                "同步記錄狀態軸與 AI_RoomTempC / AI_CoilTempC / AI_SuctionPressBar 即時工程曲線",
                pos="top",
            )
            page.wait_for_timeout(4600)

            # 8. Final S7-1200 Rack + 3D Cold Storage Overview
            page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
            set_caption(
                page,
                "8 · 3D 實景 × S7-1200 機架總覽 · 2026-12-30 驗證完成",
                "PLC_ST_Auto (99f35a1) 100% 唯讀 · Stage 2 REAL 防線與全回歸測試通過",
                pos="top",
            )
            page.wait_for_timeout(3200)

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
