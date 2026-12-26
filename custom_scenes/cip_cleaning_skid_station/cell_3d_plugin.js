function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const textures = [], ownMats = [], valves = [], routes = [], tanks = {};
  const UP = new THREE.Vector3(0, 1, 0);
  const P = (x, y, z) => ctx.toScenePos(x + 2.0, z, y);
  const clamp01 = v => Math.min(1, Math.max(0, v));

  // ---------- basic helpers ----------
  function mat(opts) { const m = new THREE.MeshStandardMaterial(opts); ownMats.push(m); return m; }
  function mesh(geo, material, x, y, z, parent = root) {
    const m = new THREE.Mesh(geo, material);
    m.position.copy(P(x, y, z));
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  }
  const box = (w, h, d, m, x, y, z, p) => mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z, p);
  const cyl = (rt, rb, h, m, x, y, z, p, seg = 28) => mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m, x, y, z, p);
  const ball = (r, m, x, y, z, p) => mesh(new THREE.SphereGeometry(r, 18, 14), m, x, y, z, p);
  const group = (name, parent = root) => { const g = new THREE.Group(); g.name = name; parent.add(g); return g; };
  function rod(a, b, r, m, parent) {
    const va = P(...a), vb = P(...b), d = vb.clone().sub(va);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 16), m);
    c.position.copy(va).addScaledVector(d, 0.5);
    c.quaternion.setFromUnitVectors(UP, d.normalize());
    c.castShadow = true; c.receiveShadow = true;
    parent.add(c);
    return c;
  }
  function pipe(points, parent = root, r = 0.021, m = M.stainless) {
    for (let i = 1; i < points.length; i++) {
      rod(points[i - 1], points[i], r, m, parent);
      if (i < points.length - 1) ball(r * 1.18, m, ...points[i], parent);
    }
  }
  function hose(points, parent) {
    const curve = new THREE.CatmullRomCurve3(points.map(p => P(...p)));
    const h = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.007, 8), M.industrialBlue);
    h.castShadow = true; parent.add(h);
  }
  const ledMat = color => mat({ color: 0x1f2937, emissive: color, emissiveIntensity: 0.08, roughness: 0.3 });
  const lit = (m, on) => { m.emissiveIntensity = on ? 2.2 : 0.08; };

  function screen(w, h, cw, ch, x, y, z, parent) {
    const canvas = document.createElement('canvas');
    canvas.width = cw; canvas.height = ch;
    const g = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    textures.push(tex);
    const m = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    ownMats.push(m);
    mesh(new THREE.PlaneGeometry(w, h), m, x, y, z, parent);
    let last = null;
    return { set(key, draw) { if (key === last) return; last = key; draw(g, cw, ch); tex.needsUpdate = true; } };
  }
  function label(title, sub, w, h, x, y, z, parent, bg = '#d5dbe3') {
    box(w + 0.012, h + 0.012, 0.008, M.darkSteel, x, y, z - 0.006, parent);
    screen(w, h, 512, Math.round(512 * h / w), x, y, z, parent).set('once', (g, cw, ch) => {
      g.fillStyle = bg; g.fillRect(0, 0, cw, ch);
      g.strokeStyle = '#1f2937'; g.lineWidth = 6; g.strokeRect(5, 5, cw - 10, ch - 10);
      g.fillStyle = '#111827'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `bold ${Math.floor(ch * 0.38)}px sans-serif`; g.fillText(title, cw / 2, ch * 0.36, cw - 24);
      g.font = `${Math.floor(ch * 0.23)}px sans-serif`; g.fillText(sub, cw / 2, ch * 0.73, cw - 24);
    });
  }

  // ---------- skid frame, leveling feet, hazard strip ----------
  [-0.27, 0.54].forEach(z => box(2.76, 0.05, 0.045, M.darkSteel, 0.14, 0.075, z));
  [-1.22, -0.39, 0.66, 1.50].forEach(x => {
    box(0.045, 0.05, 0.81, M.darkSteel, x, 0.075, 0.135);
    [-0.265, 0.535].forEach(z => {
      cyl(0.034, 0.038, 0.016, M.darkSteel, x, 0.008, z);
      cyl(0.012, 0.012, 0.038, M.chrome, x, 0.033, z);
    });
  });
  for (let i = 0; i < 22; i++) {
    box(0.064, 0.012, 0.047, i % 2 ? M.darkSteel : M.safetyYellow, -1.19 + i * 0.126, 0.106, 0.54);
  }
  label('CELL-AI · CIP-01', '食品製藥級 CIP 原位清洗撬裝工作站', 0.72, 0.092, -0.55, 0.066, 0.57, root);

  // ---------- storage tanks with sight windows ----------
  const shellMat = M.stainless.clone(); shellMat.side = THREE.DoubleSide; ownMats.push(shellMat);
  const glassMat = mat({ color: 0xcfefff, transparent: true, opacity: 0.18, roughness: 0.05, depthWrite: false, side: THREE.DoubleSide });

  function vessel(g, x, z, r, y0, h, windowAngle, liquidColor) {
    mesh(new THREE.CylinderGeometry(r, r, h, 40, 1, true, windowAngle / 2, Math.PI * 2 - windowAngle), shellMat, x, y0 + h / 2, z, g);
    const win = mesh(new THREE.CylinderGeometry(r, r, h, 20, 1, true, -windowAngle / 2, windowAngle), glassMat, x, y0 + h / 2, z, g);
    win.castShadow = false;
    [y0, y0 + h].forEach(y => {
      const ring = mesh(new THREE.TorusGeometry(r, 0.01, 8, 40), M.chrome, x, y, z, g);
      ring.rotation.x = Math.PI / 2;
    });
    const top = mesh(new THREE.SphereGeometry(r, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.stainless, x, y0 + h, z, g);
    top.scale.y = 0.34;
    cyl(r, 0.045, 0.09, M.stainless, x, y0 - 0.045, z, g);
    const lm = mat({ color: liquidColor, emissive: liquidColor, emissiveIntensity: 0.22, transparent: true, opacity: 0.82, roughness: 0.15 });
    const geo = new THREE.CylinderGeometry(r - 0.012, r - 0.012, 1, 32);
    geo.translate(0, 0.5, 0);
    const liquid = mesh(geo, lm, x, y0 + 0.006, z, g);
    for (let i = 1; i < 5; i++) box(0.04, 0.004, 0.004, M.darkSteel, x + 0.02, y0 + h * i / 5, z + r + 0.002, g);
    [-1, 1].forEach(sx => [-1, 1].forEach(sz => {
      const lx = x + sx * r * 0.72, lz = z + sz * r * 0.72;
      cyl(0.016, 0.016, y0 - 0.08, M.anodizedAlu, lx, (y0 + 0.08) / 2, lz, g);
      box(0.06, 0.016, 0.06, M.darkSteel, lx, 0.108, lz, g);
      // ground pad under each leg
      cyl(0.025, 0.03, 0.05, M.darkSteel, lx, 0.025, lz, g);
    }));
    return { liquid, h: h - 0.02 };
  }

  [['water', 'clean_water_tank', -1.04, 0.19, 0x38bdf8, '清水槽', 'T-101 WATER'],
   ['caustic', 'caustic_heating_tank', -0.60, 0.19, 0xfacc15, '鹼洗加熱槽', 'T-102 NaOH'],
   ['acid', 'acid_tank', -0.17, 0.175, 0xf4587a, '酸洗槽', 'T-103 HNO₃']].forEach(([key, id, x, r, color, name, tag]) => {
    const g = group(id);
    tanks[key] = vessel(g, x, -0.06, r, 0.60, 0.68, 0.85, color);
    tanks[key].group = g; tanks[key].x = x;
    label(name, tag, 0.22, 0.075, x, 1.235, -0.06 + r + 0.012, g);
    ctx.registerPickable(g, id);
  });

  // water tank level switch (I_TankLevelOk)
  const levelLed = ledMat(0x22c55e);
  cyl(0.022, 0.022, 0.04, M.darkSteel, -1.18, 0.74, 0.07, tanks.water.group);
  ball(0.019, levelLed, -1.18, 0.775, 0.07, tanks.water.group);

  // ---------- caustic steam heating + dial thermometer ----------
  const cg = tanks.caustic.group;
  const heatMat = mat({ color: 0x9a6b52, metalness: 0.7, roughness: 0.3, emissive: 0xff3b0a, emissiveIntensity: 0 });
  [0.64, 0.69, 0.74].forEach(y => {
    const coil = mesh(new THREE.TorusGeometry(0.202, 0.012, 8, 48), heatMat, -0.60, y, -0.06, cg);
    coil.rotation.x = Math.PI / 2;
  });
  pipe([[-0.385, 0.10, 0.14], [-0.385, 0.86, 0.14], [-0.385, 0.86, 0.02], [-0.45, 0.74, -0.01]], cg, 0.016, M.anodizedAlu);
  box(0.07, 0.025, 0.07, M.darkSteel, -0.385, 0.112, 0.14, cg);

  cyl(0.009, 0.009, 0.17, M.chrome, -0.60, 1.40, 0.05, cg);
  const dialBody = cyl(0.083, 0.083, 0.035, M.stainless, -0.60, 1.51, 0.05, cg);
  dialBody.rotation.x = Math.PI / 2;
  screen(0.11, 0.11, 256, 256, -0.60, 1.51, 0.069, cg).set('dial', g => {
    g.fillStyle = '#f8fafc'; g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#111827'; g.strokeStyle = '#111827'; g.textAlign = 'center';
    g.font = 'bold 24px sans-serif';
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (0.75 + 0.15 * i), c = Math.cos(a), s = Math.sin(a);
      g.lineWidth = 4; g.beginPath(); g.moveTo(128 + c * 100, 128 + s * 100); g.lineTo(128 + c * 118, 128 + s * 118); g.stroke();
      if (i % 2 === 0) g.fillText(String(i * 10), 128 + c * 76, 136 + s * 76);
    }
    g.fillText('°C  TI-102', 128, 212);
  });
  const needleGeo = new THREE.BoxGeometry(0.006, 0.047, 0.003);
  needleGeo.translate(0, 0.019, 0);
  const needle = mesh(needleGeo, M.safetyOrange, -0.60, 1.51, 0.073, cg);

  // ---------- pneumatic shut-off valves ----------
  function valve(key, x, y, z, axis, parent) {
    const body = ball(0.042, M.stainless, x, y, z, parent);
    body.scale.setScalar(1.05);
    [-0.045, 0.045].forEach(o => {
      const f = cyl(0.041, 0.041, 0.014, M.chrome, x + (axis === 'x' ? o : 0), y + (axis === 'y' ? o : 0), z, parent);
      if (axis === 'x') f.rotation.z = Math.PI / 2;
    });
    rod([x, y, z + 0.025], [x, y, z + 0.065], 0.015, M.chrome, parent);
    rod([x, y, z + 0.06], [x, y, z + 0.108], 0.046, M.anodizedAlu, parent);
    rod([x, y, z + 0.108], [x, y, z + 0.118], 0.038, M.safetyOrange, parent);
    const flag = box(0.072, 0.015, 0.01, M.safetyYellow, x, y, z + 0.124, parent);
    const led = ledMat(0x22c55e);
    ball(0.013, led, x, y + 0.055, z + 0.085, parent);
    hose([[x + 0.035, y, z + 0.085], [x + 0.085, y - 0.04, z + 0.08], [x + 0.075, 0.1, z + 0.04]], parent);
    valves.push({ key, flag, led, axis, pos: 0 });
  }
  [['water', 'water_valve', -1.04], ['caustic', 'caustic_valve', -0.60], ['acid', 'acid_valve', -0.17]].forEach(([key, id, x]) => {
    const g = group(id);
    valve(key + '_valve_pos', x, 0.34, 0.22, 'y', g);
    ctx.registerPickable(g, id);
  });
  valve('heat_valve_pos', -0.385, 0.52, 0.14, 'y', cg);
  const drainG = group('drain_valve');
  valve('drain_valve_pos', 1.44, 0.25, 0.44, 'y', drainG);
  pipe([[1.34, 0.42, 0.44], [1.44, 0.42, 0.44], [1.44, 0.06, 0.44]], drainG);
  cyl(0.05, 0.035, 0.05, M.darkSteel, 1.44, 0.025, 0.44, drainG);
  ctx.registerPickable(drainG, 'drain_valve');
  const airG = group('air_purge_valve');
  valve('air_purge_valve_pos', 0.40, 0.56, 0.40, 'x', airG);
  pipe([[0.28, 0.56, 0.40], [0.56, 0.56, 0.40]], airG, 0.016);
  hose([[0.56, 0.56, 0.40], [0.66, 0.46, 0.36], [0.66, 0.25, 0.26], [0.66, 0.1, 0.20]], airG);

  // ---------- target reactor ----------
  const rg = group('target_reactor');
  const RX = 1.08, RZ = 0.08;
  const reactor = vessel(rg, RX, RZ, 0.27, 0.66, 0.62, 1.9, 0x38bdf8);
  const soilMat = mat({ color: 0x5b3413, roughness: 0.95, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false });
  for (let i = 0; i < 18; i++) {
    const a = Math.PI + ((i * 0.618) % 1 - 0.5) * 2.2;
    const s = mesh(new THREE.CircleGeometry(0.022 + (i % 4) * 0.009, 10), soilMat,
      RX + Math.sin(a) * 0.262, 0.71 + ((i * 0.377) % 1) * 0.5, RZ + Math.cos(a) * 0.262, rg);
    s.rotation.y = a + Math.PI; s.castShadow = false;
  }
  const spray = group('spray_ball', rg);
  spray.position.copy(P(RX, 1.15, RZ));
  const sphereM = new THREE.Mesh(new THREE.SphereGeometry(0.043, 20, 14), M.chrome);
  sphereM.castShadow = true; spray.add(sphereM);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const hole = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), M.darkSteel);
    hole.position.set(Math.cos(a) * 0.041, i % 2 ? 0.012 : -0.012, Math.sin(a) * 0.041);
    spray.add(hole);
  }
  const dropMat = mat({ color: 0x7dd3fc, emissive: 0x38bdf8, emissiveIntensity: 0.9, transparent: true, opacity: 0.85 });
  const dropGeo = new THREE.SphereGeometry(0.008, 6, 4);
  const drops = [];
  for (let i = 0; i < 72; i++) {
    const d = new THREE.Mesh(dropGeo, dropMat);
    d.visible = false; rg.add(d); drops.push(d);
  }
  label('R-201 目標反應槽', 'SS316L · CIP TARGET', 0.27, 0.07, RX, 1.245, RZ + 0.283, rg);
  const cleanScreen = screen(0.30, 0.085, 384, 108, RX, 0.575, RZ + 0.29, rg);
  box(0.315, 0.10, 0.012, M.darkSteel, RX, 0.575, RZ + 0.282, rg);

  // ---------- centrifugal pumps ----------
  function pump(headX, dir, z, name) {
    const g = group(name, rg);
    const at = o => headX + dir * o;
    const alongX = m => { m.rotation.z = Math.PI / 2; return m; };
    box(0.34, 0.025, 0.17, M.darkSteel, at(0.14), 0.112, z, g);
    box(0.20, 0.04, 0.10, M.darkSteel, at(0.17), 0.14, z, g);
    [0.02, 0.26].forEach(o => cyl(0.025, 0.03, 0.10, M.darkSteel, at(o), 0.05, z, g));
    alongX(cyl(0.085, 0.085, 0.06, M.stainless, headX, 0.22, z, g));
    const v = mesh(new THREE.TorusGeometry(0.07, 0.022, 10, 32), M.stainless, headX, 0.22, z, g);
    v.rotation.y = Math.PI / 2;
    alongX(cyl(0.022, 0.022, 0.05, M.chrome, at(0.055), 0.22, z, g));
    alongX(cyl(0.065, 0.065, 0.15, M.industrialBlue, at(0.16), 0.22, z, g));
    for (let i = 0; i < 6; i++) alongX(cyl(0.074, 0.074, 0.007, M.industrialBlue, at(0.105 + i * 0.022), 0.22, z, g));
    box(0.06, 0.035, 0.05, M.darkSteel, at(0.16), 0.30, z, g);
    const fan = group('fan', g);
    fan.position.copy(P(at(0.255), 0.22, z));
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.062, 0.018), M.safetyOrange);
      blade.rotation.x = i * Math.PI / 2;
      blade.position.set(0, Math.cos(blade.rotation.x) * 0.031, Math.sin(blade.rotation.x) * 0.031);
      blade.castShadow = true; fan.add(blade);
    }
    const guard = mesh(new THREE.TorusGeometry(0.068, 0.006, 8, 28), M.darkSteel, at(0.27), 0.22, z, g);
    guard.rotation.y = Math.PI / 2;
    const led = ledMat(0x22c55e);
    ball(0.015, led, at(0.16), 0.325, z, g);
    return { fan, led };
  }
  const supplyPump = pump(0.29, 1, 0.40, 'supply_pump');
  const returnPump = pump(1.04, -1, 0.44, 'return_pump');
  ctx.registerPickable(rg, 'target_reactor');

  // ---------- process piping with animated flow collars ----------
  const collarGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.026, 14);
  function route(kind, points, parent = root, draw = true) {
    if (draw) pipe(points, parent);
    const pts = points.map(p => P(...p));
    const lens = pts.slice(1).map((p, i) => p.distanceTo(pts[i]));
    const total = lens.reduce((a, b) => a + b, 0);
    const material = mat({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.8 });
    const beads = [];
    for (let i = 0; i < Math.max(1, Math.floor(total / 0.16)); i++) {
      const b = new THREE.Mesh(collarGeo, material);
      b.visible = false; root.add(b); beads.push(b);
    }
    routes.push({ kind, pts, lens, total, material, beads });
  }
  route('dropW', [[-1.04, 0.52, -0.06], [-1.04, 0.45, -0.06], [-1.04, 0.45, 0.22], [-1.04, 0.22, 0.22]]);
  route('dropC', [[-0.60, 0.52, -0.06], [-0.60, 0.45, -0.06], [-0.60, 0.45, 0.22], [-0.60, 0.22, 0.22]]);
  route('dropA', [[-0.17, 0.52, -0.06], [-0.17, 0.45, -0.06], [-0.17, 0.45, 0.22], [-0.17, 0.22, 0.22]]);
  route('headW', [[-1.04, 0.22, 0.22], [-0.60, 0.22, 0.22]]);
  route('headWC', [[-0.60, 0.22, 0.22], [-0.17, 0.22, 0.22]]);
  route('supply', [[-0.17, 0.22, 0.22], [0.10, 0.22, 0.22], [0.10, 0.22, 0.40], [0.27, 0.22, 0.40]]);
  route('supply', [[0.28, 0.29, 0.40], [0.28, 1.52, 0.40], [0.28, 1.52, RZ], [RX, 1.52, RZ], [RX, 1.17, RZ]]);
  route('return', [[RX, 0.57, RZ], [RX, 0.22, RZ], [1.18, 0.22, RZ], [1.18, 0.22, 0.44], [1.07, 0.22, 0.44]], rg);
  route('return', [[1.04, 0.30, 0.44], [1.04, 0.42, 0.44], [1.34, 0.42, 0.44]], rg);
  route('drain', [[1.34, 0.42, 0.44], [1.44, 0.42, 0.44], [1.44, 0.06, 0.44]], root, false);
  route('back', [[1.34, 0.42, 0.44], [1.34, 0.42, -0.26], [1.34, 1.64, -0.26], [-0.17, 1.64, -0.26]]);
  route('backWC', [[-0.17, 1.64, -0.26], [-0.60, 1.64, -0.26]]);
  route('backW', [[-0.60, 1.64, -0.26], [-1.04, 1.64, -0.26]]);
  [['retW', -1.04], ['retC', -0.60], ['retA', -0.17]].forEach(([k, x]) =>
    route(k, [[x, 1.64, -0.26], [x, 1.64, -0.06], [x, 1.33, -0.06]]));

  // ---------- conductivity / temperature transmitters ----------
  function transmitter(y) {
    pipe([[0.28, y, 0.40], [0.37, y, 0.40]], root, 0.014);
    box(0.27, 0.19, 0.07, M.anodizedAlu, 0.50, y, 0.39);
    box(0.25, 0.17, 0.006, M.darkSteel, 0.50, y, 0.428);
    return screen(0.23, 0.15, 368, 240, 0.50, y, 0.433, root);
  }
  const condScreen = transmitter(1.16);
  const tempScreen = transmitter(0.87);
  function readout(g, tag, value, unit, frac, color) {
    g.fillStyle = '#07131f'; g.fillRect(0, 0, 368, 240);
    g.textAlign = 'center'; g.fillStyle = '#cbd5e1'; g.font = 'bold 32px sans-serif'; g.fillText(tag, 184, 42);
    g.fillStyle = color; g.font = 'bold 90px monospace'; g.fillText(value, 184, 137);
    g.font = '28px sans-serif'; g.fillText(unit, 184, 180);
    g.fillStyle = '#1e293b'; g.fillRect(24, 200, 320, 22);
    g.fillStyle = color; g.fillRect(24, 200, 320 * clamp01(frac), 22);
  }
  const flowLed = ledMat(0x22d3ee);
  cyl(0.036, 0.036, 0.06, M.darkSteel, 0.28, 1.38, 0.40);
  ball(0.019, flowLed, 0.28, 1.38, 0.445);

  // ---------- status mast and fault rings ----------
  cyl(0.014, 0.014, 0.62, M.anodizedAlu, 0.66, 0.41, 0.52);
  box(0.06, 0.012, 0.05, M.darkSteel, 0.66, 0.106, 0.52);
  const runLed = ledMat(0x22c55e), doneLed = ledMat(0x3b82f6), faultLed = ledMat(0xef4444);
  [runLed, doneLed, faultLed].forEach((m, i) => cyl(0.027, 0.027, 0.036, m, 0.66, 0.74 + i * 0.042, 0.52));
  const faultRings = [[-0.60, -0.06, 0.225], [RX, RZ, 0.31]].map(([x, z, r]) => {
    const ring = mesh(new THREE.TorusGeometry(r, 0.012, 8, 48), faultLed, x, 0.95, z);
    ring.rotation.x = Math.PI / 2; ring.visible = false;
    return ring;
  });

  // ---------- live update ----------
  const MEDIA = { water: 0x38bdf8, caustic: 0xfacc15, acid: 0xf4587a, air: 0xf1f5f9 };
  let flowDist = 0, sprayPhase = 0;
  const smooth = { water: 0.85, caustic: 0.8, acid: 0.8, reactor: 0 };

  function update(state, dt = 0.016, elapsed = 0) {
    const c = state?.world?.custom ?? {};
    const out = state?.plc?.outputs ?? {};
    const step = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    const k = 1 - Math.exp(-step * 10);
    const num = key => Number(c[key] ?? 0);

    Object.keys(smooth).forEach(key => {
      smooth[key] += (clamp01(num(key + '_level_pct') / 100) - smooth[key]) * k;
      const t = key === 'reactor' ? reactor : tanks[key];
      t.liquid.visible = smooth[key] > 0.003;
      t.liquid.scale.y = Math.max(0.001, t.h * smooth[key]);
    });

    valves.forEach(v => {
      v.pos += (clamp01(num(v.key)) - v.pos) * k;
      // open: indicator in line with the pipe; closed: across it
      v.flag.rotation.z = v.axis === 'y' ? v.pos * Math.PI / 2 : (1 - v.pos) * Math.PI / 2;
      lit(v.led, v.pos > 0.5);
    });

    const supplyOn = !!c.supply_pump_on, returnOn = !!c.return_pump_on;
    supplyPump.fan.rotation.x += num('supply_pump_speed') * step * 17;
    returnPump.fan.rotation.x += num('return_pump_speed') * step * 17;
    lit(supplyPump.led, supplyOn); lit(returnPump.led, returnOn);

    const airOn = num('air_purge_valve_pos') > 0.5;
    const name = String(c.active_media ?? 'none').toLowerCase();
    let media = ['caustic', 'acid', 'water'].find(m => name.includes(m)) ?? null;
    if (airOn) media = 'air';
    const color = MEDIA[media] ?? MEDIA.water;
    const feeding = supplyOn && num('flow_pct') > 5;
    const supplying = feeding || airOn;
    const returning = returnOn && (num('line_liquid_pct') > 2 || num('reactor_level_pct') > 1);
    const draining = num('drain_valve_pos') > 0.5 && (returning || num('reactor_level_pct') > 0.5 || airOn);
    const recirc = returning && num('drain_valve_pos') <= 0.5;
    const W = media === 'water', C = media === 'caustic', A = media === 'acid';
    const active = {
      dropW: feeding && W, dropC: feeding && C, dropA: feeding && A,
      headW: feeding && W, headWC: feeding && (W || C), supply: supplying,
      return: returning, drain: draining, back: recirc && (W || C || A),
      backWC: recirc && (W || C), backW: recirc && W,
      retW: recirc && W, retC: recirc && C, retA: recirc && A
    };
    flowDist += step * 0.45;
    routes.forEach(r => {
      const on = !!active[r.kind];
      if (on) { r.material.color.setHex(color); r.material.emissive.setHex(color); }
      r.beads.forEach((b, i) => {
        b.visible = on;
        if (!on) return;
        let d = (flowDist + i * r.total / r.beads.length) % r.total, s = 0;
        while (s < r.lens.length - 1 && d > r.lens[s]) d -= r.lens[s++];
        b.position.lerpVectors(r.pts[s], r.pts[s + 1], clamp01(d / r.lens[s]));
        b.quaternion.setFromUnitVectors(UP, r.pts[s + 1].clone().sub(r.pts[s]).normalize());
      });
    });
    reactor.liquid.material.color.setHex(media && !airOn ? color : MEDIA.water);
    reactor.liquid.material.emissive.copy(reactor.liquid.material.color);

    // spray ball and droplets
    if (supplying) { spray.rotation.y += step * 7; sprayPhase += step * 1.8; }
    dropMat.color.setHex(color); dropMat.emissive.setHex(color);
    drops.forEach((d, i) => {
      d.visible = supplying;
      if (!supplying) return;
      const t = (sprayPhase + i * 0.137) % 1;
      const a = (i % 12) * Math.PI / 6 + spray.rotation.y * 0.35;
      const rad = 0.04 + t * 0.205;
      d.position.copy(P(RX + Math.cos(a) * rad, 1.15 + ((i % 3) - 1) * 0.08 * t - 0.26 * t * t, RZ + Math.sin(a) * rad));
    });
    soilMat.opacity = clamp01(num('soil_pct') / 100);

    // heating and instruments
    const heating = num('heat_valve_pos') > 0.5;
    heatMat.emissiveIntensity = heating ? 1.5 + Math.sin(elapsed * 6) * 0.5 : 0;
    const tankTemp = Number(c.caustic_tank_temp_c ?? 25);
    needle.rotation.z = Math.PI * 0.75 - clamp01(tankTemp / 100) * Math.PI * 1.5;
    const cond = num('conductivity_ms'), temp = num('supply_temp_c');
    condScreen.set(cond.toFixed(1), g => readout(g, 'CIT-201 電導度', cond.toFixed(1), 'mS/cm (0-100)', cond / 100, '#34d399'));
    tempScreen.set(temp.toFixed(1), g => readout(g, 'TIT-201 供液溫度', temp.toFixed(1), '°C (0-100)', temp / 100, '#fb923c'));
    const clean = Math.round(num('cleanliness_pct')), count = num('completed_count');
    cleanScreen.set(`${clean}|${count}`, g => {
      g.fillStyle = '#07131f'; g.fillRect(0, 0, 384, 108);
      g.fillStyle = clean >= 99 ? '#4ade80' : '#fbbf24'; g.textAlign = 'center';
      g.font = 'bold 40px sans-serif'; g.fillText(`潔淨度 ${clean}%`, 192, 48);
      g.fillRect(20, 68, 344 * clamp01(clean / 100), 12);
      g.fillStyle = '#cbd5e1'; g.font = '20px sans-serif'; g.fillText(`完成批次 ${count}`, 192, 101);
    });

    lit(levelLed, !!c.tank_level_ok);
    lit(flowLed, !!c.supply_flow_ok);
    const fault = !!(c.fault || out.Q_TowerRed || out.Q_Alarm);
    const blink = Math.sin(elapsed * 8) > 0;
    lit(runLed, !!c.cycle_active && !fault);
    lit(doneLed, !c.cycle_active && count > 0 && !fault);
    lit(faultLed, fault && blink);
    faultRings.forEach(r => { r.visible = fault && blink; });
  }

  function dispose() {
    const shared = new Set(Object.values(M));
    root.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && !shared.has(o.material)) o.material.dispose();
    });
    ownMats.forEach(m => m.dispose());
    textures.forEach(t => t.dispose());
  }

  return { root, update, dispose };
}