function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;

  const dyn = [];
  const temp = [];
  const pickables = {};

  function mark(o) {
    o.castShadow = true;
    o.receiveShadow = true;
    return o;
  }

  function add(parent, mesh) {
    parent.add(mark(mesh));
    return mesh;
  }

  function makeMatLabel(text, w, h, bg, fg, border) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 192;
    const g = c.getContext('2d');
    g.fillStyle = bg;
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = border;
    g.lineWidth = 12;
    g.strokeRect(8, 8, c.width - 16, c.height - 16);
    g.fillStyle = fg;
    g.font = '700 54px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, c.width * 0.5, c.height * 0.5);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({ map: tex, metalness: 0.2, roughness: 0.65 });
    return new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  }

  function makeFoot(x, z, h, parent) {
    const foot = new THREE.Group();
    foot.position.set(x, h * 0.5, z);
    add(foot, new THREE.CylinderGeometry(0.018, 0.018, h, 18), M.darkSteel);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.008, 20), M.stainless);
    pad.position.y = -h * 0.5 + 0.004;
    add(foot, pad.geometry, pad.material);
    parent.add(foot);
    return foot;
  }

  function mesh(geo, mat, x, y, z, rx, ry, rz, parent) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x || 0, y || 0, z || 0);
    m.rotation.set(rx || 0, ry || 0, rz || 0);
    add(parent || root, m);
    return m;
  }

  function tube(points, radius, mat, parent) {
    const curve = new THREE.CatmullRomCurve3(points);
    const t = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, radius, 10, false), mat);
    add(parent || root, t);
    return t;
  }

  function led(color) {
    return new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.05,
      metalness: 0.15,
      roughness: 0.35
    });
  }

  const ledGreen = led(0x22c55e);
  const ledYellow = led(0xfacc15);
  const ledRed = led(0xef4444);
  const ledBlue = led(0x38bdf8);
  const ledWhite = led(0xe5f4ff);

  function setLed(mat, on, boost) {
    mat.emissiveIntensity = on ? (boost || 2.2) : 0.05;
  }

  function buildConveyor(len, wid, h, rollerCount) {
    const g = new THREE.Group();
    mesh(new THREE.BoxGeometry(len, 0.08, wid), M.darkSteel, 0, h, 0, 0, 0, 0, g);
    mesh(new THREE.BoxGeometry(len + 0.08, 0.03, wid + 0.08), M.anodizedAlu, 0, h + 0.055, 0, 0, 0, 0, g);
    for (let i = 0; i < rollerCount; i++) {
      const x = -len * 0.45 + (i / (rollerCount - 1)) * len * 0.9;
      const r = mesh(new THREE.CylinderGeometry(0.028, 0.028, wid * 0.9, 20), M.stainless, x, h + 0.08, 0, Math.PI * 0.5, 0, 0, g);
      dyn.push({ type: 'roller', mesh: r });
    }
    const legPos = [
      [-len * 0.38, -wid * 0.35], [len * 0.38, -wid * 0.35],
      [-len * 0.38, wid * 0.35], [len * 0.38, wid * 0.35]
    ];
    legPos.forEach(p => {
      mesh(new THREE.BoxGeometry(0.04, h, 0.04), M.anodizedAlu, p[0], h * 0.5, p[1], 0, 0, 0, g);
      mesh(new THREE.BoxGeometry(0.08, 0.01, 0.08), M.stainless, p[0], 0.005, p[1], 0, 0, 0, g);
      mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.035, 16), M.darkSteel, p[0], 0.0275, p[1], 0, 0, 0, g);
    });
    return g;
  }

  function buildPart(kind) {
    const g = new THREE.Group();
    if (kind === 'raw') {
      mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.11, 24), M.stainless, 0, 0, 0, Math.PI * 0.5, 0, 0, g);
      mesh(new THREE.CylinderGeometry(0.046, 0.046, 0.13, 24), M.chrome, 0, 0, 0, Math.PI * 0.5, 0, 0, g);
    } else {
      mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.11, 24), M.darkSteel, 0, 0, 0, Math.PI * 0.5, 0, 0, g);
      mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.125, 20), M.chrome, 0, 0, 0, Math.PI * 0.5, 0, 0, g);
      mesh(new THREE.TorusGeometry(0.035, 0.006, 10, 28), M.chrome, 0, 0, 0, 0, Math.PI * 0.5, 0, g);
    }
    return g;
  }

  const floorSkid = new THREE.Group();
  root.add(floorSkid);
  mesh(new THREE.BoxGeometry(2.72, 0.04, 0.86), M.darkSteel, 0.1, 0.02, 0.14, 0, 0, 0, floorSkid);
  mesh(new THREE.BoxGeometry(2.76, 0.008, 0.90), M.stainless, 0.1, 0.044, 0.14, 0, 0, 0, floorSkid);
  [
    [-1.16, -0.24], [-0.4, -0.24], [0.36, -0.24], [1.16, -0.24],
    [-1.16, 0.52], [-0.4, 0.52], [0.36, 0.52], [1.16, 0.52]
  ].forEach(p => {
    mesh(new THREE.BoxGeometry(0.10, 0.012, 0.10), M.stainless, p[0], 0.006, p[1], 0, 0, 0, floorSkid);
    mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.032, 16), M.darkSteel, p[0], 0.028, p[1], 0, 0, 0, floorSkid);
  });

  const infeed = new THREE.Group();
  infeed.position.set(-0.98, 0, 0.24);
  root.add(infeed);
  infeed.add(buildConveyor(0.72, 0.24, 0.12, 7));
  mesh(new THREE.BoxGeometry(0.08, 0.13, 0.28), M.safetyYellow, -0.38, 0.17, 0, 0, 0, 0, infeed);
  mesh(new THREE.BoxGeometry(0.02, 0.02, 0.26), M.chrome, -0.33, 0.23, 0, 0, 0, 0, infeed);
  const infeedSensor = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 14), ledBlue, 0.29, 0.21, -0.09, 0, 0, Math.PI * 0.5, infeed);
  const infeedPart = buildPart('raw');
  infeedPart.position.set(-0.16, 0.205, 0);
  infeed.add(infeedPart);
  for (let i = 0; i < 4; i++) {
    const p = buildPart('raw');
    p.position.set(-0.18 + i * 0.085, 0.205, 0.08);
    p.scale.setScalar(0.86);
    infeed.add(p);
    temp.push(p);
  }
  pickables.infeed_conveyor = infeed;
  ctx.registerPickable(infeed, 'infeed_conveyor');

  const outfeed = new THREE.Group();
  outfeed.position.set(0.18, 0, 0.46);
  root.add(outfeed);
  outfeed.add(buildConveyor(0.70, 0.22, 0.12, 7));
  mesh(new THREE.BoxGeometry(0.10, 0.08, 0.28), M.safetyYellow, 0.38, 0.16, 0, 0, 0, 0, outfeed);
  const outfeedSensor = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.03, 14), ledGreen, -0.30, 0.21, 0.09, 0, 0, Math.PI * 0.5, outfeed);
  const outfeedPart = buildPart('finished');
  outfeedPart.position.set(-0.05, 0.205, 0);
  outfeed.add(outfeedPart);
  pickables.outfeed_conveyor = outfeed;
  ctx.registerPickable(outfeed, 'outfeed_conveyor');

  const gantry = new THREE.Group();
  root.add(gantry);
  const postPos = [
    [-0.34, -0.14], [0.72, -0.14], [-0.34, 0.30], [0.72, 0.30]
  ];
  postPos.forEach(p => {
    mesh(new THREE.BoxGeometry(0.07, 1.18, 0.07), M.anodizedAlu, p[0], 0.59, p[1], 0, 0, 0, gantry);
    mesh(new THREE.BoxGeometry(0.13, 0.015, 0.13), M.stainless, p[0], 0.0075, p[1], 0, 0, 0, gantry);
    mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 16), M.darkSteel, p[0], 0.03, p[1], 0, 0, 0, gantry);
  });
  mesh(new THREE.BoxGeometry(1.20, 0.09, 0.11), M.anodizedAlu, 0.19, 1.18, 0.08, 0, 0, 0, gantry);
  mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.06, 18), M.chrome, 0.19, 1.14, 0.045, 0, 0, Math.PI * 0.5, gantry);
  mesh(new THREE.CylinderGeometry(0.014, 0.014, 1.06, 18), M.chrome, 0.19, 1.14, 0.115, 0, 0, Math.PI * 0.5, gantry);
  const cableChain = tube([
    new THREE.Vector3(-0.18, 1.18, 0.12),
    new THREE.Vector3(0.0, 1.26, 0.18),
    new THREE.Vector3(0.2, 1.25, 0.18),
    new THREE.Vector3(0.4, 1.14, 0.17)
  ], 0.016, M.darkSteel, gantry);

  const carriage = new THREE.Group();
  carriage.position.set(-0.18, 1.14, 0.08);
  gantry.add(carriage);
  mesh(new THREE.BoxGeometry(0.16, 0.12, 0.15), M.industrialBlue, 0, 0, 0, 0, 0, 0, carriage);
  mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.18, 18), M.darkSteel, 0, 0.09, 0, Math.PI * 0.5, 0, 0, carriage);
  const zRailL = mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.62, 14), M.chrome, -0.035, -0.26, 0, 0, 0, 0, carriage);
  const zRailR = mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.62, 14), M.chrome, 0.035, -0.26, 0, 0, 0, 0, carriage);
  const zAxis = new THREE.Group();
  zAxis.position.set(0, -0.08, 0);
  carriage.add(zAxis);
  mesh(new THREE.BoxGeometry(0.10, 0.18, 0.11), M.anodizedAlu, 0, -0.08, 0, 0, 0, 0, zAxis);
  mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.20, 16), M.chrome, 0, -0.18, 0, 0, 0, 0, zAxis);
  const gripper = new THREE.Group();
  gripper.position.set(0, -0.32, 0);
  zAxis.add(gripper);
  mesh(new THREE.BoxGeometry(0.12, 0.06, 0.10), M.safetyOrange, 0, 0, 0, 0, 0, 0, gripper);
  mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.11, 12), M.chrome, -0.02, -0.03, 0, 0, 0, Math.PI * 0.5, gripper);
  mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.11, 12), M.chrome, 0.02, -0.03, 0, 0, 0, Math.PI * 0.5, gripper);
  const jawL = mesh(new THREE.BoxGeometry(0.02, 0.08, 0.025), M.darkSteel, -0.035, -0.07, 0, 0, 0, 0, gripper);
  const jawR = mesh(new THREE.BoxGeometry(0.02, 0.08, 0.025), M.darkSteel, 0.035, -0.07, 0, 0, 0, 0, gripper);
  const armPart = buildPart('raw');
  armPart.visible = false;
  gripper.add(armPart);
  armPart.rotation.z = Math.PI * 0.5;
  armPart.position.set(0, -0.08, 0);
  tube([
    new THREE.Vector3(0.06, -0.02, 0.04),
    new THREE.Vector3(0.10, 0.02, 0.08),
    new THREE.Vector3(0.12, 0.10, 0.10),
    new THREE.Vector3(0.05, 0.17, 0.05)
  ], 0.007, new THREE.MeshStandardMaterial({ color: 0x3b82f6, metalness: 0.2, roughness: 0.5 }), gripper);
  pickables.gantry_arm = gantry;
  ctx.registerPickable(gantry, 'gantry_arm');

  const cnc = new THREE.Group();
  cnc.position.set(0.92, 0, 0.02);
  root.add(cnc);
  mesh(new THREE.BoxGeometry(0.88, 0.05, 0.62), M.darkSteel, 0, 0.025, 0, 0, 0, 0, cnc);
  mesh(new THREE.BoxGeometry(0.86, 1.42, 0.58), new THREE.MeshStandardMaterial({ color: 0xd9dee5, metalness: 0.22, roughness: 0.55 }), 0, 0.76, 0, 0, 0, 0, cnc);
  mesh(new THREE.BoxGeometry(0.86, 0.16, 0.60), M.darkSteel, 0, 1.40, 0, 0, 0, 0, cnc);
  mesh(new THREE.BoxGeometry(0.12, 1.22, 0.60), M.darkSteel, -0.37, 0.74, 0, 0, 0, 0, cnc);
  mesh(new THREE.BoxGeometry(0.10, 1.22, 0.60), M.darkSteel, 0.37, 0.74, 0, 0, 0, 0, cnc);
  const chamber = new THREE.Group();
  chamber.position.set(0.08, 0.83, 0);
  cnc.add(chamber);
  mesh(new THREE.BoxGeometry(0.58, 0.06, 0.48), M.darkSteel, 0, -0.30, 0, 0, 0, 0, chamber);
  mesh(new THREE.BoxGeometry(0.56, 0.48, 0.46), new THREE.MeshStandardMaterial({ color: 0x2c3440, metalness: 0.55, roughness: 0.42 }), 0.02, 0.00, 0, 0, 0, 0, chamber);
  const spindle = new THREE.Group();
  spindle.position.set(0.16, 0.18, 0);
  chamber.add(spindle);
  mesh(new THREE.CylinderGeometry(0.065, 0.085, 0.18, 22), M.industrialBlue, 0, 0.08, 0, 0, 0, 0, spindle);
  const spindleRotor = mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.20, 18), M.chrome, 0, -0.04, 0, 0, 0, 0, spindle);
  const tool = mesh(new THREE.ConeGeometry(0.018, 0.08, 18), M.stainless, 0, -0.18, 0, Math.PI, 0, 0, spindle);

  const chuck = new THREE.Group();
  chuck.position.set(-0.13, -0.02, 0);
  chamber.add(chuck);
  mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.10, 24), M.darkSteel, 0, 0, 0, Math.PI * 0.5, 0, 0, chuck);
  const jaws = [];
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3;
    const j = mesh(new THREE.BoxGeometry(0.05, 0.025, 0.05), M.stainless, Math.cos(a) * 0.07, Math.sin(a) * 0.07, 0, 0, 0, a, chuck);
    jaws.push({ mesh: j, a });
  }
  const chuckPart = buildPart('finished');
  chuckPart.rotation.z = Math.PI * 0.5;
  chuckPart.position.set(0, 0, 0);
  chamber.add(chuckPart);

  const doorTrack = mesh(new THREE.BoxGeometry(0.52, 0.05, 0.06), M.anodizedAlu, 0.06, 1.18, 0.295, 0, 0, 0, cnc);
  const door = new THREE.Group();
  door.position.set(0.00, 0.84, 0.296);
  cnc.add(door);
  mesh(new THREE.BoxGeometry(0.42, 0.94, 0.03), new THREE.MeshStandardMaterial({ color: 0xbfd1de, transparent: true, opacity: 0.34, metalness: 0.15, roughness: 0.08 }), 0, 0, 0, 0, 0, 0, door);
  mesh(new THREE.BoxGeometry(0.44, 0.06, 0.04), M.darkSteel, 0, 0.48, 0, 0, 0, 0, door);
  mesh(new THREE.BoxGeometry(0.44, 0.06, 0.04), M.darkSteel, 0, -0.48, 0, 0, 0, 0, door);
  mesh(new THREE.BoxGeometry(0.04, 0.94, 0.04), M.darkSteel, -0.20, 0, 0, 0, 0, 0, door);
  mesh(new THREE.BoxGeometry(0.04, 0.94, 0.04), M.darkSteel, 0.20, 0, 0, 0, 0, 0, door);
  const doorLed = mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.025, 14), ledYellow, -0.32, 1.26, 0.31, 0, 0, Math.PI * 0.5, cnc);

  const cncPanel = new THREE.Group();
  cncPanel.position.set(0.34, 1.02, 0.31);
  cnc.add(cncPanel);
  mesh(new THREE.BoxGeometry(0.14, 0.34, 0.08), M.darkSteel, 0, 0, 0, 0, 0, 0, cncPanel);
  const panelLedRun = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 12), ledGreen, -0.03, 0.09, 0.045, 0, 0, Math.PI * 0.5, cncPanel);
  const panelLedAlarm = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.02, 12), ledRed, 0.03, 0.09, 0.045, 0, 0, Math.PI * 0.5, cncPanel);
  const name1 = makeMatLabel('CELL-AI', 0.28, 0.08, '#1f2937', '#f8fafc', '#9ca3af');
  name1.position.set(0.0, -0.08, 0.045);
  cncPanel.add(mark(name1));

  pickables.cnc_safety_door = door;
  pickables.cnc_chuck = chuck;
  pickables.cnc_spindle = spindle;
  ctx.registerPickable(door, 'cnc_safety_door');
  ctx.registerPickable(chuck, 'cnc_chuck');
  ctx.registerPickable(spindle, 'cnc_spindle');

  const tower = new THREE.Group();
  tower.position.set(0.84, 0, 0.46);
  root.add(tower);
  mesh(new THREE.BoxGeometry(0.12, 0.015, 0.12), M.stainless, 0, 0.0075, 0, 0, 0, 0, tower);
  mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.68, 16), M.chrome, 0, 0.34, 0, 0, 0, 0, tower);
  const segG = mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.07, 20), ledGreen, 0, 0.58, 0, 0, 0, 0, tower);
  const segY = mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.07, 20), ledYellow, 0, 0.66, 0, 0, 0, 0, tower);
  const segR = mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.07, 20), ledRed, 0, 0.74, 0, 0, 0, 0, tower);
  pickables.tower_light = tower;
  ctx.registerPickable(tower, 'tower_light');

  const op = new THREE.Group();
  op.position.set(-0.76, 0, 0.50);
  root.add(op);
  mesh(new THREE.BoxGeometry(0.10, 0.015, 0.10), M.stainless, 0, 0.0075, 0, 0, 0, 0, op);
  mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.82, 16), M.darkSteel, 0, 0.41, 0, 0, 0, 0, op);
  const box = new THREE.Group();
  box.position.set(0, 0.93, 0);
  op.add(box);
  mesh(new THREE.BoxGeometry(0.22, 0.22, 0.12), new THREE.MeshStandardMaterial({ color: 0xd6dde5, metalness: 0.25, roughness: 0.58 }), 0, 0, 0, 0, 0.25, 0, box);
  const pbStart = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.018, 20), ledGreen, -0.05, 0.03, 0.06, Math.PI * 0.5, 0, 0, box);
  const pbStop = mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.018, 20), ledYellow, 0.00, 0.03, 0.06, Math.PI * 0.5, 0, 0, box);
  const pbReset = mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.018, 20), ledBlue, 0.05, 0.03, 0.06, Math.PI * 0.5, 0, 0, box);
  const estop = mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 24), new THREE.MeshStandardMaterial({ color: 0xdc2626, metalness: 0.2, roughness: 0.42, emissive: 0x3f0000 }), 0, -0.05, 0.065, Math.PI * 0.5, 0, 0, box);
  const name2 = makeMatLabel('OP-01', 0.16, 0.05, '#111827', '#f9fafb', '#94a3b8');
  name2.position.set(0, -0.03, 0.071);
  box.add(mark(name2));
  pickables.op01_panel = op;
  ctx.registerPickable(op, 'op01_panel');

  const coolantMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8, emissive: 0x1d4ed8, emissiveIntensity: 0.2, transparent: true, opacity: 0.6
  });
  const coolant = tube([
    new THREE.Vector3(0.10, 0.10, -0.05),
    new THREE.Vector3(0.02, 0.02, -0.02),
    new THREE.Vector3(-0.06, -0.08, 0.00)
  ], 0.009, coolantMat, chamber);
  const sparks = new THREE.Group();
  chamber.add(sparks);
  for (let i = 0; i < 12; i++) {
    const s = mesh(new THREE.SphereGeometry(0.008, 8, 8), new THREE.MeshStandardMaterial({
      color: 0xf59e0b, emissive: 0xf97316, emissiveIntensity: 0.1
    }), -0.02, -0.06, 0, 0, 0, 0, sparks);
    temp.push(s);
  }

  const faultRing = mesh(new THREE.TorusGeometry(0.16, 0.012, 12, 32), new THREE.MeshStandardMaterial({
    color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.05, transparent: true, opacity: 0.9
  }), 0.92, 1.50, 0.02, Math.PI * 0.5, 0, 0, root);

  function getBool(s, key) {
    return !!(s && s.plc && s.plc.outputs && s.plc.outputs[key]);
  }
  function getIn(s, key) {
    return !!(s && s.plc && s.plc.inputs && s.plc.inputs[key]);
  }

  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const ext = Number(c.arm_extend_ratio ?? 0);
    const grip = Number(c.gripper_closed_ratio ?? 0);
    const doorOpen = Number(c.door_open_ratio ?? 0);
    const chuckClamp = Number(c.chuck_clamped_ratio ?? 0);
    const air = Number(c.air_pressure_bar ?? 0);
    const amp = Number(c.spindle_current_a ?? 0);
    const infeedProg = Number(c.infeed_part_progress ?? 0);
    const outfeedProg = Number(c.outfeed_part_progress ?? 0);
    const infeedStock = Number(c.infeed_stock ?? 0);
    const running = !!c.spindle_running;
    const coolantOn = !!c.coolant_on;
    const sparksOn = !!c.sparks_on;
    const armPayload = String(c.arm_payload ?? 'none');
    const chuckPayload = String(c.chuck_payload ?? 'none');
    const lowAir = !!c.low_air_fault_active || air <= 3.8;
    const overCurrent = !!c.spindle_overcurrent_active || amp >= 42;
    const doorJammed = !!c.door_jammed;
    const curtainOk = !!(c.light_curtain_ok ?? true);
    const estopOk = !!(c.estop_ok ?? true);
    const qInfeed = getBool(state, 'Q_InfeedConvRun');
    const qOutfeed = getBool(state, 'Q_OutfeedConvRun');
    const qGreen = getBool(state, 'Q_TowerGreen');
    const qYellow = getBool(state, 'Q_TowerYellow');
    const qRed = getBool(state, 'Q_TowerRed');
    const qDoor = getBool(state, 'Q_DoorOpen');
    const qCycle = getBool(state, 'Q_CncCycleStart');
    const iStart = getIn(state, 'I_StartPB');
    const iStopOk = getIn(state, 'I_StopOk');
    const iReset = getIn(state, 'I_ResetPB');
    const iEStopOk = getIn(state, 'I_EStopOk');

    carriage.position.x = -0.18 + ext * 0.78;
    zAxis.position.y = -0.08 + Math.sin(elapsed * 1.6) * 0.006 * (running ? 0.3 : 1.0);
    jawL.position.x = -0.022 - (1 - grip) * 0.022;
    jawR.position.x = 0.022 + (1 - grip) * 0.022;

    const holdVisible = armPayload !== 'none';
    armPart.visible = holdVisible;
    if (holdVisible) {
      armPart.children.length && armPart.children.forEach(function (ch) {});
      armPart.traverse(function (o) {
        if (o.material && o.material.color) {
          if (armPayload === 'finished') o.material.color.set(o.material === M.darkSteel ? 0x4b5563 : 0xcbd5e1);
          else o.material.color.set(o.material === M.darkSteel ? 0x2d3542 : 0xd5dbe3);
        }
      });
    }

    infeedPart.visible = !!(c.infeed_ready_part ?? false);
    infeedPart.position.x = -0.26 + infeedProg * 0.54;
    outfeedPart.visible = outfeedProg > 0.001 || Number(c.outfeed_count ?? 0) > 0;
    outfeedPart.position.x = -0.23 + outfeedProg * 0.56;

    temp.forEach((p, i) => {
      if (i < 4) p.visible = i < Math.max(0, Math.min(4, infeedStock - 1));
    });

    door.position.x = doorOpen * 0.24;
    spindleRotor.rotation.y += (running ? 50 : 3) * dt;
    tool.rotation.y = spindleRotor.rotation.y;
    coolant.visible = coolantOn;
    coolant.material.emissiveIntensity = coolantOn ? 1.8 : 0.15;
    sparks.visible = sparksOn;
    sparks.children.forEach((s, i) => {
      const t = elapsed * 8 + i * 0.33;
      s.position.set(-0.04 + Math.sin(t) * 0.07, -0.08 + (i % 4) * 0.02, Math.cos(t * 1.3) * 0.04);
      s.material.emissiveIntensity = sparksOn ? 1.8 + (i % 3) * 0.35 : 0.05;
    });

    chuckPart.visible = chuckPayload !== 'none';
    jaws.forEach(j => {
      const r = 0.083 - chuckClamp * 0.018;
      j.mesh.position.x = Math.cos(j.a) * r;
      j.mesh.position.y = Math.sin(j.a) * r;
    });

    dyn.forEach(d => {
      if (d.type === 'roller') {
        const speed = qInfeed ? 9 : qOutfeed ? -9 : 0;
        d.mesh.rotation.x += speed * dt;
      }
    });

    setLed(ledBlue, !!(c.infeed_ready_part ?? false), 1.7);
    setLed(ledGreen, outfeedPart.visible, 1.7);
    setLed(ledYellow, qDoor || doorOpen > 0.05, 2.0);
    setLed(panelLedRun.material, running || qCycle, 2.1);
    setLed(panelLedAlarm.material, lowAir || overCurrent || doorJammed || !curtainOk || !estopOk, 2.4);
    setLed(segG.material, qGreen, 2.3);
    setLed(segY.material, qYellow || doorJammed, 2.2);
    setLed(segR.material, qRed || lowAir || overCurrent || !curtainOk || !estopOk, 2.7);
    setLed(pbStart.material, iStart, 2.0);
    setLed(pbStop.material, iStopOk, 1.6);
    setLed(pbReset.material, iReset, 2.0);
    estop.material.emissiveIntensity = iEStopOk ? 0.25 : 2.6;
    doorLed.material.emissiveIntensity = doorJammed ? 2.7 : (doorOpen > 0.05 ? 1.8 : 0.05);

    faultRing.visible = lowAir || overCurrent || doorJammed || !curtainOk || !estopOk || (!getIn(state, 'I_ChuckClamped') && chuckClamp > 0.75 && chuckPayload !== 'none');
    faultRing.material.emissiveIntensity = faultRing.visible ? (1.8 + 0.8 * (0.5 + 0.5 * Math.sin(elapsed * 7))) : 0.05;
    faultRing.rotation.z = elapsed * 1.6;

    cableChain.scale.y = 1.0 + ext * 0.03;
    cableChain.rotation.z = ext * 0.06;

    const pressurePulse = THREE.MathUtils.clamp((6.0 - air) / 2.2, 0, 1);
    box.rotation.z = (!estopOk ? Math.sin(elapsed * 16) * 0.04 : 0) + (lowAir ? Math.sin(elapsed * 8) * 0.01 : 0);
    cnc.position.z = overCurrent ? 0.02 + Math.sin(elapsed * 18) * 0.004 : 0.02;
    chamber.position.y = 0.83 + (running ? Math.sin(elapsed * 36) * 0.003 : 0);
    coolant.scale.setScalar(1 + pressurePulse * 0.08);
  }

  function dispose() {
    root.traverse(function (o) {
      if (o.geometry) o.geometry.dispose && o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach(m => m.dispose && m.dispose());
        else o.material.dispose && o.material.dispose();
      }
      if (o.material && o.material.map) o.material.map.dispose && o.material.map.dispose();
    });
  }

  return { root, update, dispose };
}