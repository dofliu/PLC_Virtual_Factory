function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const ownMats = [], ownTex = [];

  // ───────── 尺寸與座標 (井道垂直方向以 1 m : 0.22 m 縮尺) ─────────
  const K = 0.22, Y0 = 0.17, CX = 0.1, CZ = 0.17;
  const CW = 0.64, CD = 0.42, CH = 0.46;
  const TOP = 2.86, SHEAVE_R = 0.17;
  const FLOORS = [0, 3, 6, 9];
  const yOf = h => Y0 + h * K;

  // ───────── helpers ─────────
  const std = (color, o = {}) => {
    const m = new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.45, metalness: 0.3 }, o));
    ownMats.push(m);
    return m;
  };
  const group = (parent, x = 0, y = 0, z = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  };
  const mesh = (geo, mat, x, y, z, parent = root) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  };
  const box = (w, h, d, mat, x, y, z, p) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, p);
  const cyl = (r, h, mat, x, y, z, p, axis = 'y', seg = 24) => {
    const m = mesh(new THREE.CylinderGeometry(r, r, h, seg), mat, x, y, z, p);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    if (axis === 'z') m.rotation.x = Math.PI / 2;
    return m;
  };
  const lamp = color => std(0x30353c, { emissive: color, emissiveIntensity: 0.06, roughness: 0.25 });
  const setLamp = (m, on) => {
    m.emissiveIntensity = on ? 2.2 : 0.06;
    m.color.copy(on ? m.emissive : new THREE.Color(0x30353c));
  };
  const canvasTex = (w, h, draw) => {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d');
    draw(g, w, h);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    ownTex.push(t);
    return { t, g, w, h };
  };
  const plate = (w, h, tex, x, y, z, p) => {
    const m = new THREE.MeshBasicMaterial({ map: tex.t, toneMapped: false });
    ownMats.push(m);
    return mesh(new THREE.PlaneGeometry(w, h), m, x, y, z, p);
  };
  const label = (lines, w = 512, h = 160, bg = '#cbd2da', fg = '#111827') => canvasTex(w, h, g => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach((s, i) => {
      g.font = `bold ${i === 0 ? h * 0.30 : h * 0.18}px sans-serif`;
      g.fillText(s, w / 2, h * (lines.length === 1 ? 0.5 : 0.34 + i * 0.36), w - 30);
    });
  });
  const tube = (pts, r, mat, p = root) => mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(a => new THREE.Vector3(...a))), 40, r, 8), mat, 0, 0, 0, p);

  const hoseBlue = std(0x1d6fe8, { roughness: 0.5 });
  const cableBlk = std(0x14171c, { roughness: 0.7, metalness: 0.1 });
  const red = std(0xdc2626), green = std(0x16a34a), blue = std(0x2563eb);
  const wood = std(0xb7844a, { roughness: 0.85, metalness: 0 });
  const carton = std(0xc69c6d, { roughness: 0.9, metalness: 0 });
  const doorGlass = std(0x93c5fd, { transparent: true, opacity: 0.22, roughness: 0.08, depthWrite: false });

  // ───────── 井道底座、立柱、橫梁 ─────────
  const pad = (x, z) => {
    cyl(0.045, 0.02, M.darkSteel, x, 0.01, z);
    cyl(0.018, 0.035, M.chrome, x, 0.035, z);
  };
  [-0.47, CX, 0.67].forEach(x => [-0.24, 0.51].forEach(z => pad(x, z)));
  box(1.24, 0.028, 0.81, M.darkSteel, CX, 0.033, 0.135);
  for (let i = 0; i < 16; i++) {
    box(0.076, 0.004, 0.035, i % 2 ? M.darkSteel : M.safetyYellow, CX - 0.57 + i * 0.076, 0.049, 0.52);
  }
  [CX - 0.5, CX + 0.5].forEach(x => {
    [-0.25, 0.47].forEach(z => box(0.045, TOP - 0.04, 0.045, M.anodizedAlu, x, (TOP + 0.04) / 2, z));
    FLOORS.concat(12).forEach(h => box(0.035, 0.035, 0.72, M.anodizedAlu, x, h === 12 ? TOP : yOf(h) - 0.05, 0.11));
  });
  [-0.25, 0.47].forEach(z => box(1.04, 0.045, 0.045, M.anodizedAlu, CX, TOP, z));
  FLOORS.forEach(h => box(1.0, 0.03, 0.03, M.anodizedAlu, CX, yOf(h) - 0.05, -0.25));

  // 導軌與緩衝器
  [-0.36, 0.36].forEach(dx => {
    cyl(0.012, TOP - 0.05, M.chrome, CX + dx, TOP / 2 + 0.02, CZ);
    cyl(0.008, TOP - 0.05, M.chrome, CX + dx * 0.62, TOP / 2 + 0.02, -0.17);
    cyl(0.028, 0.012, M.safetyOrange, CX + dx * 0.5, 0.078, CZ);
    for (let i = 0; i < 3; i++) {
      const ring = mesh(new THREE.TorusGeometry(0.022, 0.005, 6, 20), M.safetyOrange, CX + dx * 0.5, 0.052 + i * 0.01, CZ);
      ring.rotation.x = Math.PI / 2;
    }
  });

  // ───────── 轎廂 ─────────
  const car = group(root, CX, Y0, CZ);
  const carFrame = std(0x3b82f6, { metalness: 0.6, roughness: 0.35 });
  box(CW, 0.024, CD, M.stainless, 0, -0.012, 0, car);
  box(CW + 0.08, 0.025, 0.07, M.darkSteel, 0, -0.07, 0, car);
  [-1, 1].forEach(s => {
    [-1, 1].forEach(t => box(0.022, CH, 0.022, carFrame, s * (CW / 2 - 0.011), CH / 2, t * (CD / 2 - 0.011), car));
    box(0.022, 0.022, CD, carFrame, s * (CW / 2 - 0.011), CH, 0, car);
    box(CW, 0.022, 0.022, carFrame, 0, CH, s * (CD / 2 - 0.011), car);
    box(0.006, CH - 0.04, CD - 0.04, M.glass, s * (CW / 2 - 0.008), CH / 2, 0, car);
    box(0.04, 0.05, 0.05, M.safetyOrange, s * 0.345, 0.05, 0, car);
    box(0.04, 0.05, 0.05, M.safetyOrange, s * 0.345, CH - 0.05, 0, car);
    box(0.012, 0.06, 0.012, M.safetyYellow, s * 0.24, CH + 0.04, 0.15, car);
  });
  box(CW - 0.04, CH - 0.04, 0.006, M.glass, 0, CH / 2, -CD / 2 + 0.008, car);
  box(0.5, 0.012, 0.012, M.safetyYellow, 0, CH + 0.07, 0.15, car);
  box(0.1, 0.035, 0.07, M.darkSteel, 0, CH + 0.025, 0, car);

  // 轎底荷重元
  const loadGrp = group(car);
  const loadLed = lamp(0x22c55e);
  [-0.24, 0.24].forEach(x => [-0.14, 0.14].forEach(z => {
    cyl(0.028, 0.03, M.stainless, x, -0.041, z, loadGrp);
    box(0.06, 0.01, 0.05, M.darkSteel, x, -0.061, z * 0.45, loadGrp);
  }));
  box(0.09, 0.022, 0.012, loadLed, 0, -0.012, CD / 2 + 0.008, loadGrp);

  // 轎門 (兩扇中分式) 與門鎖指示
  const doorGrp = group(car, 0, 0, CD / 2 + 0.006);
  const PW = CW / 2 - 0.012;
  const makeLeaf = (p, mat, h, z) => {
    const g = group(p, 0, 0, z);
    box(PW, h - 0.04, 0.005, doorGlass, 0, h / 2, 0, g);
    [0.014, h - 0.025].forEach(y => box(PW, 0.022, 0.012, mat, 0, y, 0, g));
    [-1, 1].forEach(s => box(0.016, h - 0.02, 0.012, mat, s * (PW / 2 - 0.008), h / 2, 0, g));
    return g;
  };
  const carLeaves = [-1, 1].map(s => ({ s, g: makeLeaf(doorGrp, M.stainless, CH, 0) }));
  box(CW, 0.028, 0.025, M.darkSteel, 0, CH + 0.012, 0, doorGrp);
  const lockLed = lamp(0x22c55e), unlockLed = lamp(0xef4444);
  mesh(new THREE.SphereGeometry(0.014, 16, 10), lockLed, -0.035, CH + 0.012, 0.02, doorGrp);
  mesh(new THREE.SphereGeometry(0.014, 16, 10), unlockLed, 0.035, CH + 0.012, 0.02, doorGrp);

  // 棧板與貨箱
  const cargo = group(car);
  for (let i = 0; i < 5; i++) box(0.075, 0.012, 0.32, wood, -0.18 + i * 0.09, 0.046, -0.01, cargo);
  [-0.13, 0, 0.13].forEach(z => box(0.44, 0.03, 0.035, wood, 0, 0.022, z - 0.01, cargo));
  const boxes = [];
  for (let i = 0; i < 10; i++) {
    const layer = Math.floor(i / 4), col = i % 2, row = Math.floor(i / 2) % 2;
    const b = group(cargo, -0.105 + col * 0.21, 0.102 + layer * 0.102, -0.085 + row * 0.15);
    box(0.195, 0.096, 0.14, carton, 0, 0, 0, b);
    box(0.03, 0.098, 0.142, M.safetyOrange, 0, 0, 0, b);
    boxes.push(b);
  }

  // ───────── 各樓層：層門、地坎、呼叫按鈕 ─────────
  const callGrp = group(root);
  const landings = FLOORS.map((h, i) => {
    const y = yOf(h);
    box(0.94, 0.022, 0.075, M.stainless, CX, y - 0.022, 0.445);
    for (let k = 0; k < 10; k++) box(0.032, 0.008, 0.008, M.safetyYellow, CX - 0.29 + k * 0.064, y - 0.01, 0.475);
    const leaves = [-1, 1].map(s => ({ s, g: makeLeaf(root, M.darkSteel, CH, 0.43) }));
    leaves.forEach(l => { l.g.position.y = y; });
    box(CW + 0.05, 0.025, 0.02, M.darkSteel, CX, y + CH + 0.035, 0.43);
    plate(0.17, 0.075, label([`F${i + 1}  ${h.toFixed(1)} m`], 320, 140, '#0f172a', '#f8fafc'), CX - 0.5, y + 0.22, 0.497);
    const bx = CX + 0.5;
    box(0.085, 0.17, 0.035, M.stainless, bx, y + 0.2, 0.51, callGrp);
    const btnLed = lamp(0xfbbf24), hereLed = lamp(0x22c55e);
    const btn = cyl(0.022, 0.018, btnLed, bx, y + 0.175, 0.535, callGrp, 'z');
    box(0.045, 0.022, 0.008, hereLed, bx, y + 0.25, 0.53, callGrp);
    return { h, y, leaves, btn, btnLed, hereLed, hold: 0 };
  });

  // ───────── 曳引馬達、煞車、鋼索、配重 ─────────
  const hoist = group(root);
  box(1.04, 0.035, 0.2, M.darkSteel, CX, TOP + 0.035, 0, hoist);
  const AY = TOP + 0.22;
  [-0.14, 0.14].forEach(dx => box(0.035, 0.18, 0.12, M.darkSteel, CX + dx, TOP + 0.14, 0, hoist));
  cyl(0.018, 0.56, M.chrome, CX + 0.02, AY, 0, hoist, 'x');
  const sheave = group(hoist, CX, AY, 0);
  const rim = mesh(new THREE.TorusGeometry(SHEAVE_R, 0.018, 12, 40), M.stainless, 0, 0, 0, sheave);
  rim.rotation.y = Math.PI / 2;
  for (let i = 0; i < 3; i++) {
    box(0.024, SHEAVE_R * 2, 0.026, M.safetyYellow, 0, 0, 0, sheave).rotation.x = i * Math.PI / 3;
  }
  cyl(0.042, 0.06, M.darkSteel, 0, 0, 0, sheave, 'x');
  cyl(0.095, 0.2, M.industrialBlue, CX + 0.34, AY, 0, hoist, 'x');
  for (let i = 0; i < 7; i++) cyl(0.108, 0.008, M.industrialBlue, CX + 0.26 + i * 0.027, AY, 0, hoist, 'x');
  box(0.2, 0.08, 0.15, M.darkSteel, CX + 0.34, TOP + 0.09, 0, hoist);
  box(0.08, 0.05, 0.08, M.darkSteel, CX + 0.34, AY + 0.12, 0, hoist);
  const fan = group(hoist, CX + 0.462, AY, 0);
  cyl(0.07, 0.014, M.darkSteel, 0, 0, 0, fan, 'x');
  box(0.018, 0.12, 0.018, M.safetyOrange, 0.008, 0, 0, fan);
  const disc = group(hoist, CX - 0.23, AY, 0);
  cyl(0.105, 0.022, M.stainless, 0, 0, 0, disc, 'x');
  box(0.026, 0.17, 0.014, M.darkSteel, 0, 0, 0, disc);
  const brakeLed = lamp(0x22c55e);
  const shoes = [-1, 1].map(s => {
    const g = group(hoist, CX - 0.23, AY, s * 0.075);
    box(0.06, 0.07, 0.04, M.safetyOrange, 0, 0.065, s * 0.02, g);
    return { s, g };
  });
  box(0.035, 0.025, 0.03, brakeLed, CX - 0.23, AY + 0.16, 0, hoist);
  const dirUp = lamp(0x22c55e), dirDn = lamp(0x38bdf8);
  [[dirUp, 0], [dirDn, Math.PI]].forEach(([m, rz], i) => {
    const c = mesh(new THREE.ConeGeometry(0.04, 0.07, 3), m, CX - 0.07 + i * 0.14, TOP, 0.505, hoist);
    c.rotation.z = rz;
  });

  const ropeGeo = new THREE.CylinderGeometry(0.005, 0.005, 1, 8);
  const ropes = [[-0.025, SHEAVE_R], [0.025, SHEAVE_R], [-0.025, -SHEAVE_R], [0.025, -SHEAVE_R]]
    .map(([dx, z]) => ({ z, m: mesh(ropeGeo, cableBlk, CX + dx, 1, z) }));
  const cwt = group(root, CX, 1, -0.17);
  for (let i = 0; i < 6; i++) box(0.4, 0.045, 0.07, i % 2 ? M.darkSteel : M.safetyYellow, 0, -0.125 + i * 0.05, 0, cwt);
  box(0.43, 0.02, 0.05, M.stainless, 0, 0.17, 0, cwt);

  // 隨行電纜
  const travel = mesh(new THREE.BufferGeometry(), cableBlk, 0, 0, 0);
  let cableY = -99;
  const rebuildCable = y => {
    cableY = y;
    travel.geometry.dispose();
    const ay = yOf(4.5), by = y - 0.08;
    const pts = [[CX - 0.44, ay, 0], [CX - 0.43, Math.max(0.075, Math.min(ay, by) - 0.12), 0.05], [CX - 0.22, by, CZ - 0.08]];
    travel.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(a => new THREE.Vector3(...a))), 40, 0.009, 8);
  };

  // ───────── 井道高度編碼器 (刻度帶 + 讀頭) ─────────
  const encGrp = group(root);
  const rulerTex = canvasTex(64, 1024, (g, w, h) => {
    g.fillStyle = '#facc15'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#111827'; g.font = 'bold 24px sans-serif';
    for (let i = 0; i <= 18; i++) {
      const y = h - 12 - i * (h - 24) / 18;
      g.fillRect(0, y - 2, i % 6 ? 20 : 40, 4);
      if (i % 6 === 0) g.fillText(String(i / 2), 40, Math.min(h - 2, y + 8));
    }
  });
  plate(0.035, yOf(9) - yOf(0), rulerTex, CX + 0.44, (yOf(0) + yOf(9)) / 2, 0.3, encGrp);
  const reader = group(encGrp, CX + 0.41, Y0, 0.31);
  box(0.07, 0.035, 0.04, M.safetyOrange, 0, 0, 0, reader);
  const encLed = lamp(0x22d3ee);
  box(0.02, 0.014, 0.008, encLed, 0, 0, 0.025, reader);

  // 上下極限開關
  const limitGrp = group(root);
  const limitLed = lamp(0x22c55e), limitBad = lamp(0xef4444);
  [yOf(0) - 0.08, yOf(9) + CH + 0.1].forEach(y => {
    box(0.07, 0.065, 0.05, M.safetyYellow, CX + 0.44, y, CZ, limitGrp);
    cyl(0.012, 0.05, M.chrome, CX + 0.39, y, CZ, limitGrp, 'x');
    box(0.02, 0.015, 0.008, limitLed, CX + 0.43, y, CZ + 0.029, limitGrp);
    box(0.02, 0.015, 0.008, limitBad, CX + 0.465, y, CZ + 0.029, limitGrp);
  });

  // ───────── 操作盤、急停、盤上燈塔 ─────────
  const stand = (x, w) => {
    [-1, 1].forEach(s => [-0.08, 0.08].forEach(dz => pad(x + s * (w / 2 - 0.05), 0.36 + dz)));
    box(w, 0.025, 0.26, M.darkSteel, x, 0.035, 0.36);
    box(0.08, 0.85, 0.08, M.anodizedAlu, x, 0.47, 0.36);
  };
  const panel = group(root);
  stand(-0.94, 0.42);
  box(0.4, 0.46, 0.13, M.stainless, -0.94, 1.08, 0.36, panel);
  plate(0.36, 0.1, label(['CELL-AI 操作盤', 'START · STOP · RESET · E-STOP']), -0.94, 1.25, 0.427, panel);
  const button = (x, y, mat, r) => {
    cyl(r + 0.009, 0.012, M.darkSteel, x, y, 0.43, panel, 'z');
    return cyl(r, 0.035, mat, x, y, 0.448, panel, 'z');
  };
  const bStart = button(-1.06, 1.12, green, 0.027);
  const bStop = button(-0.94, 1.12, red, 0.027);
  const bReset = button(-0.82, 1.12, blue, 0.027);
  cyl(0.07, 0.008, M.safetyYellow, -0.94, 0.965, 0.43, panel, 'z');
  const eMat = std(0xdc2626, { emissive: 0xef4444, emissiveIntensity: 0.05 });
  const bEstop = button(-0.94, 0.965, eMat, 0.045);

  const tower = group(root);
  cyl(0.012, 0.12, M.chrome, -0.94, 1.37, 0.36, tower);
  const tG = lamp(0x22c55e), tY = lamp(0xfacc15), tR = lamp(0xef4444);
  [tG, tY, tR].forEach((m, i) => cyl(0.038, 0.055, m, -0.94, 1.455 + i * 0.062, 0.36, tower));
  cyl(0.042, 0.035, M.darkSteel, -0.94, 1.635, 0.36, tower);
  const buzzRing = mesh(new THREE.TorusGeometry(0.065, 0.006, 8, 32), lamp(0xef4444), -0.94, 1.645, 0.36, tower);
  buzzRing.rotation.x = Math.PI / 2;

  // ───────── 右側 HMI / 銘牌 ─────────
  stand(1.18, 0.5);
  box(0.52, 0.52, 0.07, M.darkSteel, 1.18, 1.08, 0.36);
  const lcd = canvasTex(512, 384, () => {});
  plate(0.47, 0.35, lcd, 1.18, 1.03, 0.397);
  plate(0.47, 0.11, label(['四層貨梯工作站', 'CELL-AI · 額定 2000 kg']), 1.18, 1.275, 0.397);
  let lcdKey = '';
  const drawLcd = (d) => {
    const key = JSON.stringify(d);
    if (key === lcdKey) return;
    lcdKey = key;
    const g = lcd.g;
    g.fillStyle = d.alarm ? '#450a0a' : '#071a2b'; g.fillRect(0, 0, 512, 384);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = d.alarm ? '#fca5a5' : '#7dd3fc'; g.font = 'bold 44px sans-serif';
    g.fillText(d.status, 24, 58, 464);
    g.fillStyle = '#f8fafc'; g.font = 'bold 34px monospace';
    [`樓層  ${d.floor}`, `高度  ${d.h} m`, `趟次  ${d.trips}`].forEach((s, i) => g.fillText(s, 24, 112 + i * 44));
    [[`載重 ${d.load} kg`, d.load / 2500, d.load >= 2000 ? '#ef4444' : '#22c55e', 250],
     [`VFD ${d.spd} %`, d.spd / 100, '#38bdf8', 322]].forEach(([s, f, col, y]) => {
      g.fillStyle = '#f8fafc'; g.font = 'bold 30px monospace'; g.fillText(s, 24, y);
      g.fillStyle = '#334155'; g.fillRect(24, y + 12, 464, 22);
      g.fillStyle = col; g.fillRect(24, y + 12, 464 * Math.min(1, Math.max(0, f)), 22);
    });
    lcd.t.needsUpdate = true;
  };

  // 氣管 / 訊號管線
  tube([[-0.94, 0.86, 0.29], [-0.86, 0.4, 0.2], [-0.66, 0.065, 0.06], [-0.4, 0.065, -0.2]], 0.012, hoseBlue);
  tube([[1.18, 0.82, 0.31], [1.04, 0.35, 0.18], [0.84, 0.065, 0.02], [0.62, 0.08, -0.22]], 0.012, hoseBlue);
  tube([[0.6, 0.08, -0.27], [0.64, 1.4, -0.28], [0.63, TOP - 0.1, -0.27], [CX + 0.36, AY + 0.14, -0.04]], 0.012, hoseBlue);

  // 故障紅光環
  const faultMat = lamp(0xef4444);
  const faultRings = [[CX + 0.34, AY, 0, 0.14, 'x'], [-0.94, 0.965, 0.47, 0.085, 'z']].map(([x, y, z, r, a]) => {
    const t = mesh(new THREE.TorusGeometry(r, 0.01, 8, 40), faultMat, x, y, z);
    if (a === 'x') t.rotation.y = Math.PI / 2;
    t.visible = false;
    return t;
  });
  const faultBar = box(1.04, 0.022, 0.012, faultMat, CX, TOP, 0.5);
  faultBar.visible = false;

  // ───────── 點選綁定 ─────────
  [[panel, 'control_panel'], [hoist, 'hoist_drive'], [doorGrp, 'car_door'], [loadGrp, 'car_load_cell'],
   [encGrp, 'shaft_encoder'], [limitGrp, 'overtravel_limit'], [callGrp, 'landing_call_buttons'], [tower, 'tower_light']]
    .forEach(([o, id]) => ctx.registerPickable(o, id));

  root.traverse(o => {
    if (!o.isMesh) return;
    const clear = o.material.transparent === true;
    o.castShadow = !clear;
    o.receiveShadow = true;
  });

  // ───────── 即時更新 ─────────
  let dispH = null, dispDoor = 0, dispAng = 0;

  function update(state, dt = 0.016, elapsed = 0) {
    const c = state?.world?.custom ?? {};
    const I = state?.plc?.inputs ?? {};
    const O = state?.plc?.outputs ?? {};
    const bit = (src, k, def) => (src[k] === undefined ? def : !!src[k]);

    const h = Number(c.AI_CarHeightM ?? c.car_height_m ?? 0);
    const load = Number(c.AI_CarLoadKg ?? c.car_load_kg ?? 0);
    const spd = Number(c.AQ_DriveSpeedPct ?? c.drive_speed_pct ?? 0);
    const door = Number(c.door_open_pos ?? 0);
    const up = bit(O, 'Q_MotorUp', !!c.motor_up);
    const down = bit(O, 'Q_MotorDown', !!c.motor_down);
    const brake = bit(O, 'Q_BrakeRelease', !!c.brake_released);
    const locked = bit(I, 'I_DoorLockClosedOk', c.door_locked ?? true);
    const estopOk = bit(I, 'I_EStopOk', true);
    const limitOk = bit(I, 'I_OvertravelOk', true);
    const overload = !!c.overload || load >= 2000;
    const alarm = !estopOk || !limitOk || bit(O, 'Q_TowerRed', false);
    const blink = Math.sin(elapsed * 9) > 0;

    const a = Math.min(1, dt * 12);
    if (dispH === null || Math.abs(h - dispH) > 4) dispH = h;
    dispH += (h - dispH) * a;
    dispDoor += (Math.min(1, Math.max(0, door)) - dispDoor) * a;

    const y = yOf(dispH);
    car.position.y = y;
    reader.position.y = y + 0.08;
    const cwY = yOf(Math.max(0, 9 - dispH)) + 0.22;
    cwt.position.y = cwY;
    ropes.forEach(r => {
      const bottom = r.z > 0 ? y + CH + 0.035 : cwY + 0.18;
      const len = Math.max(0.01, AY - bottom);
      r.m.scale.y = len;
      r.m.position.y = bottom + len / 2;
    });
    if (Math.abs(y - cableY) > 0.012) rebuildCable(y);

    // 曳引輪、馬達、煞車
    sheave.rotation.x = (dispH * K) / SHEAVE_R;
    const target = Number(c.motor_angle_deg ?? 0) * Math.PI / 180;
    dispAng += Math.atan2(Math.sin(target - dispAng), Math.cos(target - dispAng)) * a;
    fan.rotation.x = dispAng;
    disc.rotation.x = dispAng;
    shoes.forEach(s => {
      const z = s.s * (brake ? 0.052 : 0.018);
      s.g.position.z += (z - s.g.position.z) * a;
    });
    setLamp(brakeLed, brake);
    setLamp(dirUp, up);
    setLamp(dirDn, down);

    // 轎門與層門
    const leafX = s => s * (CW / 2 - PW * (1 - 0.82 * dispDoor) / 2);
    const sx = 1 - 0.82 * dispDoor;
    carLeaves.forEach(l => { l.g.scale.x = sx; l.g.position.x = leafX(l.s); });
    landings.forEach((f, i) => {
      const here = Math.abs(dispH - f.h) <= 0.08;
      f.leaves.forEach(l => {
        l.g.scale.x = here ? sx : 1;
        l.g.position.x = CX + (here ? leafX(l.s) : l.s * (CW / 2 - PW / 2));
      });
      const pressed = bit(I, `I_CallF${i + 1}PB`, false);
      f.hold = pressed ? 0.6 : Math.max(0, f.hold - dt);
      setLamp(f.btnLed, f.hold > 0);
      f.btn.position.z = pressed ? 0.527 : 0.535;
      setLamp(f.hereLed, here);
    });
    setLamp(lockLed, locked);
    setLamp(unlockLed, !locked);

    // 貨物與荷重
    const n = Number(c.pallet_count ?? 1) > 0 ? Math.min(10, Math.ceil(load / 250)) : 0;
    cargo.visible = n > 0;
    boxes.forEach((b, i) => { b.visible = i < n; });
    setLamp(loadLed, load > 0 && !overload);
    if (overload) {
      loadLed.emissive.setHex(0xef4444);
      setLamp(loadLed, blink);
      carFrame.color.setHex(0xdc2626);
    } else {
      loadLed.emissive.setHex(0x22c55e);
      carFrame.color.setHex(0x3b82f6);
    }

    // 感測器與操作盤
    setLamp(encLed, up || down ? Math.sin(elapsed * 18) > -0.3 : true);
    setLamp(limitLed, limitOk);
    setLamp(limitBad, !limitOk);
    bStart.position.z = bit(I, 'I_StartPB', false) ? 0.437 : 0.448;
    bStop.position.z = bit(I, 'I_StopOk', true) ? 0.448 : 0.437;
    bReset.position.z = bit(I, 'I_ResetPB', false) ? 0.437 : 0.448;
    bEstop.position.z = estopOk ? 0.458 : 0.44;
    eMat.emissiveIntensity = !estopOk && blink ? 2.2 : 0.05;

    const buzzer = bit(O, 'Q_OverloadBuzzer', !!c.overload_buzzer) || bit(O, 'Q_Buzzer', false);
    setLamp(tG, bit(O, 'Q_TowerGreen', false));
    setLamp(tY, bit(O, 'Q_TowerYellow', false));
    setLamp(tR, bit(O, 'Q_TowerRed', false));
    buzzRing.visible = buzzer && blink;
    setLamp(buzzRing.material, buzzer);
    buzzRing.scale.setScalar(1 + 0.3 * ((elapsed * 3) % 1));

    faultRings.forEach(r => { r.visible = alarm; });
    faultBar.visible = alarm || overload;
    setLamp(faultMat, blink);

    const status = !estopOk ? '急停 E-STOP' : !limitOk ? '井道超程 ALARM' : alarm ? '故障 ALARM'
      : overload ? '超載 禁止關門' : up ? '▲ 上行中' : down ? '▼ 下行中'
      : bit(O, 'Q_DoorOpenCmd', !!c.door_open_cmd) && door < 0.99 ? '開門中'
      : bit(O, 'Q_DoorCloseCmd', !!c.door_close_cmd) ? '關門鎖閉中'
      : door > 0.5 ? '卸貨停留' : '待機 / 平層';
    const near = FLOORS.findIndex(f => Math.abs(h - f) <= 0.08);
    drawLcd({
      status, alarm,
      floor: near >= 0 ? `F${near + 1}` : '移動中',
      h: h.toFixed(2),
      trips: Number(c.completed_count ?? 0),
      load: Math.round(load),
      spd: Math.round(spd)
    });
  }

  function dispose() {
    root.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    ownMats.forEach(m => m.dispose());
    ownTex.forEach(t => t.dispose());
  }

  update({}, 0.016, 0);
  return { root, update, dispose };
}