"""Record Daily HD Demo Video (2026-12-29):
Covers:
  1. Unified Top Navigation & Spec Studio (synced PLC_ST_Auto 99f35a1, E13-E17 + QA1 reachability)
     loaded with today's CNC Machine Tending Workcell (`cnc_machine_tending_cell`) + E16 replan / multi-POU buttons
  2. Mode C / C+ LLM Configurator (provider/model selector + PLC_ST_Auto import & refine)
  3. Live OPC UA HIL Adapter Dialog (start embedded asyncua VirtualPLC OPC UA gateway,
     connect OpcUaHilPLCAdapter in Control mode on ns=3;s="<scene>"."<tag>", verify RTT & state mirror!)
  4. Today's New 3D Case (`cnc_machine_tending_cell`) running LIVE over OPC UA HIL
     with S7-1200 Rack LEDs, Watch Table (DI/DQ/AI), Illuminated Live Ladder, and Digital/Analog/RTT Waveform!

Output: demos/Daily_Demo_2026-12-29.mp4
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
OUT_MP4 = OUT_DIR / "Daily_Demo_2026-12-29.mp4"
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
    case_scene_id = sys.argv[1] if len(sys.argv) > 1 else "cnc_machine_tending_cell"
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

            # 1. Unified Navigation & Spec Studio (synced PLC_ST_Auto 99f35a1 + E16 replan/workspace)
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
                "1 · 上游核心同步 99f35a1 × 規格工作室",
                "QA1 可達性檢查 · E16 機架重算 / 多 POU 工作區轉換 · E17 地熱範例已整合",
                pos="bottom",
            )
            page.wait_for_timeout(3800)

            # 2. Switch to 3D Commissioning & Mode C / C+ LLM Configurator
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            page.wait_for_timeout(900)
            page.locator('button:has-text("產線配置")').click()
            page.wait_for_timeout(700)
            page.locator('button:has-text("模式 C")').first.click()
            set_caption(
                page,
                "2 · 產線配置 · 模式 C / C+ (LLM 介面)",
                "Anthropic / OpenAI / Gemini 動態模型清單、PLC_ST_Auto 匯入與增量修訂",
                pos="bottom",
            )
            page.wait_for_timeout(3200)
            page.locator('button:has-text("關閉"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(600)

            # 3. Switch to Today's New 3D Case: CNC Machine Tending Cell
            page.locator("select.scene-picker").select_option(case_scene_id)
            set_caption(
                page,
                "3 · 今日新案例：CNC 自動上下料工作站",
                "安全門互鎖 · 三爪卡盤夾緊確認 · 氣動夾爪手臂 · 主軸電流與氣壓監控",
                pos="top",
            )
            page.wait_for_timeout(2400)

            # 4. Open Adapter Modal & Activate Live OPC UA HIL (P1 #5 Completed!)
            page.locator('button.hdr-tool:has-text("Direct"), button.hdr-tool:has-text("HIL"), button.hdr-tool:has-text("OPC UA")').first.click()
            page.wait_for_timeout(600)
            page.locator('label.radio-opt:has-text("OpcUaHilPLCAdapter")').click()
            page.wait_for_timeout(500)
            page.locator('button:has-text("啟動本機測試 OPC UA PLC 閘道")').click()
            page.wait_for_timeout(2200)
            set_caption(
                page,
                "4 · 核心精進：OPC UA Live HIL 雙向閉環",
                "asyncua 內建閘道 · ns=3;s=\"<scene>\".\"<tag>\" · RTT 與狀態鏡像即時遙測",
                pos="bottom",
            )
            page.locator('button.dlg-btn.primary:has-text("套用設定")').click()
            page.wait_for_timeout(2200)
            page.locator('button.dlg-btn:has-text("取消"), button[aria-label="關閉"]').first.click()
            page.wait_for_timeout(500)

            # 5. Start 3D CNC Tending Cell running LIVE over OPC UA HIL!
            set_caption(
                page,
                "5 · 3D 實景 × OPC UA HIL 閉環試車中",
                "頂欄切換至 OPC UA 狀態 · S7-1200 機架燈號同步驅動 CNC 加工中心上下料循環",
                pos="top",
            )
            page.evaluate(
                "() => fetch('/api/operator', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({action:'start_pulse'})})"
            )
            page.wait_for_timeout(600)
            clear_btn = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn.count() > 0:
                clear_btn.click()
            page.wait_for_timeout(6200)

            # 6. Watch Table (DI/DQ/AI + Timers)
            page.locator('button.wb-tab:has-text("變數與計時器監控表")').click()
            set_caption(
                page,
                "6 · DI / DQ / AI 點位表與 TON 計時器",
                "即時顯示安全門/卡盤/夾爪/急停/光柵極性點位與主軸電流/氣壓類比量測",
                pos="top",
            )
            page.wait_for_timeout(3600)

            # 7. Live Illuminated Ladder Monitor
            page.locator('button.wb-tab:has-text("階梯圖即時監控")').click()
            set_caption(
                page,
                "7 · 階梯圖即時亮燈 (50 Hz 同步)",
                "AST 確定性轉繪階梯圖 Rungs，綠燈呈現安全聯鎖與上下料順序通斷",
                pos="top",
            )
            page.wait_for_timeout(3600)

            # 8. Digital / Analog / HIL_RTT_ms Waveform Monitor
            page.locator('button.wb-tab:has-text("數位波形圖")').click()
            set_caption(
                page,
                "8 · 數位波形圖 × 類比趨勢 × HIL_RTT_ms",
                "同步記錄狀態軸、類比工程單位與 OPC UA Live HIL 往返延遲曲線",
                pos="top",
            )
            page.wait_for_timeout(4200)

            # 9. Final S7-1200 Rack + 3D CNC Overview
            page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
            set_caption(
                page,
                "9 · S7-1200 機架總覽 · 2026-12-29 驗證完成",
                "PLC_ST_Auto (99f35a1) 100% 唯讀 · 全回歸測試與 OPC UA HIL 通過",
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
