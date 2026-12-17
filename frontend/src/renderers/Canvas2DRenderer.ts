import { SceneState, WorkpieceState } from '../types/sceneState';
import { ISceneRenderer, RendererCallbacks } from './ISceneRenderer';
import { getDeviceById } from '../config/deviceBindings';

interface HitBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Precision 2D Industrial CAD Technical Drawing Renderer.
 * Matches the bright studio aesthetic with hairline metric grids, crisp vector machinery,
 * dimension ticks, and zero-overlap engineering callouts.
 */
export class Canvas2DRenderer implements ISceneRenderer {
  readonly mode = '2d' as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private callbacks: RendererCallbacks = {};
  private width = 960;
  private height = 560;
  private dpr = 1;
  private lastState: SceneState | null = null;
  private itemHitBoxes: HitBox[] = [];
  private deviceHitBoxes: HitBox[] = [];
  private hoverItemId: string | null = null;
  private selectedDeviceId: string | null = null;

  private scale = 140;
  private originX = 120;
  private originY = 260;

  mount(container: HTMLElement, callbacks?: RendererCallbacks): void {
    this.callbacks = callbacks || {};
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(canvas);

    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.resize(container.clientWidth || 960, container.clientHeight || 560);

    canvas.addEventListener('click', this.handleClick);
    canvas.addEventListener('mousemove', this.handleMouseMove);
    canvas.addEventListener('mouseleave', this.handleMouseLeave);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(320, Math.floor(width));
    this.height = Math.max(240, Math.floor(height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas) {
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
    }
    if (this.lastState) this.render(this.lastState);
  }

  dispose(): void {
    if (this.canvas) {
      this.canvas.removeEventListener('click', this.handleClick);
      this.canvas.removeEventListener('mousemove', this.handleMouseMove);
      this.canvas.removeEventListener('mouseleave', this.handleMouseLeave);
      this.canvas.remove();
    }
    this.canvas = null;
    this.ctx = null;
  }

  setSelectedDevice(deviceId: string | null): void {
    this.selectedDeviceId = deviceId;
    if (this.lastState) this.render(this.lastState);
  }

  private handleClick = (ev: MouseEvent) => {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    if (this.callbacks.onItemClick) {
      for (let i = this.itemHitBoxes.length - 1; i >= 0; i--) {
        const b = this.itemHitBoxes[i];
        if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
          this.callbacks.onItemClick(b.id);
          return;
        }
      }
    }
    if (this.callbacks.onDeviceClick) {
      for (let i = this.deviceHitBoxes.length - 1; i >= 0; i--) {
        const b = this.deviceHitBoxes[i];
        if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
          this.callbacks.onDeviceClick(b.id);
          return;
        }
      }
    }
  };

  private handleMouseMove = (ev: MouseEvent) => {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    let found: string | null = null;
    for (let i = this.itemHitBoxes.length - 1; i >= 0; i--) {
      const b = this.itemHitBoxes[i];
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) {
        found = b.id;
        break;
      }
    }
    if (found !== this.hoverItemId) {
      this.hoverItemId = found;
      this.canvas.style.cursor = found ? 'pointer' : 'default';
      if (this.lastState) this.render(this.lastState);
    }
  };

  private handleMouseLeave = () => {
    if (this.hoverItemId) {
      this.hoverItemId = null;
      if (this.canvas) this.canvas.style.cursor = 'default';
    }
  };

  private computeTransform(state: SceneState) {
    const [minX, minY] = state.world.bounds.min;
    const [maxX, maxY] = state.world.bounds.max;
    const worldW = Math.max(1, maxX - minX);
    const worldH = Math.max(1, maxY - minY);
    const padX = 48;
    const padTop = 76;
    const padBot = 52;
    const scaleX = (this.width - padX * 2) / worldW;
    const scaleY = (this.height - padTop - padBot) / worldH;
    this.scale = Math.min(scaleX, scaleY);
    const renderedW = worldW * this.scale;
    const renderedH = worldH * this.scale;
    this.originX = (this.width - renderedW) / 2 - minX * this.scale;
    this.originY = padTop + (this.height - padTop - padBot - renderedH) / 2 - minY * this.scale;
  }

  private wx(x: number): number {
    return this.originX + x * this.scale;
  }

  private wy(y: number): number {
    return this.originY + y * this.scale;
  }

  render(state: SceneState): void {
    this.lastState = state;
    const ctx = this.ctx;
    if (!ctx) return;

    this.computeTransform(state);
    this.itemHitBoxes = [];
    this.deviceHitBoxes = [];

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Architectural CAD paper background
    ctx.fillStyle = '#eceff3';
    ctx.fillRect(0, 0, this.width, this.height);

    this.drawCadGrid(ctx, state);
    if (state.scene_id === 'tank_level') {
      this.drawTankPid2D(ctx, state);
      this.drawTowerLight(ctx, state);
    } else if (state.custom_plugin_url || state.scene_id === 'gantry_pick_place') {
      this.drawCustomCell2D(ctx, state);
      this.drawTowerLight(ctx, state);
    } else {
      this.drawChutes(ctx, state);
      this.drawConveyors(ctx, state);
      this.drawActuators(ctx, state);
      this.drawSensors(ctx, state);
      this.drawWorkpieces(ctx, state);
      this.drawTowerLight(ctx, state);
    }
    this.drawSelectedHighlight(ctx);
    this.drawCadTitleStrip(ctx, state);

    ctx.restore();
  }

  private drawCadGrid(ctx: CanvasRenderingContext2D, state: SceneState) {
    const [minX, minY] = state.world.bounds.min;
    const [maxX, maxY] = state.world.bounds.max;
    const step = 0.25;

    ctx.save();
    for (let x = Math.ceil(minX / step) * step; x <= maxX; x += step) {
      const px = this.wx(x);
      const isMajor = Math.abs(x % 1) < 1e-3;
      ctx.strokeStyle = isMajor ? 'rgba(30, 41, 59, 0.12)' : 'rgba(100, 116, 139, 0.07)';
      ctx.lineWidth = isMajor ? 1 : 0.75;
      ctx.beginPath();
      ctx.moveTo(px, this.wy(minY));
      ctx.lineTo(px, this.wy(maxY));
      ctx.stroke();

      if (isMajor && x >= 0 && x <= 4.5) {
        ctx.fillStyle = '#64748b';
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${x.toFixed(1)} m`, px, this.wy(maxY) + 16);
      }
    }

    for (let y = Math.ceil(minY / step) * step; y <= maxY; y += step) {
      const py = this.wy(y);
      const isZero = Math.abs(y) < 1e-3;
      ctx.strokeStyle = isZero ? 'rgba(15, 23, 42, 0.16)' : 'rgba(100, 116, 139, 0.07)';
      ctx.lineWidth = isZero ? 1 : 0.75;
      ctx.beginPath();
      ctx.moveTo(this.wx(minX), py);
      ctx.lineTo(this.wx(maxX), py);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawChutes(ctx: CanvasRenderingContext2D, state: SceneState) {
    for (const chute of state.world.chutes) {
      const [cx, cy] = chute.position;
      const [w, h] = chute.size;
      const rx = this.wx(cx - w / 2);
      const ry = this.wy(cy - h / 2);
      const rw = w * this.scale;
      const rh = h * this.scale;
      this.deviceHitBoxes.push({ id: chute.id, x: rx, y: ry, w: rw, h: rh });

      const isMetal = chute.kind === 'reject_metal';
      const stroke = isMetal ? '#1d4ed8' : '#047857';
      const fill = isMetal ? 'rgba(29, 78, 216, 0.08)' : 'rgba(4, 120, 87, 0.08)';

      ctx.save();
      if (isMetal) {
        const rampX = this.wx(cx - 0.19);
        const rampY = this.wy(0.25);
        const rampW = 0.38 * this.scale;
        const rampH = Math.max(0, ry - rampY);
        ctx.fillStyle = '#dfe5ec';
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.25;
        ctx.fillRect(rampX, rampY, rampW, rampH);
        ctx.strokeRect(rampX, rampY, rampW, rampH);
      }

      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.75;
      this.roundRect(ctx, rx, ry, rw, rh, 6);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 18px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(chute.count), rx + rw / 2, ry + rh / 2 + 4);

      ctx.fillStyle = '#475569';
      ctx.font = '600 9px ui-monospace, monospace';
      ctx.fillText('PCS', rx + rw / 2, ry + rh / 2 + 16);

      ctx.fillStyle = stroke;
      ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(chute.label, rx + rw / 2, ry + rh + 16);

      if (chute.miscount > 0) {
        ctx.fillStyle = '#dc2626';
        ctx.font = '700 10px ui-monospace, monospace';
        ctx.fillText(`ERR ${chute.miscount}`, rx + rw / 2, ry - 6);
      }
      ctx.restore();
    }
  }

  private drawConveyors(ctx: CanvasRenderingContext2D, state: SceneState) {
    for (const cv of state.world.conveyors) {
      const [cx, cy] = cv.position;
      const [len, wid] = cv.size;
      const x0 = this.wx(cx - len / 2);
      const y0 = this.wy(cy - wid / 2);
      const w = len * this.scale;
      const h = wid * this.scale;
      this.deviceHitBoxes.push({ id: 'conveyor', x: x0, y: y0, w, h });

      ctx.save();
      // Aluminum frame extrusion
      ctx.fillStyle = '#cbd5e1';
      ctx.strokeStyle = cv.overloaded ? '#dc2626' : '#475569';
      ctx.lineWidth = cv.overloaded ? 2.5 : 1.5;
      this.roundRect(ctx, x0 - 4, y0 - 8, w + 8, h + 16, 4);
      ctx.fill();
      ctx.stroke();

      // Vulcanized dark belt bed
      ctx.fillStyle = '#252b34';
      ctx.fillRect(x0, y0, w, h);

      // Animated cleats
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, w, h);
      ctx.clip();
      const spacingM = 0.20;
      const offsetM = cv.belt_offset_m % spacingM;
      ctx.strokeStyle = cv.running ? 'rgba(226, 232, 240, 0.25)' : 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1.5;
      for (let m = -spacingM + offsetM; m < len + spacingM; m += spacingM) {
        const rx = x0 + m * this.scale;
        ctx.beginPath();
        ctx.moveTo(rx, y0 + 2);
        ctx.lineTo(rx, y0 + h - 2);
        ctx.stroke();
      }
      ctx.restore();

      // Drive motor callout box under left section
      const mx = x0 + 6;
      const my = y0 + h + 20;
      const mw = Math.min(112, Math.max(84, 0.96 * this.scale));
      ctx.fillStyle = cv.overloaded ? '#fef2f2' : cv.running ? '#ecfdf5' : '#ffffff';
      ctx.strokeStyle = cv.overloaded ? '#dc2626' : cv.running ? '#059669' : '#94a3b8';
      ctx.lineWidth = 1.4;
      this.roundRect(ctx, mx, my, mw, 24, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = cv.overloaded ? '#b91c1c' : cv.running ? '#047857' : '#334155';
      ctx.font = '700 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        cv.overloaded ? 'M1 OVERLOAD' : cv.running ? `M1 ${cv.velocity_mps.toFixed(2)} m/s` : 'M1 IDLE',
        mx + mw / 2,
        my + 15
      );

      ctx.restore();
    }
  }

  private drawActuators(ctx: CanvasRenderingContext2D, state: SceneState) {
    for (const act of state.world.actuators) {
      if (act.kind !== 'pneumatic_cylinder') continue;
      const [bx, by] = act.base_position;
      const px = this.wx(bx);
      const basePy = this.wy(by);
      const bodyW = Math.max(30, Math.min(44, 0.30 * this.scale));
      const bodyH = 0.36 * this.scale;
      this.deviceHitBoxes.push({
        id: 'pusher_cyl',
        x: px - bodyW / 2 - 8,
        y: basePy - bodyH * 0.35 - 8,
        w: bodyW + 64,
        h: bodyH + 40,
      });
      const strokePx = act.stroke * act.max_stroke_m * this.scale;
      const paddleY = this.wy(-0.28) + strokePx;
      const paddleW = 0.28 * this.scale;

      ctx.save();
      // Cylinder barrel
      ctx.fillStyle = '#e2e8f0';
      ctx.strokeStyle = act.jammed ? '#dc2626' : '#334155';
      ctx.lineWidth = act.jammed ? 2.4 : 1.5;
      this.roundRect(ctx, px - bodyW / 2, basePy - bodyH * 0.35, bodyW, bodyH, 3);
      ctx.fill();
      ctx.stroke();

      // Solenoid coil band
      ctx.fillStyle = act.cmd_extend ? '#f59e0b' : '#94a3b8';
      ctx.fillRect(px - bodyW / 2 + 4, basePy - bodyH * 0.35 + 6, bodyW - 8, 6);

      // Chrome piston rod
      const rodTop = basePy + bodyH * 0.65;
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(px - 4.5, rodTop, 9, Math.max(3, paddleY - rodTop));

      // Pusher head
      ctx.fillStyle = act.jammed ? '#dc2626' : '#334155';
      this.roundRect(ctx, px - paddleW / 2, paddleY - 8, paddleW, 8, 2);
      ctx.fill();

      // Limit switches
      const lsX = px + bodyW / 2 + 10;
      this.drawLedTag(ctx, lsX, basePy - bodyH * 0.14, act.retracted_ls, 'RET LS', '#16a34a');
      this.drawLedTag(ctx, lsX, basePy + bodyH * 0.42, act.extended_ls, 'EXT LS', '#0284c7');

      ctx.fillStyle = act.jammed ? '#dc2626' : '#1e293b';
      ctx.font = '700 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        act.jammed ? 'CYL-01 JAMMED' : `CYL-01 · ${Math.round(act.stroke * 100)}%`,
        px,
        basePy - bodyH * 0.35 - 7
      );
      ctx.restore();
    }
  }

  private drawLedTag(ctx: CanvasRenderingContext2D, x: number, y: number, on: boolean, label: string, color: string) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = on ? color : '#cbd5e1';
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = on ? '#0f172a' : '#64748b';
    ctx.font = '600 9.5px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(label, x + 8, y + 3);
    ctx.restore();
  }

  private drawSensors(ctx: CanvasRenderingContext2D, state: SceneState) {
    const beltHalfPx = 0.25 * this.scale;
    const beltCenterY = this.wy(0);

    for (const s of state.world.sensors) {
      const sx = this.wx(s.position[0]);
      this.deviceHitBoxes.push({
        id: s.id,
        x: sx - 16,
        y: beltCenterY - beltHalfPx - 20,
        w: 32,
        h: beltHalfPx * 2 + 40,
      });
      ctx.save();
      if (s.kind === 'photoelectric') {
        const topY = beltCenterY - beltHalfPx - 12;
        const botY = beltCenterY + beltHalfPx + 12;

        ctx.beginPath();
        ctx.setLineDash(s.active ? [] : [4, 4]);
        ctx.strokeStyle = s.fault ? '#d97706' : s.active ? '#dc2626' : '#0284c7';
        ctx.lineWidth = s.active ? 2.2 : 1.3;
        ctx.moveTo(sx, topY + 5);
        ctx.lineTo(sx, botY - 5);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#1e293b';
        ctx.fillRect(sx - 5, topY - 3, 10, 8);
        ctx.fillStyle = '#64748b';
        ctx.fillRect(sx - 4, botY - 5, 8, 8);

        ctx.fillStyle = s.fault ? '#b45309' : s.active ? '#dc2626' : '#334155';
        ctx.font = '700 9.5px ui-monospace, monospace';
        if (s.id === 'sort_pe') {
          ctx.textAlign = 'left';
          ctx.fillText(s.plc_tag, sx + 10, botY + 12);
        } else {
          ctx.textAlign = 'center';
          ctx.fillText(s.plc_tag, sx, topY - 9);
        }
      } else if (s.kind === 'inductive') {
        const rad = Math.max(11, Math.min(16, 0.14 * this.scale));
        ctx.beginPath();
        ctx.arc(sx, beltCenterY, rad, 0, Math.PI * 2);
        ctx.fillStyle = s.active ? 'rgba(234, 179, 8, 0.30)' : 'rgba(148, 163, 184, 0.12)';
        ctx.fill();
        ctx.strokeStyle = s.active ? '#ca8a04' : '#64748b';
        ctx.lineWidth = s.active ? 2 : 1.25;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = s.active ? '#a16207' : '#334155';
        ctx.font = '700 9.5px ui-monospace, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(s.plc_tag, sx - 6, beltCenterY - beltHalfPx - 18);
      }
      ctx.restore();
    }
  }

  private drawWorkpieces(ctx: CanvasRenderingContext2D, state: SceneState) {
    for (const item of state.world.items) {
      this.drawSingleItem(ctx, item);
    }
  }

  private drawSingleItem(ctx: CanvasRenderingContext2D, item: WorkpieceState) {
    const [ix, iy] = item.position;
    const [wM, hM] = item.size;
    const w = wM * this.scale;
    const h = hM * this.scale;
    const x = this.wx(ix) - w / 2;
    const y = this.wy(iy) - h / 2;

    this.itemHitBoxes.push({ id: item.id, x, y, w, h });
    const isHover = this.hoverItemId === item.id;

    ctx.save();
    ctx.fillStyle = item.kind === 'metal' ? '#cbd5e1' : '#ea580c';
    ctx.strokeStyle = item.jammed ? '#dc2626' : isHover ? '#0284c7' : '#0f172a';
    ctx.lineWidth = item.jammed ? 2.6 : isHover ? 2 : 1.25;
    this.roundRect(ctx, x, y, w, h, 3);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = item.kind === 'metal' ? '#0f172a' : '#fff7ed';
    ctx.font = '700 10px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(item.kind === 'metal' ? 'Fe' : 'PL', x + w / 2, y + h / 2 + 3.5);

    if (item.jammed) {
      ctx.fillStyle = '#dc2626';
      ctx.font = '700 9.5px ui-monospace, monospace';
      ctx.fillText('JAM', x + w / 2, y - 4);
    }
    ctx.restore();
  }

  private drawTowerLight(ctx: CanvasRenderingContext2D, state: SceneState) {
    const tl = state.world.tower_light;
    if (!tl) return;
    const tx = this.wx(tl.position[0]);
    const ty = this.wy(tl.position[1]);
    const boxW = Math.max(22, Math.min(28, 0.24 * this.scale));
    const boxH = Math.max(58, Math.min(72, 0.65 * this.scale));
    const bx = tx - boxW / 2;
    const by = ty - boxH / 2;
    this.deviceHitBoxes.push({ id: 'tower_light', x: bx - 4, y: by - 4, w: boxW + 8, h: boxH + 16 });
    const r = Math.max(6, boxW * 0.28);

    ctx.save();
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.4;
    this.roundRect(ctx, bx, by, boxW, boxH, 5);
    ctx.fill();
    ctx.stroke();

    const lamps = [
      { on: tl.red, onCol: '#ef4444', offCol: '#451a1a', dy: boxH * 0.2 },
      { on: tl.yellow, onCol: '#facc15', offCol: '#423310', dy: boxH * 0.5 },
      { on: tl.green, onCol: '#22c55e', offCol: '#113820', dy: boxH * 0.8 },
    ];
    for (const l of lamps) {
      ctx.beginPath();
      ctx.arc(tx, by + l.dy, r, 0, Math.PI * 2);
      ctx.fillStyle = l.on ? l.onCol : l.offCol;
      ctx.fill();
    }

    ctx.fillStyle = '#475569';
    ctx.font = '600 9.5px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('TOWER', tx, by + boxH + 12);
    ctx.restore();
  }

  private drawTankPid2D(ctx: CanvasRenderingContext2D, state: SceneState) {
    const tk = state.world.tanks?.[0];
    if (!tk) return;
    const cx = this.width / 2;
    const cy = this.height / 2 + 12;
    const tw = Math.min(200, this.width * 0.24);
    const th = Math.min(240, this.height * 0.56);
    const tx = cx - tw / 2;
    const ty = cy - th / 2;

    this.deviceHitBoxes.push({ id: 'main_tank', x: tx, y: ty, w: tw, h: th });

    ctx.save();
    // Tank body
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.5;
    this.roundRect(ctx, tx, ty, tw, th, 10);
    ctx.fill();
    ctx.stroke();

    // Water level fill
    const fillH = Math.max(2, (tk.level_pct / 100) * (th - 8));
    ctx.fillStyle = 'rgba(14, 165, 233, 0.36)';
    ctx.fillRect(tx + 4, ty + th - 4 - fillH, tw - 8, fillH);

    // High / Low Setpoint dashed markers
    const hiY = ty + th - (tk.high_setpoint_pct / 100) * th;
    const loY = ty + th - (tk.low_setpoint_pct / 100) * th;
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = tk.high_float ? '#dc2626' : '#94a3b8';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(tx + 6, hiY);
    ctx.lineTo(tx + tw - 6, hiY);
    ctx.stroke();
    ctx.strokeStyle = tk.low_float ? '#d97706' : '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(tx + 6, loY);
    ctx.lineTo(tx + tw - 6, loY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Level readout in center
    ctx.fillStyle = '#0f172a';
    ctx.font = '800 24px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${tk.level_pct.toFixed(1)}%`, cx, cy + 6);
    ctx.fillStyle = '#475569';
    ctx.font = '600 11px "Segoe UI", sans-serif';
    ctx.fillText(tk.mixer_active ? '攪拌機 M-01 運轉中' : 'TK-01 製程液位槽', cx, ty - 12);

    // Left: Inlet Pump P-01
    const px = tx - 120;
    const py = cy + 30;
    this.deviceHitBoxes.push({ id: 'inlet_pump', x: px - 28, y: py - 28, w: 56, h: 56 });
    ctx.strokeStyle = tk.inlet_active ? '#0284c7' : '#64748b';
    ctx.lineWidth = tk.inlet_active ? 4 : 2.5;
    ctx.beginPath();
    ctx.moveTo(px, py - 22);
    ctx.lineTo(px, ty + 18);
    ctx.lineTo(tx, ty + 18);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(px, py, 22, 0, Math.PI * 2);
    ctx.fillStyle = tk.pump_overloaded ? '#fee2e2' : tk.inlet_active ? '#dbeafe' : '#f1f5f9';
    ctx.fill();
    ctx.strokeStyle = tk.pump_overloaded ? '#dc2626' : tk.inlet_active ? '#0284c7' : '#475569';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 11px ui-monospace, monospace';
    ctx.fillText('P-01', px, py + 4);

    // Right: Drain Valve V-02
    const vx = tx + tw + 100;
    const vy = ty + th - 26;
    this.deviceHitBoxes.push({ id: 'drain_valve', x: vx - 30, y: vy - 24, w: 60, h: 48 });
    ctx.strokeStyle = tk.drain_active ? '#059669' : '#64748b';
    ctx.lineWidth = tk.drain_active ? 4 : 2.5;
    ctx.beginPath();
    ctx.moveTo(tx + tw, vy);
    ctx.lineTo(vx + 40, vy);
    ctx.stroke();

    ctx.fillStyle = tk.drain_active ? '#dcfce7' : '#f8fafc';
    ctx.strokeStyle = tk.drain_active ? '#059669' : '#475569';
    ctx.lineWidth = 2;
    this.roundRect(ctx, vx - 26, vy - 18, 52, 36, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 10px ui-monospace, monospace';
    ctx.fillText(`V-02 ${Math.round(tk.drain_opening_pct)}%`, vx, vy + 4);

    ctx.restore();
  }

  private drawSelectedHighlight(ctx: CanvasRenderingContext2D) {
    if (!this.selectedDeviceId) return;
    const dev = getDeviceById(this.selectedDeviceId);
    if (!dev) return;
    const px = this.wx(dev.worldAnchor[0]);
    const py = this.wy(dev.worldAnchor[1]);
    const r = Math.max(22, dev.highlightRadius * this.scale);

    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14, 165, 233, 0.14)';
    ctx.fill();
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Floating callout pill
    const text = dev.label;
    ctx.font = '700 11px "Segoe UI", system-ui, sans-serif';
    const tw = ctx.measureText(text).width + 16;
    const pillX = Math.max(12, Math.min(this.width - tw - 12, px - tw / 2));
    const pillY = Math.max(48, py - r - 28);
    ctx.fillStyle = '#0f5ea8';
    this.roundRect(ctx, pillX, pillY, tw, 22, 5);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(text, pillX + tw / 2, pillY + 14.5);
    ctx.restore();
  }

  private drawCustomCell2D(ctx: CanvasRenderingContext2D, state: SceneState) {
    const custom = (state.world.custom || {}) as Record<string, any>;
    if (state.scene_id !== 'gantry_pick_place') {
      // Generic live CAD telemetry card for AI-generated template-free cells
      const cardW = Math.min(620, this.width - 140);
      const cardH = Math.min(340, this.height - 130);
      const x0 = (this.width - cardW) / 2;
      const y0 = (this.height - cardH) / 2 + 12;
      ctx.save();
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.6;
      this.roundRect(ctx, x0, y0, cardW, cardH, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`${state.scene_name} — 2D 即時狀態總覽（建議切至 3D 實景檢視外掛機台）`, x0 + 18, y0 + 28);
      ctx.fillStyle = '#475569';
      ctx.font = '600 11px ui-monospace, monospace';
      ctx.fillText(`STATE: ${state.plc.state_label}  |  ALARM: ${state.plc.alarm_text}`, x0 + 18, y0 + 48);

      const entries = Object.entries(custom).filter(([k]) => k !== 'kind').slice(0, 12);
      const colW = (cardW - 36) / 2;
      entries.forEach(([k, v], i) => {
        const col = i % 2;
        const row = Math.floor(i / 2);
        const bx = x0 + 18 + col * colW;
        const by = y0 + 68 + row * 40;
        ctx.fillStyle = '#e2e8f0';
        this.roundRect(ctx, bx, by, colW - 10, 32, 5);
        ctx.fill();
        ctx.fillStyle = '#334155';
        ctx.font = '600 11px ui-monospace, monospace';
        ctx.fillText(k, bx + 10, by + 20);
        ctx.textAlign = 'right';
        ctx.fillStyle = typeof v === 'boolean' ? (v ? '#059669' : '#64748b') : '#0f5ea8';
        ctx.fillText(typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v), bx + colW - 20, by + 20);
        ctx.textAlign = 'left';
      });
      ctx.restore();
      return;
    }
    const cx = this.width * 0.5;
    const floorY = this.height - 64;
    const cellW = Math.min(580, this.width * 0.68);
    const leftX = cx - cellW / 2;
    const rightX = cx + cellW / 2;
    const beamY = Math.max(92, floorY - 260);

    ctx.save();
    // Floor baseline
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(leftX - 30, floorY);
    ctx.lineTo(rightX + 30, floorY);
    ctx.stroke();

    // Twin Gantry Towers + X-Beam
    ctx.fillStyle = '#cbd5e1';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.fillRect(leftX, beamY, 26, floorY - beamY);
    ctx.strokeRect(leftX, beamY, 26, floorY - beamY);
    ctx.fillRect(rightX - 26, beamY, 26, floorY - beamY);
    ctx.strokeRect(rightX - 26, beamY, 26, floorY - beamY);
    ctx.fillRect(leftX - 10, beamY - 20, cellW + 20, 26);
    ctx.strokeRect(leftX - 10, beamY - 20, cellW + 20, 26);
    this.deviceHitBoxes.push({ id: 'gantry_bridge', x: leftX - 10, y: beamY - 20, w: cellW + 20, h: 32 });

    // Infeed & Pallet Stations
    const pickX = leftX + cellW * 0.22;
    const placeX = leftX + cellW * 0.78;
    const tblH = 74;
    const tblW = 110;

    // Station A (Infeed)
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(pickX - tblW / 2, floorY - tblH, tblW, tblH);
    ctx.strokeRect(pickX - tblW / 2, floorY - tblH, tblW, tblH);
    this.deviceHitBoxes.push({ id: 'infeed_station', x: pickX - tblW / 2, y: floorY - tblH, w: tblW, h: tblH });
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('INFEED ST-A', pickX, floorY - tblH + 22);
    if (custom.part_at_infeed) {
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(pickX - 18, floorY - tblH - 22, 36, 22);
      ctx.strokeRect(pickX - 18, floorY - tblH - 22, 36, 22);
    }

    // Station B (2x2 Pallet)
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(placeX - tblW / 2, floorY - tblH, tblW, tblH);
    ctx.strokeRect(placeX - tblW / 2, floorY - tblH, tblW, tblH);
    this.deviceHitBoxes.push({ id: 'pallet_station', x: placeX - tblW / 2, y: floorY - tblH, w: tblW, h: tblH });
    ctx.fillStyle = '#0f172a';
    ctx.fillText(`PALLET ${custom.pallet_count ?? 0}/4`, placeX, floorY - tblH + 22);
    const pCount = Number(custom.pallet_count ?? 0);
    for (let i = 0; i < Math.min(4, pCount); i++) {
      const col = i % 2;
      const row = Math.floor(i / 2);
      ctx.fillStyle = '#0f766e';
      ctx.fillRect(placeX - 34 + col * 38, floorY - tblH - 22 - row * 22, 30, 20);
      ctx.strokeRect(placeX - 34 + col * 38, floorY - tblH - 22 - row * 22, 30, 20);
    }

    // Moving X-Carriage & Z-Mast
    const xNorm = Math.max(0, Math.min(1, Number(custom.x_pos_mm ?? 0) / 1600));
    const zNorm = Math.max(0, Math.min(1, Number(custom.z_pos_mm ?? 0) / 550));
    const carX = pickX + (placeX - pickX) * xNorm;
    const zExtendPx = 38 + zNorm * (floorY - tblH - beamY - 68);

    ctx.fillStyle = custom.servo_overload ? '#dc2626' : '#2563eb';
    ctx.fillRect(carX - 24, beamY - 14, 48, 30);
    ctx.strokeRect(carX - 24, beamY - 14, 48, 30);

    // Z-Mast rod
    ctx.fillStyle = custom.z_jammed ? '#ef4444' : '#94a3b8';
    ctx.fillRect(carX - 6, beamY + 16, 12, zExtendPx);
    ctx.strokeRect(carX - 6, beamY + 16, 12, zExtendPx);

    // Parallel Gripper
    const gripY = beamY + 16 + zExtendPx;
    const jawGap = custom.grip_closed ? 14 : 24;
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(carX - 20, gripY, 40, 14);
    ctx.fillStyle = '#334155';
    ctx.fillRect(carX - jawGap, gripY + 14, 6, 16);
    ctx.fillRect(carX + jawGap - 6, gripY + 14, 6, 16);
    this.deviceHitBoxes.push({ id: 'gantry_z_gripper', x: carX - 28, y: gripY - 8, w: 56, h: 46 });

    if (custom.part_held) {
      ctx.fillStyle = '#3b82f6';
      ctx.fillRect(carX - 14, gripY + 12, 28, 18);
      ctx.strokeRect(carX - 14, gripY + 12, 28, 18);
    }

    // Coordinates readout
    ctx.fillStyle = '#334155';
    ctx.font = '600 11px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText(
      `X=${Math.round(Number(custom.x_pos_mm ?? 0))} mm  Z=${Math.round(Number(custom.z_pos_mm ?? 0))} mm  STATE=${state.plc.state_label}`,
      leftX,
      beamY - 30
    );
    ctx.restore();
  }

  private drawCadTitleStrip(ctx: CanvasRenderingContext2D, state: SceneState) {
    ctx.save();
    ctx.fillStyle = '#64748b';
    ctx.font = '600 10px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('2D 工程平面圖 · 單位: m · 點擊工件可手動卡料/移除', 16, this.height - 12);
    ctx.textAlign = 'right';
    ctx.fillText(`SCHEMA v${state.schema_version} · ${Math.round(this.scale)} px/m`, this.width - 16, this.height - 12);
    ctx.restore();
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}
