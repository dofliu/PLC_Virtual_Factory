function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const P = (x, y, z) => ctx.toScenePos(x, y, z);

  // ---------- helpers ----------
  function shadow(o) { o.castShadow = true; o.receiveShadow = true; return o; }
  function box(w, h, d, mat, x, y, z, parent) {
    const m = shadow(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat));
    m.position.set(x, y, z);
    (parent || root).add(m);
    return m;
  }
  function cyl(rt, rb, h, mat, x, y, z, parent, seg) {
    const m = shadow(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg || 28), mat));
    m.position.set(x, y, z);
    (parent || root).add(m);
    return m;
  }
  function cylX(r, len, mat, x, y, z, parent) {
    const m = cyl(r, r, len, mat, x, y, z, parent);
    m.rotation.z = Math.PI / 2;
    return m;
  }
  function cylZ(r, len, mat, x, y, z, parent) {
    const m = cyl(r, r, len, mat, x, y, z, parent);
    m.rotation.x = Math.PI / 2;
    return m;
  }
  function feet(cx, cz, hx, hz, parent) {
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
      cyl(0.022, 0.026, 0.05, M.darkSteel, cx + sx * hx, 0.025, cz + sz * hz, parent);
      cyl(0.034, 0.034, 0.008, M.stainless, cx + sx * hx, 0.004, cz + sz * hz, parent);
    });
  }
  function led(r, color, x, y, z, parent) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0x222222, emissive: color, emissiveIntensity: 0.15, roughness: 0.4 })
    );
    m.position.set(x, y, z);
    (parent || root).add(m);
    return m;
  }
  function plate(text, w, h) {
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = Math.round(512 * h / w);
    const g = cv.getContext('2d');
    g.fillStyle = '#cfd6df'; g.fillRect(0, 0, cv.width, cv.height);
    g.strokeStyle = '#2d3542'; g.lineWidth = 6; g.strokeRect(5, 5, cv.width - 10, cv.height - 10);
    g.fillStyle = '#1f2937'; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const lines = text.split('\n');
    lines.forEach((t, i) => g.fillText(t, cv.width / 2, cv.height * (i + 1) / (lines.length + 1)));
    const tex = new THREE.CanvasTexture(cv);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, metalness: 0.5, roughness: 0.4 }));
    return m;
  }
  function hose(pts, color) {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])));
    const m = shadow(new THREE.Mesh(
      new THREE.TubeGeometry(curve, 24, 0.009, 8, false),
      new THREE.MeshStandardMaterial({ color: color, roughness: 0.55, metalness: 0.1 })
    ));
    root.add(m);
    return m;
  }

  // ---------- layout (scene coords) ----------
  const base = P(2.0, 0.0, 0.0);          // press center at scene (0, 0, 0)
  const CX = 0.0, CZ = 0.1;
  const BED_TOP = 0.34;

  // Press base frame + bed
  const bedG = new THREE.Group(); bedG.position.set(CX, 0, CZ); root.add(bedG);
  box(0.74, 0.05, 0.52, M.darkSteel, 0, 0.055, 0, bedG);
  box(0.64, 0.22, 0.42, M.darkSteel, 0, 0.19, 0, bedG);
  box(0.70, 0.03, 0.48, M.stainless, 0, BED_TOP + 0.015, 0, bedG);
  feet(0, 0, 0.32, 0.22, bedG);

  // Lower die (heated)
  const dieMat = new THREE.MeshStandardMaterial({ color: 0x4a5160, metalness: 0.8, roughness: 0.35, emissive: 0xff3300, emissiveIntensity: 0.0 });
  const dieG = new THREE.Group(); dieG.position.set(CX, BED_TOP + 0.03, CZ); root.add(dieG);
  const dieBlock = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.07, 0.30), dieMat));
  dieBlock.position.y = 0.035; dieG.add(dieBlock);
  box(0.24, 0.012, 0.20, M.chrome, 0, 0.076, 0, dieG);
  // heater cartridges on die sides
  const heaterLeds = [];
  [-1, 1].forEach(s => {
    cylZ(0.012, 0.34, M.safetyOrange, s * 0.19, 0.035, 0, dieG);
    heaterLeds.push(led(0.012, 0xff4400, s * 0.19, 0.075, 0.16, dieG));
  });

  // 4 columns (dual guide posts visible front/back) + crown
  const colX = [-0.30, 0.30];
  const colZ = [-0.19, 0.19];
  colX.forEach(x => colZ.forEach(z => {
    cyl(0.024, 0.024, 0.80, M.chrome, CX + x, BED_TOP + 0.40, CZ + z, root);
  }));
  const crownY = BED_TOP + 0.82;
  box(0.76, 0.10, 0.52, M.industrialBlue, CX, crownY, CZ, root);
  box(0.80, 0.02, 0.56, M.darkSteel, CX, crownY + 0.06, CZ, root);
  // main hydraulic cylinder on crown
  cyl(0.085, 0.085, 0.22, M.industrialBlue, CX, crownY + 0.17, CZ, root);
  cyl(0.095, 0.095, 0.02, M.stainless, CX, crownY + 0.29, CZ, root);
  cyl(0.095, 0.095, 0.02, M.stainless, CX, crownY + 0.07, CZ, root);

  // Ram group (moves with pressPos)
  const ramHome = BED_TOP + 0.57;   // up position (y of ram plate)
  const ramDown = BED_TOP + 0.155;  // down position
  const ramG = new THREE.Group(); ramG.position.set(CX, ramHome, CZ); root.add(ramG);
  const ramPlate = box(0.58, 0.07, 0.40, M.safetyOrange, 0, 0, 0, ramG);
  box(0.30, 0.06, 0.26, M.stainless, 0, -0.065, 0, ramG);
  const upperDie = box(0.30, 0.03, 0.26, dieMat, 0, -0.11, 0, ramG);
  const rod = cyl(0.04, 0.04, 0.5, M.chrome, 0, 0.28, 0, ramG);
  // guide bushings
  colX.forEach(x => colZ.forEach(z => cyl(0.04, 0.04, 0.09, M.darkSteel, x, 0, z, ramG)));
  // press seam bellows band
  const pressGlow = box(0.31, 0.012, 0.27, new THREE.MeshStandardMaterial({ color: 0x331100, emissive: 0xff2200, emissiveIntensity: 0 }), 0, -0.135, 0, ramG);

  // ---------- Feed cylinder (front side: -X side pushing +X? use left) ----------
  const feedG = new THREE.Group(); feedG.position.set(CX - 0.62, 0.16, CZ + 0.0); root.add(feedG);
  box(0.30, 0.04, 0.10, M.darkSteel, 0, -0.14, 0, feedG);
  feet(0, 0, 0.12, 0.04, feedG);
  // legs for feed table
  [[-0.12, -0.04], [0.12, -0.04], [-0.12, 0.04], [0.12, 0.04]].forEach(([x, z]) => {
    box(0.025, 0.12, 0.025, M.anodizedAlu, x, -0.08, z, feedG);
  });
  cylX(0.03, 0.34, M.industrialBlue, -0.05, 0, 0, feedG);
  cylX(0.034, 0.02, M.stainless, 0.12, 0, 0, feedG);
  cylX(0.034, 0.02, M.stainless, -0.22, 0, 0, feedG);
  const feedRodG = new THREE.Group(); feedG.add(feedRodG);
  const feedRod = cylX(0.012, 0.34, M.chrome, 0.14, 0, 0, feedRodG);
  const feedPusher = box(0.02, 0.07, 0.09, M.safetyOrange, 0.31, 0, 0, feedRodG);
  const feedLedHome = led(0.011, 0x22c55e, -0.2, 0.05, 0.05, feedG);
  const feedLedEnd = led(0.011, 0x22c55e, 0.1, 0.05, 0.05, feedG);
  // feed rail table to die
  box(0.30, 0.012, 0.12, M.stainless, 0.30, -0.07, 0, feedG);

  // ---------- Eject cylinder (right side) ----------
  const ejG = new THREE.Group(); ejG.position.set(CX + 0.40, 0.16, CZ); root.add(ejG);
  box(0.30, 0.04, 0.10, M.darkSteel, 0.1, -0.14, 0, ejG);
  feet(0.1, 0, 0.12, 0.04, ejG);
  [[-0.02, -0.04], [0.22, -0.04], [-0.02, 0.04], [0.22, 0.04]].forEach(([x, z]) => {
    box(0.025, 0.12, 0.025, M.anodizedAlu, x, -0.08, z, ejG);
  });
  cylX(0.03, 0.30, M.industrialBlue, 0.25, 0, 0, ejG);
  const ejRodG = new THREE.Group(); ejG.add(ejRodG);
  cylX(0.012, 0.3, M.chrome, 0.00, 0, 0, ejRodG);
  box(0.02, 0.07, 0.09, M.safetyOrange, -0.15, 0, 0, ejRodG);
  const ejLedHome = led(0.011, 0x22c55e, 0.15, 0.05, 0.05, ejG);
  const ejLedEnd = led(0.011, 0x22c55e, 0.38, 0.05, 0.05, ejG);

  // ---------- Output chute (right) ----------
  const chuteG = new THREE.Group(); chuteG.position.set(CX + 1.20, 0, CZ); root.add(chuteG);
  const chuteSlope = box(0.60, 0.02, 0.24, M.stainless, 0, 0.20, 0, chuteG);
  chuteSlope.rotation.z = -0.28;
  box(0.60, 0.07, 0.015, M.stainless, 0, 0.23, 0.12, chuteG).rotation.z = -0.28;
  box(0.60, 0.07, 0.015, M.stainless, 0, 0.23, -0.12, chuteG).rotation.z = -0.28;
  [[-0.26, -0.10], [-0.26, 0.10], [0.26, -0.10], [0.26, 0.10]].forEach(([x, z]) => {
    box(0.03, x > 0 ? 0.10 : 0.26, 0.03, M.darkSteel, x, x > 0 ? 0.05 : 0.13, z, chuteG);
  });
  feet(0, 0, 0.26, 0.10, chuteG);
  // collection bin
  const binG = new THREE.Group(); binG.position.set(0.40, 0, 0); chuteG.add(binG);
  box(0.28, 0.02, 0.26, M.safetyYellow, 0, 0.01, 0, binG);
  box(0.28, 0.12, 0.012, M.safetyYellow, 0, 0.07, 0.13, binG);
  box(0.28, 0.12, 0.012, M.safetyYellow, 0, 0.07, -0.13, binG);
  box(0.012, 0.12, 0.26, M.safetyYellow, 0.14, 0.07, 0, binG);
  const binParts = [];
  for (let i = 0; i < 6; i++) {
    const bp = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.016, 0.075), M.stainless));
    bp.position.set(-0.07 + (i % 3) * 0.08, 0.03 + Math.floor(i / 3) * 0.02, -0.04 + (i % 2) * 0.08);
    bp.visible = false; binG.add(bp); binParts.push(bp);
  }

  // ---------- Workpiece ----------
  const blankMat = new THREE.MeshStandardMaterial({ color: 0xb4bcc8, metalness: 0.85, roughness: 0.3, emissive: 0xff3300, emissiveIntensity: 0.0 });
  const work = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.02, 0.13), blankMat));
  work.visible = false; root.add(work);
  // blank queue magazine on feed side
  const magG = new THREE.Group(); magG.position.set(CX - 0.98, 0.0, CZ); root.add(magG);
  box(0.16, 0.02, 0.16, M.darkSteel, 0, 0.17, 0, magG);
  [[-0.07, -0.07], [0.07, -0.07], [-0.07, 0.07], [0.07, 0.07]].forEach(([x, z]) => {
    box(0.02, 0.17, 0.02, M.anodizedAlu, x, 0.085, z, magG);
    box(0.02, 0.10, 0.02, M.chrome, x, 0.24, z, magG);
  });
  feet(0, 0, 0.07, 0.07, magG);
  const magBlanks = [];
  for (let i = 0; i < 5; i++) {
    const b = shadow(new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.018, 0.12), M.stainless));
    b.position.set(0, 0.195 + i * 0.02, 0); magG.add(b); magBlanks.push(b);
  }

  // ---------- Hydraulic pump station (behind-left, within safe zone) ----------
  const pumpG = new THREE.Group(); pumpG.position.set(CX - 0.95, 0, CZ - 0.38); root.add(pumpG);
  box(0.46, 0.05, 0.32, M.darkSteel, 0, 0.05, 0, pumpG);
  const tank = box(0.40, 0.22, 0.28, M.industrialBlue, 0, 0.19, 0, pumpG);
  box(0.42, 0.02, 0.30, M.stainless, 0, 0.31, 0, pumpG);
  feet(0, 0, 0.20, 0.13, pumpG);
  const motor = cylX(0.06, 0.18, M.industrialBlue, 0.0, 0.40, 0.0, pumpG);
  for (let i = 0; i < 5; i++) cylX(0.066, 0.008, M.darkSteel, -0.06 + i * 0.03, 0.40, 0, pumpG);
  const fan = new THREE.Group(); fan.position.set(0.11, 0.40, 0); pumpG.add(fan);
  for (let i = 0; i < 4; i++) {
    const bl = box(0.004, 0.045, 0.012, M.stainless, 0, 0.022, 0, fan);
    const pv = new THREE.Group(); pv.rotation.x = i * Math.PI / 2; pv.add(bl); fan.add(pv);
  }
  // gauge with canvas texture
  const gaugeCv = document.createElement('canvas'); gaugeCv.width = 128; gaugeCv.height = 128;
  const gaugeTex = new THREE.CanvasTexture(gaugeCv);
  function drawGauge(bar) {
    const g = gaugeCv.getContext('2d');
    g.fillStyle = '#f8fafc'; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = '#1f2937'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#1f2937'; g.font = 'bold 12px sans-serif'; g.textAlign = 'center';
    g.fillText('0', 28, 108); g.fillText('100', 64, 22); g.fillText('250', 100, 108);
    g.fillText('bar', 64, 96);
    const a = Math.PI * 0.75 + Math.max(0, Math.min(1, bar / 250)) * Math.PI * 1.5;
    g.strokeStyle = bar > 230 ? '#dc2626' : '#111827'; g.lineWidth = 4;
    g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + Math.cos(a) * 46, 64 + Math.sin(a) * 46); g.stroke();
    gaugeTex.needsUpdate = true;
  }
  drawGauge(0);
  const gauge = new THREE.Mesh(new THREE.CircleGeometry(0.04, 28), new THREE.MeshBasicMaterial({ map: gaugeTex }));
  gauge.position.set(0, 0.22, 0.145); pumpG.add(gauge);
  cyl(0.044, 0.044, 0.01, M.chrome, 0, 0.22, 0.14, pumpG).rotation.x = Math.PI / 2;
  const pumpLed = led(0.014, 0x22c55e, 0.15, 0.32, 0.145, pumpG);
  const pumpFault = led(0.014, 0xef4444, 0.19, 0.32, 0.145, pumpG);
  const pNameplate = plate('HYD PUMP\n7.5 kW', 0.12, 0.06);
  pNameplate.position.set(-0.12, 0.22, 0.146); pumpG.add(pNameplate);

  // hydraulic hoses (blue) tank -> cylinder crown
  hose([[CX - 0.95, 0.35, CZ - 0.38], [CX - 0.70, 0.60, CZ - 0.30], [CX - 0.30, 1.10, CZ - 0.20], [CX - 0.04, BED_TOP + 1.00, CZ - 0.04]], 0x2563eb);
  hose([[CX - 0.93, 0.33, CZ - 0.30], [CX - 0.68, 0.55, CZ - 0.22], [CX - 0.25, 1.05, CZ - 0.14], [CX + 0.04, BED_TOP + 0.96, CZ - 0.02]], 0x1d4ed8);

  // ---------- Light curtain (front, two posts) ----------
  const lcG = new THREE.Group(); lcG.position.set(CX, 0, CZ + 0.48); root.add(lcG);
  const lcBeams = [];
  [-0.40, 0.40].forEach(x => {
    box(0.05, 0.55, 0.05, M.safetyYellow, x, 0.275 + 0.05, 0, lcG);
    box(0.09, 0.02, 0.09, M.darkSteel, x, 0.01, 0, lcG);
    feet(x, 0, 0.035, 0.035, lcG);
  });
  const lcEmitLed = led(0.012, 0x22c55e, -0.40, 0.66, 0.03, lcG);
  const lcRecvLed = led(0.012, 0x22c55e, 0.40, 0.66, 0.03, lcG);
  const beamMat = new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.55 });
  for (let i = 0; i < 8; i++) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.80, 6), beamMat);
    b.rotation.z = Math.PI / 2; b.position.set(0, 0.14 + i * 0.065, 0); lcG.add(b); lcBeams.push(b);
  }

  // ---------- Safety guard fence (right of curtain, yellow) ----------
  [-0.55, 0.55].forEach(x => {
    box(0.015, 0.30, 0.30, M.safetyYellow, CX + x, 0.19, CZ + 0.25, root);
  });
  // pickables highlight halo rings
  function halo(parent, r, y) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.006, 8, 48), new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0 }));
    m.rotation.x = Math.PI / 2; m.position.y = y; parent.add(m); return m;
  }
  const pressFault = halo(root, 0.42, 0.04); pressFault.position.set(CX, 0.04, CZ);
  const pumpFaultRing = halo(pumpG, 0.30, 0.02);
  const dieFaultRing = halo(dieG, 0.26, 0.0);

  // nameplates
  const pp = plate('HOT PRESS\nCELL-AI · 180°C', 0.34, 0.12);
  pp.position.set(CX, BED_TOP - 0.05, CZ + 0.215); bedG.add(pp); pp.position.set(0, 0.15, 0.215);

  // ---------- register pickables ----------
  ctx.registerPickable(feedG, 'feed_cylinder');
  ctx.registerPickable(ramG, 'press_ram');
  ctx.registerPickable(ejG, 'eject_cylinder');
  ctx.registerPickable(dieG, 'die_heater');
  ctx.registerPickable(pumpG, 'hydraulic_pump');
  ctx.registerPickable(lcG, 'light_curtain');
  ctx.registerPickable(chuteG, 'output_chute');

  // ---------- update ----------
  const feedXHome = 0.0, feedXEnd = 0.36;
  let fanAngle = 0;
  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const feedPos = Number(c.feedPos ?? 0);
    const pressPos = Number(c.pressPos ?? 0);
    const ejectPos = Number(c.ejectPos ?? 0);
    const oil = Number(c.oilPressure ?? 0);
    const temp = Number(c.dieTemp ?? 20);
    const heaterOn = !!c.heaterOn;
    const pumpOn = !!c.pumpOn;
    const stage = Number(c.partStage ?? 0);
    const queue = Number(c.blankQueue ?? 0);
    const formed = !!c.formed;
    const binCount = Number(c.binCount ?? 0);
    const curtain = !!c.lightCurtainBroken;
    const pumpOver = !!c.pumpOverload;
    const overTemp = !!c.overTemp;
    const overPress = !!c.overPressure;
    const t = elapsed || 0;

    // feed cylinder: rod extends toward die (+X)
    feedRodG.position.x = feedPos * feedXEnd;
    feedLedHome.material.emissiveIntensity = feedPos < 0.05 ? 2.2 : 0.1;
    feedLedEnd.material.emissiveIntensity = feedPos > 0.95 ? 2.2 : 0.1;

    // eject cylinder: rod extends toward chute (+X)
    ejRodG.position.x = ejectPos * 0.45;
    ejLedHome.material.emissiveIntensity = ejectPos < 0.05 ? 2.2 : 0.1;
    ejLedEnd.material.emissiveIntensity = ejectPos > 0.95 ? 2.2 : 0.1;

    // ram
    ramG.position.y = ramHome + (ramDown - ramHome) * pressPos;
    rod.scale.y = 1.0;

    // magazine blanks
    magBlanks.forEach((b, i) => { b.visible = i < queue; });

    // workpiece position by stage
    const dieTopY = BED_TOP + 0.03 + 0.085;
    work.visible = false;
    blankMat.emissiveIntensity = 0;
    if (stage === 2) {
      work.visible = true;
      work.position.set(CX - 0.62 + 0.31 + feedPos * feedXEnd - 0.03, 0.17 + 0.0, CZ);
      work.position.y = 0.16 + 0.07 * 0 + (feedPos > 0.9 ? (dieTopY - 0.16) : 0.0);
      work.scale.set(1, 1, 1);
    } else if (stage === 3) {
      work.visible = true;
      work.position.set(CX, dieTopY + 0.01, CZ);
      work.scale.set(1, formed ? 0.7 : 1.0, 1);
      blankMat.emissiveIntensity = temp > 150 ? Math.min(0.6, (temp - 150) / 100) : 0;
    } else if (stage === 4 || stage === 5) {
      work.visible = true;
      work.position.set(CX + 0.1 + ejectPos * 0.5, dieTopY + 0.01, CZ);
      work.scale.set(1, 0.7, 1);
      blankMat.emissiveIntensity = 0.25;
    } else if (stage === 1 && ejectPos > 0.02) {
      work.visible = true;
      work.position.set(CX + 0.1 + ejectPos * 0.5, dieTopY + 0.01, CZ);
      work.scale.set(1, 0.7, 1);
      blankMat.emissiveIntensity = 0.2;
    }

    // bin count
    binParts.forEach((b, i) => { b.visible = i < Math.min(binCount, 6); });

    // die heater glow
    const warm = Math.max(0, Math.min(1, (temp - 40) / 160));
    const glow = (heaterOn ? 0.55 : 0.18) * warm + (overTemp ? 0.5 : 0);
    dieMat.emissiveIntensity = glow;
    pressGlow.material.emissiveIntensity = glow * 2.0;
    heaterLeds.forEach(l => { l.material.emissiveIntensity = heaterOn ? 2.2 : 0.1; });
    dieFaultRing.material.opacity = overTemp ? (0.5 + 0.5 * Math.sin(t * 8)) : 0;

    // pump
    fanAngle += pumpOn ? dt * 18 : 0;
    fan.rotation.x = fanAngle;
    pumpLed.material.emissiveIntensity = pumpOn ? 2.2 : 0.1;
    pumpFault.material.emissiveIntensity = (pumpOver || overPress) ? (1.2 + Math.sin(t * 10)) : 0.1;
    pumpFaultRing.material.opacity = (pumpOver || overPress) ? (0.5 + 0.5 * Math.sin(t * 8)) : 0;
    if (Math.abs((update._lastOil || -999) - oil) > 0.8) { drawGauge(oil); update._lastOil = oil; }
    const vib = pumpOn ? Math.sin(t * 60) * 0.0006 : 0;
    motor.position.y = 0.40 + vib;

    // light curtain
    lcBeams.forEach(b => { b.material.color.setHex(curtain ? 0xff0000 : 0xff8a1f); });
    beamMat.opacity = curtain ? (0.5 + 0.4 * Math.sin(t * 14)) : 0.35;
    lcEmitLed.material.emissive.setHex(curtain ? 0xff0000 : 0x22c55e);
    lcRecvLed.material.emissive.setHex(curtain ? 0xff0000 : 0x22c55e);
    lcEmitLed.material.emissiveIntensity = 2.2;
    lcRecvLed.material.emissiveIntensity = 2.2;

    // press fault ring (E-stop / curtain / overpressure)
    const fault = curtain || overPress || pumpOver || overTemp;
    pressFault.material.opacity = fault ? (0.4 + 0.5 * Math.sin(t * 9)) : 0;
  }

  function dispose() {
    gaugeTex.dispose();
    root.traverse(o => {
      if (o.geometry) o.geometry.dispose();
    });
  }

  return { root, update, dispose };
}