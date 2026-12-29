function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  root.name = "AutoBottleFillingCappingCell";

  const M = ctx.materials;
  const createdGeometries = [];
  const createdMaterials = [];
  const createdTextures = [];

  const trackGeo = (g) => { createdGeometries.push(g); return g; };
  const trackMat = (m) => { createdMaterials.push(m); return m; };

  function setShadow(obj) {
    obj.traverse((c) => {
      if (c.isMesh) {
        c.castShadow = true;
        c.receiveShadow = true;
      }
    });
    return obj;
  }

  function makeMesh(geo, mat, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(trackGeo(geo), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  function makePlateTexture(title, subtitle, accentHex = "#2563eb") {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 160;
    const g = canvas.getContext("2d");
    g.fillStyle = "#18212f";
    g.fillRect(0, 0, 512, 160);
    g.fillStyle = accentHex;
    g.fillRect(0, 0, 18, 160);
    g.strokeStyle = "#64748b";
    g.lineWidth = 4;
    g.strokeRect(4, 4, 504, 152);
    g.fillStyle = "#f8fafc";
    g.font = "bold 34px sans-serif";
    g.fillText(title, 34, 66);
    g.fillStyle = "#93c5fd";
    g.font = "bold 24px monospace";
    g.fillText(subtitle, 34, 118);
    const tex = new THREE.CanvasTexture(canvas);
    createdTextures.push(tex);
    return tex;
  }

  // Dynamic & custom PBR materials
  const matBelt = trackMat(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.72, metalness: 0.18 }));
  const matSlat = trackMat(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.55 }));
  const matDrink = trackMat(new THREE.MeshStandardMaterial({
    color: 0x0ea5e9,
    emissive: 0x0284c7,
    emissiveIntensity: 0.45,
    roughness: 0.15,
    metalness: 0.08,
    transparent: true,
    opacity: 0.88
  }));
  const matStream = trackMat(new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.35,
    roughness: 0.1,
    transparent: true,
    opacity: 0.85
  }));
  const matBottleGlass = trackMat(new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.36
  }));
  const matCap = trackMat(new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.32, metalness: 0.25 }));
  const matPneumaticHose = trackMat(new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.15 }));

  function makeLedMat(hexOff, hexOn) {
    const m = trackMat(new THREE.MeshStandardMaterial({
      color: hexOff,
      emissive: hexOn,
      emissiveIntensity: 0.05,
      roughness: 0.25
    }));
    m.userData = { hexOff, hexOn };
    return m;
  }

  function setLed(mat, active, intensity = 2.4) {
    mat.color.setHex(active ? mat.userData.hexOn : mat.userData.hexOff);
    mat.emissiveIntensity = active ? intensity : 0.06;
  }

  function addFootLeg(parent, x, z, topY, radius = 0.024) {
    const footPad = makeMesh(new THREE.CylinderGeometry(0.048, 0.052, 0.018, 20), M.darkSteel, x, 0.009, z);
    const stud = makeMesh(new THREE.CylinderGeometry(0.012, 0.012, 0.04, 12), M.chrome, x, 0.035, z);
    const post = makeMesh(new THREE.CylinderGeometry(radius, radius, topY - 0.05, 16), M.stainless, x, 0.05 + (topY - 0.05) * 0.5, z);
    parent.add(footPad, stud, post);
  }

  // Coordinate system alignment within safe zone: tx in [-1.22, +1.52], tz in [-0.26, +0.52], ty >= 0
  // Bottle physical x from simulation: [-1.15 .. +1.35] -> maps cleanly 1:1 to tx with small +0.08 offset
  const X_OFFSET = 0.08;
  const Z_LINE = 0.22;
  const BELT_Y = 0.80;
  const FILL_X = -0.68 + X_OFFSET; // -0.60
  const CAP_X = 0.52 + X_OFFSET;   // +0.60
  const EXIT_X = 1.15 + X_OFFSET;  // +1.23

  // =========================================================================
  // 1. STAINLESS CONVEYOR & PHOTOELECTRIC SENSORS (stainless_conveyor)
  // =========================================================================
  const conveyorGroup = new THREE.Group();
  const convStart = -1.18;
  const convEnd = 1.34;
  const convLen = convEnd - convStart;
  const convCenterX = (convStart + convEnd) * 0.5;

  // 4 pairs of grounded stainless legs
  const legXs = [-1.05, -0.32, 0.44, 1.18];
  for (const lx of legXs) {
    addFootLeg(conveyorGroup, lx, Z_LINE - 0.13, BELT_Y - 0.06);
    addFootLeg(conveyorGroup, lx, Z_LINE + 0.13, BELT_Y - 0.06);
    conveyorGroup.add(makeMesh(new THREE.BoxGeometry(0.035, 0.035, 0.26), M.stainless, lx, 0.26, Z_LINE));
  }

  // Main stainless side frames & belt bed
  conveyorGroup.add(
    makeMesh(new THREE.BoxGeometry(convLen, 0.085, 0.022), M.stainless, convCenterX, BELT_Y - 0.045, Z_LINE - 0.13),
    makeMesh(new THREE.BoxGeometry(convLen, 0.085, 0.022), M.stainless, convCenterX, BELT_Y - 0.045, Z_LINE + 0.13),
    makeMesh(new THREE.BoxGeometry(convLen - 0.06, 0.025, 0.23), matBelt, convCenterX, BELT_Y - 0.012, Z_LINE)
  );

  // End rollers & drive motor
  for (const rx of [convStart + 0.02, convEnd - 0.02]) {
    const roller = makeMesh(new THREE.CylinderGeometry(0.042, 0.042, 0.24, 24), M.chrome, rx, BELT_Y - 0.042, Z_LINE);
    roller.rotation.x = Math.PI * 0.5;
    conveyorGroup.add(roller);
  }

  const motorAssembly = new THREE.Group();
  motorAssembly.position.set(convEnd - 0.08, BELT_Y - 0.15, Z_LINE + 0.19);
  const motorBody = makeMesh(new THREE.CylinderGeometry(0.058, 0.058, 0.16, 20), M.industrialBlue, 0, 0, 0.04);
  motorBody.rotation.x = Math.PI * 0.5;
  const gearbox = makeMesh(new THREE.BoxGeometry(0.10, 0.12, 0.08), M.darkSteel, 0, 0.04, -0.05);
  const motorLedMat = makeLedMat(0x14532d, 0x22c55e);
  const motorLed = makeMesh(new THREE.SphereGeometry(0.012, 12, 12), motorLedMat, 0.04, 0.07, 0.02);
  motorAssembly.add(motorBody, gearbox, motorLed);
  conveyorGroup.add(motorAssembly);

  // Moving belt slats
  const slatCount = 22;
  const beltSlats = [];
  for (let i = 0; i < slatCount; i++) {
    const slat = makeMesh(new THREE.BoxGeometry(0.026, 0.006, 0.215), matSlat, convStart, BELT_Y + 0.003, Z_LINE);
    conveyorGroup.add(slat);
    beltSlats.push(slat);
  }

  // Sanitary bottle guide rails with brackets
  for (const side of [-1, 1]) {
    const gz = Z_LINE + side * 0.082;
    const rail = makeMesh(new THREE.CylinderGeometry(0.007, 0.007, convLen - 0.08, 12), M.chrome, convCenterX, BELT_Y + 0.085, gz);
    rail.rotation.z = Math.PI * 0.5;
    conveyorGroup.add(rail);
    for (let bx = -1.0; bx <= 1.15; bx += 0.43) {
      conveyorGroup.add(
        makeMesh(new THREE.CylinderGeometry(0.006, 0.006, 0.09, 10), M.stainless, bx, BELT_Y + 0.04, Z_LINE + side * 0.128),
        makeMesh(new THREE.BoxGeometry(0.016, 0.016, 0.055), M.darkSteel, bx, BELT_Y + 0.085, Z_LINE + side * 0.105)
      );
    }
  }

  // Nameplate on front conveyor skirt
  const mainPlateTex = makePlateTexture("CELL-AI · FILL & CAP LINE", "S7-1200 CPU 1214C / AI4 PROCESS", "#0284c7");
  const mainPlateMat = trackMat(new THREE.MeshStandardMaterial({ map: mainPlateTex, roughness: 0.35, metalness: 0.2 }));
  const mainPlate = makeMesh(new THREE.BoxGeometry(0.46, 0.078, 0.008), mainPlateMat, -0.02, BELT_Y - 0.045, Z_LINE + 0.145);
  conveyorGroup.add(mainPlate);

  // Photoelectric sensors (Fill, Cap, Exit)
  function createPhotoSensor(xPos) {
    const grp = new THREE.Group();
    const ledMat = makeLedMat(0x451a03, 0xf59e0b);
    const beamMat = trackMat(new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xef4444,
      emissiveIntensity: 1.8,
      transparent: true,
      opacity: 0.55
    }));
    const postF = makeMesh(new THREE.BoxGeometry(0.02, 0.14, 0.02), M.darkSteel, xPos, BELT_Y + 0.06, Z_LINE + 0.145);
    const headF = makeMesh(new THREE.BoxGeometry(0.032, 0.042, 0.032), M.safetyYellow, xPos, BELT_Y + 0.12, Z_LINE + 0.145);
    const reflB = makeMesh(new THREE.BoxGeometry(0.028, 0.038, 0.016), M.stainless, xPos, BELT_Y + 0.12, Z_LINE - 0.142);
    const led = makeMesh(new THREE.SphereGeometry(0.009, 10, 10), ledMat, xPos, BELT_Y + 0.148, Z_LINE + 0.145);
    const beam = makeMesh(new THREE.CylinderGeometry(0.003, 0.003, 0.26, 8), beamMat, xPos, BELT_Y + 0.12, Z_LINE);
    beam.rotation.x = Math.PI * 0.5;
    grp.add(postF, headF, reflB, led, beam);
    return { grp, ledMat, beamMat };
  }

  const sensorFill = createPhotoSensor(FILL_X);
  const sensorCap = createPhotoSensor(CAP_X);
  conveyorGroup.add(sensorFill.grp, sensorCap.grp);

  // Infeed rotary accumulation table at left end
  const infeedTableX = -1.16;
  addFootLeg(conveyorGroup, infeedTableX, Z_LINE, BELT_Y - 0.05, 0.038);
  const infeedDisc = makeMesh(new THREE.CylinderGeometry(0.14, 0.14, 0.022, 28), M.stainless, infeedTableX, BELT_Y - 0.011, Z_LINE);
  const infeedRim = makeMesh(new THREE.TorusGeometry(0.145, 0.008, 10, 28), M.safetyYellow, infeedTableX, BELT_Y + 0.045, Z_LINE);
  infeedRim.rotation.x = Math.PI * 0.5;
  conveyorGroup.add(infeedDisc, infeedRim);

  root.add(setShadow(conveyorGroup));
  ctx.registerPickable(conveyorGroup, "stainless_conveyor");

  // =========================================================================
  // 2. ELEVATED BEVERAGE STORAGE TANK (beverage_storage_tank)
  // Placed safely at tx = -0.60, tz = -0.08 (well clear of Rittal cabinet tz <= -0.70)
  // =========================================================================
  const tankGroup = new THREE.Group();
  const TANK_X = FILL_X;
  const TANK_Z = -0.08;

  // 4 heavy skid legs grounded on ty = 0.0
  for (const dx of [-0.17, 0.17]) {
    for (const dz of [-0.15, 0.15]) {
      addFootLeg(tankGroup, TANK_X + dx, TANK_Z + dz, 1.18, 0.026);
    }
  }
  tankGroup.add(
    makeMesh(new THREE.BoxGeometry(0.40, 0.04, 0.36), M.darkSteel, TANK_X, 1.18, TANK_Z),
    makeMesh(new THREE.BoxGeometry(0.38, 0.025, 0.34), M.darkSteel, TANK_X, 0.42, TANK_Z)
  );

  // Sanitary Stainless Steel Cylindrical Vessel + Domes
  const tankShell = makeMesh(new THREE.CylinderGeometry(0.20, 0.20, 0.56, 32), M.stainless, TANK_X, 1.50, TANK_Z);
  const tankBottomCone = makeMesh(new THREE.CylinderGeometry(0.20, 0.06, 0.08, 32), M.stainless, TANK_X, 1.18, TANK_Z);
  const tankTopDome = makeMesh(new THREE.SphereGeometry(0.20, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.5), M.stainless, TANK_X, 1.78, TANK_Z);
  const topManway = makeMesh(new THREE.CylinderGeometry(0.065, 0.065, 0.05, 20), M.chrome, TANK_X, 1.98, TANK_Z);
  const radarSensor = makeMesh(new THREE.CylinderGeometry(0.032, 0.038, 0.09, 16), M.industrialBlue, TANK_X + 0.10, 1.99, TANK_Z + 0.05);
  tankGroup.add(tankShell, tankBottomCone, tankTopDome, topManway, radarSensor);

  // Front Sight-Glass Window + Dynamic Liquid Column + Low-Level Alarm Ring
  const sightFrame = makeMesh(new THREE.BoxGeometry(0.085, 0.48, 0.04), M.darkSteel, TANK_X, 1.50, TANK_Z + 0.195);
  const sightTube = makeMesh(new THREE.CylinderGeometry(0.024, 0.024, 0.44, 18), M.glass, TANK_X, 1.50, TANK_Z + 0.212);
  const sightLiquid = makeMesh(new THREE.CylinderGeometry(0.019, 0.019, 0.42, 16), matDrink, TANK_X, 1.29, TANK_Z + 0.212);
  sightLiquid.geometry.translate(0, 0.21, 0); // pivot at bottom of sight tube
  const tankAlarmLedMat = makeLedMat(0x14532d, 0xef4444);
  const tankStatusRing = makeMesh(new THREE.TorusGeometry(0.072, 0.012, 12, 24), tankAlarmLedMat, TANK_X, 1.98, TANK_Z);
  tankStatusRing.rotation.x = Math.PI * 0.5;
  tankGroup.add(sightFrame, sightTube, sightLiquid, tankStatusRing);

  // Live Analog Tank Gauge Canvas Display
  const gaugeCanvas = document.createElement("canvas");
  gaugeCanvas.width = 256;
  gaugeCanvas.height = 128;
  const gaugeCtx = gaugeCanvas.getContext("2d");
  const gaugeTex = new THREE.CanvasTexture(gaugeCanvas);
  createdTextures.push(gaugeTex);
  const gaugeMat = trackMat(new THREE.MeshStandardMaterial({
    map: gaugeTex,
    emissive: 0xffffff,
    emissiveMap: gaugeTex,
    emissiveIntensity: 0.65,
    roughness: 0.25
  }));
  const gaugeScreen = makeMesh(new THREE.BoxGeometry(0.19, 0.095, 0.018), gaugeMat, TANK_X + 0.16, 1.62, TANK_Z + 0.155);
  gaugeScreen.rotation.y = 0.22;
  tankGroup.add(gaugeScreen);

  let lastGaugeKey = "";
  function redrawTankGauge(levelPct, flowLpm, isLow) {
    const key = `${levelPct.toFixed(1)}_${flowLpm.toFixed(1)}_${isLow ? 1 : 0}`;
    if (key === lastGaugeKey) return;
    lastGaugeKey = key;
    gaugeCtx.fillStyle = isLow ? "#450a0a" : "#0f172a";
    gaugeCtx.fillRect(0, 0, 256, 128);
    gaugeCtx.strokeStyle = isLow ? "#ef4444" : "#38bdf8";
    gaugeCtx.lineWidth = 4;
    gaugeCtx.strokeRect(4, 4, 248, 120);
    gaugeCtx.fillStyle = "#94a3b8";
    gaugeCtx.font = "bold 18px monospace";
    gaugeCtx.fillText("AI_TANK / FLOW", 16, 28);
    gaugeCtx.fillStyle = isLow ? "#fca5a5" : "#38bdf8";
    gaugeCtx.font = "bold 34px monospace";
    gaugeCtx.fillText(`${levelPct.toFixed(1)}%`, 16, 70);
    gaugeCtx.fillStyle = "#22c55e";
    gaugeCtx.font = "bold 24px monospace";
    gaugeCtx.fillText(`${flowLpm.toFixed(1)} L/m`, 16, 106);
    gaugeTex.needsUpdate = true;
  }
  redrawTankGauge(85.0, 0.0, false);

  root.add(setShadow(tankGroup));
  ctx.registerPickable(tankGroup, "beverage_storage_tank");

  // =========================================================================
  // 3. GANTRY FILLING HEAD & LIQUID STREAM (gantry_filling_head)
  // =========================================================================
  const fillGroup = new THREE.Group();

  // Aluminum T-slot gantry straddling conveyor at FILL_X
  addFootLeg(fillGroup, FILL_X - 0.14, Z_LINE - 0.18, 1.42, 0.022);
  addFootLeg(fillGroup, FILL_X + 0.14, Z_LINE + 0.18, 1.42, 0.022);
  fillGroup.add(
    makeMesh(new THREE.BoxGeometry(0.34, 0.048, 0.42), M.anodizedAlu, FILL_X, 1.42, Z_LINE),
    makeMesh(new THREE.BoxGeometry(0.16, 0.14, 0.16), M.stainless, FILL_X, 1.32, Z_LINE)
  );

  // Sanitary feed pipe from Tank bottom cone to Filling Manifold
  const feedPipeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(TANK_X, 1.15, TANK_Z),
    new THREE.Vector3(TANK_X, 1.15, Z_LINE - 0.08),
    new THREE.Vector3(FILL_X, 1.28, Z_LINE)
  ]);
  fillGroup.add(makeMesh(new THREE.TubeGeometry(feedPipeCurve, 20, 0.018, 12, false), M.stainless));

  // Solenoid fill valve, flowmeter block & dosing nozzle
  const valveCoil = makeMesh(new THREE.BoxGeometry(0.075, 0.085, 0.075), M.industrialBlue, FILL_X + 0.06, 1.33, Z_LINE + 0.09);
  const fillValveLedMat = makeLedMat(0x1e3a8a, 0x38bdf8);
  const fillValveLed = makeMesh(new THREE.SphereGeometry(0.014, 12, 12), fillValveLedMat, FILL_X + 0.06, 1.385, Z_LINE + 0.11);
  const nozzleTip = makeMesh(new THREE.CylinderGeometry(0.018, 0.009, 0.15, 16), M.chrome, FILL_X, 1.19, Z_LINE);
  fillGroup.add(valveCoil, fillValveLed, nozzleTip);

  // Visible dynamic beverage liquid stream (nozzle y=1.11 down into bottle mouth y=0.84)
  const liquidStream = makeMesh(new THREE.CylinderGeometry(0.0075, 0.0095, 0.27, 14), matStream, FILL_X, 0.975, Z_LINE);
  liquidStream.visible = false;
  fillGroup.add(liquidStream);

  root.add(setShadow(fillGroup));
  ctx.registerPickable(fillGroup, "gantry_filling_head");

  // =========================================================================
  // 4. PNEUMATIC ROTARY CAPPING UNIT (rotary_capping_unit)
  // =========================================================================
  const capGroup = new THREE.Group();

  // Heavy-duty gantry columns grounded at ty = 0.0
  addFootLeg(capGroup, CAP_X - 0.16, Z_LINE - 0.19, 1.54, 0.025);
  addFootLeg(capGroup, CAP_X + 0.16, Z_LINE - 0.19, 1.54, 0.025);
  addFootLeg(capGroup, CAP_X - 0.16, Z_LINE + 0.19, 1.54, 0.025);
  addFootLeg(capGroup, CAP_X + 0.16, Z_LINE + 0.19, 1.54, 0.025);

  capGroup.add(
    makeMesh(new THREE.BoxGeometry(0.38, 0.055, 0.44), M.anodizedAlu, CAP_X, 1.54, Z_LINE),
    makeMesh(new THREE.CylinderGeometry(0.042, 0.042, 0.22, 20), M.anodizedAlu, CAP_X, 1.66, Z_LINE) // Pneumatic cylinder barrel
  );

  // Chrome guide shafts + limit switch LEDs (I_CapUpLS / I_CapDownLS)
  for (const dx of [-0.085, 0.085]) {
    capGroup.add(makeMesh(new THREE.CylinderGeometry(0.011, 0.011, 0.34, 14), M.chrome, CAP_X + dx, 1.38, Z_LINE));
  }
  const capUpLedMat = makeLedMat(0x14532d, 0x22c55e);
  const capDownLedMat = makeLedMat(0x451a03, 0xf59e0b);
  const capFaultLedMat = makeLedMat(0x3f1d1d, 0xef4444);
  capGroup.add(
    makeMesh(new THREE.SphereGeometry(0.011, 10, 10), capUpLedMat, CAP_X + 0.11, 1.48, Z_LINE + 0.06),
    makeMesh(new THREE.SphereGeometry(0.011, 10, 10), capDownLedMat, CAP_X + 0.11, 1.35, Z_LINE + 0.06),
    makeMesh(new THREE.TorusGeometry(0.052, 0.009, 10, 20), capFaultLedMat, CAP_X, 1.77, Z_LINE)
  );

  // Blue pneumatic hoses routed cleanly along gantry
  const hoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(CAP_X + 0.04, 1.74, Z_LINE),
    new THREE.Vector3(CAP_X + 0.17, 1.68, Z_LINE - 0.12),
    new THREE.Vector3(CAP_X + 0.16, 1.20, Z_LINE - 0.19)
  ]);
  capGroup.add(makeMesh(new THREE.TubeGeometry(hoseCurve, 18, 0.007, 8, false), matPneumaticHose));

  // Cap feeder bowl & inclined cap chute feeding into chuck position
  const capBowl = makeMesh(new THREE.CylinderGeometry(0.11, 0.08, 0.08, 22), M.stainless, CAP_X - 0.22, 1.46, Z_LINE - 0.16);
  const capChuteCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(CAP_X - 0.16, 1.43, Z_LINE - 0.14),
    new THREE.Vector3(CAP_X - 0.08, 1.25, Z_LINE - 0.06),
    new THREE.Vector3(CAP_X - 0.03, 1.13, Z_LINE)
  ]);
  capGroup.add(capBowl, makeMesh(new THREE.TubeGeometry(capChuteCurve, 14, 0.014, 8, false), M.safetyOrange));

  // Moving Vertical Capping Carriage + Rotating Chuck Spindle
  const capCarriage = new THREE.Group();
  capCarriage.position.set(CAP_X, 1.34, Z_LINE);
  const pistonRod = makeMesh(new THREE.CylinderGeometry(0.016, 0.016, 0.24, 14), M.chrome, 0, 0.16, 0);
  const carriagePlate = makeMesh(new THREE.BoxGeometry(0.22, 0.045, 0.14), M.darkSteel, 0, 0.04, 0);
  const spinServo = makeMesh(new THREE.CylinderGeometry(0.044, 0.044, 0.13, 18), M.industrialBlue, 0, 0.12, 0);
  capCarriage.add(pistonRod, carriagePlate, spinServo);

  const capSpindle = new THREE.Group();
  capSpindle.position.set(0, -0.06, 0);
  const chuckBell = makeMesh(new THREE.CylinderGeometry(0.036, 0.042, 0.075, 20), M.safetyOrange, 0, 0, 0);
  for (let k = 0; k < 4; k++) {
    const ang = (k * Math.PI) * 0.5;
    const jaw = makeMesh(new THREE.BoxGeometry(0.012, 0.065, 0.014), M.chrome, Math.cos(ang) * 0.038, -0.008, Math.sin(ang) * 0.038);
    capSpindle.add(jaw);
  }
  capCarriage.add(capSpindle);
  capGroup.add(capCarriage);

  // Clear polycarbonate front safety guard panel
  const guardFrame = makeMesh(new THREE.BoxGeometry(0.32, 0.28, 0.012), M.glass, CAP_X, 1.18, Z_LINE + 0.195);
  capGroup.add(guardFrame);

  root.add(setShadow(capGroup));
  ctx.registerPickable(capGroup, "rotary_capping_unit");

  // =========================================================================
  // 5. EXIT COUNTER SENSOR & FINISHED BOTTLE TRAY (exit_counter_chute)
  // =========================================================================
  const exitGroup = new THREE.Group();
  const sensorExit = createPhotoSensor(EXIT_X);
  exitGroup.add(sensorExit.grp);

  // Grounded stainless finished-goods collection table at right end (tx ~ 1.35..1.52)
  const trayX = 1.43;
  addFootLeg(exitGroup, trayX - 0.08, Z_LINE - 0.13, BELT_Y - 0.06, 0.02);
  addFootLeg(exitGroup, trayX + 0.08, Z_LINE - 0.13, BELT_Y - 0.06, 0.02);
  addFootLeg(exitGroup, trayX - 0.08, Z_LINE + 0.13, BELT_Y - 0.06, 0.02);
  addFootLeg(exitGroup, trayX + 0.08, Z_LINE + 0.13, BELT_Y - 0.06, 0.02);

  exitGroup.add(
    makeMesh(new THREE.BoxGeometry(0.22, 0.026, 0.30), M.stainless, trayX, BELT_Y - 0.035, Z_LINE),
    makeMesh(new THREE.BoxGeometry(0.22, 0.055, 0.014), M.safetyYellow, trayX, BELT_Y, Z_LINE - 0.145),
    makeMesh(new THREE.BoxGeometry(0.22, 0.055, 0.014), M.safetyYellow, trayX, BELT_Y, Z_LINE + 0.145),
    makeMesh(new THREE.BoxGeometry(0.014, 0.055, 0.30), M.safetyYellow, trayX + 0.105, BELT_Y, Z_LINE)
  );

  // Live Counter LCD Display on Exit Station
  const countCanvas = document.createElement("canvas");
  countCanvas.width = 256;
  countCanvas.height = 96;
  const countCtx = countCanvas.getContext("2d");
  const countTex = new THREE.CanvasTexture(countCanvas);
  createdTextures.push(countTex);
  const countMat = trackMat(new THREE.MeshStandardMaterial({
    map: countTex,
    emissive: 0xffffff,
    emissiveMap: countTex,
    emissiveIntensity: 0.7
  }));
  const countPost = makeMesh(new THREE.CylinderGeometry(0.012, 0.012, 0.28, 12), M.stainless, trayX + 0.05, BELT_Y + 0.14, Z_LINE - 0.13);
  const countBoard = makeMesh(new THREE.BoxGeometry(0.18, 0.075, 0.016), countMat, trayX + 0.02, BELT_Y + 0.28, Z_LINE - 0.12);
  exitGroup.add(countPost, countBoard);

  let lastCountVal = -1;
  function redrawCounter(cnt) {
    if (cnt === lastCountVal) return;
    lastCountVal = cnt;
    countCtx.fillStyle = "#091526";
    countCtx.fillRect(0, 0, 256, 96);
    countCtx.strokeStyle = "#22c55e";
    countCtx.lineWidth = 4;
    countCtx.strokeRect(4, 4, 248, 88);
    countCtx.fillStyle = "#86efac";
    countCtx.font = "bold 20px monospace";
    countCtx.fillText("CTU GOOD BOTTLES", 16, 30);
    countCtx.fillStyle = "#ffffff";
    countCtx.font = "bold 40px monospace";
    countCtx.fillText(String(cnt).padStart(4, "0"), 16, 76);
    countTex.needsUpdate = true;
  }
  redrawCounter(0);

  root.add(setShadow(exitGroup));
  ctx.registerPickable(exitGroup, "exit_counter_chute");

  // =========================================================================
  // 6. TRANSPARENT GLASS BOTTLE POOL (Active Conveyor + Infeed + Finished Tray)
  // =========================================================================
  function createBottleInstance() {
    const grp = new THREE.Group();
    const body = makeMesh(new THREE.CylinderGeometry(0.041, 0.043, 0.165, 22), matBottleGlass, 0, 0.0825, 0);
    const shoulder = makeMesh(new THREE.CylinderGeometry(0.018, 0.041, 0.042, 22), matBottleGlass, 0, 0.186, 0);
    const neck = makeMesh(new THREE.CylinderGeometry(0.017, 0.018, 0.036, 18), matBottleGlass, 0, 0.225, 0);

    // Dynamic internal beverage mesh (bottom-pivoted)
    const liqGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.038, 0.155, 18));
    liqGeo.translate(0, 0.0775, 0);
    const liquid = new THREE.Mesh(liqGeo, matDrink);
    liquid.position.set(0, 0.008, 0);
    liquid.visible = false;

    // Orange screw cap
    const cap = makeMesh(new THREE.CylinderGeometry(0.021, 0.021, 0.022, 18), matCap, 0, 0.244, 0);
    cap.visible = false;

    grp.add(body, shoulder, neck, liquid, cap);
    grp.visible = false;
    root.add(grp);
    return { grp, liquid, cap };
  }

  const bottlePool = [];
  for (let i = 0; i < 8; i++) bottlePool.push(createBottleInstance());

  const infeedPreviewBottles = [createBottleInstance(), createBottleInstance()];
  const finishedPreviewBottles = [createBottleInstance(), createBottleInstance(), createBottleInstance()];

  // =========================================================================
  // 7. REAL-TIME 60 FPS UPDATE LOOP
  // =========================================================================
  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) ? state.world.custom : {};

    const convRunning = Boolean(c.conveyor_running);
    const beltOffset = Number(c.conveyor_belt_offset ?? 0);
    const fillValveOpen = Boolean(c.fill_valve_open);
    const fillStreamActive = Boolean(c.fill_stream_active);
    const fillFlowLpm = Number(c.fill_flow_lpm ?? 0);
    const tankLevelPct = Math.max(0, Math.min(100, Number(c.tank_level_pct ?? 85)));
    const capHeadPos = Math.max(0, Math.min(1, Number(c.cap_head_pos ?? 0)));
    const capSpinning = Boolean(c.cap_spinning);
    const capSpinAngleDeg = Number(c.cap_spin_angle_deg ?? 0);

    const sFill = Boolean(c.sensor_fill_triggered);
    const sCap = Boolean(c.sensor_cap_triggered);
    const sExit = Boolean(c.sensor_exit_triggered);
    const capUpLs = Boolean(c.cap_up_ls ?? true);
    const capDownLs = Boolean(c.cap_down_ls ?? false);

    const completedCount = Math.max(0, Math.floor(Number(c.completed_count ?? 0)));
    const infeedCount = Math.max(0, Math.floor(Number(c.infeed_bottle_count ?? 0)));
    const outputCount = Math.max(0, Math.floor(Number(c.output_bottle_count ?? completedCount)));

    const faultLow = Boolean(c.fault_tank_low);
    const faultCap = Boolean(c.fault_cap_overflow) || Boolean(c.fault_cap_cylinder_stuck);
    const anyFault = faultLow || faultCap || Boolean(c.fault_bottle_jam) || Boolean(c.panel_red_alarm);

    // 1. Conveyor belt slats & infeed rotary disc
    const span = convEnd - convStart - 0.08;
    for (let i = 0; i < slatCount; i++) {
      const u = ((i / slatCount) + (beltOffset * 0.45)) % 1.0;
      const norm = u < 0 ? u + 1 : u;
      beltSlats[i].position.x = (convStart + 0.04) + norm * span;
    }
    if (convRunning) {
      infeedDisc.rotation.y += (dt || 0.016) * 2.2;
    }
    setLed(motorLedMat, convRunning);

    // 2. Photoelectric sensor beams & status LEDs
    setLed(sensorFill.ledMat, sFill);
    sensorFill.beamMat.color.setHex(sFill ? 0x22c55e : 0xef4444);
    sensorFill.beamMat.emissive.setHex(sFill ? 0x22c55e : 0xef4444);

    setLed(sensorCap.ledMat, sCap);
    sensorCap.beamMat.color.setHex(sCap ? 0x22c55e : 0xef4444);
    sensorCap.beamMat.emissive.setHex(sCap ? 0x22c55e : 0xef4444);

    setLed(sensorExit.ledMat, sExit);
    sensorExit.beamMat.color.setHex(sExit ? 0x22c55e : 0xef4444);
    sensorExit.beamMat.emissive.setHex(sExit ? 0x22c55e : 0xef4444);

    // 3. Elevated tank sight-glass level, low-level alarm pulse & analog LCD
    const lvlScale = Math.max(0.02, tankLevelPct / 100);
    sightLiquid.scale.y = lvlScale;
    const pulse = 1.6 + Math.sin((elapsed || 0) * 10) * 0.9;
    if (faultLow || tankLevelPct < 15) {
      tankAlarmLedMat.userData.hexOn = 0xef4444;
      setLed(tankAlarmLedMat, true, pulse);
    } else {
      tankAlarmLedMat.userData.hexOn = 0x22c55e;
      setLed(tankAlarmLedMat, true, 1.1);
    }
    redrawTankGauge(tankLevelPct, fillFlowLpm, faultLow);

    // 4. Filling head valve LED & liquid stream animation
    setLed(fillValveLedMat, fillValveOpen);
    liquidStream.visible = fillStreamActive || fillValveOpen;
    if (liquidStream.visible) {
      const wobble = 1.0 + Math.sin((elapsed || 0) * 32) * 0.14;
      liquidStream.scale.set(wobble, 1.0, wobble);
    }

    // 5. Rotary capping vertical stroke (1.34 down to 1.135 -> chuck neatly meets bottle cap at y=1.044)
    capCarriage.position.y = 1.34 - capHeadPos * 0.205;
    capSpindle.rotation.y = (capSpinAngleDeg * Math.PI) / 180 + (capSpinning ? (elapsed || 0) * 14 : 0);
    setLed(capUpLedMat, capUpLs);
    setLed(capDownLedMat, capDownLs);
    setLed(capFaultLedMat, faultCap || anyFault, pulse);

    // 6. Active bottles on conveyor
    const bottlesArr = Array.isArray(c.bottles) && c.bottles.length > 0
      ? c.bottles
      : (c.active_bottle_x !== undefined
        ? [{ x: Number(c.active_bottle_x), fill_level: Number(c.active_bottle_fill ?? 0), capped: Boolean(c.active_bottle_capped) }]
        : []);

    for (let i = 0; i < bottlePool.length; i++) {
      const slot = bottlePool[i];
      if (i < bottlesArr.length) {
        const b = bottlesArr[i];
        const bx = Math.max(-1.22, Math.min(1.42, Number(b.x ?? -1.15) + X_OFFSET));
        const bFill = Math.max(0, Math.min(1, Number(b.fill_level ?? 0)));
        const bCap = Boolean(b.capped);
        slot.grp.visible = true;
        slot.grp.position.set(bx, BELT_Y, Z_LINE);
        slot.liquid.visible = bFill > 0.01;
        slot.liquid.scale.y = Math.max(0.02, bFill);
        slot.cap.visible = bCap;
      } else {
        slot.grp.visible = false;
      }
    }

    // 7. Queued empty bottles on infeed disc & finished bottles on exit tray
    for (let i = 0; i < infeedPreviewBottles.length; i++) {
      const pb = infeedPreviewBottles[i];
      pb.grp.visible = infeedCount > i;
      pb.grp.position.set(infeedTableX - 0.04 + i * 0.05, BELT_Y, Z_LINE + (i === 0 ? -0.055 : 0.055));
      pb.liquid.visible = false;
      pb.cap.visible = false;
    }

    for (let i = 0; i < finishedPreviewBottles.length; i++) {
      const fb = finishedPreviewBottles[i];
      fb.grp.visible = outputCount > i;
      fb.grp.position.set(trayX + 0.03 - (i % 2) * 0.075, BELT_Y - 0.022, Z_LINE - 0.075 + i * 0.075);
      fb.liquid.visible = true;
      fb.liquid.scale.y = 1.0;
      fb.cap.visible = true;
    }

    redrawCounter(completedCount);
  }

  function dispose() {
    for (const g of createdGeometries) g.dispose();
    for (const m of createdMaterials) m.dispose();
    for (const t of createdTextures) t.dispose();
  }

  return { root, update, dispose };
}