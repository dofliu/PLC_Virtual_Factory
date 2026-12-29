"""Record HD Demo Video showcasing a brand-new case with BOTH Ladder Diagram (LD) and ST:
Case: `auto_bottle_filling_capping_line` (CELL-AI · 全自動飲品灌裝旋蓋輸送線)
Generated via Gemini (`gemini-4-carbon`) with 0 repairs across Stage 1/2/3.
Co-existence: `program.ld.json` (7-rung BottleFillCapLD) + `program.st` (8-state machine).

Acts:
  1. Spec Studio -> ST Code tab (full AI-generated 8-state ST program)
  2. Spec Studio -> LD -> ST Builder (load saved `program.ld.json`, compile to ST preview)
  3. Spec Studio -> ST -> LD reverse extract (19 editable rungs + honest skip box, then reload .ld.json)
  4. 3D Virtual Commissioning -> Dual-Pane Live Sync (Live Ladder x Live ST Monitor) while bottles run!
  5. Dual-Pane Live Sync (Live Ladder x S7-1200 Rack LEDs & DI/DQ/AI Wiring) + cross-pane tag click
  6. Dual-Pane Live Sync (Live Ladder x Digital/Analog Waveform)
  7. Full 3D Bottle Filling & Capping Hero View

Output: demos/Bottle_Filling_LD_ST_Demo.mp4 (archived to Google Drive; gitignored locally)
"""

from __future__ import annotations

import json
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "demos"
OUT_MP4 = OUT_DIR / "Bottle_Filling_LD_ST_Demo.mp4"
VF_URL = "http://127.0.0.1:8866"
SCENE_ID = "auto_bottle_filling_capping_line"
ST_PATH = ROOT / "custom_scenes" / SCENE_ID / "program.st"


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


def ensure_scene_active() -> None:
    req = urllib.request.Request(
        f"{VF_URL}/api/scene/switch",
        data=json.dumps({"scene_id": SCENE_ID}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as r:
        assert r.status == 200
    # Reset cleanly so the bottle cycle starts from IDLE with fresh stock
    req_r = urllib.request.Request(
        f"{VF_URL}/api/sim/reset",
        data=json.dumps({"warm": False}).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req_r, timeout=10):
            pass
    except Exception:
        pass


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
              'padding:7px 15px',
              'border-radius:9px',
              'background:rgba(15,23,42,0.93)',
              'color:#f8fafc',
              'border:1.5px solid #38bdf8',
              'box-shadow:0 8px 24px rgba(0,0,0,0.36)',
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
            el.style.top = '54px';
          }
          el.innerHTML = `<span style="background:#0284c7;color:#fff;padding:2px 8px;border-radius:5px;font-size:11px;font-weight:800">${tag}</span><span>${msg}</span>`;
        }""",
        [step_tag, text, pos],
    )


def clear_caption(page) -> None:
    page.evaluate("() => { const el = document.getElementById('__demo_caption'); if (el) el.remove(); }")


def start_plant(page) -> None:
    # 1. Start the simulation loop via TopToolbar play button (or API fallback)
    play_btn = page.locator("header button, .top-toolbar button").filter(has_text="執行").first
    if play_btn.count() > 0:
        play_btn.click()
        page.wait_for_timeout(300)
    # Double-check simulator is running via API
    try:
        st = json.loads(urllib.request.urlopen(f"{VF_URL}/api/state", timeout=3).read().decode("utf-8"))
        if not st.get("sim", {}).get("running"):
            req = urllib.request.Request(f"{VF_URL}/api/sim/start", data=b"{}", headers={"Content-Type": "application/json"}, method="POST")
            urllib.request.urlopen(req, timeout=3).read()
    except Exception:
        pass
    page.wait_for_timeout(300)
    # 2. Press physical START pushbutton on OP-01 panel
    btn = page.locator("button.pb-start").first
    if btn.count() > 0:
        btn.click()
        page.wait_for_timeout(400)


def log_plc_snapshot(label: str) -> None:
    try:
        st = json.loads(urllib.request.urlopen(f"{VF_URL}/api/state", timeout=3).read().decode("utf-8"))
        sim = st.get("sim", {})
        vars_ = st.get("plc", {}).get("variables", {})
        print(
            f"[{label}] running={sim.get('running')} t={sim.get('sim_time_s')}s cyc={sim.get('cycles')} "
            f"speed={sim.get('speed_scale')} state={vars_.get('state')} bottles={vars_.get('C_CycleCount')} "
            f"lvl={vars_.get('AI_TankLevelPct')} flow={vars_.get('AI_FillFlowLpm')}",
            flush=True,
        )
    except Exception as e:
        print(f"[{label}] state read err: {e}", flush=True)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    snap_dir = Path(
        r"C:\Users\user\.gemini\antigravity\brain\c5652669-92fd-46a6-b93c-1d4dbc35338c\scratch"
    )
    snap_dir.mkdir(parents=True, exist_ok=True)

    wait_for_health(f"{VF_URL}/api/health")
    ensure_scene_active()
    st_code = ST_PATH.read_text(encoding="utf-8")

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
            console_errors: list[str] = []
            page.on(
                "pageerror",
                lambda err: console_errors.append(f"PAGEERROR: {err}"),
            )

            page.goto(VF_URL, wait_until="networkidle")
            page.wait_for_selector("select.scene-picker", timeout=15000)
            page.locator("select.scene-picker").select_option(SCENE_ID)
            page.wait_for_timeout(1200)

            # ---- Act 1: Spec Studio -> ST Code Tab ----
            page.get_by_role("button", name="規格與設計", exact=True).click()
            # Wait for async default water_tank load to finish before replacing ST textarea
            try:
                page.wait_for_selector(".spec-banner.ok", timeout=6000)
            except Exception:
                pass
            page.wait_for_timeout(800)
            page.locator('button.spec-tab:has-text("ST 程式與匯出")').click()
            ta = page.locator("textarea.spec-code-editor").first
            ta.wait_for(state="visible", timeout=6000)
            ta.fill(st_code)
            page.wait_for_timeout(300)
            # Confirm our bottle line ST code actually stayed in the editor
            cur_val = ta.input_value()
            assert "E_CellState" in cur_val and "Q_FillValve" in cur_val, "ST editor did not retain bottle line ST!"
            set_caption(
                page,
                "1 · 新案例 ST 狀態機程式",
                "全自動飲品灌裝旋蓋輸送線（Gemini 一次零修復生成 · 8 狀態機 · 26 點 I/O）",
                pos="bottom",
            )
            page.wait_for_timeout(2800)
            page.evaluate(
                "() => { const t = document.querySelector('textarea.spec-code-editor'); if (t) t.scrollTop = t.scrollHeight * 0.56; }"
            )
            page.wait_for_timeout(2600)
            page.screenshot(path=str(snap_dir / "bottle_act1_st.png"))

            # ---- Act 2: LD -> ST Builder (Load saved .ld.json & Compile) ----
            page.locator('button.spec-tab:has-text("LD → ST 階梯圖")').click()
            page.wait_for_selector(".ld-proj-bar select.spec-select", timeout=10000)
            page.locator(".ld-proj-bar select.spec-select").select_option(SCENE_ID)
            page.wait_for_timeout(300)
            page.locator('button:has-text("載入專案 LD")').click()
            page.wait_for_selector(".spec-banner.ok", timeout=10000)
            page.wait_for_timeout(400)
            set_caption(
                page,
                "2 · 載入專案階梯圖 (program.ld.json)",
                "與 program.st 並存：OR 自保持啟動迴路 + TON 1.8s 灌裝 / 1.2s 旋蓋 + CTU 良品計數",
                pos="bottom",
            )
            page.wait_for_timeout(3200)
            page.locator('button:has-text("編譯為 ST 並驗證")').click()
            page.wait_for_timeout(1200)
            # Scroll the compiled ST preview card right into view
            page.evaluate(
                """() => {
                  const pres = Array.from(document.querySelectorAll('pre, .spec-code-editor, .spec-card'));
                  const hit = pres.reverse().find(el => (el.textContent || '').includes('PROGRAM BottleFillCapLD'));
                  if (hit) hit.scrollIntoView({ behavior: 'instant', block: 'center' });
                }"""
            )
            set_caption(
                page,
                "3 · LD 確定性編譯為 IEC 61131-3 ST",
                "0 錯誤通過 PLC_ST_Auto 靜態檢查 · 視覺化階梯與 ST 程式碼零失真雙向對應",
                pos="bottom",
            )
            page.wait_for_timeout(3800)
            page.screenshot(path=str(snap_dir / "bottle_act2_ld_compile.png"))

            # ---- Act 3: Reverse Import ST -> LD (Honest Skip Reporting) ----
            page.evaluate(
                "() => { document.querySelectorAll('.spec-sections, .spec-main, main').forEach(el => { el.scrollTop = 0; }); window.scrollTo(0, 0); }"
            )
            page.wait_for_timeout(300)
            page.locator('button:has-text("從 ST 匯入")').click()
            page.wait_for_selector(".ld-skip-box", timeout=10000)
            page.wait_for_timeout(400)
            skip_txt = page.locator(".ld-skip-box").text_content() or ""
            banner_txt = page.locator(".spec-banner.ok").last.text_content() or ""
            print(f"[Act3] banner={banner_txt.strip()} | skip_sample={skip_txt[:120].strip()}", flush=True)
            assert "19" in banner_txt or "AlarmCode" in skip_txt or "AQ_MonitorLevelPct" in skip_txt, (
                f"Unexpected ST->LD import result: {banner_txt} / {skip_txt[:120]}"
            )
            set_caption(
                page,
                "4 · ST 反向抽取 LD（誠實略過複雜語法）",
                "自瓶裝線 ST 抽回 19 條可編輯聯鎖/計時 Rung，黃框誠實列出 61 條 CASE/賦值語句",
                pos="bottom",
            )
            page.wait_for_timeout(4200)
            page.screenshot(path=str(snap_dir / "bottle_act3_st_to_ld.png"))

            # ---- Act 4: Switch to 3D Virtual Commissioning + Dual-Pane (LD x ST Live) ----
            page.get_by_role("button", name="3D 虛擬試車", exact=True).click()
            page.wait_for_timeout(1200)
            # Clear any initial selected device so the 3D scene stays clean and uncluttered
            clear_btn = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn.count() > 0:
                clear_btn.click()
            # Ensure Dual-Pane is ON
            split_btn = page.locator("button.wb-split-btn")
            if "雙欄聯動" in (split_btn.text_content() or ""):
                split_btn.click()
            page.wait_for_timeout(600)
            sels = page.locator("select.wb-split-sel")
            sels.nth(0).select_option("ladder")
            sels.nth(1).select_option("livest")
            page.wait_for_timeout(600)
            set_caption(
                page,
                "5 · 3D 實景 × 雙欄聯動（階梯圖 × ST 線上監控）",
                "啟動灌裝旋蓋輸送線：同步觀察 3D 瓶身灌裝/旋蓋、左欄階梯通電與右欄 ST 即時狀態",
                pos="top",
            )
            start_plant(page)
            page.wait_for_timeout(3200)
            log_plc_snapshot("Act4_start")
            # Scroll Live ST right pane down to CASE state machine & outputs
            page.evaluate(
                """() => {
                  const panes = document.querySelectorAll('.wb-split-body');
                  if (panes[1]) {
                    const sc = panes[1].querySelector('pre, .st-live-code, .livest-scroll, div[style*="overflow"]');
                    if (sc) sc.scrollTop = sc.scrollHeight * 0.48;
                  }
                }"""
            )
            # Wait for a nice active running moment, check energized rung
            page.wait_for_timeout(2400)
            # Scroll left ladder to bottom output rungs (R70..R78) or toggle lit-only briefly? Let's show all rungs cleanly with green power-flow
            page.evaluate(
                """() => {
                  const ld = document.querySelector('.ld-list');
                  if (ld) ld.scrollTop = ld.scrollHeight * 0.85;
                }"""
            )
            page.wait_for_timeout(1200)
            log_plc_snapshot("Act4_snap")
            page.screenshot(path=str(snap_dir / "bottle_act4_dual_ld_st.png"))
            page.wait_for_timeout(3200)

            # ---- Act 5: Dual-Pane (LD x S7-1200 Rack LEDs & DI/DQ/AI Wiring) ----
            sels.nth(1).select_option("rack")
            set_caption(
                page,
                "6 · 雙欄聯動（階梯圖即時亮燈 × S7-1200 機架燈號）",
                "CPU 1214C + SM 1222 DQ16 + SM 1231 AI4 · 端子與 3D 機構及階梯圖線圈同步跳動",
                pos="top",
            )
            page.wait_for_timeout(5200)
            log_plc_snapshot("Act5_rack")
            page.screenshot(path=str(snap_dir / "bottle_act5_dual_ld_rack.png"))

            # ---- Act 6: Dual-Pane (LD x Digital & Analog Waveform) ----
            sels.nth(1).select_option("waveform")
            set_caption(
                page,
                "7 · 雙欄聯動（階梯圖 × 數位/類比波形圖）",
                "即時追蹤輸送帶、灌裝閥、旋蓋氣缸、液位 (%) 與灌裝流量 (L/min) 曲線",
                pos="top",
            )
            page.wait_for_timeout(5800)
            log_plc_snapshot("Act6_wf")
            page.screenshot(path=str(snap_dir / "bottle_act6_dual_ld_wf.png"))

            # ---- Act 7: Full 3D Bottle Filling & Capping Overview ----
            clear_btn2 = page.locator('button.insp-btn.ghost:has-text("清除")')
            if clear_btn2.count() > 0:
                clear_btn2.click()
            page.locator("button.wb-collapse-btn").click()
            set_caption(
                page,
                "8 · 飲品灌裝旋蓋輸送線 3D 全景",
                "auto_bottle_filling_capping_line · 零修復通過四階段閉環驗證 · LD/ST 雙軌並存",
                pos="top",
            )
            page.wait_for_timeout(4500)
            log_plc_snapshot("Act7_hero")
            page.screenshot(path=str(snap_dir / "bottle_act7_3d_hero.png"))

            clear_caption(page)
            page.wait_for_timeout(300)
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
        if console_errors:
            print("PAGE_ERRORS:", console_errors)
        else:
            print("PAGE_ERRORS: NONE")


if __name__ == "__main__":
    main()
