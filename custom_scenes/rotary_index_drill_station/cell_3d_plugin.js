function buildCustomCell(THREE, ctx) {
  const M = ctx.materials;
  const root = new THREE.Group();

  // ---------- helpers ----------
  function box(w, h, d, mat, x, y, z, parent) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    (parent || root).add(m);
    return m;
  }
  function cyl(rt, rb, h, mat, x, y, z, parent, seg) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 32), mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    (parent || root).add(m);
    return m;
  }
  function nameplate(text, sub, w, h) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = Math.round(512 * h / w);
    const g = cv.getContext('2d');
    g.fillStyle = '#1b2230'; g.fillRect(0, 0, cv.width, cv.height);
    g.strokeStyle = '#94a3b8'; g.lineWidth = 6; g.strokeRect(6, 6, cv.width - 12, cv.height - 12);
    g.fillStyle = '#e2e8f0'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center';
    g.fillText(text, cv.width / 2, cv.height * 0.48);
    g.fillStyle = '#facc15'; g.font = '32px sans-serif';
    g.fillText(sub, cv.width / 2, cv.height * 0.82);
    const tex = new THREE.CanvasTexture(cv);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ map: tex, metalness: 0.3, roughness: 0.5 }));
  }
  function ledMat(color) {
    return new THREE.MeshStandardMaterial({
      color: 0x222222, emissive: color, emissiveIntensity: 0.05, roughness: 0.4
    });
  }
  function hose(points, color, parent) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const m = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 24, 0.008, 8, false),
      new THREE.MeshStandardMaterial({ color: color || 0x2563eb, roughness: 0.5, metalness: 0.1 })
    );
    m.castShadow = true;
    (parent || root).add(m);
    return m;
  }

  // ---------- layout constants (scene coords, all within safe zone) ----------
  const CX = 0.15, CZ = 0.12;
  const R = 0.38;
  const TABLE_Y = 0.78;
  const stAng = [Math.PI, Math.PI / 2, 0, -Math.PI / 2];
  const stPos = stAng.map((a) => new THREE.Vector3(CX + Math.cos(a) * R, 0, CZ + Math.sin(a) * R));

  // ---------- base pedestal ----------
  const base = new THREE.Group();
  root.add(base);
  box(1.4, 0.05, 1.3, M.darkSteel, CX, 0.05, CZ, base);
  [[-0.62, -0.57], [0.62, -0.57], [-0.62, 0.57], [0.62, 0.57]].forEach(([dx, dz]) => {
    cyl(0.04, 0.05, 0.03, M.stainless, CX + dx, 0.015, CZ + dz, base);
    cyl(0.02, 0.02, 0.05, M.chrome, CX + dx, 0.055, CZ + dz, base);
  });
  box(1.25, 0.06, 1.15, M.anodizedAlu, CX, 0.105, CZ, base);
  cyl(0.2, 0.24, 0.56, M.darkSteel, CX, 0.42, CZ, base);
  cyl(0.26, 0.26, 0.04, M.industrialBlue, CX, 0.72, CZ, base);
  const motor = new THREE.Group();
  base.add(motor);
  cyl(0.07, 0.07, 0.26, M.industrialBlue, 0, 0, 0, motor);
  cyl(0.075, 0.075, 0.03, M.stainless, 0, 0.14, 0, motor);
  motor.rotation.z = Math.PI / 2;
  motor.position.set(CX + 0.3, 0.32, CZ + 0.16);
  const np = nameplate('CELL-AI', '4-STATION INDEX DRILL', 0.42, 0.14);
  np.position.set(CX, 0.12, CZ + 0.585);
  root.add(np);

  // ---------- rotary table ----------
  const tableGroup = new THREE.Group();
  tableGroup.position.set(CX, TABLE_Y, CZ);
  root.add(tableGroup);
  const disc = cyl(0.52, 0.52, 0.05, M.stainless, 0, 0, 0, tableGroup, 64);
  cyl(0.55, 0.55, 0.025, M.safetyYellow, 0, -0.03, 0, tableGroup, 64);
  cyl(0.1, 0.1, 0.06, M.darkSteel, 0, 0.04, 0, tableGroup);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const mk = box(0.02, 0.006, 0.14, M.safetyOrange, Math.cos(a) * 0.3, 0.03, Math.sin(a) * 0.3, tableGroup);
    mk.rotation.y = -a;
  }

  const slotBase = [Math.PI, Math.PI / 2, 0, -Math.PI / 2];
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const a = slotBase[i];
    const fx = new THREE.Group();
    fx.position.set(Math.cos(a) * R, 0.04, Math.sin(a) * R);
    tableGroup.add(fx);
    cyl(0.075, 0.085, 0.03, M.darkSteel, 0, 0, 0, fx);
    box(0.025, 0.05, 0.1, M.anodizedAlu, 0.06, 0.04, 0, fx);
    box(0.025, 0.05, 0.1, M.anodizedAlu, -0.06, 0.04, 0, fx);
    const part = new THREE.Group();
    const body = cyl(0.05, 0.05, 0.08, M.anodizedAlu, 0, 0.075, 0, part, 24);
    const hole = cyl(0.012, 0.012, 0.082,
      new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.9 }), 0, 0.075, 0, part, 16);
    hole.visible = false;
    fx.add(part);
    part.visible = false;
    parts.push({ g: part, body, hole });
  }

  // ---------- STATION 1 : clamp / loading (-X side) ----------
  const s1 = new THREE.Group();
  root.add(s1);
  s1.position.set(stPos[0].x - 0.2, 0, stPos[0].z);
  box(0.16, 0.16, 0.2, M.darkSteel, 0, 0.19, 0, s1);
  box(0.2, 0.05, 0.25, M.darkSteel, 0, 0.14, 0, s1);
  cyl(0.03, 0.03, 0.62, M.stainless, 0, 0.55, 0, s1);
  const clampBody = cyl(0.04, 0.04, 0.16, M.industrialBlue, 0.1, 0.84, 0, s1);
  clampBody.rotation.z = Math.PI / 2;
  const clampRod = cyl(0.012, 0.012, 0.18, M.chrome, 0.2, 0.84, 0, s1);
  clampRod.rotation.z = Math.PI / 2;
  const clampHead = box(0.03, 0.07, 0.09, M.safetyOrange, 0.3, 0.84, 0, s1);
  const s1Led = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), ledMat(0x22c55e));
  s1Led.position.set(-0.02, 0.94, 0.12); s1.add(s1Led);
  cyl(0.014, 0.014, 0.06, M.stainless, -0.02, 0.9, 0.12, s1);
  const chute = box(0.22, 0.02, 0.14, M.stainless, -0.14, 0.72, 0, s1);
  chute.rotation.z = -0.2;
  box(0.22, 0.04, 0.01, M.stainless, -0.14, 0.75, 0.07, s1);
  box(0.22, 0.04, 0.01, M.stainless, -0.14, 0.75, -0.07, s1);
  const stockGroup = new THREE.Group();
  stockGroup.position.set(-0.26, 0.82, 0);
  s1.add(stockGroup);
  const stockCubes = [];
  for (let i = 0; i < 12; i++) {
    stockCubes.push(cyl(0.03, 0.03, 0.03, M.anodizedAlu, 0, i * 0.035 - 0.05, 0, stockGroup, 16));
  }
  box(0.09, 0.4, 0.09, M.glass, 0, 0.15, 0, stockGroup);
  box(0.12, 0.02, 0.12, M.darkSteel, 0, -0.06, 0, stockGroup);
  const np1 = nameplate('ST1', 'LOAD / CLAMP', 0.2, 0.07);
  np1.position.set(0.0, 0.25, 0.103); s1.add(np1);

  // ---------- STATION 2 : drill spindle (+Z side) ----------
  const s2 = new THREE.Group();
  root.add(s2);
  s2.position.set(stPos[1].x, 0, stPos[1].z + 0.2);
  box(0.18, 0.05, 0.22, M.darkSteel, 0, 0.04, 0, s2);
  box(0.12, 1.02, 0.1, M.anodizedAlu, 0, 0.57, 0.1, s2);
  cyl(0.012, 0.012, 0.95, M.chrome, -0.04, 0.58, 0.03, s2);
  cyl(0.012, 0.012, 0.95, M.chrome, 0.04, 0.58, 0.03, s2);
  box(0.22, 0.05, 0.14, M.darkSteel, 0, 1.12, 0.06, s2);
  const carriage = new THREE.Group();
  s2.add(carriage);
  const CAR_UP = 1.0, CAR_TRAVEL = 0.22;
  carriage.position.set(0, CAR_UP, 0.0);
  box(0.16, 0.12, 0.1, M.safetyOrange, 0, 0, 0.0, carriage);
  cyl(0.065, 0.065, 0.16, M.industrialBlue, 0, 0.14, -0.02, carriage);
  cyl(0.075, 0.075, 0.025, M.stainless, 0, 0.23, -0.02, carriage);
  for (let i = 0; i < 4; i++) cyl(0.072, 0.072, 0.008, M.darkSteel, 0, 0.09 + i * 0.03, -0.02, carriage);
  cyl(0.035, 0.025, 0.07, M.chrome, 0, -0.095, -0.02, carriage);
  const spinGroup = new THREE.Group();
  spinGroup.position.set(0, -0.095, -0.02);
  carriage.add(spinGroup);
  cyl(0.009, 0.009, 0.15, M.chrome, 0, -0.1, 0, spinGroup, 12);
  for (let i = 0; i < 4; i++) {
    const f = box(0.004, 0.14, 0.004, M.darkSteel,
      Math.cos(i * 1.57) * 0.008, -0.1, Math.sin(i * 1.57) * 0.008, spinGroup);
    f.rotation.y = i * 0.8;
  }
  const chuckRing = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.005, 8, 24), M.safetyYellow);
  chuckRing.rotation.x = Math.PI / 2; chuckRing.position.set(0, -0.06, 0);
  spinGroup.add(chuckRing);
  const spGlow = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.006, 8, 32),
    new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x22c55e, emissiveIntensity: 0.05 }));
  spGlow.rotation.x = Math.PI / 2; spGlow.position.set(0, 0.26, -0.02);
  carriage.add(spGlow);
  const upLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), ledMat(0x22c55e));
  upLed.position.set(0.1, 1.2, 0.1); s2.add(upLed);
  const dnLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), ledMat(0xf59e0b));
  dnLed.position.set(0.1, 0.9, 0.1); s2.add(dnLed);

  const gcv = document.createElement('canvas');
  gcv.width = 256; gcv.height = 256;
  const gtx = gcv.getContext('2d');
  const gtex = new THREE.CanvasTexture(gcv);
  const gauge = new THREE.Mesh(new THREE.CircleGeometry(0.07, 32),
    new THREE.MeshStandardMaterial({ map: gtex, roughness: 0.4 }));
  gauge.position.set(0.0, 0.62, 0.158); s2.add(gauge);
  const gaugeRim = new THREE.Mesh(new THREE.TorusGeometry(0.072, 0.007, 8, 32), M.stainless);
  gaugeRim.position.set(0, 0.62, 0.158); s2.add(gaugeRim);
  let lastRpmDraw = -1;
  function drawGauge(rpm, overload) {
    const g = gtx;
    g.fillStyle = '#0b1220'; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#475569'; g.lineWidth = 5;
    g.beginPath(); g.arc(128, 140, 92, Math.PI * 0.8, Math.PI * 2.2); g.stroke();
    const frac = Math.max(0, Math.min(1, rpm / 3000));
    g.strokeStyle = overload ? '#ef4444' : '#22c55e'; g.lineWidth = 9;
    g.beginPath(); g.arc(128, 140, 92, Math.PI * 0.8, Math.PI * (0.8 + 1.4 * frac)); g.stroke();
    const ang = Math.PI * (0.8 + 1.4 * frac);
    g.strokeStyle = '#facc15'; g.lineWidth = 6;
    g.beginPath(); g.moveTo(128, 140);
    g.lineTo(128 + Math.cos(ang) * 70, 140 + Math.sin(ang) * 70); g.stroke();
    g.fillStyle = '#e2e8f0'; g.font = 'bold 38px sans-serif'; g.textAlign = 'center';
    g.fillText(String(Math.round(rpm)), 128, 205);
    g.font = '24px sans-serif'; g.fillStyle = '#94a3b8'; g.fillText('RPM', 128, 235);
    gtex.needsUpdate = true;
  }
  drawGauge(0, false);
  const chipPile = cyl(0.05, 0.07, 0.04, M.stainless, stPos[1].x, TABLE_Y - 0.05, stPos[1].z + 0.02, root);
  chipPile.scale.set(0.01, 0.01, 0.01);
  const np2 = nameplate('ST2', 'VERTICAL DRILL', 0.22, 0.07);
  np2.position.set(0, 0.2, 0.123); s2.add(np2);
  hose([[0.1, 1.05, 0.18], [0.14, 0.9, 0.22], [0.14, 0.5, 0.2], [0.1, 0.1, 0.18]], 0x2563eb, s2);

  // ---------- STATION 3 : blow check (+X side) ----------
  const s3 = new THREE.Group();
  root.add(s3);
  s3.position.set(stPos[2].x + 0.2, 0, stPos[2].z);
  box(0.16, 0.16, 0.2, M.darkSteel, 0, 0.19, 0, s3);
  box(0.2, 0.05, 0.25, M.darkSteel, 0, 0.14, 0, s3);
  cyl(0.025, 0.025, 0.7, M.stainless, 0, 0.55, 0, s3);
  box(0.18, 0.03, 0.05, M.stainless, -0.09, 0.9, 0, s3);
  const nozzle = cyl(0.012, 0.018, 0.08, M.chrome, -0.18, 0.88, 0, s3);
  nozzle.rotation.z = Math.PI / 2;
  const blowValve = box(0.07, 0.07, 0.06, M.industrialBlue, 0, 0.72, 0.06, s3);
  const blowLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), ledMat(0x38bdf8));
  blowLed.position.set(0.03, 0.78, 0.09); s3.add(blowLed);
  const jet = [];
  for (let i = 0; i < 8; i++) {
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.01, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.0 }));
    p.position.set(-0.25 - i * 0.02, 0.88, 0); s3.add(p); jet.push(p);
  }
  cyl(0.014, 0.014, 0.05, M.stainless, -0.2, 0.74, 0.1, s3);
  cyl(0.014, 0.014, 0.05, M.stainless, -0.2, 0.74, -0.1, s3);
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.2, 6),
    new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.7 }));
  beam.rotation.x = Math.PI / 2; beam.position.set(-0.2, 0.74, 0); s3.add(beam);
  const okLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), ledMat(0x22c55e));
  okLed.position.set(-0.2, 0.8, 0.1); s3.add(okLed);
  hose([[0, 0.72, 0.08], [0.1, 0.6, 0.12], [0.1, 0.2, 0.14]], 0x2563eb, s3);
  const np3 = nameplate('ST3', 'BLOW CHECK', 0.2, 0.07);
  np3.position.set(0.0, 0.25, 0.103); s3.add(np3);

  // ---------- STATION 4 : eject cylinder (-Z side) + output bin ----------
  const s4 = new THREE.Group();
  root.add(s4);
  s4.position.set(stPos[3].x, 0, stPos[3].z - 0.14);
  box(0.2, 0.16, 0.16, M.darkSteel, 0, 0.19, 0, s4);
  box(0.25, 0.05, 0.2, M.darkSteel, 0, 0.14, 0, s4);
  cyl(0.025, 0.025, 0.6, M.stainless, -0.08, 0.45, 0, s4);
  const ejBody = cyl(0.04, 0.04, 0.2, M.industrialBlue, 0, 0.76, 0.0, s4);
  ejBody.rotation.x = Math.PI / 2;
  const ejRod = cyl(0.012, 0.012, 0.22, M.chrome, 0, 0.76, 0, s4);
  ejRod.rotation.x = Math.PI / 2;
  const ejHead = box(0.08, 0.06, 0.02, M.safetyOrange, 0, 0.76, -0.12, s4);
  const ejLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 12), ledMat(0x22c55e));
  ejLed.position.set(0.07, 0.82, 0.02); s4.add(ejLed);
  hose([[0.04, 0.8, 0.0], [0.1, 0.6, 0.06], [0.1, 0.2, 0.08]], 0x2563eb, s4);
  const ramp = box(0.18, 0.015, 0.26, M.stainless, 0, 0.68, -0.2, s4);
  ramp.rotation.x = 0.35;
  box(0.01, 0.04, 0.26, M.stainless, -0.09, 0.71, -0.2, s4);
  box(0.01, 0.04, 0.26, M.stainless, 0.09, 0.71, -0.2, s4);
  const bin = new THREE.Group();
  bin.position.set(0, 0, -0.3);
  s4.add(bin);
  box(0.3, 0.015, 0.22, M.stainless, 0, 0.06, 0, bin);
  box(0.3, 0.2, 0.015, M.safetyYellow, 0, 0.16, 0.11, bin);
  box(0.3, 0.2, 0.015, M.safetyYellow, 0, 0.16, -0.11, bin);
  box(0.015, 0.2, 0.22, M.safetyYellow, 0.15, 0.16, 0, bin);
  box(0.015, 0.2, 0.22, M.safetyYellow, -0.15, 0.16, 0, bin);
  box(0.34, 0.04, 0.26, M.darkSteel, 0, 0.02, 0, bin);
  [[-0.14, -0.1], [0.14, -0.1], [-0.14, 0.1], [0.14, 0.1]].forEach(([dx, dz]) =>
    cyl(0.018, 0.022, 0.02, M.stainless, dx, 0.01, dz, bin));
  const binParts = [];
  for (let i = 0; i < 10; i++) {
    const bp = cyl(0.03, 0.03, 0.04, M.anodizedAlu,
      -0.1 + (i % 5) * 0.05, 0.1 + Math.floor(i / 5) * 0.04, -0.03 + (i % 2) * 0.05, bin, 16);
    bp.visible = false; binParts.push(bp);
  }
  const np4 = nameplate('ST4', 'EJECT / OUT', 0.2, 0.07);
  np4.position.set(0.0, 0.25, 0.083); s4.add(np4);

  const ejPart = cyl(0.045, 0.045, 0.07, M.anodizedAlu, 0, 0, 0, root, 20);
  ejPart.visible = false;

  // guard corner posts
  [[-0.5, -0.5], [0.8, -0.5], [-0.5, 0.74], [0.8, 0.74]].forEach(([dx, dz]) => {
    cyl(0.018, 0.018, 0.25, M.safetyYellow, dx, 0.2, dz);
    cyl(0.03, 0.03, 0.015, M.darkSteel, dx, 0.075, dz);
  });

  // ---------- register pickables ----------
  ctx.registerPickable(tableGroup, 'index_table');
  ctx.registerPickable(base, 'index_table');
  ctx.registerPickable(s1, 'clamp_station');
  ctx.registerPickable(s2, 'drill_spindle');
  ctx.registerPickable(s3, 'blow_check');
  ctx.registerPickable(s4, 'eject_cylinder');
  ctx.registerPickable(bin, 'output_bin');

  // ---------- update ----------
  let rotAngle = 0;
  let ejectAnim = 0;
  let lastCompleted = 0;
  let spin = 0;

  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const plc = (state && state.plc) || {};
    const outs = plc.outputs || {};
    const ins = plc.inputs || {};

    const angDeg = Number(c.index_angle_deg ?? 0);
    const moving = !!c.index_moving;
    const clamp = Number(c.clamp_pos ?? 0);
    const spPos = Number(c.spindle_pos ?? 0);
    const rpm = Number(c.spindle_rpm ?? 0);
    const ejPos = Number(c.eject_pos ?? 0);
    const blow = !!c.blow_active;
    const depth = Number(c.drill_depth ?? 0);
    const chip = Number(c.chip_level ?? 0);
    const stock = Math.max(0, Math.min(12, Number(c.feed_stock ?? 0)));
    const completed = Number(c.completed_count ?? 0);
    const binCount = Number(c.output_bin_count ?? 0);
    const slots = Array.isArray(c.slots) ? c.slots : [];

    // table rotation
    const target = -(angDeg * Math.PI) / 180;
    rotAngle += (target - rotAngle) * Math.min(1, dt * 18);
    tableGroup.rotation.y = rotAngle;

    for (let i = 0; i < 4; i++) {
      const s = slots[i] || {};
      const pr = parts[i];
      pr.g.visible = !!s.present;
      pr.hole.visible = !!(s.drilled || s.hole_ok);
      pr.body.material = s.blown ? M.stainless : M.anodizedAlu;
    }

    // clamp
    clampRod.position.x = 0.2 + clamp * 0.06;
    clampHead.position.x = 0.3 + clamp * 0.06;
    const partAtS1 = !!(ins.I_PartPresent ?? (slots[0] && slots[0].present));
    s1Led.material.emissiveIntensity = partAtS1 ? 2.2 : 0.05;
    stockCubes.forEach((cb, i) => { cb.visible = i < stock; });

    // spindle
    carriage.position.y = CAR_UP - (spPos / 0.3) * CAR_TRAVEL;
    spin += rpm * dt * 0.02;
    spinGroup.rotation.y = spin;
    const rpmN = Math.min(1, rpm / 2500);
    const overload = !!(ins.I_SpindleOverload ?? outs.Q_Fault ?? false);
    spGlow.material.emissiveIntensity = 0.1 + rpmN * 2.0;
    spGlow.material.emissive.setHex(overload ? 0xef4444 : 0x22c55e);
    upLed.material.emissiveIntensity = spPos < 0.02 ? 2.2 : 0.05;
    dnLed.material.emissiveIntensity = spPos > 0.28 ? 2.2 : 0.05;
    const rpmRounded = Math.round(rpm / 20) * 20;
    if (rpmRounded !== lastRpmDraw) { drawGauge(rpm, overload); lastRpmDraw = rpmRounded; }
    const cp = Math.max(0.01, Math.min(1.2, chip + depth * 2));
    chipPile.scale.set(cp, Math.max(0.01, cp), cp);
    chipPile.visible = cp > 0.02;

    // blow
    blowLed.material.emissiveIntensity = blow ? 2.2 : 0.05;
    blowValve.material = blow ? M.safetyOrange : M.industrialBlue;
    jet.forEach((p, i) => {
      if (blow) {
        const ph = ((elapsed * 3 + i * 0.13) % 1);
        p.material.opacity = 0.8 * (1 - ph);
        p.position.x = -0.22 - ph * 0.25;
        p.position.y = 0.88 - ph * 0.06 + Math.sin(elapsed * 40 + i) * 0.004;
      } else {
        p.material.opacity = 0;
      }
    });
    const blowOk = !!(ins.I_BlowOk ?? false);
    okLed.material.emissiveIntensity = blowOk ? 2.2 : 0.05;
    beam.material.color.setHex(blowOk ? 0x22c55e : 0xff2020);
    beam.material.opacity = blowOk ? 0.9 : 0.55;

    // eject
    const ejTravel = ejPos * 0.16;
    ejRod.position.z = -ejTravel * 0.5;
    ejHead.position.z = -0.12 - ejTravel;
    ejLed.material.emissiveIntensity = ejPos < 0.05 ? 2.2 : 0.05;

    if (completed > lastCompleted) { ejectAnim = 1.0; lastCompleted = completed; }
    if (ejectAnim > 0) {
      ejectAnim = Math.max(0, ejectAnim - dt * 1.4);
      const t = 1 - ejectAnim;
      ejPart.visible = true;
      ejPart.position.set(s4.position.x, 0.78 - t * 0.55, s4.position.z - 0.1 - t * 0.3);
    } else {
      ejPart.visible = false;
    }
    const shown = Math.min(binParts.length, binCount);
    binParts.forEach((p, i) => { p.visible = i < shown; });

    // fault flash
    const jam = !!(ins.I_IndexJam ?? false);
    const fault = overload || jam;
    disc.material = (fault && Math.floor(elapsed * 4) % 2 === 0) ? M.safetyOrange : M.stainless;
    motor.rotation.x = moving ? elapsed * 6 : 0;
  }

  function dispose() {
    root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && o.material.map) o.material.map.dispose();
    });
  }

  return { root, update, dispose };
}