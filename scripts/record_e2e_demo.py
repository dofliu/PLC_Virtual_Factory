"""Record a full end-to-end HD demo video from PLC_ST_Auto -> PLC Virtual Factory.

Strictly read-only with respect to PLC_ST_Auto.
Outputs: demos/PLC_ST_Auto_to_Virtual_Factory_Demo.mp4
"""

from __future__ import annotations

import importlib
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
PLC_ST_AUTO_DIR = (ROOT.parent / "PLC_ST_Auto").resolve()
ST_FILE = ROOT / "examples" / "conveyor_sorting" / "conveyor_sorting.st"
OUT_DIR = ROOT / "demos"
OUT_MP4 = OUT_DIR / "PLC_ST_Auto_to_Virtual_Factory_Demo.mp4"

VF_URL = "http://127.0.0.1:8866"
PLC_WEB_PORT = 8765
PLC_WEB_URL = f"http://127.0.0.1:{PLC_WEB_PORT}"

REQ_TEXT = (
    "輸送帶分揀線：按下啟動(I_StartPB)後主輸送帶運轉(Q_BeltMotor)；"
    "電感金屬感測(I_MetalSens)偵測金屬件後，於分揀光電(I_SortPE)處暫停皮帶並由氣缸(Q_PusherExtend)推入 Bin A，"
    "確認前/後極限開關(I_PusherExtLS/RetLS)；塑膠件直接通過至 Bin B。"
    "急停/過載/堵料3s/氣缸卡死2s觸發警報保持與紅燈閃爍，排除後按復歸清除。"
)


def start_readonly_plc_web_server():
    if str(PLC_ST_AUTO_DIR) not in sys.path:
        sys.path.insert(0, str(PLC_ST_AUTO_DIR))
    plc_web = importlib.import_module("plc_st.web")
    srv = plc_web.make_server(host="127.0.0.1", port=PLC_WEB_PORT)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv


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
              'max-width:620px',
            ].join(';');
            document.body.appendChild(el);
          }
          el.innerHTML = `<span style="background:#0284c7;color:#fff;padding:2px 8px;border-radius:5px;font-size:11px;font-weight:800;white-space:nowrap">${tag}</span><span>${msg}</span>`;
        }""",
        [step_tag, text],
    )


def clear_caption(page) -> None:
    page.evaluate("() => document.getElementById('__demo_caption')?.remove()")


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


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    wait_for_health(f"{VF_URL}/api/health")
    st_code = ST_FILE.read_text(encoding="utf-8")

    plc_server = start_readonly_plc_web_server()
    wait_for_health(f"{PLC_WEB_URL}/api/version")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_path = Path(tmpdir)
        try:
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

                # ===== SCENE 1: PLC_ST_Auto (Step 1: Requirement + ST + Static Check) =====
                page.goto(PLC_WEB_URL, wait_until="networkidle")
                page.wait_for_timeout(1200)
                set_caption(page, "STEP 1 · PLC_ST_Auto", "輸入產線控制需求、撰寫/產生 IEC 61131-3 ST 程式")
                if page.locator("#req").count() > 0:
                    page.locator("#req").fill(REQ_TEXT)
                page.wait_for_timeout(900)
                page.locator("#code").fill(st_code)
                page.locator("#code").dispatch_event("input")
                page.wait_for_timeout(1000)

                set_caption(page, "STEP 1 · PLC_ST_Auto", "執行 PLC_ST_Auto 靜態語法與規範檢查（0 錯誤）")
                page.locator('button:has-text("靜態檢查")').first.click()
                page.wait_for_timeout(2400)

                # ===== SCENE 2: PLC Virtual Factory (Load ST + Verify Wiring) =====
                page.goto(VF_URL, wait_until="networkidle")
                page.wait_for_timeout(1200)
                # Ensure clean cold reset and running simulation clock
                page.request.post(f"{VF_URL}/api/sim/reset", data={"warm": False})
                page.request.post(f"{VF_URL}/api/sim/start")
                page.request.post(f"{VF_URL}/api/sim/speed", data={"speed_scale": 1.0})
                page.wait_for_timeout(1000)

                set_caption(page, "STEP 2 · 載入 ST 程式", "於虛擬工廠開啟 ST 編輯器 → 唯讀呼叫 PLC_ST_Auto 檢查並熱載入")
                page.locator('button:has-text("ST 程式")').first.click()
                page.wait_for_timeout(900)
                page.locator('button:has-text("靜態檢查")').first.click()
                page.wait_for_timeout(1200)
                page.locator('button:has-text("熱載入至 VirtualPLC")').first.click()
                page.wait_for_timeout(1300)
                page.locator('.icon-close').first.click()
                page.wait_for_timeout(600)

                set_caption(page, "STEP 2 · 檢視接線表", "確認 17 點 Plant 訊號 ↔ PLC Tag 與 NO/NC 接點全數綁定 OK")
                page.locator('button:has-text("接線表")').first.click()
                page.wait_for_timeout(2400)
                page.locator('.icon-close').first.click()
                page.wait_for_timeout(600)

                # ===== SCENE 3: Press START & Live 3D Sorting =====
                set_caption(page, "STEP 3 · 啟動分揀產線", "按下 OP-01 綠色實體 START：VirtualPLC 驅動 3D 產線與 S7-1200 即時燈號")
                page.locator('button.t-rate:has-text("2x")').click()
                page.wait_for_timeout(400)
                # Ensure sim clock running & trigger START via API + UI highlight
                page.request.post(f"{VF_URL}/api/sim/start")
                page.locator('button[aria-label="START 啟動"]').focus()
                page.keyboard.press("Space")
                page.wait_for_timeout(9500)  # Let multiple metal & plastic items visibly sort!

                # ===== SCENE 4: Bidirectional Device/PLC Selection + Control Cabinet Close-Up =====
                set_caption(page, "STEP 4 · 雙向點選聯動", "點選下方 %QX0.1 Q_PusherExtend：上方 3D 自動定位氣缸並顯示即時監控列")
                page.locator('.term-row:has-text("Q_PusherExtend")').first.click()
                page.wait_for_timeout(2600)

                set_caption(page, "STEP 4 · 3D 控制櫃特寫", "一鍵拉近查看透明門 Rittal 電控櫃內的 S7-1200 即時 LED、安全繼電器與端子排")
                page.locator('button.cam-btn:has-text("電控櫃特寫")').click()
                page.wait_for_timeout(3400)

                page.locator('button.cam-btn:has-text("等角總覽")').click()
                page.wait_for_timeout(1100)

                set_caption(page, "STEP 4 · 變數與計時器監控", "同步追蹤 ST 狀態機 Enum、生產計數與 TON 計時器 ET/PT 進度")
                page.locator('button.wb-tab:has-text("變數與計時器監控表")').click()
                page.wait_for_timeout(3200)

                set_caption(page, "STEP 4 · ST 線上即時監控", "類似 TIA Portal Online Mode：行內即時標註變數數值與作用中 CASE 分支")
                page.locator('button.wb-tab:has-text("ST 即時線上監控")').click()
                page.wait_for_timeout(3000)

                # ===== SCENE 5: Fault Injection (Item Jam -> Alarm #3 -> Recovery) + 2D View =====
                page.locator('button.wb-tab:has-text("PLC 控制櫃")').click()
                page.wait_for_timeout(500)
                set_caption(page, "STEP 5 · 故障注入驗證", "注入「輸送帶卡料（堵料）」：觀察 3s 逾時後觸發 ALM-03 警報與紅燈閃爍")
                page.locator('.fault-switch-row:has-text("輸送帶卡料")').click()
                page.wait_for_timeout(3400)

                set_caption(page, "STEP 5 · 排除故障與復歸", "點擊「全部排除」並按 OP-01 藍色 RESET 按鈕，安全復歸回 IDLE")
                page.locator('button:has-text("全部排除")').click()
                page.wait_for_timeout(800)
                page.locator('button[aria-label="RESET 復歸"]').focus()
                page.keyboard.press("Space")
                page.wait_for_timeout(2000)

                set_caption(page, "STEP 5 · 2D / 3D 無縫切換", "同一份公制 JSON 座標驅動 2D 工程圖與 3D WebGL 實景")
                page.locator('button.seg-btn:has-text("2D 工程圖")').click()
                page.wait_for_timeout(2600)
                page.locator('button.seg-btn:has-text("3D 實景")').click()
                page.wait_for_timeout(1800)

                clear_caption(page)
                video_path = page.video.path()
                context.close()
                browser.close()

            # Transcode webm -> crisp H.264 mp4
            cmd = [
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
            ]
            subprocess.run(cmd, check=True)
            size_mb = OUT_MP4.stat().st_size / (1024 * 1024)
            print(f"SUCCESS: Saved demo video to {OUT_MP4} ({size_mb:.2f} MB)")
        finally:
            plc_server.shutdown()
            plc_server.server_close()


if __name__ == "__main__":
    main()
