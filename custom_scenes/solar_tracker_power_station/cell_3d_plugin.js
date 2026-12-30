function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const mats = ctx.materials;

  const tempVec = new THREE.Vector3();
  const clockItems = [];
  const disposables = [];
  const dynamic = {
    leds: {},
    beams: {},
    labels: [],
    kpiBars: {},
    kpiNeedles: {},
    fans: [],
    buzzer: null,
    trackerYaw: null,
    trackerTilt: null,
    pushrodOuter: null,
    pushrodInner: null,
    pushrodPivotA: new THREE.Vector3(),
    pushrodPivotBLocal: new THREE.Vector3(),
    panelGlow: null,
    inverterFan: null,
    inverterLedGreen: null,
    inverterLedRed: null,
    warningRing: null,
    sunDisc: null,
    tbdPlate: null,
    targetGhostYaw: null,
    targetGhostTilt: null,
    stowFlag: null
  };

  function setShadow(obj) {
    obj.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    return obj;
  }

  function box(w, h, d, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    return setShadow(m);
  }

  function cyl(r1, r2, h, mat, seg) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg || 24), mat);
    return setShadow(m);
  }

  function sphere(r, mat, seg) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg || 24, seg || 16), mat);
    return setShadow(m);
  }

  function lampMesh(color) {
    return new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.05,
      roughness: 0.35,
      metalness: 0.15
    });
  }

  function addFootedBase(group, x, z, topY, topW, topD, legH, legSize) {
    const top = box(topW, 0.06, topD, mats.darkSteel);
    top.position.set(x, topY, z);
    group.add(top);
    const offs = [
      [-topW * 0.38, -topD * 0.38],
      [ topW * 0.38, -topD * 0.38],
      [-topW * 0.38,  topD * 0.38],
      [ topW * 0.38,  topD * 0.38]
    ];
    offs.forEach(([ox, oz]) => {
      const leg = box(legSize, legH, legSize, mats.anodizedAlu);
      leg.position.set(x + ox, legH * 0.5, z + oz);
      const foot = cyl(0.038, 0.038, 0.01, mats.stainless, 20);
      foot.position.set(x + ox, 0.005, z + oz);
      group.add(leg, foot);
    });
  }

  function makeNameplate(text1, text2, w, h, bg, fg) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 192;
    const g = canvas.getContext('2d');
    g.fillStyle = bg;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#111827';
    g.fillRect(10, 10, canvas.width - 20, canvas.height - 20);
    g.strokeStyle = '#94a3b8';
    g.lineWidth = 4;
    g.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);
    g.fillStyle = fg;
    g.font = 'bold 42px sans-serif';
    g.fillText(text1, 28, 78);
    g.font = '28px sans-serif';
    g.fillText(text2, 30, 132);
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;
    disposables.push(tex);
    const mat = new THREE.MeshStandardMaterial({ map: tex, metalness: 0.25, roughness: 0.6 });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.01), mat);
    setShadow(plate);
    return plate;
  }

  function makeGaugeTexture(title, unit, value, min, max, accent) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, 256, 256);
    g.fillStyle = '#f8fafc';
    g.beginPath();
    g.arc(128, 128, 118, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#334155';
    g.lineWidth = 8;
    g.stroke();
    g.strokeStyle = accent;
    g.lineWidth = 10;
    g.beginPath();
    g.arc(128, 128, 92, Math.PI * 0.75, Math.PI * 2.25);
    g.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.75 + (Math.PI * 1.5) * (i / 10);
      const x1 = 128 + Math.cos(a) * 82;
      const y1 = 128 + Math.sin(a) * 82;
      const x2 = 128 + Math.cos(a) * 98;
      const y2 = 128 + Math.sin(a) * 98;
      g.strokeStyle = '#0f172a';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    }
    g.fillStyle = '#0f172a';
    g.font = 'bold 24px sans-serif';
    g.textAlign = 'center';
    g.fillText(title, 128, 48);
    g.font = 'bold 30px monospace';
    g.fillText(value.toFixed(1), 128, 176);
    g.font = '20px sans-serif';
    g.fillText(unit, 128, 202);
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;
    disposables.push(tex);
    return tex;
  }

  function makeTube(points, radius, colorMat) {
    const curve = new THREE.CatmullRomCurve3(points);
    const geom = new THREE.TubeGeometry(curve, 48, radius, 10, false);
    const mesh = new THREE.Mesh(geom, colorMat);
    setShadow(mesh);
    disposables.push(geom);
    return mesh;
  }

  function indicatorLens(radius, colorHex) {
    const m = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: 0.05,
      roughness: 0.25,
      metalness: 0.1,
      transparent: true,
      opacity: 0.9
    });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(radius, 20, 16), m);
    lens.castShadow = true;
    lens.receiveShadow = true;
    return lens;
  }

  function makeHudTile(title, w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 140;
    const g = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.anisotropy = 4;
    disposables.push(tex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0xffffff,
      transparent: true,
      roughness: 0.85,
      metalness: 0.05
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.userData = { canvas, g, tex, title };
    return mesh;
  }

  function drawHudTile(mesh, value, unit, accent) {
    const { canvas, g, tex, title } = mesh.userData;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = 'rgba(15,23,42,0.88)';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.strokeStyle = accent;
    g.lineWidth = 6;
    g.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    g.fillStyle = '#e2e8f0';
    g.font = 'bold 26px sans-serif';
    g.fillText(title, 18, 38);
    g.fillStyle = '#ffffff';
    g.font = 'bold 44px monospace';
    g.fillText(value, 18, 94);
    g.fillStyle = '#93c5fd';
    g.font = '24px sans-serif';
    g.fillText(unit, 210, 94);
    tex.needsUpdate = true;
  }

  const groundMarkings = new THREE.Group();
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.92,
    metalness: 0.02
  });
  for (let i = 0; i < 7; i++) {
    const s = box(0.18, 0.002, 0.04, stripeMat);
    s.position.set(-0.15 + i * 0.2, 0.001, 0.53);
    groundMarkings.add(s);
  }
  const rail1 = box(2.05, 0.01, 0.02, mats.darkSteel);
  const rail2 = box(2.05, 0.01, 0.02, mats.darkSteel);
  rail1.position.set(0.15, 0.005, -0.28);
  rail2.position.set(0.15, 0.005, 0.56);
  groundMarkings.add(rail1, rail2);
  root.add(groundMarkings);

  const trackerGroup = new THREE.Group();
  trackerGroup.position.set(0.0, 0, 0.08);
  root.add(trackerGroup);

  addFootedBase(trackerGroup, 0, 0, 0.09, 0.78, 0.78, 0.08, 0.08);

  const slewBase = cyl(0.16, 0.18, 0.12, mats.darkSteel, 32);
  slewBase.position.set(0, 0.12 + 0.06, 0);
  trackerGroup.add(slewBase);

  const slewRing = cyl(0.22, 0.22, 0.04, mats.stainless, 36);
  slewRing.position.set(0, 0.22, 0);
  trackerGroup.add(slewRing);

  const yawGroup = new THREE.Group();
  yawGroup.position.set(0, 0.24, 0);
  trackerGroup.add(yawGroup);
  dynamic.trackerYaw = yawGroup;

  const yawFrame = new THREE.Group();
  yawGroup.add(yawFrame);
  const beamL = box(0.08, 0.52, 0.08, mats.anodizedAlu);
  const beamR = box(0.08, 0.52, 0.08, mats.anodizedAlu);
  beamL.position.set(-0.22, 0.26, 0);
  beamR.position.set(0.22, 0.26, 0);
  const crossLow = box(0.52, 0.06, 0.08, mats.anodizedAlu);
  crossLow.position.set(0, 0.18, 0);
  const crossHigh = box(0.52, 0.06, 0.08, mats.anodizedAlu);
  crossHigh.position.set(0, 0.46, 0);
  yawFrame.add(beamL, beamR, crossLow, crossHigh);

  const tiltAxisL = cyl(0.018, 0.018, 0.14, mats.chrome, 20);
  tiltAxisL.rotation.z = Math.PI * 0.5;
  tiltAxisL.position.set(-0.16, 0.42, 0);
  const tiltAxisR = cyl(0.018, 0.018, 0.14, mats.chrome, 20);
  tiltAxisR.rotation.z = Math.PI * 0.5;
  tiltAxisR.position.set(0.16, 0.42, 0);
  yawFrame.add(tiltAxisL, tiltAxisR);

  const tiltGroup = new THREE.Group();
  tiltGroup.position.set(0, 0.42, 0);
  yawGroup.add(tiltGroup);
  dynamic.trackerTilt = tiltGroup;

  const panelFrame = new THREE.Group();
  tiltGroup.add(panelFrame);
  const outerFrame = box(1.24, 0.05, 0.86, mats.anodizedAlu);
  const innerTray = box(1.12, 0.02, 0.74, new THREE.MeshStandardMaterial({
    color: 0x0f172a, metalness: 0.35, roughness: 0.35
  }));
  outerFrame.position.y = 0;
  innerTray.position.y = 0.022;
  panelFrame.add(outerFrame, innerTray);

  const cellMat = new THREE.MeshStandardMaterial({
    color: 0x183a7a,
    emissive: 0x0b2d5f,
    emissiveIntensity: 0.12,
    metalness: 0.25,
    roughness: 0.24
  });
  dynamic.panelGlow = cellMat;
  for (let ix = 0; ix < 4; ix++) {
    for (let iz = 0; iz < 2; iz++) {
      const cell = box(0.245, 0.008, 0.335, cellMat);
      cell.position.set(-0.42 + ix * 0.28, 0.034, -0.19 + iz * 0.38);
      panelFrame.add(cell);
      for (let k = -1; k <= 1; k++) {
        const line = box(0.002, 0.010, 0.31, new THREE.MeshStandardMaterial({ color: 0x60a5fa, roughness: 0.3 }));
        line.position.set(cell.position.x + k * 0.06, 0.036, cell.position.z);
        panelFrame.add(line);
      }
    }
  }

  const targetGhost = new THREE.Group();
  targetGhost.position.set(0, 0.42, 0);
  yawGroup.add(targetGhost);
  targetGhost.visible = true;
  targetGhost.scale.set(0.92, 0.92, 0.92);
  const ghostTilt = new THREE.Group();
  targetGhost.add(ghostTilt);
  const ghostPanel = new THREE.Mesh(
    new THREE.BoxGeometry(1.24, 0.02, 0.86),
    new THREE.MeshStandardMaterial({
      color: 0x60a5fa, transparent: true, opacity: 0.12, emissive: 0x60a5fa, emissiveIntensity: 0.25
    })
  );
  ghostPanel.castShadow = false;
  ghostPanel.receiveShadow = false;
  ghostTilt.add(ghostPanel);
  dynamic.targetGhostYaw = targetGhost;
  dynamic.targetGhostTilt = ghostTilt;

  const actuatorBase = cyl(0.03, 0.03, 0.08, mats.darkSteel, 20);
  actuatorBase.rotation.z = Math.PI * 0.5;
  actuatorBase.position.set(-0.18, 0.20, -0.14);
  yawGroup.add(actuatorBase);

  const pushrodOuter = cyl(0.028, 0.028, 0.34, mats.stainless, 20);
  const pushrodInner = cyl(0.012, 0.012, 0.20, mats.chrome, 16);
  yawGroup.add(pushrodOuter, pushrodInner);
  dynamic.pushrodOuter = pushrodOuter;
  dynamic.pushrodInner = pushrodInner;
  dynamic.pushrodPivotA.set(-0.18, 0.20, -0.14);
  dynamic.pushrodPivotBLocal.set(-0.34, -0.03, -0.16);

  const motorBody = cyl(0.06, 0.06, 0.16, mats.industrialBlue, 24);
  motorBody.rotation.z = Math.PI * 0.5;
  motorBody.position.set(0, 0.08, -0.24);
  const motorGear = box(0.12, 0.10, 0.10, mats.darkSteel);
  motorGear.position.set(0.12, 0.08, -0.24);
  yawGroup.add(motorBody, motorGear);

  const hose1 = makeTube([
    new THREE.Vector3(-0.18, 0.24, -0.14),
    new THREE.Vector3(-0.28, 0.35, -0.12),
    new THREE.Vector3(-0.34, 0.46, -0.14)
  ], 0.009, new THREE.MeshStandardMaterial({ color: 0x3b82f6, roughness: 0.55, metalness: 0.08 }));
  yawGroup.add(hose1);

  const trackerPlate = makeNameplate('CELL-AI', 'SolarTrackerPowerStation', 0.40, 0.14, '#1e293b', '#e2e8f0');
  trackerPlate.position.set(0, 0.12, 0.31);
  trackerPlate.rotation.x = -0.35;
  trackerGroup.add(trackerPlate);

  const sensorLed = indicatorLens(0.022, 0x22c55e);
  sensorLed.position.set(0.31, 0.18, 0.31);
  trackerGroup.add(sensorLed);
  dynamic.leds.stowHome = sensorLed;

  const stowFlag = box(0.05, 0.18, 0.01, mats.safetyOrange);
  stowFlag.position.set(0.37, 0.16, 0.24);
  trackerGroup.add(stowFlag);
  dynamic.stowFlag = stowFlag;

  ctx.registerPickable(trackerGroup, 'solar_tracker_array');

  const weatherGroup = new THREE.Group();
  weatherGroup.position.set(0.96, 0, -0.14);
  root.add(weatherGroup);
  addFootedBase(weatherGroup, 0, 0, 0.05, 0.28, 0.28, 0.04, 0.05);

  const mast = cyl(0.022, 0.022, 0.95, mats.anodizedAlu, 20);
  mast.position.set(0, 0.475, 0);
  weatherGroup.add(mast);

  const cross = box(0.28, 0.03, 0.03, mats.darkSteel);
  cross.position.set(0, 0.92, 0);
  weatherGroup.add(cross);

  const anemoHub = sphere(0.025, mats.darkSteel, 18);
  anemoHub.position.set(0.12, 0.92, 0);
  weatherGroup.add(anemoHub);

  const cupRotor = new THREE.Group();
  cupRotor.position.set(0.12, 0.92, 0);
  weatherGroup.add(cupRotor);
  dynamic.fans.push(cupRotor);
  for (let i = 0; i < 3; i++) {
    const arm = box(0.10, 0.008, 0.008, mats.chrome);
    arm.position.x = 0.05;
    const cup = sphere(0.022, mats.safetyOrange, 14);
    cup.position.x = 0.105;
    const blade = new THREE.Group();
    blade.rotation.y = i * Math.PI * 2 / 3;
    blade.add(arm, cup);
    cupRotor.add(blade);
  }

  const pyr = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.02, 0.03, 24),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.1 })
  );
  pyr.position.set(-0.09, 0.92, 0);
  setShadow(pyr);
  weatherGroup.add(pyr);

  const gaugePlate = box(0.26, 0.18, 0.02, mats.stainless);
  gaugePlate.position.set(0, 0.38, 0.12);
  weatherGroup.add(gaugePlate);
  const gaugeWind = new THREE.Mesh(new THREE.CircleGeometry(0.072, 32), new THREE.MeshStandardMaterial({ map: makeGaugeTexture('WIND', 'm/s', 0, 0, 35, '#f59e0b') }));
  gaugeWind.position.set(-0.07, 0.38, 0.131);
  gaugeWind.rotation.x = -0.15;
  weatherGroup.add(gaugeWind);
  const gaugeSolar = new THREE.Mesh(new THREE.CircleGeometry(0.072, 32), new THREE.MeshStandardMaterial({ map: makeGaugeTexture('SUN', 'W/m²', 0, 0, 1200, '#2563eb') }));
  gaugeSolar.position.set(0.07, 0.38, 0.131);
  gaugeSolar.rotation.x = -0.15;
  weatherGroup.add(gaugeSolar);
  dynamic.kpiNeedles.windGauge = gaugeWind;
  dynamic.kpiNeedles.solarGauge = gaugeSolar;

  ctx.registerPickable(weatherGroup, 'weather_mast');

  const inverterGroup = new THREE.Group();
  inverterGroup.position.set(1.22, 0, 0.33);
  root.add(inverterGroup);
  addFootedBase(inverterGroup, 0, 0, 0.08, 0.52, 0.38, 0.07, 0.06);

  const inverter = box(0.28, 0.52, 0.20, mats.stainless);
  inverter.position.set(-0.08, 0.34, 0);
  inverterGroup.add(inverter);

  const transformer = box(0.22, 0.28, 0.22, mats.darkSteel);
  transformer.position.set(0.15, 0.20, 0);
  inverterGroup.add(transformer);

  const fan = new THREE.Group();
  fan.position.set(-0.08, 0.37, 0.105);
  inverterGroup.add(fan);
  dynamic.inverterFan = fan;
  for (let i = 0; i < 4; i++) {
    const blade = box(0.01, 0.09, 0.025, mats.darkSteel);
    blade.rotation.z = i * Math.PI / 2 + 0.3;
    fan.add(blade);
  }
  const fanRing = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.005, 12, 24), mats.darkSteel);
  fanRing.rotation.x = Math.PI / 2;
  fan.add(fanRing);

  const invLedG = indicatorLens(0.018, 0x22c55e);
  invLedG.position.set(-0.16, 0.52, 0.105);
  inverterGroup.add(invLedG);
  dynamic.inverterLedGreen = invLedG;
  const invLedR = indicatorLens(0.018, 0xef4444);
  invLedR.position.set(-0.11, 0.52, 0.105);
  inverterGroup.add(invLedR);
  dynamic.inverterLedRed = invLedR;

  const warningRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.20, 0.012, 12, 40),
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.0, transparent: true, opacity: 0.0 })
  );
  warningRing.rotation.x = Math.PI / 2;
  warningRing.position.set(-0.08, 0.63, 0);
  inverterGroup.add(warningRing);
  dynamic.warningRing = warningRing;

  const skidPlate = makeNameplate('GRID-TIE', 'Inverter + Step-up', 0.30, 0.11, '#0f172a', '#f8fafc');
  skidPlate.position.set(-0.08, 0.16, 0.16);
  skidPlate.rotation.x = -0.25;
  inverterGroup.add(skidPlate);

  const cableRun = makeTube([
    new THREE.Vector3(-0.08, 0.10, -0.10),
    new THREE.Vector3(-0.20, 0.22, -0.18),
    new THREE.Vector3(-0.66, 0.28, -0.18),
    new THREE.Vector3(-0.96, 0.18, -0.12)
  ], 0.012, new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.7, metalness: 0.15 }));
  inverterGroup.add(cableRun);

  ctx.registerPickable(inverterGroup, 'grid_inverter_skid');

  const panelGroup = new THREE.Group();
  panelGroup.position.set(1.10, 0, -0.06);
  root.add(panelGroup);
  addFootedBase(panelGroup, 0, 0, 0.09, 0.46, 0.32, 0.08, 0.06);

  const panelBody = box(0.22, 0.42, 0.18, mats.stainless);
  panelBody.position.set(0, 0.30, 0);
  panelGroup.add(panelBody);

  const hmi = new THREE.Mesh(
    new THREE.BoxGeometry(0.10, 0.07, 0.01),
    new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0ea5e9, emissiveIntensity: 0.35, roughness: 0.25 })
  );
  hmi.position.set(0, 0.38, 0.095);
  panelGroup.add(hmi);

  const buttons = [
    { x: -0.05, y: 0.23, color: 0x22c55e, key: 'start' },
    { x:  0.00, y: 0.23, color: 0xf59e0b, key: 'stow' },
    { x:  0.05, y: 0.23, color: 0xef4444, key: 'stop' },
    { x: -0.025, y: 0.16, color: 0x93c5fd, key: 'reset' },
    { x:  0.025, y: 0.16, color: 0xdc2626, key: 'estop' }
  ];
  buttons.forEach((b) => {
    const btn = indicatorLens(0.016, b.color);
    btn.position.set(b.x, b.y, 0.095);
    panelGroup.add(btn);
    dynamic.leds[b.key] = btn;
  });

  ctx.registerPickable(panelGroup, 'control_panel_cabinet');

  const stackGroup = new THREE.Group();
  stackGroup.position.set(1.48, 0, -0.02);
  root.add(stackGroup);

  const stackBase = box(0.12, 0.04, 0.12, mats.darkSteel);
  stackBase.position.set(0, 0.02, 0);
  const stackPole = cyl(0.015, 0.015, 0.86, mats.chrome, 18);
  stackPole.position.set(0, 0.43, 0);
  stackGroup.add(stackBase, stackPole);

  const green = indicatorLens(0.04, 0x22c55e); green.position.set(0, 0.62, 0);
  const yellow = indicatorLens(0.04, 0xf59e0b); yellow.position.set(0, 0.72, 0);
  const red = indicatorLens(0.04, 0xef4444); red.position.set(0, 0.82, 0);
  stackGroup.add(green, yellow, red);
  dynamic.leds.towerGreen = green;
  dynamic.leds.towerYellow = yellow;
  dynamic.leds.towerRed = red;

  const buzzer = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.045, 0.035, 22),
    new THREE.MeshStandardMaterial({ color: 0x111827, emissive: 0xef4444, emissiveIntensity: 0.0 })
  );
  buzzer.position.set(0, 0.91, 0);
  stackGroup.add(buzzer);
  dynamic.buzzer = buzzer;

  ctx.registerPickable(stackGroup, 'tower_light_stack');

  const hud = new THREE.Group();
  hud.position.set(-1.04, 1.30, 0.50);
  root.add(hud);
  const hudBack = box(0.68, 0.56, 0.03, new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55 }));
  hudBack.position.set(0, 0, 0);
  hud.add(hudBack);

  const tileP = makeHudTile('POWER', 0.29, 0.12);
  const tileC = makeHudTile('CYCLES', 0.29, 0.12);
  const tileS = makeHudTile('IRRADIANCE', 0.29, 0.12);
  const tileW = makeHudTile('WIND', 0.29, 0.12);
  tileP.position.set(-0.16, 0.12, 0.02);
  tileC.position.set( 0.16, 0.12, 0.02);
  tileS.position.set(-0.16,-0.12, 0.02);
  tileW.position.set( 0.16,-0.12, 0.02);
  hud.add(tileP, tileC, tileS, tileW);
  dynamic.labels.push(tileP, tileC, tileS, tileW);

  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 24, 16),
    new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 0.5, roughness: 0.35 })
  );
  sunDisc.position.set(-0.78, 1.55, -0.04);
  root.add(sunDisc);
  dynamic.sunDisc = sunDisc;

  const tbdPlate = makeHudTile('TBD CHECK', 0.56, 0.10);
  tbdPlate.position.set(0.0, -0.23, 0.02);
  hud.add(tbdPlate);
  dynamic.tbdPlate = tbdPlate;

  function setLamp(lamp, on, intensity) {
    if (!lamp || !lamp.material) return;
    lamp.material.emissiveIntensity = on ? (intensity || 1.8) : 0.05;
    lamp.material.opacity = on ? 1.0 : 0.8;
  }

  function setButtonPulse(lamp, on, elapsed, base) {
    if (!lamp || !lamp.material) return;
    const pulse = on ? (base + 0.45 * (0.5 + 0.5 * Math.sin(elapsed * 7.0))) : 0.05;
    lamp.material.emissiveIntensity = pulse;
  }

  function updatePushrod() {
    if (!dynamic.trackerTilt || !dynamic.pushrodOuter || !dynamic.pushrodInner) return;
    const a = dynamic.pushrodPivotA.clone();
    const b = dynamic.pushrodPivotBLocal.clone().applyMatrix4(dynamic.trackerTilt.matrixWorld).applyMatrix4(new THREE.Matrix4().copy(dynamic.trackerYaw.matrixWorld).invert());
    const mid = a.clone().lerp(b, 0.5);
    const dir = b.clone().sub(a);
    const len = Math.max(0.18, dir.length());
    dynamic.pushrodOuter.position.copy(mid);
    dynamic.pushrodOuter.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    dynamic.pushrodOuter.scale.set(1, len / 0.34, 1);

    const innerLen = Math.max(0.10, len - 0.12);
    const innerMid = a.clone().lerp(b, 0.63);
    dynamic.pushrodInner.position.copy(innerMid);
    dynamic.pushrodInner.quaternion.copy(dynamic.pushrodOuter.quaternion);
    dynamic.pushrodInner.scale.set(1, innerLen / 0.20, 1);
  }

  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const plcO = (state && state.plc && state.plc.outputs) || {};
    const plcI = (state && state.plc && state.plc.inputs) || {};

    const az = Number(c.azimuth_deg ?? c.AI_AzimuthDeg ?? 0);
    const el = Number(c.elevation_deg ?? c.AI_ElevationDeg ?? 0);
    const tAz = Number(c.target_azimuth_deg ?? 0);
    const tEl = Number(c.target_elevation_deg ?? 0);
    const irr = Number(c.solar_irradiance_wm2 ?? c.AI_SolarIrradianceWm2 ?? 0);
    const wind = Number(c.wind_speed_ms ?? c.AI_WindSpeedMs ?? 0);
    const pwr = Number(c.estimated_power_kw ?? 0);
    const cycle = Number(c.cycle_count ?? c.C_CycleCount ?? 0);
    const sunPhase = Number(c.sun_phase ?? 0);
    const stowHome = !!(c.stow_home_ls ?? plcI.I_StowHomeLS);
    const invOn = !!(c.inverter_online ?? plcO.Q_InverterEnable);
    const azFwd = !!(c.azimuth_drive_fwd ?? plcO.Q_AzimuthFwd);
    const azRev = !!(c.azimuth_drive_rev ?? plcO.Q_AzimuthRev);
    const tiltUp = !!(c.tilt_drive_up ?? plcO.Q_TiltUp);
    const tiltDn = !!(c.tilt_drive_down ?? plcO.Q_TiltDown);
    const stowReq = !!(c.manual_stow_request ?? plcI.I_StowReqPB);
    const windRecovered = !!(c.wind_recovered ?? 0);
    const stateName = String(c.state_name ?? 'IDLE');
    const inverterFaultOk = plcI.I_InverterFaultOk !== undefined ? !!plcI.I_InverterFaultOk : true;
    const stopOk = plcI.I_StopOk !== undefined ? !!plcI.I_StopOk : true;
    const estopOk = plcI.I_EStopOk !== undefined ? !!plcI.I_EStopOk : true;

    dynamic.trackerYaw.rotation.y = THREE.MathUtils.degToRad(az);
    dynamic.trackerTilt.rotation.z = -THREE.MathUtils.degToRad(el);
    dynamic.targetGhostYaw.rotation.y = THREE.MathUtils.degToRad(tAz);
    dynamic.targetGhostTilt.rotation.z = -THREE.MathUtils.degToRad(tEl);
    updatePushrod();

    dynamic.stowFlag.rotation.z = stowHome ? 0.0 : 0.7;
    dynamic.stowFlag.position.y = stowHome ? 0.16 : 0.22;

    const sunX = -0.15 + (sunPhase * 0.95);
    const sunY = 1.00 + Math.sin(sunPhase * Math.PI) * 0.72;
    dynamic.sunDisc.position.set(sunX, sunY, -0.10 + Math.cos(sunPhase * Math.PI * 2) * 0.05);
    dynamic.sunDisc.material.emissiveIntensity = 0.25 + Math.min(1.6, irr / 900);

    dynamic.panelGlow.emissiveIntensity = 0.08 + (invOn ? Math.min(1.2, irr / 800) : 0.08);
    dynamic.panelGlow.color.setHex(invOn ? 0x1d4ed8 : 0x183a7a);

    dynamic.fans.forEach((f) => {
      f.rotation.x += dt * (0.8 + wind * 0.42);
    });
    if (dynamic.inverterFan) {
      dynamic.inverterFan.rotation.z += dt * (invOn ? 10 : 1.5);
    }

    setLamp(dynamic.leds.stowHome, stowHome, 1.6);
    setButtonPulse(dynamic.leds.start, !!plcI.I_StartPB, elapsed, 1.2);
    setButtonPulse(dynamic.leds.stop, !stopOk, elapsed, 1.8);
    setButtonPulse(dynamic.leds.reset, !!plcI.I_ResetPB, elapsed, 1.0);
    setButtonPulse(dynamic.leds.estop, !estopOk, elapsed, 2.0);
    setButtonPulse(dynamic.leds.stow, stowReq, elapsed, 1.5);

    setLamp(dynamic.leds.towerGreen, !!plcO.Q_TowerGreen || stateName === 'TRACKING', 2.0);
    setLamp(dynamic.leds.towerYellow, !!plcO.Q_TowerYellow || stateName === 'PRECHECK' || stateName === 'NIGHT_PARK', 1.8);
    setLamp(dynamic.leds.towerRed, !!plcO.Q_TowerRed || !estopOk || !inverterFaultOk, 2.4);
    dynamic.buzzer.material.emissiveIntensity = (!!plcO.Q_Buzzer || !estopOk) ? (1.6 + 0.5 * Math.sin(elapsed * 12)) : 0.0;

    setLamp(dynamic.inverterLedGreen, invOn && inverterFaultOk, 2.2);
    setLamp(dynamic.inverterLedRed, !inverterFaultOk || (!estopOk && !invOn), 2.2);

    const warn = (!inverterFaultOk || !estopOk || (wind >= 18 && !windRecovered) || stateName === 'WIND_STOW');
    dynamic.warningRing.material.opacity = warn ? 0.55 : 0.0;
    dynamic.warningRing.material.emissiveIntensity = warn ? (1.0 + 0.6 * Math.sin(elapsed * 8)) : 0.0;

    drawHudTile(dynamic.labels[0], pwr.toFixed(1), 'kW', '#22c55e');
    drawHudTile(dynamic.labels[1], cycle.toFixed(0), 'cycle', '#60a5fa');
    drawHudTile(dynamic.labels[2], irr.toFixed(0), 'W/m²', '#fbbf24');
    drawHudTile(dynamic.labels[3], wind.toFixed(1), 'm/s', '#f97316');

    const tbd = Array.isArray(c.tbd_questions) ? c.tbd_questions.slice(0, 2).join('  ') : 'TBD-1001..1006 waiting confirmation';
    drawHudTile(dynamic.tbdPlate, tbd, '', '#ef4444');

    if (dynamic.kpiNeedles.windGauge && dynamic.kpiNeedles.windGauge.material.map) {
      dynamic.kpiNeedles.windGauge.material.map.dispose();
      dynamic.kpiNeedles.windGauge.material.map = makeGaugeTexture('WIND', 'm/s', wind, 0, 35, '#f59e0b');
    }
    if (dynamic.kpiNeedles.solarGauge && dynamic.kpiNeedles.solarGauge.material.map) {
      dynamic.kpiNeedles.solarGauge.material.map.dispose();
      dynamic.kpiNeedles.solarGauge.material.map = makeGaugeTexture('SUN', 'W/m²', irr, 0, 1200, '#2563eb');
    }

    root.userData.hud_metrics = [
      { label: 'Power', value: pwr, unit: 'kW' },
      { label: 'Cycle', value: cycle, unit: 'cycle' },
      { label: 'Irradiance', value: irr, unit: 'W/m²' },
      { label: 'Wind', value: wind, unit: 'm/s' }
    ];
  }

  function dispose() {
    disposables.forEach((d) => {
      if (d && typeof d.dispose === 'function') d.dispose();
    });
    root.traverse((o) => {
      if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
      if (o.material) {
        if (Array.isArray(o.material)) o.material.forEach((m) => m && m.dispose && m.dispose());
        else if (o.material.dispose) o.material.dispose();
      }
    });
  }

  return { root, update, dispose };
}