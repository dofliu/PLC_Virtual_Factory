function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const P = (x, y, z) => ctx.toScenePos(x, y, z);
  const TAU = Math.PI * 2;

  // ---------- helpers ----------
  function shadow(o) {
    o.castShadow = true;
    o.receiveShadow = true;
    return o;
  }
  function mesh(geo, mat, parent, x, y, z) {
    const m = shadow(new THREE.Mesh(geo, mat));
    m.position.set(x || 0, y || 0, z || 0);
    (parent || root).add(m);
    return m;
  }
  function box(w, h, d, mat, parent, x, y, z) {
    return mesh(new THREE.BoxGeometry(w, h, d), mat, parent, x, y, z);
  }
  function cyl(rt, rb, h, mat, parent, x, y, z, seg) {
    return mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 32), mat, parent, x, y, z);
  }
  function pipe(points, radius, mat, parent) {
    const curve = new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.02);
    return mesh(new THREE.TubeGeometry(curve, 48, radius, 12, false), mat, parent, 0, 0, 0);
  }
  function plate(text, sub, w, h, bg) {
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = Math.round(512 * h / w);
    const c = cv.getContext('2d');
    c.fillStyle = bg || '#10151c';
    c.fillRect(0, 0, cv.width, cv.height);
    c.strokeStyle = '#8fa3b8';
    c.lineWidth = 6;
    c.strokeRect(8, 8, cv.width - 16, cv.height - 16);
    c.fillStyle = '#e8eef5';
    c.font = 'bold 54px Arial';
    c.textAlign = 'center';
    c.fillText(text, cv.width / 2, cv.height * 0.5);
    c.fillStyle = '#7dd3fc';
    c.font = '34px Arial';
    c.fillText(sub, cv.width / 2, cv.height * 0.8);
    const tex = new THREE.CanvasTexture(cv);
    tex.anisotropy = 4;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.2 }));
    m.receiveShadow = true;
    return m;
  }
  function led(color, parent, x, y, z, r) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x222222, emissive: new THREE.Color(color), emissiveIntensity: 0.0, roughness: 0.3
    });
    const m = mesh(new THREE.SphereGeometry(r || 0.022, 16, 12), mat, parent, x, y, z);
    m.userData.baseColor = color;
    return m;
  }
  function setLed(m, on, color) {
    m.material.emissive.set(color || m.userData.baseColor);
    m.material.emissiveIntensity = on ? 2.2 : 0.0;
    m.material.color.set(on ? (color || m.userData.baseColor) : 0x222222);
  }
  function foot(x, z, parent) {
    cyl(0.045, 0.045, 0.012, M.darkSteel, parent, x, 0.006, z, 16);
    cyl(0.018, 0.018, 0.05, M.chrome, parent, x, 0.037, z, 12);
  }

  // ---------- layout constants (all inside safe zone) ----------
  const CX = 0.15, CZ = 0.12;         // tank centre (scene)
  const TANK_R = 0.36;
  const TANK_Y0 = 0.42, TANK_H = 0.70;

  // ---------- base skid ----------
  const skid = new THREE.Group();
  skid.position.set(CX, 0, CZ);
  root.add(skid);
  box(1.6, 0.05, 0.95, M.darkSteel, skid, 0.05, 0.075, 0.0);
  box(1.64, 0.02, 0.99, M.safetyYellow, skid, 0.05, 0.05, 0.0);
  for (const sx of [-0.72, 0.82]) for (const sz of [-0.42, 0.42]) foot(sx, sz, skid);

  // tank support legs
  for (let i = 0; i < 4; i++) {
    const a = i * TAU / 4 + Math.PI / 4;
    const lx = Math.cos(a) * (TANK_R - 0.05), lz = Math.sin(a) * (TANK_R - 0.05);
    box(0.06, TANK_Y0 - 0.1, 0.06, M.anodizedAlu, skid, lx, 0.1 + (TANK_Y0 - 0.1) / 2, lz);
    box(0.12, 0.02, 0.12, M.darkSteel, skid, lx, 0.1, lz);
  }

  // ---------- tank body ----------
  const tankG = new THREE.Group();
  tankG.position.set(0, TANK_Y0, 0);
  skid.add(tankG);
  cyl(TANK_R, TANK_R, TANK_H, M.stainless, tankG, 0, TANK_H / 2, 0, 48);
  const bottom = cyl(TANK_R, 0.08, 0.14, M.stainless, tankG, 0, -0.07, 0, 48);
  cyl(0.06, 0.06, 0.06, M.chrome, tankG, 0, -0.17, 0, 20);
  // weld rings
  for (const y of [0.05, 0.35, 0.65]) {
    const t = mesh(new THREE.TorusGeometry(TANK_R + 0.004, 0.008, 8, 48), M.chrome, tankG, 0, y, 0);
    t.rotation.x = Math.PI / 2;
  }
  // heater jacket (emissive band)
  const jacketMat = new THREE.MeshStandardMaterial({
    color: 0x8a5a2b, metalness: 0.6, roughness: 0.4,
    emissive: new THREE.Color(0xff3300), emissiveIntensity: 0.0
  });
  const jacket = mesh(new THREE.CylinderGeometry(TANK_R + 0.03, TANK_R + 0.03, 0.34, 48, 1, true), jacketMat, tankG, 0, 0.28, 0);
  jacket.material.side = THREE.DoubleSide;
  const jacketCapT = mesh(new THREE.TorusGeometry(TANK_R + 0.03, 0.012, 8, 48), M.darkSteel, tankG, 0, 0.45, 0);
  jacketCapT.rotation.x = Math.PI / 2;
  const jacketCapB = mesh(new THREE.TorusGeometry(TANK_R + 0.03, 0.012, 8, 48), M.darkSteel, tankG, 0, 0.11, 0);
  jacketCapB.rotation.x = Math.PI / 2;
  // heater terminal box
  const htBox = box(0.14, 0.12, 0.08, M.safetyOrange, tankG, -TANK_R - 0.06, 0.28, 0.0);
  const heaterLed = led(0xff5a1f, tankG, -TANK_R - 0.06, 0.36, 0.045, 0.02);

  // sight glass with liquid
  const glassTube = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.55, 20, 1, true), M.glass, tankG, TANK_R + 0.05, 0.38, 0.0);
  const liquidMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.2, metalness: 0.0, transparent: true, opacity: 0.85, emissive: new THREE.Color(0xff2200), emissiveIntensity: 0.0 });
  const liquid = mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.5, 16), liquidMat, tankG, TANK_R + 0.05, 0.38, 0.0);
  box(0.02, 0.58, 0.02, M.chrome, tankG, TANK_R + 0.095, 0.38, 0.0);

  // temperature gauge (dial)
  const nameplate = plate('CELL-AI', 'HEATED MIXER TANK', 0.36, 0.14);
  nameplate.position.set(0, 0.52, TANK_R + 0.012);
  tankG.add(nameplate);

  // ---------- top flange + lid (hinged) ----------
  const flange = cyl(TANK_R + 0.04, TANK_R + 0.04, 0.03, M.chrome, tankG, 0, TANK_H + 0.015, 0, 48);
  for (let i = 0; i < 12; i++) {
    const a = i * TAU / 12;
    cyl(0.014, 0.014, 0.03, M.darkSteel, tankG, Math.cos(a) * (TANK_R + 0.012), TANK_H + 0.04, Math.sin(a) * (TANK_R + 0.012), 8);
  }
  // hinge pivot at rear edge of the tank
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, TANK_H + 0.03, -TANK_R - 0.02);
  tankG.add(lidPivot);
  const lidDisc = cyl(TANK_R + 0.02, TANK_R + 0.02, 0.04, M.stainless, lidPivot, 0, 0.02, TANK_R + 0.02, 48);
  const lidDome = mesh(new THREE.SphereGeometry(TANK_R * 0.6, 24, 12, 0, TAU, 0, Math.PI / 2), M.stainless, lidPivot, 0, 0.04, TANK_R + 0.02);
  lidDome.scale.set(1, 0.35, 1);
  // lid handle
  box(0.14, 0.03, 0.03, M.safetyOrange, lidPivot, 0, 0.14, TANK_R * 1.55);
  box(0.03, 0.06, 0.03, M.safetyOrange, lidPivot, -0.06, 0.1, TANK_R * 1.55);
  box(0.03, 0.06, 0.03, M.safetyOrange, lidPivot, 0.06, 0.1, TANK_R * 1.55);
  // hinge barrels
  for (const sx of [-0.16, 0.16]) {
    const h = cyl(0.025, 0.025, 0.1, M.chrome, tankG, sx, TANK_H + 0.03, -TANK_R - 0.02, 16);
    h.rotation.z = Math.PI / 2;
  }

  // lid limit switch (I_LidClosed)
  const lidSwG = new THREE.Group();
  lidSwG.position.set(TANK_R * 0.82, TANK_H + 0.04, TANK_R * 0.62);
  tankG.add(lidSwG);
  box(0.09, 0.06, 0.07, M.darkSteel, lidSwG, 0, 0.03, 0);
  box(0.035, 0.02, 0.035, M.chrome, lidSwG, 0, 0.07, 0);
  const lidLed = led(0x22ff66, lidSwG, 0, 0.065, 0.04, 0.016);
  lidLed.material.emissive.set(0x22ff66);

  // ---------- agitator motor (VFD) ----------
  const agG = new THREE.Group();
  agG.position.set(0, TANK_H + 0.08, 0);
  tankG.add(agG);
  cyl(0.15, 0.17, 0.05, M.darkSteel, agG, 0, 0.025, 0, 24);
  const motorBody = cyl(0.11, 0.11, 0.26, M.industrialBlue, agG, 0, 0.18, 0, 28);
  for (let i = 0; i < 8; i++) {
    const a = i * TAU / 8;
    box(0.012, 0.24, 0.04, M.industrialBlue, agG, Math.cos(a) * 0.115, 0.18, Math.sin(a) * 0.115).rotation.y = -a;
  }
  cyl(0.115, 0.115, 0.03, M.darkSteel, agG, 0, 0.32, 0, 28);
  const fan = cyl(0.09, 0.09, 0.05, M.darkSteel, agG, 0, 0.36, 0, 24);
  // junction box
  box(0.1, 0.09, 0.09, M.darkSteel, agG, 0.17, 0.22, 0);
  const motorLed = led(0x22c55e, agG, 0.17, 0.28, 0.048, 0.016);
  const fbLed = led(0x38bdf8, agG, 0.2, 0.28, 0.048, 0.016);
  // coupling + shaft
  cyl(0.035, 0.035, 0.05, M.chrome, agG, 0, -0.02, 0, 16);
  const shaftG = new THREE.Group();
  shaftG.position.set(0, 0, 0);
  agG.add(shaftG);
  cyl(0.016, 0.016, 0.95, M.chrome, shaftG, 0, -0.5, 0, 14);
  // impeller blades (rotating)
  const impeller = new THREE.Group();
  impeller.position.set(0, -0.92, 0);
  shaftG.add(impeller);
  cyl(0.04, 0.04, 0.04, M.chrome, impeller, 0, 0, 0, 16);
  for (let i = 0; i < 4; i++) {
    const a = i * TAU / 4;
    const b = box(0.2, 0.015, 0.06, M.stainless, impeller, Math.cos(a) * 0.11, 0, Math.sin(a) * 0.11);
    b.rotation.y = -a;
    b.rotation.z = 0.35;
  }
  // upper anchor impeller
  const impeller2 = new THREE.Group();
  impeller2.position.set(0, -0.55, 0);
  shaftG.add(impeller2);
  for (let i = 0; i < 2; i++) {
    const a = i * Math.PI;
    const b = box(0.18, 0.012, 0.05, M.stainless, impeller2, Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1);
    b.rotation.y = -a;
    b.rotation.z = -0.3;
  }

  // ---------- temperature transmitter ----------
  const tempG = new THREE.Group();
  tempG.position.set(0.0, 0, 0);
  tankG.add(tempG);
  const tsx = TANK_R + 0.045;
  const ttx = tsx * Math.cos(0.55), ttz = tsx * Math.sin(0.55);
  const tempHead = new THREE.Group();
  tempHead.position.set(ttx, 0.52, ttz);
  tempHead.rotation.y = -0.55;
  tankG.add(tempHead);
  cyl(0.022, 0.022, 0.1, M.chrome, tempHead, 0.02, 0.0, 0, 14).rotation.z = Math.PI / 2;
  box(0.07, 0.08, 0.07, M.safetyYellow, tempHead, 0.1, 0.0, 0);
  const tempGaugeFace = cyl(0.05, 0.05, 0.02, M.darkSteel, tempHead, 0.1, 0.0, 0.045, 20);
  tempGaugeFace.rotation.x = Math.PI / 2;
  const tempLed = led(0xfacc15, tempHead, 0.1, 0.055, 0.0, 0.014);
  // needle for temperature indication
  const needleG = new THREE.Group();
  needleG.position.set(0.1, 0.0, 0.058);
  tempHead.add(needleG);
  const needle = box(0.006, 0.04, 0.004, M.safetyOrange, needleG, 0, 0.018, 0);

  // ---------- circulation pump + flowmeter ----------
  const pumpG = new THREE.Group();
  pumpG.position.set(0.95, 0, 0.35);
  skid.add(pumpG);
  box(0.46, 0.04, 0.3, M.darkSteel, pumpG, 0.02, 0.095, 0);
  // motor
  const pMotor = cyl(0.085, 0.085, 0.24, M.industrialBlue, pumpG, 0.18, 0.22, 0, 24);
  pMotor.rotation.z = Math.PI / 2;
  for (let i = 0; i < 6; i++) {
    box(0.18, 0.012, 0.18, M.industrialBlue, pumpG, 0.18, 0.22, 0).rotation.x = i * Math.PI / 6;
  }
  // pump volute
  const volute = cyl(0.11, 0.11, 0.07, M.stainless, pumpG, 0.0, 0.22, 0, 28);
  volute.rotation.z = Math.PI / 2;
  const impWheel = new THREE.Group();
  impWheel.position.set(-0.04, 0.22, 0);
  pumpG.add(impWheel);
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6;
    const v = box(0.012, 0.09, 0.016, M.chrome, impWheel, 0, Math.sin(a) * 0.04, Math.cos(a) * 0.04);
    v.rotation.x = a;
  }
  const pumpLed = led(0x22c55e, pumpG, 0.2, 0.32, 0, 0.018);

  // flowmeter body (inline)
  const fmG = new THREE.Group();
  fmG.position.set(-0.05, 0.22, 0.2);
  pumpG.add(fmG);
  const fmBody = cyl(0.045, 0.045, 0.14, M.stainless, fmG, 0, 0, 0, 20);
  fmBody.rotation.z = Math.PI / 2;
  cyl(0.06, 0.06, 0.012, M.chrome, fmG, -0.075, 0, 0, 20).rotation.z = Math.PI / 2;
  cyl(0.06, 0.06, 0.012, M.chrome, fmG, 0.075, 0, 0, 20).rotation.z = Math.PI / 2;
  box(0.09, 0.09, 0.07, M.safetyOrange, fmG, 0, 0.1, 0);
  const fmFace = plate('FLOW', '0-20 m3/h', 0.08, 0.05);
  fmFace.position.set(0, 0.1, 0.037);
  fmG.add(fmFace);
  const fmLed = led(0x38bdf8, fmG, 0.03, 0.16, 0, 0.014);

  // pipes tank <-> pump
  const hoseMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.55, metalness: 0.1 });
  pipe([
    new THREE.Vector3(0.0, TANK_Y0 - 0.17, 0.0),
    new THREE.Vector3(0.0, 0.18, 0.1),
    new THREE.Vector3(0.45, 0.22, 0.25),
    new THREE.Vector3(0.88, 0.22, 0.35)
  ], 0.022, M.stainless, skid);
  pipe([
    new THREE.Vector3(1.05, 0.22, 0.55),
    new THREE.Vector3(0.95, 0.5, 0.55),
    new THREE.Vector3(0.55, 0.75, 0.3),
    new THREE.Vector3(TANK_R + 0.01, 0.82, 0.12)
  ], 0.018, hoseMat, skid);
  // flow particles on return pipe (visual flow cue)
  const flowDots = [];
  const flowCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.05, 0.22, 0.55),
    new THREE.Vector3(0.95, 0.5, 0.55),
    new THREE.Vector3(0.55, 0.75, 0.3),
    new THREE.Vector3(TANK_R + 0.01, 0.82, 0.12)
  ], false, 'catmullrom', 0.02);
  const dotMat = new THREE.MeshStandardMaterial({ color: 0xbae6fd, emissive: new THREE.Color(0x38bdf8), emissiveIntensity: 1.8, roughness: 0.2 });
  for (let i = 0; i < 8; i++) {
    const d = shadow(new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), dotMat));
    d.userData.u = i / 8;
    skid.add(d);
    flowDots.push(d);
  }

  // ---------- alarm lamp (red beacon) ----------
  const alG = new THREE.Group();
  alG.position.set(-0.62, 0, -0.18);
  skid.add(alG);
  cyl(0.04, 0.05, 0.012, M.darkSteel, alG, 0, 0.1, 0, 16);
  cyl(0.012, 0.012, 0.9, M.chrome, alG, 0, 0.55, 0, 10);
  cyl(0.05, 0.05, 0.04, M.darkSteel, alG, 0, 1.02, 0, 20);
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0x5a0f0f, emissive: new THREE.Color(0xff1111), emissiveIntensity: 0.0, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.92
  });
  const lampDome = mesh(new THREE.SphereGeometry(0.06, 20, 14, 0, TAU, 0, Math.PI * 0.75), lampMat, alG, 0, 1.06, 0);
  const lampLight = new THREE.PointLight(0xff2020, 0.0, 1.2);
  lampLight.position.set(0, 1.08, 0);
  alG.add(lampLight);
  foot(0, 0, alG);

  // ---------- fault indicators ----------
  const faultRing = mesh(new THREE.TorusGeometry(TANK_R + 0.1, 0.012, 10, 64),
    new THREE.MeshStandardMaterial({ color: 0x300000, emissive: new THREE.Color(0xff0000), emissiveIntensity: 0.0 }),
    skid, 0, 0.12, 0);
  faultRing.rotation.x = Math.PI / 2;

  // ---------- pickable registration ----------
  ctx.registerPickable(tankG, 'mixer_tank');
  ctx.registerPickable(lidPivot, 'tank_lid');
  ctx.registerPickable(lidSwG, 'tank_lid');
  ctx.registerPickable(agG, 'agitator_motor');
  ctx.registerPickable(pumpG, 'circ_pump_flowmeter');
  ctx.registerPickable(tempHead, 'temp_sensor');
  ctx.registerPickable(alG, 'alarm_lamp');

  // ---------- update ----------
  let pulse = 0;
  function update(state, dt, elapsed) {
    const w = (state && state.world) || {};
    const c = w.custom || {};
    const temp = Number(c.temp_c ?? 25);
    const flow = Number(c.flow_m3h ?? 0);
    const rpm = Number(c.agitator_rpm ?? 0);
    const ang = Number(c.agitator_angle ?? 0);
    const heater = !!(c.heater_on ?? false);
    const cont = !!(c.agitator_contactor ?? false);
    const contFb = !!(c.agitator_contactor_fb ?? false);
    const lidClosed = (c.lid_closed ?? true) ? true : false;
    const lidAng = Number(c.lid_open_angle ?? 0);
    const out = (state && state.plc && state.plc.outputs) || {};
    const lampOn = !!(out.Q_AlarmLamp ?? out.DQ_9 ?? false);

    // agitator shaft: integrate angle with rpm for smooth motion
    const omega = rpm * TAU / 60;
    shaftG.rotation.y += omega * (dt || 0.016) * 0.35;
    if (rpm > 1) {
      // blend host angle for deterministic phase
      shaftG.rotation.y += 0;
    } else {
      shaftG.rotation.y = ang;
    }
    fan.rotation.y -= omega * (dt || 0.016) * 0.3;
    impeller.rotation.y = 0;

    // lid hinge
    lidPivot.rotation.x = -Math.min(Math.max(lidAng, 0), Math.PI * 0.62);
    setLed(lidLed, lidClosed, lidClosed ? 0x22ff66 : 0xff3030);

    // heater
    const heatPulse = 0.5 + 0.5 * Math.sin((elapsed || 0) * 4.0);
    const tNorm = Math.min(Math.max((temp - 25) / 125, 0), 1);
    jacketMat.emissiveIntensity = heater ? 0.45 + 0.55 * heatPulse : 0.0;
    jacketMat.color.setHex(heater ? 0xb4531f : 0x8a5a2b);
    setLed(heaterLed, heater, 0xff5a1f);
    liquidMat.emissiveIntensity = tNorm * 0.55;
    liquidMat.color.setRGB(0.22 + 0.75 * tNorm, 0.65 - 0.45 * tNorm, 0.97 - 0.8 * tNorm);

    // temp sensor needle (0..150 C -> sweep)
    const tFrac = Math.min(Math.max(temp / 150, 0), 1);
    needleG.rotation.z = Math.PI * 0.75 - tFrac * Math.PI * 1.5;
    const over = temp >= 140 || temp < -5;
    setLed(tempLed, true, over ? 0xff2020 : 0xfacc15);

    // motor LEDs
    setLed(motorLed, cont, 0x22c55e);
    setLed(fbLed, contFb, 0x38bdf8);
    if (cont && !contFb && Number(c.fb_timer_s ?? 0) > 1.5) {
      setLed(fbLed, heatPulse > 0.5, 0xff2020);
    }
    motorBody.material = M.industrialBlue;

    // pump + flow
    const fFrac = Math.min(Math.max(flow / 20, 0), 1);
    impWheel.rotation.x += (3 + fFrac * 22) * (dt || 0.016) * (flow > 0.2 ? 1 : 0);
    setLed(pumpLed, flow > 0.2, 0x22c55e);
    setLed(fmLed, flow > 0.2, 0x38bdf8);
    for (const d of flowDots) {
      d.userData.u = (d.userData.u + (dt || 0.016) * (0.05 + fFrac * 0.55)) % 1;
      const p = flowCurve.getPoint(d.userData.u);
      d.position.copy(p);
      d.visible = flow > 0.2;
    }

    // alarm lamp + fault ring
    const flashing = lampOn || over || !lidClosed ||
      (cont && !contFb && Number(c.fb_timer_s ?? 0) > 1.5) || flow < -0.5;
    const blink = 0.5 + 0.5 * Math.sin((elapsed || 0) * 9.0);
    lampMat.emissiveIntensity = lampOn ? 1.2 + 1.6 * blink : 0.0;
    lampLight.intensity = lampOn ? 0.5 + 1.2 * blink : 0.0;
    faultRing.material.emissiveIntensity = flashing ? 0.6 + 1.6 * blink : 0.0;
    pulse = flashing ? 1 : 0;
  }

  function dispose() {
    root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && o.material.map) o.material.map.dispose();
    });
  }

  return { root, update, dispose };
}