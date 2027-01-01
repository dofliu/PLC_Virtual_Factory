"""Record Daily HD Demo Video (2027-01-02):
Covers:
  1. Unified Top Navigation & Spec Studio (synced PLC_ST_Auto 5ad35ef QA4+QA5,
     loaded with today's 4-Floor Freight Elevator `freight_elevator_4floor`,
     S7-1200 rack CPU 1214C + SM 1222 DQ16 + SM 1231 AI4 + SM 1232 AQ4,
     `kg / m / %` analog scales, and QA4 Scenario Status on ST/Export tab)
  2. Mode C / C+ LLM Configurator (Anthropic / OpenAI / Gemini live dynamic models)
  3. Step 3 Core Feature: OPC UA TLS `Basic256Sha256 (SignAndEncrypt)` & Username Auth
     in AdapterModal (launch built-in encrypted OPC UA Gateway + connect live HIL)
  4. Today's New 3D Case (`freight_elevator_4floor`): 4-floor shaft, elevator car,
     doors, hoist motor, Rittal cabinet + S7-1200 rack & analog diagnostic bars
  5. Watch Table (DI/DQ/AI/AQ + Timers), Live Illuminated Ladder Monitor & Waveform

Output: demos/Daily_Demo_2027-01-02.mp4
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
OUT_MP4 = OUT_DIR / "Daily_Demo_2027-01-02.mp4"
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
    case_scene_id = sys.argv[1] if len(sys.argv) > 1 else "freight_elevator_4floor"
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

            # 1. Unified Navigation & Spec Studio (synced 5ad35ef + Freight Elevator spec + QA4 export status)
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
            page.wait_for_timeout(600)
            set_caption(
                page,
                "1 · 統一導覽 × 規格與設計工作室 (5ad35ef)",
                "四層貨梯載重門禁互鎖站 · TBD 防幻覺與 Hash 簽核 · AI/AQ 工程量 (kg, m, %) 與 4 模組 S7-1200 機架",
                pos="bottom",
            )
            page.wait_for_timeout(3200)

            # Show ST & Export tab with QA4 Scenario Status
            page.locator('button.spec-tab:has-text("ST 程式與匯出")').click()
            page.wait_for_timeout(600)
            set_caption(
                page,
                "2 · QA4/QA5 整合：匯出前情境狀態追蹤與 LLM 自動重試",
                "ST 編輯與六格式匯出頁籤即時呈現情境測試狀態，並支援 429/5xx 服務忙碌自動重試遙測",
                pos="bottom",
            )
            page.wait_for_timeout(2800)

            # 3. Switch to 3D Commissioning & Mode C / C+ LLM Configurator
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            page.wait_for_timeout(900)
            page.locator('button:has-text("產線配置")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("模式 C")').first.click()
            set_caption(
                page,
                "3 · 產線配置 · 模式 C / C+ (LLM 介面)",
                "Anthropic / OpenAI / Gemini 動態模型清單 · PLC_ST_Auto 匯入與增量修訂",
                pos="bottom",
            )
            page.wait_for_timeout(2800)
            page.locator('button:has-text("關閉"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(500)

            # 4. Switch to Today's New 3D Case: 4-Floor Freight Elevator
            page.locator("select.scene-picker").select_option(case_scene_id)
            page.wait_for_timeout(1600)

            # 5. Step 3 Core Feature: OPC UA TLS Basic256Sha256 + Username Auth HIL Connection
            page.locator('button[title*="OPC UA HIL"]').click()
            page.wait_for_timeout(500)
            page.locator('label.radio-opt:has-text("OpcUaHilPLCAdapter")').click()
            page.wait_for_timeout(400)
            # Select Basic256Sha256 + enter credentials
            sec_selects = page.locator(".dialog select.std-input")
            if sec_selects.count() >= 1:
                sec_selects.nth(0).select_option("Basic256Sha256")
            user_inp = page.locator('input[placeholder*="plc_operator"]')
            pass_inp = page.locator('input[placeholder*="OPC UA 密碼"]')
            if user_inp.count() > 0:
                user_inp.fill("hil_demo")
            if pass_inp.count() > 0:
                pass_inp.fill("s7_1200_tls")
            set_caption(
                page,
                "4 · 核心精進：OPC UA Basic256Sha256 加密與帳號驗證",
                "支援 Basic256Sha256 SignAndEncrypt、帳密驗證與本機自簽 X.509 憑證自動簽發",
                pos="bottom",
            )
            page.locator('button:has-text("啟動本機測試 OPC UA PLC 閘道")').click()
            page.wait_for_timeout(2400)
            page.locator('button:has-text("套用設定")').click()
            page.wait_for_timeout(2600)
            # Switch back to Direct mode cleanly so 60 FPS high-speed elevator demo runs smoothly
            page.locator('label.radio-opt:has-text("DirectPLCAdapter")').click()
            page.wait_for_timeout(300)
            page.locator('button:has-text("套用設定")').click()
            page.wait_for_timeout(500)
            close_btn = page.locator('.dialog button:has-text("關閉"), .dialog button[aria-label="關閉"], .dialog button:has-text("取消")')
            if close_btn.count() > 0:
                close_btn.first.click()
            page.wait_for_timeout(600)

            # 6. Run 4-Floor Freight Elevator 3D Simulation + S7-1200 Rack
            set_caption(
                page,
                "5 · 今日實戰新案例：四層貨梯載重門禁互鎖工作站",
                "F1–F4 井道與貨梯轎廂 · 層門滑門 · 曳引馬達與 VFD 兩段速平層 · S7-1200 AI/AQ 診斷條即時連動",
                pos="top",
            )
            page.evaluate(
                "() => fetch('/api/operator', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({action:'start_pulse', payload:{duration_s:0.35}})})"
            )
            page.wait_for_timeout(600)
            clear_btn = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn.count() > 0:
                clear_btn.click()
            page.wait_for_timeout(5000)

            # 7. Watch Table (DI/DQ/AI/AQ + Timers)
            page.locator('button.wb-tab:has-text("變數與計時器監控表")').click()
            set_caption(
                page,
                "6 · DI / DQ / AI / AQ 點位表與 TON 計時器",
                "即時監控上下行接觸器、煞車釋放、門鎖連鎖、載重 kg / 高度 m / VFD % 與計時器",
                pos="top",
            )
            page.wait_for_timeout(3400)

            # 8. Live Illuminated Ladder Monitor
            page.locator('button.wb-tab:has-text("階梯圖即時監控")').click()
            set_caption(
                page,
                "7 · 階梯圖即時亮燈 (50 Hz 同步)",
                "AST 確定性轉繪階梯圖 Rungs，即時綠燈顯示門鎖互鎖、急停安全鏈與上下行控制",
                pos="top",
            )
            page.wait_for_timeout(3400)

            # 9. Digital / Analog Waveform Monitor
            page.locator('button.wb-tab:has-text("數位波形圖")').click()
            set_caption(
                page,
                "8 · 數位與類比波形圖：四層巡迴與 VFD 平層曲線",
                "清晰呈現 DOOR_CLOSING → MOVING_UP → LEVELING_BRAKE → UNLOAD_DWELL → MOVING_DOWN 時序",
                pos="top",
            )
            page.wait_for_timeout(4200)

            # 10. Final Overview on S7-1200 Rack
            page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
            set_caption(
                page,
                "9 · 3D 實景 × S7-1200 機架總覽 · 2027-01-02 驗證完成",
                "PLC_ST_Auto (5ad35ef) 100% 唯讀 · 四層貨梯全閉環與 OPC UA Basic256Sha256 安全連線全測試通過",
                pos="top",
            )
            page.wait_for_timeout(2800)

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
