function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;

  // ---------- helpers ----------
  function mk(geo, mat, x, y, z, parent) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    (parent || root).add(m);
    return m;
  }
  function box(w, h, d, mat, x, y, z, parent) { return mk(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent); }
  function cyl(rt, rb, h, mat, x, y, z, parent, seg) { return mk(new THREE.CylinderGeometry(rt, rb, h, seg || 20), mat, x, y, z, parent); }
  function emi(color, inten) {
    return new THREE.MeshStandardMaterial({ color: color, emissive: color, emissiveIntensity: inten, roughness: 0.4, metalness: 0.1 });
  }
  function foot(x, z, parent) {
    box(0.07, 0.015, 0.07, M.darkSteel, x, 0.0075, z, parent);
    cyl(0.014, 0.014, 0.03, M.chrome, x, 0.03, z, parent, 12);
  }
  function mkLabelTex(text, sub, w, h) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d');
    g.fillStyle = '#e8edf3'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#1f2937'; g.lineWidth = 5; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = '#0b1b33'; g.font = 'bold ' + Math.floor(h * 0.42) + 'px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h * 0.38);
    g.fillStyle = '#2563eb'; g.font = Math.floor(h * 0.22) + 'px sans-serif';
    g.fillText(sub, w / 2, h * 0.76);
    const t = new THREE.CanvasTexture(cv);
    return t;
  }
  function plate(text, sub, x, y, z, rotY, parent) {
    const tex = mkLabelTex(text, sub, 512, 160);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.106),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.2 }));
    m.position.set(x, y, z);
    m.rotation.y = rotY || 0;
    (parent || root).add(m);
    return m;
  }

  // ---------- layout constants ----------
  const X0 = -1.15, X1 = 1.45;               // conveyor span
  const LEN = X1 - X0, CZ = 0.12, CW = 0.34;  // conveyor centre z, width
  const BED_Y = 0.26;                         // conveyor belt surface height
  const rollerTopY = BED_Y;
  const boxS = 0.17;                          // carton size
  const GATE_X = -0.28, LABEL_X = -0.05, INSP_X = 0.38, REJ_X = 0.62, OUT_X = 1.30;
  const TRAVEL = LEN;                         // pos 0..1 -> X0..X1

  // ---------- conveyor frame ----------
  const conv = new THREE.Group(); root.add(conv);
  box(LEN, 0.05, 0.05, M.anodizedAlu, (X0 + X1) / 2, BED_Y - 0.05, CZ - CW / 2 - 0.01, conv);
  box(LEN, 0.05, 0.05, M.anodizedAlu, (X0 + X1) / 2, BED_Y - 0.05, CZ + CW / 2 + 0.01, conv);
  box(LEN, 0.03, 0.02, M.darkSteel, (X0 + X1) / 2, BED_Y - 0.01, CZ - CW / 2 - 0.035, conv);
  box(LEN, 0.03, 0.02, M.darkSteel, (X0 + X1) / 2, BED_Y - 0.01, CZ + CW / 2 + 0.035, conv);
  const legXs = [X0 + 0.06, X0 + LEN * 0.33, X0 + LEN * 0.66, X1 - 0.06];
  for (let i = 0; i < legXs.length; i++) {
    [CZ - CW / 2 - 0.01, CZ + CW / 2 + 0.01].forEach(function (lz) {
      box(0.05, BED_Y - 0.075, 0.05, M.anodizedAlu, legXs[i], (BED_Y - 0.075) / 2 + 0.03, lz, conv);
      foot(legXs[i], lz, conv);
    });
    box(0.03, 0.03, CW + 0.04, M.darkSteel, legXs[i], 0.12, CZ, conv);
  }
  // rollers
  const rollers = [];
  const NR = 34;
  const rollerGeo = new THREE.CylinderGeometry(0.018, 0.018, CW - 0.01, 14);
  for (let i = 0; i < NR; i++) {
    const r = new THREE.Mesh(rollerGeo, i % 2 ? M.chrome : M.stainless);
    r.rotation.x = Math.PI / 2;
    r.position.set(X0 + 0.04 + i * ((LEN - 0.08) / (NR - 1)), rollerTopY - 0.018, CZ);
    r.castShadow = true; r.receiveShadow = true;
    conv.add(r); rollers.push(r);
  }
  // drive motor + gearbox
  const motor = new THREE.Group(); conv.add(motor);
  cyl(0.055, 0.055, 0.17, M.industrialBlue, 0, 0, 0, motor, 24).rotation.z = Math.PI / 2;
  const fins = new THREE.Group(); motor.add(fins);
  for (let i = 0; i < 6; i++) {
    const f = cyl(0.062, 0.062, 0.006, M.darkSteel, -0.07 + i * 0.028, 0, 0, fins, 24); f.rotation.z = Math.PI / 2;
  }
  box(0.08, 0.09, 0.09, M.darkSteel, 0.14, 0, 0, motor);
  box(0.06, 0.04, 0.05, M.safetyYellow, -0.02, 0.07, 0, motor);
  motor.position.set(X0 - 0.14, 0.2, CZ + CW / 2 + 0.07);
  box(0.2, 0.012, 0.12, M.darkSteel, X0 - 0.1, 0.133, CZ + CW / 2 + 0.07, conv);
  // drive chain
  const chain = box(0.15, 0.012, 0.01, M.darkSteel, X0 - 0.03, 0.2, CZ + CW / 2 + 0.03, conv);
  const motorLed = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 12), emi(0x22c55e, 0.1));
  motorLed.position.set(X0 - 0.14, 0.275, CZ + CW / 2 + 0.07); root.add(motorLed);
  const olLed = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 12), emi(0xef4444, 0.1));
  olLed.position.set(X0 - 0.11, 0.275, CZ + CW / 2 + 0.07); root.add(olLed);
  // side guide rails (safety yellow posts)
  [CZ - CW / 2 - 0.05, CZ + CW / 2 + 0.05].forEach(function (gz) {
    box(LEN, 0.015, 0.012, M.safetyYellow, (X0 + X1) / 2, BED_Y + 0.12, gz, root);
    for (let i = 0; i < 5; i++) {
      box(0.016, 0.12, 0.016, M.safetyYellow, X0 + 0.1 + i * (LEN - 0.2) / 4, BED_Y + 0.06, gz, root);
    }
  });
  plate('CELL-AI', 'CASE SEAL · LABEL · REJECT', X0 + 0.55, BED_Y - 0.03, CZ + CW / 2 + 0.065, 0, conv);

  // ---------- stop gate ----------
  const gateG = new THREE.Group(); root.add(gateG);
  const gSide = CZ - CW / 2 - 0.07;
  box(0.12, 0.09, 0.08, M.darkSteel, GATE_X, BED_Y + 0.04, gSide - 0.02, gateG);
  box(0.05, 0.25, 0.05, M.anodizedAlu, GATE_X, BED_Y + 0.13, gSide - 0.02, gateG);
  const gateBody = cyl(0.026, 0.026, 0.13, M.stainless, GATE_X, BED_Y + 0.32, gSide - 0.02, gateG, 20);
  const gateRod = cyl(0.009, 0.009, 0.13, M.chrome, GATE_X, BED_Y + 0.17, gSide - 0.02, gateG, 14);
  const gateBlade = box(0.025, 0.12, 0.2, M.safetyOrange, GATE_X, BED_Y + 0.05, gSide + 0.02, gateG);
  const gateLedGrp = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 10), emi(0xf97316, 0.2));
  gateLedGrp.position.set(GATE_X + 0.04, BED_Y + 0.38, gSide - 0.02); gateG.add(gateLedGrp);
  ctx.registerPickable(gateG, 'stop_gate');
  // box-at-gate photoeye
  box(0.03, 0.04, 0.03, M.darkSteel, GATE_X - 0.07, BED_Y + 0.07, CZ + CW / 2 + 0.07, root);
  box(0.03, 0.04, 0.03, M.darkSteel, GATE_X - 0.07, BED_Y + 0.07, CZ - CW / 2 - 0.07, root);
  const gateBeam = box(0.006, 0.006, CW + 0.14, emi(0xff2222, 1.6), GATE_X - 0.07, BED_Y + 0.07, CZ, root);

  // ---------- labeler gantry ----------
  const lab = new THREE.Group(); root.add(lab);
  [CZ - 0.27, CZ + 0.27].forEach(function (lz) {
    [LABEL_X - 0.17, LABEL_X + 0.17].forEach(function (lx) {
      box(0.05, 0.56, 0.05, M.anodizedAlu, lx, 0.29, lz, lab);
      foot(lx, lz, lab);
    });
  });
  box(0.4, 0.05, 0.05, M.anodizedAlu, LABEL_X, 0.58, CZ - 0.27, lab);
  box(0.4, 0.05, 0.05, M.anodizedAlu, LABEL_X, 0.58, CZ + 0.27, lab);
  box(0.05, 0.05, 0.55, M.anodizedAlu, LABEL_X - 0.17, 0.58, CZ, lab);
  box(0.05, 0.05, 0.55, M.anodizedAlu, LABEL_X + 0.17, 0.58, CZ, lab);
  box(0.3, 0.025, 0.4, M.darkSteel, LABEL_X, 0.61, CZ, lab);
  // label reel roll
  const reel = new THREE.Group(); lab.add(reel);
  cyl(0.085, 0.085, 0.03, M.stainless, 0, 0, 0, reel, 28).rotation.x = Math.PI / 2;
  cyl(0.06, 0.06, 0.034, M.safetyYellow, 0, 0, 0, reel, 28).rotation.x = Math.PI / 2;
  cyl(0.018, 0.018, 0.04, M.chrome, 0, 0, 0, reel, 14).rotation.x = Math.PI / 2;
  reel.position.set(LABEL_X + 0.1, 0.72, CZ + 0.22);
  box(0.03, 0.2, 0.03, M.darkSteel, LABEL_X + 0.1, 0.66, CZ + 0.22, lab);
  // moving head
  const head = new THREE.Group(); lab.add(head);
  head.position.set(LABEL_X, 0.58, CZ);
  const headBody = cyl(0.03, 0.03, 0.2, M.stainless, 0, 0, 0, head, 20);
  const headRod = cyl(0.011, 0.011, 0.2, M.chrome, 0, -0.1, 0, head, 14);
  const applicator = box(0.14, 0.025, 0.14, M.industrialBlue, 0, -0.2, 0, head);
  const applicatorPad = box(0.12, 0.006, 0.12, M.safetyOrange, 0, -0.218, 0, head);
  const labelSheet = box(0.1, 0.004, 0.1, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }), 0, -0.225, 0, head);
  labelSheet.visible = false;
  const applyLed = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 10), emi(0xfacc15, 0.15));
  applyLed.position.set(0.06, -0.19, 0.06); head.add(applyLed);
  const faultRing = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.008, 10, 36),
    new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 0.0, transparent: true, opacity: 0.0 }));
  faultRing.rotation.x = Math.PI / 2; faultRing.position.set(LABEL_X, 0.58, CZ); lab.add(faultRing);
  plate('LABELER', 'CELL-AI · L1', LABEL_X, 0.65, CZ + 0.285, 0, lab);
  ctx.registerPickable(lab, 'labeler_head');
  // cyl hoses
  const hoseMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5, metalness: 0.1 });
  const hc = new THREE.CatmullRomCurve3([
    new THREE.Vector3(LABEL_X + 0.03, 0.66, CZ + 0.02), new THREE.Vector3(LABEL_X + 0.1, 0.74, CZ + 0.1),
    new THREE.Vector3(LABEL_X + 0.17, 0.62, CZ + 0.24)]);
  mk(new THREE.TubeGeometry(hc, 20, 0.006, 8, false), hoseMat, 0, 0, 0, lab);

  // ---------- inspection photoeye ----------
  const insp = new THREE.Group(); root.add(insp);
  box(0.04, 0.2, 0.04, M.anodizedAlu, INSP_X, BED_Y + 0.1, CZ - CW / 2 - 0.07, insp);
  box(0.04, 0.2, 0.04, M.anodizedAlu, INSP_X, BED_Y + 0.1, CZ + CW / 2 + 0.07, insp);
  box(0.035, 0.05, 0.035, M.darkSteel, INSP_X, BED_Y + 0.22, CZ - CW / 2 - 0.07, insp);
  box(0.035, 0.05, 0.035, M.darkSteel, INSP_X, BED_Y + 0.22, CZ + CW / 2 + 0.07, insp);
  const inspBeam = box(0.006, 0.006, CW + 0.14, emi(0x22ff66, 1.6), INSP_X, BED_Y + 0.22, CZ, insp);
  const inspLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 10), emi(0x22c55e, 0.2));
  inspLed.position.set(INSP_X, BED_Y + 0.26, CZ - CW / 2 - 0.07); insp.add(inspLed);
  ctx.registerPickable(insp, 'label_check_pe');

  // ---------- reject pusher + bin ----------
  const rej = new THREE.Group(); root.add(rej);
  const rzBase = CZ - CW / 2 - 0.16;
  box(0.12, 0.2, 0.12, M.darkSteel, REJ_X, BED_Y + 0.0, rzBase - 0.04, rej);
  box(0.08, 0.06, 0.06, M.anodizedAlu, REJ_X, BED_Y + 0.12, rzBase - 0.01, rej);
  box(0.14, 0.012, 0.15, M.darkSteel, REJ_X, 0.02, rzBase - 0.04, rej);
  foot(REJ_X - 0.05, rzBase - 0.04, rej); foot(REJ_X + 0.05, rzBase - 0.04, rej);
  const rejBody = cyl(0.038, 0.038, 0.17, M.stainless, 0, 0, 0, rej, 22);
  rejBody.rotation.x = Math.PI / 2; rejBody.position.set(REJ_X, BED_Y + 0.08, rzBase + 0.05);
  const rejRod = cyl(0.012, 0.012, 0.2, M.chrome, 0, 0, 0, rej, 14);
  rejRod.rotation.x = Math.PI / 2;
  const rejHead = box(0.07, 0.11, 0.025, M.safetyOrange, REJ_X, BED_Y + 0.08, rzBase + 0.18, rej);
  const rejLsF = box(0.025, 0.025, 0.025, emi(0x22c55e, 0.2), REJ_X + 0.05, BED_Y + 0.12, rzBase - 0.02, rej);
  const rejLsB = box(0.025, 0.025, 0.025, emi(0x22c55e, 0.2), REJ_X + 0.05, BED_Y + 0.12, rzBase + 0.13, rej);
  ctx.registerPickable(rej, 'reject_pusher');
  // reject chute + bin (on far side)
  const bin = new THREE.Group(); root.add(bin);
  const bz = CZ + CW / 2 + 0.28;
  box(0.28, 0.02, 0.28, M.darkSteel, REJ_X, 0.01, bz, bin);
  box(0.28, 0.18, 0.012, M.safetyYellow, REJ_X, 0.1, bz - 0.14, bin);
  box(0.28, 0.18, 0.012, M.safetyYellow, REJ_X, 0.1, bz + 0.14, bin);
  box(0.012, 0.18, 0.28, M.safetyYellow, REJ_X - 0.14, 0.1, bz, bin);
  box(0.012, 0.18, 0.28, M.safetyYellow, REJ_X + 0.14, 0.1, bz, bin);
  box(0.24, 0.02, 0.2, M.darkSteel, REJ_X, 0.22, CZ + CW / 2 + 0.07, bin).rotation.x = 0.0;
  const chute = box(0.24, 0.012, 0.24, M.stainless, REJ_X, 0.24, CZ + CW / 2 + 0.11, bin);
  chute.rotation.x = -0.22;
  plate('REJECT', 'BIN', REJ_X, 0.17, bz + 0.147, 0, bin);
  const binBoxes = [];
  for (let i = 0; i < 4; i++) {
    const b = box(0.1, 0.1, 0.1, new THREE.MeshStandardMaterial({ color: 0xb08968, roughness: 0.85 }),
      REJ_X - 0.06 + (i % 2) * 0.12, 0.07 + Math.floor(i / 2) * 0.1, bz - 0.04 + (i % 2) * 0.04, bin);
    b.visible = false; binBoxes.push(b);
  }
  ctx.registerPickable(bin, 'reject_bin');

  // ---------- good out photoeye + exit table ----------
  const outG = new THREE.Group(); root.add(outG);
  box(0.04, 0.2, 0.04, M.anodizedAlu, OUT_X, BED_Y + 0.1, CZ - CW / 2 - 0.07, outG);
  box(0.04, 0.2, 0.04, M.anodizedAlu, OUT_X, BED_Y + 0.1, CZ + CW / 2 + 0.07, outG);
  box(0.035, 0.05, 0.035, M.darkSteel, OUT_X, BED_Y + 0.22, CZ - CW / 2 - 0.07, outG);
  box(0.035, 0.05, 0.035, M.darkSteel, OUT_X, BED_Y + 0.22, CZ + CW / 2 + 0.07, outG);
  const outBeam = box(0.006, 0.006, CW + 0.14, emi(0x22ff66, 1.6), OUT_X, BED_Y + 0.22, CZ, outG);
  const outLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 10), emi(0x22c55e, 0.2));
  outLed.position.set(OUT_X, BED_Y + 0.26, CZ - CW / 2 - 0.07); outG.add(outLed);
  ctx.registerPickable(outG, 'good_out_pe');

  // ---------- feed conveyor pickable (rollers, frame, motor) ----------
  ctx.registerPickable(conv, 'feed_conveyor');

  // ---------- local tower light & buzzer (visual repeater on conveyor frame) ----------
  const tw = new THREE.Group(); root.add(tw);
  const twx = X0 + 0.02, twz = CZ - CW / 2 - 0.13;
  box(0.06, 0.012, 0.06, M.darkSteel, twx, 0.006, twz, tw);
  cyl(0.011, 0.011, 0.3, M.stainless, twx, 0.16, twz, tw, 12);
  const lampG = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.045, 18), emi(0x16a34a, 0.1));
  lampG.position.set(twx, 0.33, twz); tw.add(lampG);
  const lampY = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.045, 18), emi(0xeab308, 0.1));
  lampY.position.set(twx, 0.375, twz); tw.add(lampY);
  const lampR = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.045, 18), emi(0xdc2626, 0.1));
  lampR.position.set(twx, 0.42, twz); tw.add(lampR);
  const buzzer = cyl(0.022, 0.022, 0.03, M.darkSteel, twx, 0.45, twz, tw, 16);
  const buzzRing = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.003, 8, 24),
    new THREE.MeshBasicMaterial({ color: 0xff6666, transparent: true, opacity: 0.0 }));
  buzzRing.position.set(twx, 0.45, twz); buzzRing.rotation.x = Math.PI / 2; tw.add(buzzRing);
  ctx.registerPickable(tw, 'tower_light');

  // ---------- cartons ----------
  const cartonMat = new THREE.MeshStandardMaterial({ color: 0xc9a273, roughness: 0.85, metalness: 0.02 });
  const tapeMat = new THREE.MeshStandardMaterial({ color: 0xe8d9b5, roughness: 0.6 });
  const labelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
  const MAXBOX = 8;
  const cartons = [];
  for (let i = 0; i < MAXBOX; i++) {
    const g = new THREE.Group();
    box(boxS, boxS * 0.8, boxS, cartonMat, 0, boxS * 0.4, 0, g);
    box(boxS + 0.002, 0.006, 0.03, tapeMat, 0, boxS * 0.8 + 0.001, 0, g);
    const lbl = box(0.09, 0.003, 0.07, labelMat, 0, boxS * 0.8 + 0.003, 0.015, g);
    lbl.visible = false;
    const lblDot = box(0.02, 0.004, 0.02, new THREE.MeshStandardMaterial({ color: 0x111827 }), 0.02, boxS * 0.8 + 0.006, 0.015, g);
    lblDot.visible = false;
    g.visible = false;
    root.add(g);
    cartons.push({ g: g, lbl: lbl, dot: lblDot });
  }
  const binMemo = { count: 0 };

  // ---------- counters display panel ----------
  const dispTexCv = document.createElement('canvas'); dispTexCv.width = 256; dispTexCv.height = 128;
  const dispTex = new THREE.CanvasTexture(dispTexCv);
  const dispMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.15),
    new THREE.MeshStandardMaterial({ map: dispTex, emissive: 0xffffff, emissiveMap: dispTex, emissiveIntensity: 0.7, roughness: 0.4 }));
  dispMesh.position.set(X1 - 0.18, BED_Y + 0.32, CZ - CW / 2 - 0.13); root.add(dispMesh);
  box(0.02, 0.3, 0.02, M.darkSteel, X1 - 0.18, BED_Y + 0.15, CZ - CW / 2 - 0.13, root);
  box(0.32, 0.17, 0.02, M.darkSteel, X1 - 0.18, BED_Y + 0.32, CZ - CW / 2 - 0.145, root);
  let lastDisp = '';
  function drawDisp(good, rej) {
    const key = good + '/' + rej;
    if (key === lastDisp) return; lastDisp = key;
    const g = dispTexCv.getContext('2d');
    g.fillStyle = '#02130a'; g.fillRect(0, 0, 256, 128);
    g.fillStyle = '#22c55e'; g.font = 'bold 34px monospace'; g.textAlign = 'left';
    g.fillText('GOOD ' + String(good).padStart(3, '0'), 14, 50);
    g.fillStyle = '#ef4444';
    g.fillText('REJ  ' + String(rej).padStart(3, '0'), 14, 100);
    dispTex.needsUpdate = true;
  }
  drawDisp(0, 0);

  // ---------- update ----------
  function update(state, dt, elapsed) {
    const w = (state && state.world) || {};
    const c = w.custom || {};
    const out = (state && state.plc && state.plc.outputs) || {};
    const inp = (state && state.plc && state.plc.inputs) || {};
    const gatePos = Number(c.gate_pos ?? 0);
    const headPos = Number(c.label_head_pos ?? 0);
    const rejPos = Number(c.reject_pos ?? 0);
    const phase = Number(c.conveyor_phase ?? 0);
    const running = !!(out.Q_ConveyorMotor ?? c.conveyor_running);
    const applyOn = !!(out.Q_LabelApply ?? c.label_apply_active);
    const fJam = !!c.fault_box_jam, fRej = !!c.fault_reject_cyl_stuck;
    const fLab = !!c.fault_labeler, fOl = !!c.fault_motor_overload;
    const anyFault = fJam || fRej || fLab || fOl;
    const t = elapsed || 0;

    // rollers
    const rot = phase * Math.PI * 2 * 14;
    for (let i = 0; i < rollers.length; i++) rollers[i].rotation.y = 0, rollers[i].rotation.x = Math.PI / 2, rollers[i].rotation.z = rot + i * 0.0;
    chain.position.y = 0.2 + Math.sin(rot * 3.0) * 0.003;
    motor.rotation.x = Math.sin(t * 40) * (running ? 0.003 : 0);
    motorLed.material.emissiveIntensity = running ? 2.4 : 0.1;
    olLed.material.emissiveIntensity = fOl ? (1.2 + Math.sin(t * 10) * 1.0) : 0.1;

    // gate: pos 0 up (open) -> 1 down (closed)
    const gDrop = gatePos * 0.14;
    gateBlade.position.y = BED_Y + 0.17 - gDrop;
    gateRod.position.y = BED_Y + 0.235 - gDrop * 0.5;
    gateRod.scale.y = 1 + gDrop * 2.0;
    gateLedGrp.material.emissiveIntensity = gatePos > 0.5 ? 2.2 : 0.2;
    const boxAtGate = !!(inp.I_BoxAtGate);
    gateBeam.material.emissiveIntensity = boxAtGate ? 0.3 : 1.8;
    gateBeam.material.color.setHex(boxAtGate ? 0x555555 : 0xff2222);

    // labeler head: pos 0 up -> 1 down
    const hDrop = headPos * 0.22;
    head.position.y = 0.58 - hDrop;
    headRod.scale.y = 1 + 0.0;
    labelSheet.visible = applyOn || headPos > 0.9;
    applyLed.material.emissiveIntensity = applyOn ? 2.6 : 0.15;
    reel.rotation.z = t * (headPos > 0.05 ? 3 : 0.3);
    faultRing.material.emissiveIntensity = fLab ? (1.0 + Math.sin(t * 9) * 1.0) : 0.0;
    faultRing.material.opacity = fLab ? 0.9 : 0.0;

    // reject: pos 0 retracted -> 1 extended (push toward +Z across conveyor)
    const rPush = rejPos * 0.34;
    rejRod.position.set(REJ_X, BED_Y + 0.08, rzBase + 0.05 + 0.1 + rPush * 0.5);
    rejRod.scale.y = 1 + rPush * 2.5;
    rejHead.position.z = rzBase + 0.18 + rPush;
    rejLsF.material.emissiveIntensity = (!!inp.I_RejectFwdLS || rejPos > 0.95) ? 2.4 : 0.15;
    rejLsB.material.emissiveIntensity = (!!inp.I_RejectBackLS || rejPos < 0.05) ? 2.4 : 0.15;
    rejHead.material = fRej ? (rejHead.userData.faultMat || (rejHead.userData.faultMat = emi(0xff2222, 1.4))) : M.safetyOrange;

    // inspection & good-out beams
    const labOkPE = !!inp.I_LabelOkPE, goodPE = !!inp.I_GoodOutPE;
    inspBeam.material.emissiveIntensity = labOkPE ? 2.6 : 1.2;
    inspLed.material.emissiveIntensity = labOkPE ? 2.4 : 0.2;
    outLed.material.emissiveIntensity = goodPE ? 2.4 : 0.2;
    outBeam.material.emissiveIntensity = goodPE ? 0.3 : 1.6;

    // tower light
    const gOn = !!out.Q_TowerGreen, yOn = !!out.Q_TowerYellow, rOn = !!out.Q_TowerRed, bz = !!out.Q_Buzzer;
    lampG.material.emissiveIntensity = gOn ? 2.4 : 0.08;
    lampY.material.emissiveIntensity = yOn ? 2.4 : 0.08;
    lampR.material.emissiveIntensity = rOn ? 2.6 : 0.08;
    buzzRing.material.opacity = bz ? (0.3 + 0.7 * Math.abs(Math.sin(t * 12))) : 0.0;
    buzzRing.scale.setScalar(1 + (bz ? 0.4 * Math.abs(Math.sin(t * 12)) : 0));

    // cartons
    const list = Array.isArray(c.boxes) ? c.boxes : [];
    for (let i = 0; i < cartons.length; i++) {
      const cart = cartons[i];
      if (i < list.length) {
        const b = list[i];
        const p = Math.max(0, Math.min(1, Number(b.pos ?? 0)));
        // pos is fraction of conveyor span; gate zone at 0.32 etc, map directly across span
        cart.g.visible = true;
        const px = X0 + 0.06 + p * (LEN - 0.12) * 1.0;
        let pz = CZ;
        // rejected path: when reject extended and box near reject station push sideways
        const nearRej = Math.abs(px - REJ_X) < 0.14;
        if (nearRej && rejPos > 0.02 && !b.labeled) pz = CZ + rejPos * 0.46;
        cart.g.position.set(px, BED_Y + 0.001, pz);
        const lb = !!b.labeled;
        cart.lbl.visible = lb; cart.dot.visible = lb;
        cart.g.rotation.y = fJam ? Math.sin(t * 25 + i) * 0.04 : 0;
      } else {
        cart.g.visible = false;
      }
    }

    // reject bin fill
    const rbc = Number(c.rejected_bin_count ?? c.reject_count ?? 0);
    for (let i = 0; i < binBoxes.length; i++) binBoxes[i].visible = i < rbc;
    drawDisp(Number(c.good_out_count ?? c.good_count ?? 0), Number(c.reject_count ?? 0));

    // fault pulse on conveyor guide: flash display backlight
    dispMesh.material.emissiveIntensity = anyFault ? (0.4 + 0.5 * Math.abs(Math.sin(t * 6))) : 0.7;
  }

  function dispose() {
    root.traverse(function (o) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        ms.forEach(function (m) {
          if (m === M.stainless || m === M.anodizedAlu || m === M.darkSteel || m === M.industrialBlue ||
            m === M.safetyOrange || m === M.safetyYellow || m === M.glass || m === M.chrome) return;
          if (m.map) m.map.dispose();
          m.dispose();
        });
      }
    });
  }

  return { root: root, update: update, dispose: dispose };
}