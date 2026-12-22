function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const P = (x, y, z) => ctx.toScenePos(x, y, z);

  // ---------- helpers ----------
  function shadow(o) { o.castShadow = true; o.receiveShadow = true; return o; }
  function box(w, h, d, mat, x, y, z, parent) {
    const m = shadow(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat));
    m.position.set(x, y, z); (parent || root).add(m); return m;
  }
  function cyl(rt, rb, h, mat, x, y, z, parent, seg) {
    const m = shadow(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 28), mat));
    m.position.set(x, y, z); (parent || root).add(m); return m;
  }
  function pipe(pts, color, r) {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])), false, 'catmullrom', 0.02);
    const m = shadow(new THREE.Mesh(new THREE.TubeGeometry(curve, 28, r || 0.012, 8, false),
      new THREE.MeshStandardMaterial({ color: color, metalness: 0.2, roughness: 0.5 })));
    root.add(m); return m;
  }
  function plate(text, w, h, bg, fg) {
    const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w);
    const g = c.getContext('2d');
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(6, 6, c.width - 12, c.height - 12);
    g.fillStyle = fg; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const lines = text.split('\n');
    lines.forEach((l, i) => g.fillText(l, c.width / 2, c.height / 2 + (i - (lines.length - 1) / 2) * 50));
    const tex = new THREE.CanvasTexture(c);
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.4, metalness: 0.3 }));
  }
  function ledMat(color) {
    return new THREE.MeshStandardMaterial({ color: 0x222222, emissive: color, emissiveIntensity: 0.0, roughness: 0.3 });
  }
  function feet(cx, cz, w, d, y0) {
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(s => {
      cyl(0.025, 0.03, 0.04, M.darkSteel, cx + s[0] * (w / 2 - 0.04), y0 + 0.02, cz + s[1] * (d / 2 - 0.04));
    });
  }

  // ---------- base skid (z range kept within safe zone) ----------
  const skid = new THREE.Group(); root.add(skid);
  box(2.80, 0.06, 0.78, M.darkSteel, 0.15, 0.07, 0.14, skid);
  feet(0.15, 0.14, 2.80, 0.78, 0.0);
  box(2.80, 0.015, 0.78, M.safetyYellow, 0.15, 0.1, 0.14, skid).scale.set(1, 0.3, 1.0);
  const np = plate('CELL-AI\nWATER DOSING & CLARIFIER', 0.7, 0.2, '#0b1b2e', '#7dd3fc');
  np.position.set(0.15, 0.2, 0.54); skid.add(np);

  // ---------- inlet pump ----------
  const pumpG = new THREE.Group(); pumpG.position.set(-1.05, 0.1, 0.40); root.add(pumpG);
  box(0.28, 0.04, 0.2, M.darkSteel, 0, 0.02, 0, pumpG);
  const pumpMotor = cyl(0.07, 0.07, 0.2, M.industrialBlue, -0.06, 0.14, 0, pumpG); pumpMotor.rotation.z = Math.PI / 2;
  const pumpVolute = cyl(0.09, 0.09, 0.07, M.stainless, 0.08, 0.14, 0, pumpG); pumpVolute.rotation.x = Math.PI / 2;
  const pumpFan = new THREE.Group(); pumpFan.position.set(-0.16, 0.14, 0); pumpG.add(pumpFan);
  for (let i = 0; i < 4; i++) {
    const b = box(0.01, 0.1, 0.012, M.chrome, 0, 0, 0, pumpFan); b.rotation.x = i * Math.PI / 4;
  }
  const pumpLed = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 12), ledMat(0x22c55e)); pumpLed.position.set(0, 0.27, 0.06); pumpG.add(pumpLed);
  const olLed = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 12), ledMat(0xff2222)); olLed.position.set(0.06, 0.27, 0.06); pumpG.add(olLed);
  ctx.registerPickable(pumpG, 'inlet_pump');

  // ---------- fast-mix tank ----------
  const tankG = new THREE.Group(); tankG.position.set(-0.55, 0.1, 0.25); root.add(tankG);
  const tankH = 0.62, tankR = 0.24;
  const glassTank = shadow(new THREE.Mesh(new THREE.CylinderGeometry(tankR, tankR, tankH, 36, 1, true), M.glass));
  glassTank.position.y = tankH / 2; tankG.add(glassTank);
  cyl(tankR + 0.015, tankR + 0.015, 0.02, M.stainless, 0, 0.01, 0, tankG, 36);
  cyl(tankR + 0.015, tankR + 0.015, 0.02, M.stainless, 0, tankH, 0, tankG, 36);
  [0, 1, 2, 3].forEach(i => {
    const a = i * Math.PI / 2 + Math.PI / 4;
    box(0.03, 0.1, 0.03, M.darkSteel, Math.cos(a) * 0.17, -0.0, Math.sin(a) * 0.17, tankG);
  });
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2a, transparent: true, opacity: 0.78, roughness: 0.2, metalness: 0.0 });
  const water = new THREE.Mesh(new THREE.CylinderGeometry(tankR - 0.012, tankR - 0.012, 1, 32), waterMat);
  water.position.y = 0.02; tankG.add(water);
  // tank level gauge
  const gaugeRail = cyl(0.01, 0.01, tankH, M.chrome, tankR + 0.05, tankH / 2, 0, tankG);
  const gaugeBall = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 12), new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.2 }));
  gaugeBall.position.set(tankR + 0.05, 0.05, 0); tankG.add(gaugeBall);
  ctx.registerPickable(tankG, 'raw_water_tank');

  // fast mixer on bridge
  const fmG = new THREE.Group(); fmG.position.set(-0.55, 0.1 + tankH, 0.25); root.add(fmG);
  box(0.62, 0.025, 0.05, M.anodizedAlu, 0, 0.02, 0, fmG);
  const fmMotor = cyl(0.05, 0.05, 0.16, M.industrialBlue, 0, 0.12, 0, fmG);
  cyl(0.012, 0.012, 0.5, M.chrome, 0, -0.25, 0, fmG);
  const fmRot = new THREE.Group(); fmRot.position.y = -0.42; fmG.add(fmRot);
  for (let i = 0; i < 3; i++) {
    const bl = box(0.17, 0.012, 0.035, M.stainless, 0, 0, 0, fmRot); bl.rotation.y = i * Math.PI / 3;
  }
  const fmLed = new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 12), ledMat(0x22c55e)); fmLed.position.set(0.07, 0.17, 0.04); fmG.add(fmLed);
  ctx.registerPickable(fmG, 'fast_mixer');

  // ---------- chemical dosing barrels ----------
  function barrel(x, color, label, key) {
    const g = new THREE.Group(); g.position.set(x, 0.1, -0.22); root.add(g);
    const mat = new THREE.MeshStandardMaterial({ color: color, metalness: 0.15, roughness: 0.45 });
    cyl(0.1, 0.1, 0.3, mat, 0, 0.17, 0, g);
    cyl(0.103, 0.103, 0.015, M.darkSteel, 0, 0.32, 0, g);
    cyl(0.103, 0.103, 0.015, M.darkSteel, 0, 0.03, 0, g);
    const pl = plate(label, 0.14, 0.07, '#ffffff', '#111827'); pl.position.set(0, 0.17, 0.103); g.add(pl);
    // dosing pump
    const pump = new THREE.Group(); pump.position.set(0.17, 0.0, 0); g.add(pump);
    box(0.1, 0.12, 0.08, M.darkSteel, 0, 0.1, 0, pump);
    const head = cyl(0.03, 0.03, 0.05, M.stainless, 0, 0.19, 0, pump);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 10), ledMat(0x22c55e)); led.position.set(0, 0.17, 0.045); pump.add(led);
    return { g: g, led: led, head: head };
  }
  const pac = barrel(-0.95, 0x2563eb, 'PAC', 'pac');
  const pam = barrel(-0.55, 0xeab308, 'PAM', 'pam');
  // ChemLevel sensor glow on barrels
  const chemLed = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 10), ledMat(0xff2222));
  chemLed.position.set(-0.75, 0.43, -0.22); root.add(chemLed);
  ctx.registerPickable(pac.g, 'pac_dosing');
  ctx.registerPickable(pam.g, 'pam_dosing');

  // dosing pipes (blue / yellow)
  pipe([[-0.78, 0.29, -0.22], [-0.78, 0.55, -0.15], [-0.62, 0.74, 0.08], [-0.55 - 0.05, 0.74, 0.22]], 0x2563eb, 0.012);
  pipe([[-0.38, 0.29, -0.22], [-0.38, 0.55, -0.12], [-0.48, 0.74, 0.1], [-0.55 + 0.02, 0.74, 0.24]], 0xeab308, 0.012);
  // inlet pipe pump -> tank
  pipe([[-0.97, 0.24, 0.40], [-0.85, 0.24, 0.40], [-0.78, 0.5, 0.32], [-0.72, 0.5, 0.28]], 0x38bdf8, 0.018);

  // ---------- slow-mix flocculation tank ----------
  const smG = new THREE.Group(); smG.position.set(0.18, 0.1, 0.25); root.add(smG);
  const smW = 0.5, smD = 0.42, smH = 0.5;
  const smGlass = shadow(new THREE.Mesh(new THREE.BoxGeometry(smW, smH, smD), M.glass));
  smGlass.position.y = smH / 2; smG.add(smGlass);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(s => box(0.025, smH, 0.025, M.anodizedAlu, s[0] * smW / 2, smH / 2, s[1] * smD / 2, smG));
  const smWaterMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2a, transparent: true, opacity: 0.72, roughness: 0.2 });
  const smWater = new THREE.Mesh(new THREE.BoxGeometry(smW - 0.03, 1, smD - 0.03), smWaterMat);
  smWater.position.y = 0.02; smG.add(smWater);
  // paddle shaft + paddles
  cyl(0.012, 0.012, 0.7, M.chrome, 0, 0.35, 0, smG);
  const smRot = new THREE.Group(); smRot.position.y = 0.2; smG.add(smRot);
  [-1, 1].forEach(sd => {
    box(0.015, 0.015, 0.2, M.chrome, sd * 0.0, 0, 0, smRot);
    box(0.012, 0.18, 0.05, M.stainless, sd * 0.0, 0, 0.1 * sd, smRot);
  });
  box(0.2, 0.02, 0.2, M.anodizedAlu, 0, smH + 0.02, 0, smG);
  const smMotor = cyl(0.045, 0.045, 0.14, M.industrialBlue, 0, smH + 0.11, 0, smG);
  const smLed = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 10), ledMat(0x22c55e)); smLed.position.set(0.06, smH + 0.1, 0.05); smG.add(smLed);
  ctx.registerPickable(smG, 'slow_mixer');
  pipe([[-0.33, 0.28, 0.25], [-0.15, 0.28, 0.25], [-0.08, 0.5, 0.25]], 0x93c5fd, 0.02);
  pipe([[-0.07, 0.5, 0.3], [0.3, 0.6, 0.48], [0.62, 0.62, 0.5]], 0x93c5fd, 0.02);

  // ---------- rectangular clarifier ----------
  const clG = new THREE.Group(); clG.position.set(1.15, 0.1, 0.2); root.add(clG);
  const clW = 0.95, clD = 0.52, clH = 0.34;
  box(clW + 0.04, 0.025, clD + 0.04, M.stainless, 0, 0.0125, 0, clG);
  const clGlass = shadow(new THREE.Mesh(new THREE.BoxGeometry(clW, clH, clD), M.glass));
  clGlass.position.y = clH / 2 + 0.02; clG.add(clGlass);
  [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(s => box(0.03, clH + 0.05, 0.03, M.anodizedAlu, s[0] * clW / 2, clH / 2 + 0.03, s[1] * clD / 2, clG));
  const clWaterMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2a, transparent: true, opacity: 0.7, roughness: 0.15 });
  const clWater = new THREE.Mesh(new THREE.BoxGeometry(clW - 0.03, 1, clD - 0.03), clWaterMat);
  clWater.position.y = 0.03; clG.add(clWater);
  // sludge layer
  const sludgeMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1a, roughness: 0.9 });
  const sludge = new THREE.Mesh(new THREE.BoxGeometry(clW - 0.03, 1, clD - 0.03), sludgeMat);
  sludge.position.y = 0.03; clG.add(sludge);
  // sludge hopper at left end
  const hop = box(0.1, 0.06, clD - 0.04, M.darkSteel, -clW / 2 + 0.05, 0.05, 0, clG);
  // high-level probe
  cyl(0.008, 0.008, 0.16, M.chrome, clW / 2 - 0.05, clH + 0.12, -0.15, clG);
  const hlLed = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 10), ledMat(0xff2222)); hlLed.position.set(clW / 2 - 0.05, clH + 0.22, -0.15); clG.add(hlLed);
  ctx.registerPickable(clG, 'clarifier_basin');
  // turbidity analyzer
  const anG = new THREE.Group(); anG.position.set(1.15, 0.1, -0.1); root.add(anG);
  box(0.16, 0.2, 0.08, M.darkSteel, 0, 0.1, 0, anG);
  const anScreen = plate('NTU', 0.12, 0.07, '#04111f', '#22d3ee'); anScreen.position.set(0, 0.13, 0.042); anG.add(anScreen);
  const anBar = box(0.1, 0.012, 0.004, M.stainless, 0, 0.07, 0.043, anG);
  anBar.material = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x22d3ee, emissiveIntensity: 1.8 });

  // ---------- scraper gantry ----------
  const railY = 0.1 + clH + 0.06;
  [-1, 1].forEach(s => {
    box(clW + 0.1, 0.025, 0.03, M.anodizedAlu, 1.15, railY, 0.2 + s * (clD / 2 + 0.03));
    box(0.03, 0.06 + clH, 0.03, M.anodizedAlu, 1.15 - clW / 2 - 0.05, railY / 2, 0.2 + s * (clD / 2 + 0.03));
    box(0.03, 0.06 + clH, 0.03, M.anodizedAlu, 1.15 + clW / 2 + 0.05, railY / 2, 0.2 + s * (clD / 2 + 0.03));
    cyl(0.008, 0.008, clW + 0.08, M.chrome, 1.15, railY + 0.02, 0.2 + s * (clD / 2 + 0.03)).rotation.z = Math.PI / 2;
  });
  const scG = new THREE.Group(); root.add(scG);
  const scX0 = 1.15 + clW / 2 - 0.08, scX1 = 1.15 - clW / 2 + 0.18;
  scG.position.set(scX0, railY, 0.2);
  box(0.06, 0.035, clD + 0.14, M.safetyOrange, 0, 0.03, 0, scG);
  box(0.07, 0.08, 0.05, M.darkSteel, 0, 0.07, clD / 2 + 0.03, scG);
  box(0.07, 0.08, 0.05, M.darkSteel, 0, 0.07, -clD / 2 - 0.03, scG);
  const scMotor = cyl(0.03, 0.03, 0.09, M.industrialBlue, 0, 0.12, clD / 2 + 0.03, scG); scMotor.rotation.x = Math.PI / 2;
  const blade = box(0.012, clH * 0.82, clD - 0.04, M.safetyYellow, 0, -clH * 0.42, 0, scG);
  const bladeLip = box(0.03, 0.012, clD - 0.04, M.stainless, 0.012, -clH * 0.82, 0, scG);
  const scLed = new THREE.Mesh(new THREE.SphereGeometry(0.016, 10, 10), ledMat(0x22c55e)); scLed.position.set(0, 0.17, clD / 2 + 0.03); scG.add(scLed);
  ctx.registerPickable(scG, 'scraper_bridge');
  // limit switches
  const limFwd = box(0.03, 0.04, 0.03, M.safetyYellow, scX0 + 0.05, railY - 0.02, 0.2 + clD / 2 + 0.06);
  const limRev = box(0.03, 0.04, 0.03, M.safetyYellow, scX1 - 0.05, railY - 0.02, 0.2 + clD / 2 + 0.06);
  const limFwdLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 8), ledMat(0x22c55e)); limFwdLed.position.set(scX0 + 0.05, railY + 0.02, 0.2 + clD / 2 + 0.06); root.add(limFwdLed);
  const limRevLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 8), ledMat(0x22c55e)); limRevLed.position.set(scX1 - 0.05, railY + 0.02, 0.2 + clD / 2 + 0.06); root.add(limRevLed);

  // ---------- valves (sludge & discharge) ----------
  function valve(x, y, z, color) {
    const g = new THREE.Group(); g.position.set(x, y, z); root.add(g);
    const body = cyl(0.035, 0.035, 0.1, M.stainless, 0, 0, 0, g); body.rotation.z = Math.PI / 2;
    const act = box(0.07, 0.07, 0.07, color, 0, 0.07, 0, g);
    const handle = box(0.1, 0.012, 0.012, M.chrome, 0, 0.115, 0, g);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 10), ledMat(0x22c55e)); led.position.set(0, 0.07, 0.04); g.add(led);
    return { g: g, handle: handle, led: led };
  }
  const sludgeV = valve(0.63, 0.2, 0.2, M.safetyOrange);
  const dischV = valve(1.78, 0.26, 0.2, M.industrialBlue);
  pipe([[0.66, 0.2, 0.2], [0.66, 0.14, 0.4], [0.2, 0.14, 0.62], [-0.9, 0.14, 0.62]], 0x78350f, 0.018);
  pipe([[1.63, 0.26, 0.2], [1.72, 0.26, 0.2]], 0x38bdf8, 0.02);
  pipe([[1.84, 0.26, 0.2], [1.95, 0.2, 0.2], [1.95, 0.12, 0.35]], 0x38bdf8, 0.02);
  const dischStream = cyl(0.012, 0.012, 0.12, new THREE.MeshStandardMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.8, emissive: 0x0284c7, emissiveIntensity: 0.4 }), 1.95, 0.08, 0.35);
  ctx.registerPickable(sludgeV.g, 'scraper_bridge');

  // ---------- guard rails ----------
  [[-1.28, 0.56], [1.6, 0.56]].forEach(p => {
    cyl(0.012, 0.012, 0.35, M.safetyYellow, p[0], 0.27, p[1]);
  });
  box(2.9, 0.02, 0.02, M.safetyYellow, 0.15, 0.42, 0.56);

  // ---------- update ----------
  let lastPumpAng = 0;
  function setLed(mesh, on, boost) {
    mesh.material.emissiveIntensity = on ? (boost || 2.2) : 0.0;
  }
  function lerpColor(a, b, t) { return new THREE.Color(a).lerp(new THREE.Color(b), t); }

  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const raw = Number(c.raw_level_pct ?? 0) / 100;
    const sed = Number(c.sed_level_pct ?? 0) / 100;
    const sludgeLvl = Number(c.sludge_level_pct ?? 0) / 100;
    const ratio = Math.max(0, Math.min(1, Number(c.water_turbidity_ratio ?? 0.5)));
    const scraperPos = Math.max(0, Math.min(1, Number(c.scraper_pos ?? 0)));
    const fmAng = Number(c.fast_mixer_angle ?? 0);
    const smAng = Number(c.slow_mixer_angle ?? 0);
    const pumpAng = Number(c.pump_angle ?? 0);
    const svOpen = Number(c.sludge_valve_open ?? 0);
    const dvOpen = Number(c.discharge_valve_open ?? 0);
    const inletOn = !!c.inlet_pump_on, fmOn = !!c.fast_mixer_on, pacOn = !!c.pac_pump_on, pamOn = !!c.pam_pump_on;
    const smOn = !!c.slow_mixer_on, fwdOn = !!c.scraper_fwd_on, revOn = !!c.scraper_rev_on;
    const svOn = !!c.sludge_valve_on, dvOn = !!c.discharge_valve_on;
    const inputs = (state && state.plc && state.plc.inputs) || {};

    // water color: muddy brown -> clear aqua based on turbidity ratio
    const col = lerpColor(0xbfeaff, 0x6b4a2a, ratio);
    waterMat.color.copy(col); smWaterMat.color.copy(col); clWaterMat.color.copy(col);
    waterMat.opacity = 0.55 + ratio * 0.3; smWaterMat.opacity = 0.5 + ratio * 0.3; clWaterMat.opacity = 0.45 + ratio * 0.3;

    // water levels
    const tH = Math.max(0.02, raw * (tankH - 0.04));
    water.scale.y = tH; water.position.y = 0.02 + tH / 2;
    gaugeBall.position.y = 0.04 + tH;
    const smLevel = Math.max(0.02, Math.min(1, raw * 1.05) * (smH - 0.04));
    smWater.scale.y = smLevel; smWater.position.y = 0.02 + smLevel / 2;
    const clLevel = Math.max(0.02, sed * (clH - 0.02) + 0.02);
    clWater.scale.y = clLevel; clWater.position.y = 0.03 + clLevel / 2;
    const slH = Math.max(0.004, sludgeLvl * 0.07 + 0.004);
    sludge.scale.y = slH; sludge.position.y = 0.03 + slH / 2;

    // rotations from physics angles + running boost
    fmRot.rotation.y = fmAng * 4.0 + (fmOn ? elapsed * 14 : 0);
    smRot.rotation.y = smAng * 3.0 + (smOn ? elapsed * 3.2 : 0);
    pumpFan.rotation.x = pumpAng * 5.0 + (inletOn ? elapsed * 18 : 0);

    // scraper position: scraper_pos 0 (rev lim) .. 1 (fwd lim) along basin
    scG.position.x = scX1 + (scX0 - scX1) * (1 - scraperPos);
    scG.position.x = scX0 + (scX1 - scX0) * scraperPos;
    scMotor.rotation.z = elapsed * ((fwdOn || revOn) ? 8 : 0);

    // valves: handle rotation
    sludgeV.handle.rotation.y = svOpen * Math.PI / 2;
    dischV.handle.rotation.y = dvOpen * Math.PI / 2;
    dischStream.visible = dvOpen > 0.3;
    dischStream.scale.y = 0.6 + 0.4 * Math.sin(elapsed * 20);

    // LEDs
    setLed(pumpLed, inletOn);
    setLed(fmLed, fmOn);
    setLed(pac.led, pacOn);
    setLed(pam.led, pamOn);
    setLed(smLed, smOn);
    setLed(scLed, fwdOn || revOn);
    setLed(sludgeV.led, svOn || svOpen > 0.05);
    setLed(dischV.led, dvOn || dvOpen > 0.05);
    setLed(limFwdLed, scraperPos > 0.94);
    setLed(limRevLed, scraperPos < 0.06);

    // fault indicators (NC inputs FALSE = trip)
    const olOk = inputs.I_PumpOlOk !== false;
    const chemOk = inputs.I_ChemLevelOk !== false;
    const hiOk = inputs.I_HighLevelOk !== false;
    olLed.material.emissiveIntensity = olOk ? 0.0 : 2.6 + Math.sin(elapsed * 10) * 0.8;
    chemLed.material.emissiveIntensity = chemOk ? 0.0 : 2.6 + Math.sin(elapsed * 10) * 0.8;
    hlLed.material.emissiveIntensity = hiOk ? 0.0 : 2.6 + Math.sin(elapsed * 10) * 0.8;

    // dosing pump head pulse
    pac.head.scale.y = pacOn ? 1 + 0.3 * Math.sin(elapsed * 18) : 1;
    pam.head.scale.y = pamOn ? 1 + 0.3 * Math.sin(elapsed * 18 + 1.2) : 1;

    // analyzer bar reflects turbidity
    anBar.scale.x = Math.max(0.05, ratio);
    anBar.position.x = -0.05 + 0.05 * Math.max(0.05, ratio);
  }

  function dispose() {
    root.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && o.material.map) o.material.map.dispose();
    });
  }

  return { root, update, dispose };
}