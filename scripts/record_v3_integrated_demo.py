"""Record HD End-to-End Demo Video of Integrated PLC Studio v3.0.

Demonstrates:
  1. Spec & Design Studio (PLC_ST_AUTO CORE 5b055bd vendored): I/O polarity, setpoints/timeouts,
     sequences/interlocks, safety responsibilities, ST triple-check, E14 derived assets,
     and cryptographic Hash-Lock sign-off (including stale detection).
  2. One-click switch to 3D Virtual Commissioning:
     - Geothermal Flash-Steam Power Plant (startup -> 3000 RPM -> 4.5 MW steady generation)
     - 2x3 AS/RS Stacker Crane (real box pick-and-place into rack slots)
     - Heated Mixer Tank 1215C (CPU 1215C + SB 1231 + SM 1223 real analog telemetry)

Output: demos/PLC_Studio_v3_E2E_Demo.mp4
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
OUT_MP4 = OUT_DIR / "PLC_Studio_v3_E2E_Demo.mp4"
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
              'max-width:720px',
            ].join(';');
            document.body.appendChild(el);
          }
          el.innerHTML = `<span style="background:#0284c7;color:#fff;padding:2px 8px;border-radius:5px;font-size:11px;font-weight:800;white-space:nowrap">${tag}</span><span>${msg}</span>`;
        }""",
        [step_tag, text],
    )


def clear_caption(page) -> None:
    page.evaluate("() => { const el = document.getElementById('__demo_caption'); if (el) el.remove(); }")


def click_start_if_visible(page) -> None:
    btn = page.locator('button[aria-label="START 啟動"], button:has-text("START")').first
    if btn.count() > 0:
        try:
            btn.click(timeout=3000)
        except Exception:
            pass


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
            page.wait_for_timeout(1800)

            # ===== PART 1: Unified Header & Control Spec Studio (E13) =====
            set_caption(page, "1 · 統一入口 PLC STUDIO", "整合 PLC_ST_Auto 核心 (5b055bd 自包含) — 點擊左上角切換「規格與設計」")
            page.get_by_role("button", name="規格與設計", exact=True).click()
            page.wait_for_timeout(2800)

            set_caption(page, "2 · 控制規格完整度與極性", "I/O 點位含 NO/NC 接點、斷線值與安全層級；右側自動算出 100% 完整度與建議 S7-1200 機架")
            page.wait_for_timeout(2600)

            page.locator('button.spec-tab:has-text("設定值與逾時")').click()
            set_caption(page, "3 · 設定值來源稽核", "每個數值追蹤來源 (user / doc / tbd)，防止 AI 瞎編未指定的工控參數")
            page.wait_for_timeout(2400)

            page.locator('button.spec-tab:has-text("順序與互鎖")').click()
            set_caption(page, "4 · 啟停順序與硬互鎖", "互鎖條件可直接確定性轉成情境測試之逐週期不變式 (Invariants)")
            page.wait_for_timeout(2400)

            page.locator('button.spec-tab:has-text("安全責任")').click()
            set_caption(page, "5 · 安全責任分配", "明確區分安全繼電器 (hardwired) 與主控 PLC 功能層備援 (plc_backup)")
            page.wait_for_timeout(2200)

            page.locator('button.spec-tab:has-text("ST 程式與匯出")').click()
            set_caption(page, "6 · 三重檢查與多廠牌匯出", "通過靜態 + 安全 + 規格極性一致性檢查；可一鍵匯出 SCL / PLCopen / L5X / GX / Sysmac")
            page.wait_for_timeout(2800)

            # ===== PART 2: E14 Derived Assets =====
            page.locator('button:has-text("產生 E14 派生資產")').click()
            set_caption(page, "7 · E14 確定性派生資產", "自動由規格產生：極性點位 CSV、安全檢核卡、情境骨架與不變式 JSON、Prompt 區塊")
            page.wait_for_timeout(3200)

            # ===== PART 3: Hash-Lock Sign-Off & Stale Detection =====
            page.locator('input[placeholder="簽核人姓名"]').fill("Demo QA")
            page.locator('button.spec-btn:has-text("簽核")').click()
            set_caption(page, "8 · 雜湊鎖定簽核 (Hash Lock)", "簽核綁定規格內容 SHA 雜湊：狀態從 unsigned → valid")
            page.wait_for_timeout(2600)

            # Modify one setpoint to demonstrate stale detection
            page.locator('button.spec-tab:has-text("設定值與逾時")').click()
            page.wait_for_timeout(600)
            sp_input = page.locator('input.spec-cell-input[type="number"]').first
            sp_input.fill("350")
            set_caption(page, "9 · 變更自動警示簽核失效", "一旦修改任一設定值，原簽核立即標記 stale，提醒重新審查簽核")
            page.wait_for_timeout(2600)

            # ===== PART 4: Switch to 3D Virtual Commissioning =====
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            set_caption(page, "10 · 進入 3D 虛擬試車", "一鍵無縫切換至 Three.js 3D 實景與 S7-1200 即時電控櫃")
            page.wait_for_timeout(2200)

            # 4A: Geothermal Flash-Steam Power Plant
            page.locator('select.scene-picker').select_option("geothermal_flash_steam_plant")
            set_caption(page, "11 · 跨領域實測：閃蒸式地熱發電廠", "按下 START 啟動冷卻塔、回注泵與渦輪機組，加速至 3000 RPM 併網發電 4.5 MW")
            page.wait_for_timeout(1600)
            click_start_if_visible(page)
            page.wait_for_timeout(8500)

            # 4B: 2x3 AS/RS Stacker Crane
            page.locator('select.scene-picker').select_option("asrs_stacker_crane_2x3")
            set_caption(page, "12 · 2×3 立體倉儲堆垛機 (AS/RS)", "雙軸伺服 + 貨叉負載實體閉環，依序將料箱精準搬運存入 6 格儲位")
            page.wait_for_timeout(1600)
            click_start_if_visible(page)
            page.wait_for_timeout(8000)

            # 4C: Official PLC_ST_Auto mixer_1215c
            page.locator('select.scene-picker').select_option("heated_mixer_tank_1215c")
            set_caption(page, "13 · PLC_ST_Auto 官方範例匯入 (mixer_1215c)", "真實 CPU 1215C + SB 1231 AI1 + SM 1223 類比 0..27648 換算與即時監控")
            page.wait_for_timeout(1600)
            click_start_if_visible(page)
            page.wait_for_timeout(5500)

            clear_caption(page)
            page.wait_for_timeout(500)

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
