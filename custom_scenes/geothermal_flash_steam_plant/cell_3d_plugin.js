function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const disposables = [];

  const mkMat = (color, metalness = 0.45, roughness = 0.35, extra = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
    disposables.push(m);
    return m;
  };
  const matRedPipe = mkMat(0xdc2626, 0.55, 0.32);
  const matCyanPipe = mkMat(0x0284c7, 0.5, 0.3);
  const matCopper = mkMat(0xb45309, 0.82, 0.24);
  const matPorcelain = mkMat(0x7c2d12, 0.2, 0.25);
  const matPlume = mkMat(0xf8fafc, 0.05, 0.85, { transparent: true, opacity: 0.0, depthWrite: false });
  const matMist = mkMat(0xe0f2fe, 0.05, 0.85, { transparent: true, opacity: 0.0, depthWrite: false });
  const matBrine = mkMat(0x0ea5e9, 0.15, 0.2, { emissive: 0x0369a1, emissiveIntensity: 0.45 });

  const makeLedMat = (hex) => mkMat(hex, 0.2, 0.3, { emissive: hex, emissiveIntensity: 0.15 });
  const ledValve = makeLedMat(0x22c55e);
  const ledRelief = makeLedMat(0xef4444);
  const ledSep = makeLedMat(0x38bdf8);
  const ledTurbine = makeLedMat(0x22c55e);
  const ledFan = makeLedMat(0x22c55e);
  const ledPump = makeLedMat(0x22c55e);
  const ledBreaker = makeLedMat(0xf59e0b);
  const ledFault = makeLedMat(0xef4444);
  const ledGridPost = makeLedMat(0x22c55e);

  function addMesh(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function addTube(parent, pts, radius, mat) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const geo = new THREE.TubeGeometry(curve, 28, radius, 12, false);
    return addMesh(parent, geo, mat);
  }

  function makeNameplate(title, subtitle) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 144;
    const g = canvas.getContext('2d');
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, 512, 144);
    g.strokeStyle = '#eab308';
    g.lineWidth = 8;
    g.strokeRect(6, 6, 500, 132);
    g.fillStyle = '#f8fafc';
    g.font = 'bold 34px sans-serif';
    g.fillText(title, 24, 58);
    g.fillStyle = '#38bdf8';
    g.font = 'bold 24px monospace';
    g.fillText(subtitle, 24, 108);
    const tex = new THREE.CanvasTexture(canvas);
    disposables.push(tex);
    return mkMat(0xffffff, 0.25, 0.4, { map: tex });
  }

  function makeHazardBollardMat() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    g.fillStyle = '#eab308';
    g.fillRect(0, 0, 128, 256);
    g.fillStyle = '#111827';
    for (let y = -128; y < 384; y += 64) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(128, y + 64);
      g.lineTo(128, y + 96);
      g.lineTo(0, y + 32);
      g.closePath();
      g.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1.5);
    disposables.push(tex);
    return mkMat(0xffffff, 0.3, 0.38, { map: tex });
  }
  const matHazardBollard = makeHazardBollardMat();

  // Main Skid Deck & Grounded Leveling Feet: tx in [-1.22, +1.52], tz in [-0.28, +0.56], ty >= 0
  const skidGroup = new THREE.Group();
  root.add(skidGroup);
  addMesh(skidGroup, new THREE.BoxGeometry(2.74, 0.05, 0.84), M.darkSteel, 0.15, 0.055, 0.14);
  addMesh(skidGroup, new THREE.BoxGeometry(2.76, 0.015, 0.04), M.safetyYellow, 0.15, 0.082, 0.55);
  addMesh(skidGroup, new THREE.BoxGeometry(2.76, 0.015, 0.04), M.safetyYellow, 0.15, 0.082, -0.27);
  for (const fx of [-1.14, -0.5, 0.15, 0.8, 1.44]) {
    for (const fz of [-0.22, 0.50]) {
      addMesh(skidGroup, new THREE.CylinderGeometry(0.042, 0.05, 0.014, 16), M.darkSteel, fx, 0.007, fz);
      addMesh(skidGroup, new THREE.CylinderGeometry(0.018, 0.018, 0.025, 12), M.chrome, fx, 0.022, fz);
    }
  }
  // High-visibility Yellow/Black Safety Bollards at the 4 corners of the base (grounded at ty = 0.0)
  for (const [bx, bz] of [[-1.20, -0.25], [-1.20, 0.53], [1.50, -0.25], [1.50, 0.53]]) {
    addMesh(skidGroup, new THREE.BoxGeometry(0.095, 0.014, 0.095), M.darkSteel, bx, 0.007, bz);
    addMesh(skidGroup, new THREE.CylinderGeometry(0.032, 0.032, 0.50, 18), matHazardBollard, bx, 0.264, bz);
    addMesh(skidGroup, new THREE.SphereGeometry(0.033, 16, 12), M.safetyYellow, bx, 0.514, bz);
  }
  const mainPlateMat = makeNameplate('CELL-AI GEOTHERMAL PLANT', 'FLASH-STEAM 4.5MW · 3000 RPM');
  addMesh(skidGroup, new THREE.BoxGeometry(0.56, 0.15, 0.016), mainPlateMat, 0.22, 0.17, 0.558, -0.18, 0, 0);

  // 1. Geothermal Wellhead & Main Steam Valve (tx=-1.04, tz=0.34)
  const wellGroup = new THREE.Group();
  wellGroup.position.set(-1.04, 0.08, 0.34);
  root.add(wellGroup);
  addMesh(wellGroup, new THREE.CylinderGeometry(0.14, 0.16, 0.04, 20), M.darkSteel, 0, 0.02, 0);
  addMesh(wellGroup, new THREE.CylinderGeometry(0.085, 0.095, 0.42, 20), M.darkSteel, 0, 0.23, 0);
  for (const fy of [0.16, 0.34, 0.46]) {
    addMesh(wellGroup, new THREE.CylinderGeometry(0.125, 0.125, 0.028, 20), M.stainless, 0, fy, 0);
  }
  // Motorized Control Valve Body & Actuator
  addMesh(wellGroup, new THREE.SphereGeometry(0.095, 18, 18), matRedPipe, 0, 0.56, 0);
  addMesh(wellGroup, new THREE.CylinderGeometry(0.022, 0.022, 0.20, 12), M.chrome, -0.05, 0.70, 0);
  addMesh(wellGroup, new THREE.CylinderGeometry(0.022, 0.022, 0.20, 12), M.chrome, 0.05, 0.70, 0);
  const valveStem = addMesh(wellGroup, new THREE.CylinderGeometry(0.018, 0.018, 0.18, 14), M.chrome, 0, 0.68, 0);
  const valvePosRing = addMesh(wellGroup, new THREE.CylinderGeometry(0.036, 0.036, 0.022, 16), M.safetyOrange, 0, 0.66, 0);
  addMesh(wellGroup, new THREE.CylinderGeometry(0.08, 0.08, 0.13, 20), M.industrialBlue, 0, 0.84, 0);
  const valveHandwheel = new THREE.Group();
  valveHandwheel.position.set(0, 0.93, 0);
  wellGroup.add(valveHandwheel);
  addMesh(valveHandwheel, new THREE.TorusGeometry(0.085, 0.013, 10, 24), M.safetyOrange, 0, 0, 0, Math.PI / 2, 0, 0);
  addMesh(valveHandwheel, new THREE.BoxGeometry(0.16, 0.012, 0.016), M.safetyOrange, 0, 0, 0);
  // Pressure Gauge & Safety Relief Stack
  addMesh(wellGroup, new THREE.CylinderGeometry(0.048, 0.048, 0.024, 18), M.stainless, 0, 0.42, 0.12, Math.PI / 2, 0, 0);
  const gaugeNeedle = addMesh(wellGroup, new THREE.BoxGeometry(0.006, 0.036, 0.006), matRedPipe, 0, 0.42, 0.135);
  addMesh(wellGroup, new THREE.CylinderGeometry(0.024, 0.03, 0.16, 14), M.safetyYellow, -0.11, 0.66, -0.04, 0, 0, 0.25);
  const reliefPlumeGroup = new THREE.Group();
  reliefPlumeGroup.position.set(-0.14, 0.76, -0.04);
  wellGroup.add(reliefPlumeGroup);
  const plumePuffs = [];
  for (let i = 0; i < 4; i++) {
    plumePuffs.push(addMesh(reliefPlumeGroup, new THREE.SphereGeometry(0.045 + i * 0.022, 12, 12), matPlume, -i * 0.02, i * 0.09, 0));
  }
  addMesh(wellGroup, new THREE.SphereGeometry(0.022, 12, 12), ledValve, 0.085, 0.84, 0.04);
  addMesh(wellGroup, new THREE.SphereGeometry(0.022, 12, 12), ledRelief, -0.085, 0.84, 0.04);
  ctx.registerPickable(wellGroup, 'wellhead_steam_valve');

  // 2. Cylindrical Flash Separator (tx=-0.56, tz=0.22)
  const sepGroup = new THREE.Group();
  sepGroup.position.set(-0.56, 0.08, 0.22);
  root.add(sepGroup);
  for (const ang of [0.4, 1.9, 3.5, 5.0]) {
    addMesh(sepGroup, new THREE.CylinderGeometry(0.022, 0.026, 0.22, 10), M.darkSteel, Math.cos(ang) * 0.13, 0.11, Math.sin(ang) * 0.13);
  }
  addMesh(sepGroup, new THREE.CylinderGeometry(0.18, 0.18, 0.68, 28), M.stainless, 0, 0.54, 0);
  addMesh(sepGroup, new THREE.SphereGeometry(0.18, 24, 16), M.stainless, 0, 0.88, 0);
  addMesh(sepGroup, new THREE.SphereGeometry(0.18, 24, 16), M.stainless, 0, 0.20, 0);
  addMesh(sepGroup, new THREE.TorusGeometry(0.184, 0.012, 10, 28), M.darkSteel, 0, 0.36, 0, Math.PI / 2, 0, 0);
  addMesh(sepGroup, new THREE.TorusGeometry(0.184, 0.012, 10, 28), M.darkSteel, 0, 0.74, 0, Math.PI / 2, 0, 0);
  // Sight Glass Level Gauge
  addMesh(sepGroup, new THREE.CylinderGeometry(0.022, 0.022, 0.44, 14), M.glass, 0.02, 0.54, 0.195);
  const sepLevelFill = addMesh(sepGroup, new THREE.CylinderGeometry(0.015, 0.015, 0.40, 12), matBrine, 0.02, 0.34, 0.195);
  addMesh(sepGroup, new THREE.SphereGeometry(0.024, 12, 12), ledSep, -0.09, 0.84, 0.16);
  const sepPlate = makeNameplate('FLASH SEPARATOR V-101', 'STEAM / BRINE CYCLONE');
  addMesh(sepGroup, new THREE.BoxGeometry(0.22, 0.065, 0.01), sepPlate, 0, 0.58, 0.185);
  ctx.registerPickable(sepGroup, 'flash_separator');

  // 3. Steam Turbine & Synchronous Generator (tx=0.14, tz=0.22)
  const tgGroup = new THREE.Group();
  tgGroup.position.set(0.14, 0.08, 0.22);
  root.add(tgGroup);
  addMesh(tgGroup, new THREE.BoxGeometry(0.92, 0.12, 0.42), M.darkSteel, 0, 0.06, 0);
  // Steam Turbine Stages + Transparent Rotor Window
  addMesh(tgGroup, new THREE.CylinderGeometry(0.13, 0.18, 0.26, 24), M.stainless, -0.25, 0.28, 0, 0, 0, Math.PI / 2);
  addMesh(tgGroup, new THREE.CylinderGeometry(0.19, 0.19, 0.14, 24), M.glass, -0.07, 0.28, 0, 0, 0, Math.PI / 2);
  // Generator Stator Housing with Cooling Fins
  addMesh(tgGroup, new THREE.CylinderGeometry(0.18, 0.18, 0.34, 24), M.industrialBlue, 0.24, 0.28, 0, 0, 0, Math.PI / 2);
  for (let i = 0; i < 6; i++) {
    addMesh(tgGroup, new THREE.BoxGeometry(0.30, 0.014, 0.38), M.anodizedAlu, 0.24, 0.28, 0, (i * Math.PI) / 6, 0, 0);
  }
  addMesh(tgGroup, new THREE.BoxGeometry(0.12, 0.13, 0.10), M.darkSteel, 0.26, 0.46, 0.06);
  // Rotating Turbine-Generator Rotor Assembly
  const rotorGroup = new THREE.Group();
  rotorGroup.position.set(0.0, 0.28, 0);
  tgGroup.add(rotorGroup);
  addMesh(rotorGroup, new THREE.CylinderGeometry(0.034, 0.034, 0.88, 16), M.chrome, 0.02, 0, 0, 0, 0, Math.PI / 2);
  for (const bx of [-0.11, -0.07, -0.03]) {
    const disc = new THREE.Group();
    disc.position.set(bx, 0, 0);
    rotorGroup.add(disc);
    addMesh(disc, new THREE.CylinderGeometry(0.14, 0.14, 0.016, 18), matCopper, 0, 0, 0, 0, 0, Math.PI / 2);
    for (let b = 0; b < 8; b++) {
      const a = (b * Math.PI) / 4;
      addMesh(disc, new THREE.BoxGeometry(0.02, 0.045, 0.012), M.safetyOrange, 0, Math.cos(a) * 0.14, Math.sin(a) * 0.14, a, 0, 0);
    }
  }
  // Coupling Disc outside housing so rotation is hyper-visible
  addMesh(rotorGroup, new THREE.CylinderGeometry(0.085, 0.085, 0.025, 16), M.safetyYellow, 0.04, 0, 0, 0, 0, Math.PI / 2);
  addMesh(rotorGroup, new THREE.BoxGeometry(0.032, 0.18, 0.024), M.safetyOrange, 0.04, 0, 0);
  addMesh(tgGroup, new THREE.SphereGeometry(0.024, 12, 12), ledTurbine, 0.26, 0.54, 0.08);
  addMesh(tgGroup, new THREE.SphereGeometry(0.024, 12, 12), ledFault, -0.24, 0.45, 0.12);
  ctx.registerPickable(tgGroup, 'turbine_generator');

  // 4. Reinjection Pump Skid (tx=-0.52, tz=-0.13)
  const pumpGroup = new THREE.Group();
  pumpGroup.position.set(-0.52, 0.08, -0.13);
  root.add(pumpGroup);
  addMesh(pumpGroup, new THREE.BoxGeometry(0.44, 0.05, 0.24), M.darkSteel, 0, 0.025, 0);
  addMesh(pumpGroup, new THREE.CylinderGeometry(0.085, 0.085, 0.20, 18), M.industrialBlue, -0.09, 0.14, 0, 0, 0, Math.PI / 2);
  addMesh(pumpGroup, new THREE.CylinderGeometry(0.095, 0.095, 0.08, 18), M.stainless, 0.12, 0.14, 0, 0, 0, Math.PI / 2);
  const pumpShaft = new THREE.Group();
  pumpShaft.position.set(0.03, 0.14, 0);
  pumpGroup.add(pumpShaft);
  addMesh(pumpShaft, new THREE.CylinderGeometry(0.024, 0.024, 0.10, 12), M.chrome, 0, 0, 0, 0, 0, Math.PI / 2);
  addMesh(pumpShaft, new THREE.BoxGeometry(0.03, 0.09, 0.018), M.safetyOrange, 0, 0, 0);
  addMesh(pumpGroup, new THREE.SphereGeometry(0.02, 12, 12), ledPump, -0.09, 0.24, 0.05);
  ctx.registerPickable(pumpGroup, 'reinjection_pump');

  // 5. Condenser & Induced-Draft Cooling Tower (tx=0.72, tz=-0.10)
  const ctGroup = new THREE.Group();
  ctGroup.position.set(0.72, 0.08, -0.10);
  root.add(ctGroup);
  addMesh(ctGroup, new THREE.BoxGeometry(0.46, 0.12, 0.34), matCyanPipe, 0, 0.06, 0);
  // Condenser Shell next to Tower Basin
  addMesh(ctGroup, new THREE.CylinderGeometry(0.095, 0.095, 0.36, 18), M.stainless, -0.12, 0.20, 0.16, 0, 0, Math.PI / 2);
  // Hyperbolic / Tapered Cooling Tower Stack
  addMesh(ctGroup, new THREE.CylinderGeometry(0.17, 0.22, 0.48, 24), M.anodizedAlu, 0.04, 0.36, -0.02);
  addMesh(ctGroup, new THREE.CylinderGeometry(0.185, 0.17, 0.12, 24), M.industrialBlue, 0.04, 0.65, -0.02);
  const fanHub = new THREE.Group();
  fanHub.position.set(0.04, 0.70, -0.02);
  ctGroup.add(fanHub);
  addMesh(fanHub, new THREE.CylinderGeometry(0.04, 0.04, 0.04, 14), M.darkSteel, 0, 0, 0);
  for (let i = 0; i < 4; i++) {
    const bladeWrap = new THREE.Group();
    bladeWrap.rotation.y = (i * Math.PI) / 2;
    fanHub.add(bladeWrap);
    addMesh(bladeWrap, new THREE.BoxGeometry(0.14, 0.01, 0.042), M.safetyYellow, 0.085, 0, 0, 0.32, 0, 0);
  }
  const mistGroup = new THREE.Group();
  mistGroup.position.set(0.04, 0.78, -0.02);
  ctGroup.add(mistGroup);
  const mistPuffs = [];
  for (let i = 0; i < 3; i++) {
    mistPuffs.push(addMesh(mistGroup, new THREE.SphereGeometry(0.08 + i * 0.03, 12, 12), matMist, (i - 1) * 0.03, i * 0.08, 0));
  }
  addMesh(ctGroup, new THREE.SphereGeometry(0.022, 12, 12), ledFan, 0.20, 0.65, 0.12);
  ctx.registerPickable(ctGroup, 'cooling_tower_condenser');

  // 6. Step-Up Transformer & Grid Sync Breaker (tx=1.18, tz=0.22)
  const txGroup = new THREE.Group();
  txGroup.position.set(1.18, 0.08, 0.22);
  root.add(txGroup);
  addMesh(txGroup, new THREE.BoxGeometry(0.46, 0.44, 0.36), M.darkSteel, 0, 0.22, 0);
  for (let r = -0.14; r <= 0.14; r += 0.056) {
    addMesh(txGroup, new THREE.BoxGeometry(0.018, 0.34, 0.41), M.anodizedAlu, r, 0.22, 0);
  }
  // 3 HV Porcelain Bushings
  for (const bx of [-0.13, 0.0, 0.13]) {
    addMesh(txGroup, new THREE.CylinderGeometry(0.022, 0.032, 0.22, 14), matPorcelain, bx, 0.54, -0.05);
    for (const sy of [0.49, 0.54, 0.59]) {
      addMesh(txGroup, new THREE.CylinderGeometry(0.042, 0.042, 0.014, 14), matPorcelain, bx, sy, -0.05);
    }
    addMesh(txGroup, new THREE.CylinderGeometry(0.01, 0.01, 0.06, 10), matCopper, bx, 0.67, -0.05);
  }
  // Motorized Grid Breaker Switch Box + Moving Knife Arm
  addMesh(txGroup, new THREE.BoxGeometry(0.22, 0.24, 0.12), M.anodizedAlu, 0, 0.28, 0.23);
  const breakerPivot = new THREE.Group();
  breakerPivot.position.set(-0.04, 0.23, 0.30);
  txGroup.add(breakerPivot);
  addMesh(breakerPivot, new THREE.BoxGeometry(0.026, 0.13, 0.022), M.safetyOrange, 0, 0.055, 0);
  addMesh(txGroup, new THREE.SphereGeometry(0.024, 12, 12), ledBreaker, 0.06, 0.35, 0.30);

  // Dedicated Grid-Sync Indicator Light Post next to Step-Up Transformer (lights bright green on grid sync)
  addMesh(txGroup, new THREE.CylinderGeometry(0.045, 0.052, 0.024, 16), M.darkSteel, 0.27, 0.012, 0.22);
  addMesh(txGroup, new THREE.CylinderGeometry(0.016, 0.016, 0.64, 14), M.chrome, 0.27, 0.34, 0.22);
  addMesh(txGroup, new THREE.CylinderGeometry(0.042, 0.036, 0.035, 18), M.darkSteel, 0.27, 0.66, 0.22);
  addMesh(txGroup, new THREE.CylinderGeometry(0.038, 0.038, 0.11, 18), ledGridPost, 0.27, 0.73, 0.22);
  addMesh(txGroup, new THREE.CylinderGeometry(0.046, 0.046, 0.13, 18), M.glass, 0.27, 0.73, 0.22);
  addMesh(txGroup, new THREE.CylinderGeometry(0.042, 0.048, 0.025, 18), M.darkSteel, 0.27, 0.80, 0.22);

  ctx.registerPickable(txGroup, 'stepup_transformer_breaker');

  // Interconnecting Process Piping & Power Busbars
  // Wellhead -> Flash Separator (Two-phase geothermal feed)
  addTube(root, [[-0.96, 0.64, 0.34], [-0.82, 0.64, 0.30], [-0.72, 0.64, 0.24]], 0.032, matRedPipe);
  // Flash Separator Top -> Steam Turbine Inlet (High-pressure dry steam)
  addTube(root, [[-0.56, 1.12, 0.22], [-0.56, 1.20, 0.22], [-0.24, 1.20, 0.22], [-0.14, 0.50, 0.22]], 0.034, matRedPipe);
  // Turbine Exhaust -> Condenser / Cooling Tower
  addTube(root, [[-0.08, 0.38, 0.08], [0.25, 0.34, 0.02], [0.56, 0.28, 0.04]], 0.036, M.stainless);
  // Separator Bottom Brine -> Reinjection Pump -> Injection Return Header
  addTube(root, [[-0.56, 0.24, 0.12], [-0.56, 0.22, -0.02], [-0.42, 0.22, -0.13]], 0.024, matCyanPipe);
  addTube(root, [[-0.38, 0.26, -0.13], [-0.85, 0.26, -0.16], [-1.05, 0.10, -0.16]], 0.022, matCyanPipe);
  // Generator -> Step-Up Transformer Armored Power Conduit
  addTube(root, [[0.42, 0.48, 0.26], [0.76, 0.48, 0.26], [0.96, 0.38, 0.24]], 0.026, matCopper);

  function update(state, dt, elapsed) {
    const c = state?.world?.custom || {};
    const plcOut = state?.plc?.outputs || {};
    const plcIn = state?.plc?.inputs || {};

    const wellBar = Number(c.well_pressure_bar ?? 10.8);
    const rpm = Number(c.turbine_rpm ?? 0);
    const rotorRad = Number(c.turbine_rotor_rad ?? 0);
    const powerMw = Number(c.power_mw ?? 0);
    const isoPos = Number(c.steam_iso_valve_pos ?? 0);
    const valvePct = Number(c.steam_valve_pct ?? 0);
    const reliefOpen = Boolean(c.safety_relief_open || plcOut.Q_SafetyReliefValve);
    const reliefPlume = Number(c.safety_relief_plume ?? (reliefOpen ? 1 : 0));
    const sepLevel = Math.max(5, Math.min(95, Number(c.separator_level_pct ?? 50)));
    const fanRun = Boolean(c.cooling_fan_running || plcOut.Q_CoolingFanRun);
    const fanDeg = Number(c.cooling_fan_angle_deg ?? 0);
    const mistAmt = Number(c.cooling_tower_mist ?? (fanRun ? 1 : 0));
    const pumpRun = Boolean(c.reinj_pump_running || plcOut.Q_ReinjPumpRun);
    const pumpPct = Number(c.reinj_flow_pct ?? 0);
    const breakerClosed = Boolean(c.breaker_closed || plcOut.Q_GridBreakerClose || plcIn.I_BreakerClosed);
    const gridSync = Boolean(c.grid_synchronized || (breakerClosed && powerMw > 0.1));
    const overspeed = rpm > 3250;

    // 1. Main Steam Valve Stem, Handwheel & Pressure Gauge
    const openNorm = Math.max(isoPos * 0.25, valvePct / 100);
    valvePosRing.position.y = 0.62 + openNorm * 0.13;
    valveStem.position.y = 0.66 + openNorm * 0.06;
    valveHandwheel.rotation.y = openNorm * Math.PI * 3.0;
    gaugeNeedle.rotation.z = -1.2 + Math.min(1.8, (wellBar / 16.0) * 2.4);
    ledValve.emissiveIntensity = openNorm > 0.05 ? 2.4 : 0.2;
    ledRelief.emissiveIntensity = reliefOpen ? 2.8 : 0.15;

    // Safety Relief Steam Plume
    matPlume.opacity = Math.min(0.75, reliefPlume * 0.72);
    plumePuffs.forEach((p, idx) => {
      const cyc = ((elapsed * 2.6 + idx * 0.25) % 1.0);
      p.visible = reliefPlume > 0.02;
      p.position.y = cyc * 0.34;
      p.scale.setScalar(0.6 + cyc * 1.1 * Math.max(0.3, reliefPlume));
    });

    // 2. Flash Separator Brine Level Sight Glass
    const lvlScale = sepLevel / 100;
    sepLevelFill.scale.y = Math.max(0.08, lvlScale);
    sepLevelFill.position.y = 0.34 + (0.40 * lvlScale) * 0.5;
    ledSep.emissiveIntensity = 0.7 + (valvePct / 100) * 1.8;

    // 3. Turbine-Generator Rotor & Fault / Power LEDs
    if (rpm > 1) {
      rotorGroup.rotation.x += (rpm / 60) * Math.PI * 2 * Math.min(dt || 0.016, 0.05) * 0.25;
    } else {
      rotorGroup.rotation.x = rotorRad;
    }
    ledTurbine.emissiveIntensity = rpm > 100 ? (1.0 + Math.min(2.0, powerMw * 0.4)) : 0.2;
    ledFault.emissiveIntensity = overspeed ? (1.6 + Math.sin(elapsed * 16) * 1.4) : 0.12;

    // 4. Cooling Tower Fan & Evaporative Mist
    if (fanRun) {
      fanHub.rotation.y = (fanDeg * Math.PI) / 180 + elapsed * 7.5;
    }
    ledFan.emissiveIntensity = fanRun ? 2.4 : 0.2;
    matMist.opacity = Math.min(0.48, mistAmt * 0.42);
    mistPuffs.forEach((m, idx) => {
      const cyc = ((elapsed * 1.2 + idx * 0.33) % 1.0);
      m.visible = mistAmt > 0.05;
      m.position.y = cyc * 0.26;
      m.scale.setScalar(0.75 + cyc * 0.85);
    });

    // 5. Reinjection Pump Coupling Spin
    if (pumpRun) {
      pumpShaft.rotation.x += (4.0 + (pumpPct / 100) * 10.0) * (dt || 0.016);
    }
    ledPump.emissiveIntensity = pumpRun ? 2.3 : 0.2;

    // 6. Grid Breaker Knife Lever & Grid-Sync Indicator Light Post
    breakerPivot.rotation.z = breakerClosed ? 0.0 : -0.68;
    ledBreaker.color.setHex(gridSync ? 0x22c55e : 0xf59e0b);
    ledBreaker.emissive.setHex(gridSync ? 0x22c55e : 0xf59e0b);
    ledBreaker.emissiveIntensity = breakerClosed ? 2.6 : 0.25;

    ledGridPost.color.setHex(gridSync ? 0x22c55e : 0x166534);
    ledGridPost.emissive.setHex(0x22c55e);
    ledGridPost.emissiveIntensity = gridSync ? 2.8 : 0.08;
  }

  function dispose() {
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
  }

  return { root, update, dispose };
}