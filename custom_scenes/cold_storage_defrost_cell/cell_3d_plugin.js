function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  root.name = 'ColdStorageDefrostCell';

  const mats = ctx.materials;
  const dynamic = [];
  const tempMats = [];
  const glowMats = [];
  const textures = [];

  function add(obj, cast = true, receive = true) {
    obj.castShadow = cast;
    obj.receiveShadow = receive;
    root.add(obj);
    return obj;
  }

  function applyShadows(obj) {
    obj.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    return obj;
  }

  function makeMaterial(base, extra) {
    const m = base.clone();
    Object.assign(m, extra || {});
    if (m.emissive) glowMats.push(m);
    return m;
  }

  function makeLabelTexture(title, sub, colorA, colorB) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 180;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, c.width, c.height);
    grad.addColorStop(0, colorA || '#153047');
    grad.addColorStop(1, colorB || '#0b1220');
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#9fb7d3';
    g.lineWidth = 8;
    g.strokeRect(10, 10, c.width - 20, c.height - 20);
    g.fillStyle = '#e5eef8';
    g.font = 'bold 34px sans-serif';
    g.fillText(title, 28, 62);
    g.font = '24px sans-serif';
    g.fillStyle = '#b8c7d9';
    g.fillText(sub, 30, 104);
    g.font = '20px monospace';
    g.fillStyle = '#7dd3fc';
    g.fillText('CELL-AI · COLD STORAGE DEFROST', 30, 145);
    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 4;
    textures.push(tex);
    return tex;
  }

  function plate(w, h, tex) {
    const m = new THREE.MeshStandardMaterial({ map: tex, metalness: 0.35, roughness: 0.62 });
    tempMats.push(m);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
    p.castShadow = true;
    p.receiveShadow = true;
    return p;
  }

  function makeFoot(x, z, r) {
    const g = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.2, r * 1.2, 0.01, 24), mats.darkSteel);
    base.position.set(x, 0.005, z);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.38, r * 0.38, 0.03, 18), mats.chrome);
    stem.position.set(x, 0.025, z);
    g.add(base, stem);
    return g;
  }

  function makePost(x, y, z, h, color) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.04, h, 0.04), color || mats.anodizedAlu);
    m.position.set(x, y + h * 0.5, z);
    return m;
  }

  function makeLED(color) {
    const m = new THREE.MeshStandardMaterial({
      color: color,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.0,
      metalness: 0.15,
      roughness: 0.35
    });
    glowMats.push(m);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.011, 20, 16), m);
    return { mesh, mat: m };
  }

  function makeGaugeFace(label, unit) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const g = c.getContext('2d');
    g.clearRect(0, 0, 256, 256);
    g.fillStyle = '#f5f7fb';
    g.beginPath();
    g.arc(128, 128, 118, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#1f2937';
    g.lineWidth = 10;
    g.stroke();
    g.fillStyle = '#1f2937';
    g.font = 'bold 24px sans-serif';
    g.textAlign = 'center';
    g.fillText(label, 128, 62);
    g.font = '20px sans-serif';
    g.fillText(unit, 128, 92);
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.75 + (Math.PI * 1.5) * (i / 10);
      const r1 = 82, r2 = 103;
      g.strokeStyle = '#374151';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(128 + Math.cos(a) * r1, 128 + Math.sin(a) * r1);
      g.lineTo(128 + Math.cos(a) * r2, 128 + Math.sin(a) * r2);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    textures.push(tex);
    return tex;
  }

  function hose(points, radius, colorMat) {
    const curve = new THREE.CatmullRomCurve3(points);
    const geo = new THREE.TubeGeometry(curve, 40, radius, 10, false);
    return new THREE.Mesh(geo, colorMat);
  }

  // Base skid
  const skid = new THREE.Group();
  const skidPlate = new THREE.Mesh(new THREE.BoxGeometry(2.56, 0.04, 0.74), mats.darkSteel);
  skidPlate.position.set(0.15, 0.02, 0.16);
  skid.add(skidPlate);
  [[-1.03, -0.13], [-1.03, 0.45], [1.23, -0.13], [1.23, 0.45]].forEach(([x, z]) => skid.add(makeFoot(x, z, 0.04)));
  add(applyShadows(skid));

  // Cold room body
  const coldRoom = new THREE.Group();
  const roomX = -0.20, roomZ = 0.15, roomY = 0.00;
  const bodyBase = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.06, 0.58), mats.anodizedAlu);
  bodyBase.position.set(roomX, roomY + 0.03, roomZ);
  coldRoom.add(bodyBase);

  const shellMat = makeMaterial(mats.glass, { transparent: true, opacity: 0.32, roughness: 0.08, metalness: 0.02, color: new THREE.Color('#dbeafe') });
  tempMats.push(shellMat);
  const shell = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.62, 0.58), shellMat);
  shell.position.set(roomX, 0.37, roomZ);
  coldRoom.add(shell);

  const frameParts = [
    [-0.57, 0.06, -0.27], [0.57, 0.06, -0.27], [-0.57, 0.06, 0.27], [0.57, 0.06, 0.27]
  ];
  frameParts.forEach(([x, y, z]) => coldRoom.add(makePost(roomX + x, y, roomZ + z, 0.62, mats.anodizedAlu)));
  const topFrame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.05, 0.58), mats.anodizedAlu);
  topFrame.position.set(roomX, 0.68, roomZ);
  coldRoom.add(topFrame);

  const dripTrayMat = makeMaterial(mats.stainless, { color: new THREE.Color('#b9c7d6') });
  tempMats.push(dripTrayMat);
  const dripTray = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.03, 0.22), dripTrayMat);
  dripTray.position.set(roomX - 0.12, 0.26, roomZ - 0.10);
  coldRoom.add(dripTray);

  const water = new THREE.Mesh(
    new THREE.BoxGeometry(0.60, 0.02, 0.18),
    makeMaterial(mats.glass, { color: new THREE.Color('#60a5fa'), emissive: new THREE.Color('#60a5fa'), emissiveIntensity: 0.0, opacity: 0.45, transparent: true })
  );
  water.position.set(roomX - 0.12, 0.27, roomZ - 0.10);
  coldRoom.add(water);

  const coilGroup = new THREE.Group();
  coilGroup.position.set(roomX - 0.16, 0.45, roomZ - 0.08);
  const coilCore = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.12), mats.anodizedAlu);
  coilGroup.add(coilCore);

  const finMat = makeMaterial(mats.stainless, { color: new THREE.Color('#c9d6e3') });
  tempMats.push(finMat);
  for (let i = 0; i < 14; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.15, 0.004), finMat);
    fin.position.set(0, 0, -0.055 + i * 0.0085);
    coilGroup.add(fin);
  }

  const frostMat = makeMaterial(mats.glass, {
    color: new THREE.Color('#e0f2fe'),
    emissive: new THREE.Color('#93c5fd'),
    emissiveIntensity: 0.15,
    transparent: true,
    opacity: 0.32
  });
  tempMats.push(frostMat);
  const frostLayer = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.165, 0.125), frostMat);
  coilGroup.add(frostLayer);

  const heaterMat = makeMaterial(mats.safetyOrange, {
    emissive: new THREE.Color('#ff7b2f'),
    emissiveIntensity: 0.0,
    metalness: 0.35,
    roughness: 0.45
  });
  tempMats.push(heaterMat);
  for (let i = 0; i < 3; i++) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.42, 16), heaterMat);
    rod.rotation.z = Math.PI * 0.5;
    rod.position.set(0, -0.04 + i * 0.04, 0.07);
    coilGroup.add(rod);
  }
  coldRoom.add(coilGroup);

  const fanGroup = new THREE.Group();
  fanGroup.position.set(roomX + 0.18, 0.45, roomZ - 0.08);
  const fanBlades = [];
  for (let f = 0; f < 2; f++) {
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 24), mats.darkSteel);
    hub.rotation.x = Math.PI * 0.5;
    hub.position.set(f * 0.18, 0, 0);
    fanGroup.add(hub);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.10, 0.008, 10, 30), mats.chrome);
    ring.position.set(f * 0.18, 0, 0.03);
    fanGroup.add(ring);
    const blades = new THREE.Group();
    blades.position.set(f * 0.18, 0, 0.02);
    for (let b = 0; b < 4; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.018, 0.008), mats.industrialBlue);
      blade.position.x = 0.045;
      blade.rotation.z = b * Math.PI * 0.5 + 0.25;
      blades.add(blade);
    }
    fanBlades.push(blades);
    fanGroup.add(blades);
  }
  coldRoom.add(fanGroup);

  const roomLabel = plate(0.42, 0.15, makeLabelTexture('Cold Room A', 'Defrost / Airlock Station', '#10304a', '#111827'));
  roomLabel.position.set(roomX + 0.14, 0.66, roomZ + 0.292);
  coldRoom.add(roomLabel);

  add(applyShadows(coldRoom));
  ctx.registerPickable(coldRoom, 'cold_room_body');

  // Coil pickable
  ctx.registerPickable(coilGroup, 'evaporator_coil');

  // Door and air curtain
  const doorGroup = new THREE.Group();
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.56, 0.46), mats.anodizedAlu);
  doorFrame.position.set(0.55, 0.34, 0.18);
  doorGroup.add(doorFrame);

  const doorPanel = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.48, 0.38),
    makeMaterial(mats.glass, { color: new THREE.Color('#dbeafe'), opacity: 0.50, transparent: true })
  );
  doorPanel.position.set(0.52, 0.33, 0.18);
  doorGroup.add(doorPanel);

  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.40, 14), mats.chrome);
  rail.rotation.z = Math.PI * 0.5;
  rail.position.set(0.53, 0.60, 0.18);
  doorGroup.add(rail);

  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.10, 0.03), mats.stainless);
  handle.position.set(0.555, 0.33, 0.29);
  doorPanel.add(handle);

  const airCurtain = new THREE.Group();
  const nozzle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.06, 0.10), mats.industrialBlue);
  nozzle.position.set(0.58, 0.64, 0.18);
  airCurtain.add(nozzle);
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.01, 0.07), mats.darkSteel);
  grille.position.set(0.58, 0.605, 0.18);
  airCurtain.add(grille);

  const airBeamMat = makeMaterial(mats.glass, {
    color: new THREE.Color('#60a5fa'),
    emissive: new THREE.Color('#60a5fa'),
    emissiveIntensity: 0.0,
    transparent: true,
    opacity: 0.18
  });
  tempMats.push(airBeamMat);
  const airBeam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.48, 0.06), airBeamMat);
  airBeam.position.set(0.58, 0.36, 0.18);
  airCurtain.add(airBeam);

  add(applyShadows(doorGroup));
  add(applyShadows(airCurtain));
  ctx.registerPickable(doorGroup, 'cold_room_door');
  ctx.registerPickable(airCurtain, 'air_curtain_unit');

  // Compressor condensing unit
  const compGroup = new THREE.Group();
  const compBase = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.08, 0.34), mats.darkSteel);
  compBase.position.set(1.04, 0.04, 0.20);
  compGroup.add(compBase);
  [[0.79, 0.07], [0.79, 0.33], [1.29, 0.07], [1.29, 0.33]].forEach(([x, z]) => compGroup.add(makeFoot(x, z, 0.025)));

  const compressorBody = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.28, 24), mats.industrialBlue);
  compressorBody.rotation.z = Math.PI * 0.5;
  compressorBody.position.set(0.92, 0.17, 0.20);
  compGroup.add(compressorBody);

  const compCap1 = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 22), mats.darkSteel);
  compCap1.rotation.z = Math.PI * 0.5;
  compCap1.position.set(0.79, 0.17, 0.20);
  compGroup.add(compCap1);
  const compCap2 = compCap1.clone();
  compCap2.position.x = 1.05;
  compGroup.add(compCap2);

  const condenserBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.30, 0.20), mats.anodizedAlu);
  condenserBox.position.set(1.20, 0.20, 0.20);
  compGroup.add(condenserBox);

  const condFanRotor = new THREE.Group();
  condFanRotor.position.set(1.20, 0.20, 0.31);
  const condRing = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.008, 10, 28), mats.chrome);
  condFanRotor.add(condRing);
  const condBlades = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.014, 0.006), mats.darkSteel);
    b.position.x = 0.035;
    b.rotation.z = i * Math.PI * 0.5 + 0.2;
    condBlades.add(b);
  }
  condFanRotor.add(condBlades);
  compGroup.add(condFanRotor);

  const liquidLed = makeLED('#22c55e');
  liquidLed.mesh.position.set(1.05, 0.28, 0.06);
  compGroup.add(liquidLed.mesh);

  const runLed = makeLED('#2563eb');
  runLed.mesh.position.set(1.09, 0.28, 0.06);
  compGroup.add(runLed.mesh);

  const faultLed = makeLED('#ef4444');
  faultLed.mesh.position.set(1.13, 0.28, 0.06);
  compGroup.add(faultLed.mesh);

  const gaugeTex = makeGaugeFace('SUCTION', 'bar');
  const gaugeFaceMat = new THREE.MeshStandardMaterial({ map: gaugeTex, metalness: 0.1, roughness: 0.7 });
  tempMats.push(gaugeFaceMat);
  const gauge = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.03, 32), gaugeFaceMat);
  gauge.rotation.x = Math.PI * 0.5;
  gauge.position.set(1.28, 0.26, 0.09);
  compGroup.add(gauge);
  const gaugeNeedle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.006, 0.004), mats.safetyOrange);
  gaugeNeedle.position.set(0.02, 0, 0.017);
  gauge.add(gaugeNeedle);

  const copperMat = makeMaterial(mats.safetyOrange, { color: new THREE.Color('#c77d3a'), metalness: 0.72, roughness: 0.32 });
  tempMats.push(copperMat);
  const pipe1 = hose([
    new THREE.Vector3(1.03, 0.18, 0.14),
    new THREE.Vector3(0.72, 0.23, 0.14),
    new THREE.Vector3(0.40, 0.40, 0.12),
    new THREE.Vector3(0.04, 0.49, 0.10)
  ], 0.012, copperMat);
  const pipe2 = hose([
    new THREE.Vector3(1.11, 0.15, 0.24),
    new THREE.Vector3(0.80, 0.18, 0.24),
    new THREE.Vector3(0.46, 0.27, 0.22),
    new THREE.Vector3(0.01, 0.29, 0.19)
  ], 0.010, mats.chrome);
  const hoseBlue = hose([
    new THREE.Vector3(0.58, 0.63, 0.22),
    new THREE.Vector3(0.35, 0.77, 0.24),
    new THREE.Vector3(-0.18, 0.76, 0.34),
    new THREE.Vector3(-0.48, 0.66, 0.33)
  ], 0.007, mats.industrialBlue);
  add(applyShadows(pipe1));
  add(applyShadows(pipe2));
  add(applyShadows(hoseBlue));
  add(applyShadows(compGroup));
  ctx.registerPickable(compGroup, 'compressor_condensing_unit');

  // Safety panel
  const panelGroup = new THREE.Group();
  const panelPost = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.64, 0.05), mats.darkSteel);
  panelPost.position.set(-1.00, 0.32, 0.42);
  panelGroup.add(panelPost);
  panelGroup.add(makeFoot(-1.00, 0.42, 0.035));

  const box = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.13), mats.stainless);
  box.position.set(-1.00, 0.50, 0.42);
  panelGroup.add(box);

  const startBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 20), makeMaterial(mats.industrialBlue, { emissive: new THREE.Color('#2563eb'), emissiveIntensity: 0.0 }));
  startBtn.rotation.x = Math.PI * 0.5;
  startBtn.position.set(-1.05, 0.53, 0.49);
  panelGroup.add(startBtn);

  const stopBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.02, 20), makeMaterial(mats.safetyYellow, { emissive: new THREE.Color('#eab308'), emissiveIntensity: 0.0 }));
  stopBtn.rotation.x = Math.PI * 0.5;
  stopBtn.position.set(-1.00, 0.53, 0.49);
  panelGroup.add(stopBtn);

  const resetBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.018, 18), makeMaterial(mats.stainless, { emissive: new THREE.Color('#94a3b8'), emissiveIntensity: 0.0 }));
  resetBtn.rotation.x = Math.PI * 0.5;
  resetBtn.position.set(-0.95, 0.53, 0.49);
  panelGroup.add(resetBtn);

  const eStop = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.03, 22), makeMaterial(mats.safetyOrange, { color: new THREE.Color('#dc2626'), emissive: new THREE.Color('#dc2626'), emissiveIntensity: 0.0 }));
  eStop.rotation.x = Math.PI * 0.5;
  eStop.position.set(-1.02, 0.46, 0.49);
  panelGroup.add(eStop);

  const klixonLed = makeLED('#f97316');
  klixonLed.mesh.position.set(-0.95, 0.46, 0.49);
  panelGroup.add(klixonLed.mesh);

  const panelPlate = plate(0.20, 0.07, makeLabelTexture('SAFE CTRL', 'START / STOP / RESET / E-STOP', '#374151', '#111827'));
  panelPlate.position.set(-1.00, 0.60, 0.486);
  panelGroup.add(panelPlate);

  add(applyShadows(panelGroup));
  ctx.registerPickable(panelGroup, 'safety_panel');

  // Tower stack
  const towerGroup = new THREE.Group();
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 18), mats.chrome);
  mast.position.set(-0.88, 0.31, 0.38);
  towerGroup.add(mast);
  towerGroup.add(makeFoot(-0.88, 0.38, 0.028));
  const segs = [];
  [['#22c55e', 0.47], ['#facc15', 0.52], ['#ef4444', 0.57]].forEach(([c, y]) => {
    const mat = new THREE.MeshStandardMaterial({ color: c, emissive: new THREE.Color(c), emissiveIntensity: 0.0, transparent: true, opacity: 0.85 });
    glowMats.push(mat);
    const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 24), mat);
    seg.position.set(-0.88, y, 0.38);
    towerGroup.add(seg);
    segs.push(mat);
  });
  const buzzerRingMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: new THREE.Color('#f59e0b'), emissiveIntensity: 0.0, metalness: 0.2, roughness: 0.35 });
  glowMats.push(buzzerRingMat);
  const buzzerRing = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.01, 10, 24), buzzerRingMat);
  buzzerRing.rotation.x = Math.PI * 0.5;
  buzzerRing.position.set(-0.88, 0.63, 0.38);
  towerGroup.add(buzzerRing);
  add(applyShadows(towerGroup));
  ctx.registerPickable(towerGroup, 'tower_stack');

  // Status panel
  const statusPanel = new THREE.Group();
  const statusBody = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.20, 0.08), mats.darkSteel);
  statusBody.position.set(0.22, 0.63, 0.47);
  statusPanel.add(statusBody);
  const screenMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    emissive: new THREE.Color('#0ea5e9'),
    emissiveIntensity: 0.3,
    roughness: 0.2,
    metalness: 0.15
  });
  tempMats.push(screenMat);
  const screen = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.01), screenMat);
  screen.position.set(0.22, 0.63, 0.515);
  statusPanel.add(screen);
  const statusLED1 = makeLED('#06b6d4'); statusLED1.mesh.position.set(0.10, 0.56, 0.515); statusPanel.add(statusLED1.mesh);
  const statusLED2 = makeLED('#22c55e'); statusLED2.mesh.position.set(0.14, 0.56, 0.515); statusPanel.add(statusLED2.mesh);
  const statusLED3 = makeLED('#ef4444'); statusLED3.mesh.position.set(0.18, 0.56, 0.515); statusPanel.add(statusLED3.mesh);
  add(applyShadows(statusPanel));

  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 512;
  screenCanvas.height = 256;
  const screenCtx = screenCanvas.getContext('2d');
  const screenTex = new THREE.CanvasTexture(screenCanvas);
  textures.push(screenTex);
  screen.material.map = screenTex;
  screen.material.needsUpdate = true;

  // animated refs
  dynamic.push(
    { type: 'fan', obj: fanBlades[0] }, { type: 'fan', obj: fanBlades[1] },
    { type: 'condfan', obj: condBlades },
    { type: 'door', obj: doorPanel },
    { type: 'frost', obj: frostLayer },
    { type: 'water', obj: water },
    { type: 'air', obj: airBeam },
    { type: 'heater', mat: heaterMat },
    { type: 'liquidLed', mat: liquidLed.mat },
    { type: 'runLed', mat: runLed.mat },
    { type: 'faultLed', mat: faultLed.mat },
    { type: 'klixonLed', mat: klixonLed.mat },
    { type: 'startBtn', mat: startBtn.material },
    { type: 'stopBtn', mat: stopBtn.material },
    { type: 'resetBtn', mat: resetBtn.material },
    { type: 'eStop', mat: eStop.material },
    { type: 'towerGreen', mat: segs[0] },
    { type: 'towerYellow', mat: segs[1] },
    { type: 'towerRed', mat: segs[2] },
    { type: 'buzzer', mat: buzzerRingMat },
    { type: 'gauge', obj: gaugeNeedle },
    { type: 'status1', mat: statusLED1.mat },
    { type: 'status2', mat: statusLED2.mat },
    { type: 'status3', mat: statusLED3.mat }
  );

  function getBool(state, key, fallback) {
    const o = state?.plc?.outputs || {};
    const i = state?.plc?.inputs || {};
    const c = state?.world?.custom || {};
    if (key in o) return !!o[key];
    if (key in i) return !!i[key];
    if (key in c) return !!c[key];
    return !!fallback;
  }

  function drawScreen(c) {
    screenCtx.clearRect(0, 0, 512, 256);
    const grad = screenCtx.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, '#07111f');
    grad.addColorStop(1, '#0f2a3f');
    screenCtx.fillStyle = grad;
    screenCtx.fillRect(0, 0, 512, 256);
    screenCtx.strokeStyle = '#38bdf8';
    screenCtx.lineWidth = 4;
    screenCtx.strokeRect(10, 10, 492, 236);

    const stateMap = { 0: 'IDLE', 10: 'COOLING', 20: 'PUMP_DOWN', 30: 'DEFROST', 40: 'DRIP_DELAY', 50: 'RECOOL' };
    const st = stateMap[Number(c.state ?? 0)] || ('STATE ' + Number(c.state ?? 0));

    screenCtx.fillStyle = '#dbeafe';
    screenCtx.font = 'bold 28px sans-serif';
    screenCtx.fillText('ColdStorageDefrostCell', 22, 40);
    screenCtx.font = '24px monospace';
    screenCtx.fillStyle = '#67e8f9';
    screenCtx.fillText(st, 22, 78);

    screenCtx.font = '22px monospace';
    screenCtx.fillStyle = '#a7f3d0';
    screenCtx.fillText('Room: ' + Number(c.AI_RoomTempC ?? 0).toFixed(1) + ' C', 22, 124);
    screenCtx.fillText('Coil: ' + Number(c.AI_CoilTempC ?? 0).toFixed(1) + ' C', 22, 154);
    screenCtx.fillText('Suct: ' + Number(c.AI_SuctionPressBar ?? 0).toFixed(2) + ' bar', 22, 184);
    screenCtx.fillStyle = '#fde68a';
    screenCtx.fillText('Cycle: ' + Number(c.C_CycleCount ?? 0), 320, 124);
    screenCtx.fillText('Frost: ' + Math.round(Number(c.frost_level ?? 0) * 100) + '%', 320, 154);
    screenCtx.fillText('Water: ' + Math.round(Number(c.water_level ?? 0) * 100) + '%', 320, 184);

    screenTex.needsUpdate = true;
  }

  function update(state, dt, elapsed) {
    const c = state?.world?.custom || {};
    const roomTemp = Number(c.AI_RoomTempC ?? 0);
    const coilTemp = Number(c.AI_CoilTempC ?? 0);
    const suction = Number(c.AI_SuctionPressBar ?? 0);
    const frost = Math.max(0, Math.min(1, Number(c.frost_level ?? 0)));
    const waterLevel = Math.max(0, Math.min(1, Number(c.water_level ?? 0)));
    const doorPos = Math.max(0, Math.min(1, Number(c.door_pos ?? 0)));
    const stateCode = Number(c.state ?? 0);

    const qLiquid = getBool(state, 'Q_LiquidSolenoid', c.liquid_solenoid_on);
    const qComp = getBool(state, 'Q_CompressorRun', c.compressor_on);
    const qDefrost = getBool(state, 'Q_DefrostHeater', c.defrost_heater_on);
    const qEvap = getBool(state, 'Q_EvapFan', c.evap_fan_on);
    const qAir = getBool(state, 'Q_AirCurtainFan', c.air_curtain_on);
    const qGreen = getBool(state, 'Q_TowerGreen', stateCode === 10);
    const qYellow = getBool(state, 'Q_TowerYellow', stateCode === 0 || stateCode === 20 || stateCode === 40 || stateCode === 50);
    const qRed = getBool(state, 'Q_TowerRed', !!c.klixon_tripped || !!c.compressor_ol_tripped || !!c.analog_sensor_fault);
    const qBuzz = getBool(state, 'Q_Buzzer', qRed);

    const iStart = getBool(state, 'I_StartPB', false);
    const iStopOk = getBool(state, 'I_StopOk', true);
    const iReset = getBool(state, 'I_ResetPB', false);
    const iEStopOk = getBool(state, 'I_EStopOk', true);
    const iKlixonOk = getBool(state, 'I_KlixonOvertempOk', !c.klixon_tripped);
    const iCompOlOk = getBool(state, 'I_CompressorOlOk', !c.compressor_ol_tripped);

    fanBlades.forEach((b) => {
      if (qEvap) b.rotation.z -= dt * 16.0;
      else b.rotation.z -= dt * 1.5;
    });
    condBlades.rotation.z -= dt * (qComp ? 18.0 : 1.0);

    doorPanel.position.x = 0.52 + doorPos * 0.16;
    airBeam.visible = qAir || doorPos > 0.05;
    airBeam.scale.y = 0.25 + (qAir ? 0.95 : 0.35);
    airBeam.material.opacity = qAir ? 0.28 + 0.08 * Math.sin(elapsed * 18.0) : 0.08;

    frostLayer.scale.z = 0.35 + frost * 0.95;
    frostLayer.material.opacity = 0.10 + frost * 0.55;
    frostLayer.material.emissiveIntensity = qDefrost ? 0.05 : 0.08 + frost * 0.18;

    water.scale.y = 0.15 + waterLevel * 1.8;
    water.position.y = 0.261 + water.scale.y * 0.006;
    water.material.emissiveIntensity = waterLevel * 0.6;

    heaterMat.emissiveIntensity = qDefrost ? 1.8 + 0.5 * Math.sin(elapsed * 10.0) : 0.0;
    heaterMat.color.set(qDefrost ? '#ff9a3c' : '#ea580c');

    liquidLed.mat.emissiveIntensity = qLiquid ? 2.2 : 0.0;
    runLed.mat.emissiveIntensity = qComp ? 2.2 : 0.0;
    faultLed.mat.emissiveIntensity = (!iCompOlOk || !!c.analog_sensor_fault) ? 2.3 : 0.0;
    klixonLed.mat.emissiveIntensity = !iKlixonOk ? 2.3 : 0.0;

    startBtn.material.emissiveIntensity = iStart ? 1.8 : 0.15;
    stopBtn.material.emissiveIntensity = !iStopOk ? 2.0 : 0.15;
    resetBtn.material.emissiveIntensity = iReset ? 1.5 : 0.05;
    eStop.material.emissiveIntensity = !iEStopOk ? 2.5 : 0.15;

    segs[0].emissiveIntensity = qGreen ? 2.1 : 0.05;
    segs[1].emissiveIntensity = qYellow ? 1.8 : 0.05;
    segs[2].emissiveIntensity = qRed ? 2.4 + 0.6 * Math.sin(elapsed * 14.0) : 0.05;
    buzzerRingMat.emissiveIntensity = qBuzz ? 2.1 + 0.8 * Math.sin(elapsed * 24.0) : 0.0;

    statusLED1.mat.emissiveIntensity = qComp ? 1.8 : 0.1;
    statusLED2.mat.emissiveIntensity = qDefrost ? 2.0 : (qEvap ? 1.2 : 0.1);
    statusLED3.mat.emissiveIntensity = qRed || !!c.analog_sensor_fault ? 2.2 : 0.05;

    const pressNorm = Math.max(0, Math.min(1, suction / 10));
    gaugeNeedle.rotation.z = -2.35 + pressNorm * 4.7;

    shell.material.opacity = 0.26 + (doorPos < 0.1 ? 0.06 : 0.02);
    shell.material.color.set(roomTemp <= -10 ? '#dbeafe' : roomTemp >= 5 ? '#fee2e2' : '#e0f2fe');

    if (stateCode === 20) {
      runLed.mat.emissiveIntensity = qComp ? 2.6 : 0.0;
    }
    if (stateCode === 30) {
      water.material.opacity = 0.42 + 0.1 * Math.sin(elapsed * 7.0);
    }

    drawScreen(c);
  }

  function dispose() {
    textures.forEach((t) => t.dispose && t.dispose());
    tempMats.forEach((m) => m.dispose && m.dispose());
  }

  return { root, update, dispose };
}