// Custom 3D Industrial Cell Plugin: CELL-03 · 3-Axis Gantry Pick & Place Cell
// Authored strictly per skills/threejs-industrial-cell/SKILL.md
// Host provides Studio lighting, epoxy floor, Rittal S7-1200 Control Cabinet, and Stack Light.

function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const disposables = [];

  function trackGeo(g) {
    disposables.push(g);
    return g;
  }
  function trackMat(m) {
    disposables.push(m);
    return m;
  }
  function makeShadowMesh(geo, mat) {
    const mesh = new THREE.Mesh(trackGeo(geo), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  function makeNameplateTexture(title, subtitle, accentHex) {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#1e293b';
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = accentHex;
    g.fillRect(0, 0, 18, 128);
    g.strokeStyle = '#64748b';
    g.lineWidth = 4;
    g.strokeRect(4, 4, 504, 120);
    g.fillStyle = '#f8fafc';
    g.font = 'bold 42px "Segoe UI", system-ui, sans-serif';
    g.fillText(title, 36, 62);
    g.fillStyle = '#94a3b8';
    g.font = '600 24px ui-monospace, monospace';
    g.fillText(subtitle, 36, 102);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    disposables.push(tex);
    return tex;
  }

  // Dedicated dynamic materials
  const servoMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#2563eb', metalness: 0.48, roughness: 0.32 })
  );
  const carriageMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.58, roughness: 0.36 })
  );
  const hoseMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#0284c7', metalness: 0.15, roughness: 0.45 })
  );
  const dragChainMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#1e242d', metalness: 0.25, roughness: 0.65 })
  );
  const palletSurfaceMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.45, roughness: 0.52 })
  );
  const pocketMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.35, roughness: 0.6 })
  );
  const partBodyMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#1d4ed8', metalness: 0.62, roughness: 0.24 })
  );
  const partTopMat = trackMat(
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.88, roughness: 0.18 })
  );

  function makeLedMat(offHex, onHex) {
    return trackMat(
      new THREE.MeshStandardMaterial({
        color: offHex,
        emissive: onHex,
        emissiveIntensity: 0.05,
        roughness: 0.25,
      })
    );
  }

  const ledInfeedMat = makeLedMat('#1e293b', '#38bdf8');
  const ledPickLsMat = makeLedMat('#1e293b', '#22c55e');
  const ledPlaceLsMat = makeLedMat('#1e293b', '#22c55e');
  const ledZUpMat = makeLedMat('#1e293b', '#22c55e');
  const ledZDownMat = makeLedMat('#1e293b', '#f59e0b');
  const ledGripHeldMat = makeLedMat('#1e293b', '#10b981');
  const ledPalletFullMat = makeLedMat('#1e293b', '#f59e0b');

  // Helper: CNC machined workpiece block (0.14 x 0.10 x 0.105 m)
  function createWorkpieceMesh() {
    const g = new THREE.Group();
    const body = makeShadowMesh(new THREE.BoxGeometry(0.14, 0.088, 0.105), partBodyMat);
    body.position.y = -0.006;
    g.add(body);
    const cap = makeShadowMesh(new THREE.BoxGeometry(0.128, 0.014, 0.094), partTopMat);
    cap.position.y = 0.043;
    g.add(cap);
    const bore = makeShadowMesh(new THREE.CylinderGeometry(0.022, 0.022, 0.018, 18), M.darkSteel);
    bore.position.y = 0.044;
    g.add(bore);
    const collar = makeShadowMesh(new THREE.TorusGeometry(0.024, 0.004, 10, 20), M.chrome);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.051;
    g.add(collar);
    return g;
  }

  // Cell anchor geometry (strictly clear of Cabinet [-1.75..-0.78, -1.35..-0.70] & Tower [-2.50..-2.05, -0.95..-0.50])
  const CELL_Z = 0.15;
  const PICK_TX = -0.75;   // x_pos_mm = 0
  const PLACE_TX = 0.85;   // x_pos_mm = 1600
  const TABLE_H = 0.82;
  const BEAM_Y = 2.02;

  // =========================================================================
  // 1. TWIN H-FRAME ANODIZED ALUMINUM GANTRY BRIDGE (Pickable: gantry_bridge)
  // =========================================================================
  const bridgeGroup = new THREE.Group();
  const towerXs = [-1.26, 1.44];
  const postZs = [CELL_Z - 0.30, CELL_Z + 0.30];

  for (const tx of towerXs) {
    // Grounded heavy base plate (flush on ty = 0.0)
    const basePlate = makeShadowMesh(new THREE.BoxGeometry(0.24, 0.02, 0.78), M.darkSteel);
    basePlate.position.set(tx, 0.01, CELL_Z);
    bridgeGroup.add(basePlate);

    for (const pz of postZs) {
      // Leveling feet under plate corners
      const foot = makeShadowMesh(new THREE.CylinderGeometry(0.032, 0.038, 0.016, 14), M.darkSteel);
      foot.position.set(tx, 0.008, pz);
      bridgeGroup.add(foot);

      // Vertical extruded aluminum column (ty = 0.02 .. 2.08)
      const colH = 2.06;
      const col = makeShadowMesh(new THREE.BoxGeometry(0.085, colH, 0.085), M.anodizedAlu);
      col.position.set(tx, 0.02 + colH / 2, pz);
      bridgeGroup.add(col);

      // T-slot dark groove accent
      const groove = makeShadowMesh(new THREE.BoxGeometry(0.088, colH - 0.06, 0.016), M.darkSteel);
      groove.position.set(tx, 0.02 + colH / 2, pz);
      bridgeGroup.add(groove);
    }

    // Horizontal cross-ties connecting front & rear columns
    for (const ty of [0.36, 1.18, 1.96]) {
      const tie = makeShadowMesh(new THREE.BoxGeometry(0.075, 0.075, 0.62), M.anodizedAlu);
      tie.position.set(tx, ty, CELL_Z);
      bridgeGroup.add(tie);
    }

    // Corner diagonal stiffening gussets near top
    const gusset = makeShadowMesh(new THREE.BoxGeometry(0.18, 0.14, 0.06), M.darkSteel);
    gusset.position.set(tx + (tx < 0 ? 0.11 : -0.11), 1.88, CELL_Z - 0.24);
    bridgeGroup.add(gusset);
    const gussetF = gusset.clone();
    gussetF.position.z = CELL_Z + 0.24;
    bridgeGroup.add(gussetF);
  }

  // Overhead X-Axis Dual Extrusion Beams
  const spanLen = 2.86;
  const spanCenterX = (towerXs[0] + towerXs[1]) / 2;
  for (const bz of [CELL_Z - 0.18, CELL_Z + 0.18]) {
    const beam = makeShadowMesh(new THREE.BoxGeometry(spanLen, 0.11, 0.075), M.anodizedAlu);
    beam.position.set(spanCenterX, BEAM_Y, bz);
    bridgeGroup.add(beam);

    // Mirror chrome precision linear guide rail mounted on beam face
    const rail = makeShadowMesh(new THREE.CylinderGeometry(0.014, 0.014, spanLen - 0.16, 16), M.chrome);
    rail.rotation.z = Math.PI / 2;
    rail.position.set(spanCenterX, BEAM_Y - 0.065, bz);
    bridgeGroup.add(rail);
  }

  // Top X-Axis Ballscrew & Drag-Chain Cable Carrier Tray
  const screw = makeShadowMesh(new THREE.CylinderGeometry(0.012, 0.012, spanLen - 0.2, 14), M.stainless);
  screw.rotation.z = Math.PI / 2;
  screw.position.set(spanCenterX, BEAM_Y + 0.02, CELL_Z);
  bridgeGroup.add(screw);

  const chainTray = makeShadowMesh(new THREE.BoxGeometry(spanLen - 0.3, 0.036, 0.06), dragChainMat);
  chainTray.position.set(spanCenterX, BEAM_Y + 0.085, CELL_Z - 0.17);
  bridgeGroup.add(chainTray);

  // X-Axis AC Servo Drive Motor + Gearbox mounted on left gantry tower
  const servoHousing = makeShadowMesh(new THREE.CylinderGeometry(0.065, 0.065, 0.22, 18), servoMat);
  servoHousing.rotation.z = Math.PI / 2;
  servoHousing.position.set(towerXs[0] - 0.16, BEAM_Y + 0.02, CELL_Z);
  bridgeGroup.add(servoHousing);
  const gearbox = makeShadowMesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), M.darkSteel);
  gearbox.position.set(towerXs[0] - 0.02, BEAM_Y + 0.02, CELL_Z);
  bridgeGroup.add(gearbox);

  // Overhead Gantry Nameplate Sign
  const signTex = makeNameplateTexture('CELL-03 GANTRY', '3-AXIS PICK & PLACE', '#2563eb');
  const signMat = trackMat(new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4, metalness: 0.2 }));
  const signBoard = makeShadowMesh(new THREE.BoxGeometry(0.76, 0.16, 0.018), signMat);
  signBoard.position.set(spanCenterX, BEAM_Y + 0.14, CELL_Z + 0.22);
  bridgeGroup.add(signBoard);

  // X-Axis Limit Switch LED indicators mounted under front beam at Pick & Place positions
  const makeLimitPod = (txPos, ledMat) => {
    const pod = new THREE.Group();
    pod.position.set(txPos, BEAM_Y - 0.08, CELL_Z + 0.22);
    pod.add(makeShadowMesh(new THREE.BoxGeometry(0.055, 0.045, 0.04), M.darkSteel));
    const bulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.015, 12, 12)), ledMat);
    bulb.position.set(0, 0, 0.022);
    pod.add(bulb);
    return pod;
  };
  bridgeGroup.add(makeLimitPod(PICK_TX, ledPickLsMat));
  bridgeGroup.add(makeLimitPod(PLACE_TX, ledPlaceLsMat));

  // Rear Yellow Safety Light-Curtain Guard Posts (strictly grounded at tz = -0.34)
  for (const gx of [-1.18, 0.09, 1.36]) {
    const gBase = makeShadowMesh(new THREE.BoxGeometry(0.10, 0.018, 0.10), M.darkSteel);
    gBase.position.set(gx, 0.009, CELL_Z - 0.48);
    bridgeGroup.add(gBase);
    const gPost = makeShadowMesh(new THREE.BoxGeometry(0.045, 1.45, 0.045), M.safetyYellow);
    gPost.position.set(gx, 0.018 + 0.725, CELL_Z - 0.48);
    bridgeGroup.add(gPost);
  }
  const gRail = makeShadowMesh(new THREE.BoxGeometry(2.58, 0.032, 0.025), M.safetyYellow);
  gRail.position.set(0.09, 1.05, CELL_Z - 0.48);
  bridgeGroup.add(gRail);

  ctx.registerPickable(bridgeGroup, 'gantry_bridge');
  root.add(bridgeGroup);

  // =========================================================================
  // 2. STATION A — INFEED PRECISION FIXTURE TABLE (Pickable: infeed_station)
  // =========================================================================
  const infeedGroup = new THREE.Group();
  infeedGroup.position.set(PICK_TX, 0, CELL_Z);

  function buildWorkTable(parent, w, d, topY, labelTitle, labelSub, accentHex) {
    // Tabletop aluminum tooling plate
    const topPlate = makeShadowMesh(new THREE.BoxGeometry(w, 0.04, d), M.stainless);
    topPlate.position.y = topY - 0.02;
    parent.add(topPlate);

    const frameApron = makeShadowMesh(new THREE.BoxGeometry(w - 0.03, 0.06, d - 0.03), M.anodizedAlu);
    frameApron.position.y = topY - 0.07;
    parent.add(frameApron);

    // 4 Grounded Aluminum Legs + Leveling Feet (flush on ty = 0.0)
    const legH = topY - 0.08;
    const lx = w / 2 - 0.045;
    const lz = d / 2 - 0.045;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const leg = makeShadowMesh(new THREE.BoxGeometry(0.048, legH, 0.048), M.anodizedAlu);
        leg.position.set(sx * lx, 0.02 + legH / 2, sz * lz);
        parent.add(leg);
        const foot = makeShadowMesh(new THREE.CylinderGeometry(0.034, 0.04, 0.02, 14), M.darkSteel);
        foot.position.set(sx * lx, 0.01, sz * lz);
        parent.add(foot);
      }
    }
    // Lower bracing shelf
    const shelf = makeShadowMesh(new THREE.BoxGeometry(w - 0.08, 0.022, d - 0.08), M.darkSteel);
    shelf.position.y = 0.24;
    parent.add(shelf);

    // Front Engraved Nameplate
    const npTex = makeNameplateTexture(labelTitle, labelSub, accentHex);
    const npMat = trackMat(new THREE.MeshStandardMaterial({ map: npTex, roughness: 0.45 }));
    const np = makeShadowMesh(new THREE.BoxGeometry(w * 0.72, 0.095, 0.012), npMat);
    np.position.set(0, topY - 0.14, d / 2 + 0.008);
    parent.add(np);
  }

  buildWorkTable(infeedGroup, 0.50, 0.46, TABLE_H, 'ST-A INFEED', 'PART PRESENCE PE', '#0284c7');

  // Precision V-block fixture nest on top of Station A
  const nestBase = makeShadowMesh(new THREE.BoxGeometry(0.22, 0.014, 0.19), M.darkSteel);
  nestBase.position.y = TABLE_H + 0.007;
  infeedGroup.add(nestBase);
  for (const sx of [-0.095, 0.095]) {
    const stopPin = makeShadowMesh(new THREE.BoxGeometry(0.016, 0.036, 0.15), M.safetyOrange);
    stopPin.position.set(sx, TABLE_H + 0.022, 0);
    infeedGroup.add(stopPin);
  }

  // Fiber-optic Part Presence Sensor Bracket + Glowing LED
  const sensPost = makeShadowMesh(new THREE.BoxGeometry(0.026, 0.14, 0.026), M.darkSteel);
  sensPost.position.set(-0.18, TABLE_H + 0.07, -0.11);
  infeedGroup.add(sensPost);
  const sensHead = makeShadowMesh(new THREE.BoxGeometry(0.055, 0.032, 0.034), M.industrialBlue);
  sensHead.position.set(-0.155, TABLE_H + 0.125, -0.11);
  infeedGroup.add(sensHead);
  const sensLed = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.014, 12, 12)), ledInfeedMat);
  sensLed.position.set(-0.155, TABLE_H + 0.148, -0.11);
  infeedGroup.add(sensLed);

  const beamMat = trackMat(
    new THREE.MeshBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.5 })
  );
  const sensBeam = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.004, 0.004, 0.22, 8)), beamMat);
  sensBeam.rotation.z = Math.PI / 2;
  sensBeam.position.set(-0.04, TABLE_H + 0.095, -0.05);
  infeedGroup.add(sensBeam);

  // Workpiece resting on Station A (toggled by state.world.custom.part_at_infeed)
  const infeedPart = createWorkpieceMesh();
  infeedPart.position.set(0, TABLE_H + 0.05, 0);
  infeedGroup.add(infeedPart);

  ctx.registerPickable(infeedGroup, 'infeed_station');
  root.add(infeedGroup);

  // =========================================================================
  // 3. STATION B — 2x2 PALLETIZING TABLE (Pickable: pallet_station)
  // =========================================================================
  const palletGroup = new THREE.Group();
  palletGroup.position.set(PLACE_TX, 0, CELL_Z);

  buildWorkTable(palletGroup, 0.62, 0.48, TABLE_H, 'ST-B PALLET', '2x2 OUTPUT TRAY', '#0f766e');

  // Machined 2x2 Pallet Tray Plate
  const trayPlate = makeShadowMesh(new THREE.BoxGeometry(0.50, 0.018, 0.34), palletSurfaceMat);
  trayPlate.position.y = TABLE_H + 0.009;
  palletGroup.add(trayPlate);

  // 4 Recessed Pocket Guides + Pre-built Workpiece Slots
  // Matching physics.py: Slot offsets relative to PLACE_TX (+0.85) & CELL_Z (+0.15)
  const slotOffsets = [
    [-0.11, -0.07],
    [+0.11, -0.07],
    [-0.11, +0.07],
    [+0.11, +0.07],
  ];
  const palletPartMeshes = [];
  for (let i = 0; i < 4; i++) {
    const [ox, oz] = slotOffsets[i];
    const pocket = makeShadowMesh(new THREE.BoxGeometry(0.156, 0.006, 0.12), pocketMat);
    pocket.position.set(ox, TABLE_H + 0.02, oz);
    palletGroup.add(pocket);

    const part = createWorkpieceMesh();
    part.position.set(ox, TABLE_H + 0.05, oz);
    part.visible = false;
    palletGroup.add(part);
    palletPartMeshes.push(part);
  }

  // Pallet Full Indicator Beacon on right corner of table
  const pfPost = makeShadowMesh(new THREE.CylinderGeometry(0.012, 0.012, 0.16, 12), M.stainless);
  pfPost.position.set(0.27, TABLE_H + 0.08, -0.18);
  palletGroup.add(pfPost);
  const pfLamp = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.048, 16)), ledPalletFullMat);
  pfLamp.position.set(0.27, TABLE_H + 0.175, -0.18);
  palletGroup.add(pfLamp);

  ctx.registerPickable(palletGroup, 'pallet_station');
  root.add(palletGroup);

  // =========================================================================
  // 4. MOVING X-CARRIAGE, Y-SLIDE & TELESCOPING Z-MAST + GRIPPER
  //    (Pickable: gantry_z_gripper)
  // =========================================================================
  const xCarriage = new THREE.Group();
  xCarriage.position.set(PICK_TX, BEAM_Y, CELL_Z);
  root.add(xCarriage);

  // X-Carriage Saddle Plate + Linear Bearings
  const saddle = makeShadowMesh(new THREE.BoxGeometry(0.24, 0.14, 0.44), carriageMat);
  xCarriage.add(saddle);
  const yRailL = makeShadowMesh(new THREE.CylinderGeometry(0.01, 0.01, 0.36, 12), M.chrome);
  yRailL.rotation.x = Math.PI / 2;
  yRailL.position.set(-0.08, -0.075, 0);
  xCarriage.add(yRailL);
  const yRailR = yRailL.clone();
  yRailR.position.x = 0.08;
  xCarriage.add(yRailR);

  // Y-Cross-Slide Group (moves along local Z by +/-0.07 m for 2x2 pallet rows)
  const ySlide = new THREE.Group();
  xCarriage.add(ySlide);

  const zHousing = makeShadowMesh(new THREE.BoxGeometry(0.15, 0.24, 0.16), M.anodizedAlu);
  zHousing.position.y = -0.12;
  ySlide.add(zHousing);

  // Z-Axis Top Servo Motor
  const zServo = makeShadowMesh(new THREE.CylinderGeometry(0.046, 0.046, 0.16, 16), servoMat);
  zServo.position.y = 0.12;
  ySlide.add(zServo);

  // Z-Up & Z-Down Limit Switch LEDs on Z-Housing front face
  const zUpBulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.013, 12, 12)), ledZUpMat);
  zUpBulb.position.set(-0.036, -0.05, 0.085);
  ySlide.add(zUpBulb);
  const zDownBulb = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.013, 12, 12)), ledZDownMat);
  zDownBulb.position.set(0.036, -0.19, 0.085);
  ySlide.add(zDownBulb);

  // Telescoping Vertical Z-Mast + Parallel Pneumatic Gripper
  // At z_pos_mm = 0: gripperAssembly world Y = 1.54 -> local Y under BEAM_Y(2.02) = -0.48
  // At z_pos_mm = 550: local Y = -0.48 - 0.55 = -1.03 -> world Y = 0.99
  const zMastGroup = new THREE.Group();
  zMastGroup.position.y = -0.48;
  ySlide.add(zMastGroup);

  // Twin Chrome Z-Guide Rods extending upward into Z-housing
  for (const rx of [-0.038, 0.038]) {
    const zRod = makeShadowMesh(new THREE.CylinderGeometry(0.014, 0.014, 0.86, 14), M.chrome);
    zRod.position.set(rx, 0.43, 0);
    zMastGroup.add(zRod);
  }
  // Central anodized Z-column spine
  const zSpine = makeShadowMesh(new THREE.BoxGeometry(0.044, 0.82, 0.052), M.anodizedAlu);
  zSpine.position.y = 0.41;
  zMastGroup.add(zSpine);

  // Curved blue pneumatic air hose feeding gripper manifold
  const hoseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.055, 0.58, -0.02),
    new THREE.Vector3(0.11, 0.36, -0.05),
    new THREE.Vector3(0.085, 0.16, -0.04),
    new THREE.Vector3(0.055, 0.03, 0),
  ]);
  const airHose = makeShadowMesh(new THREE.TubeGeometry(hoseCurve, 18, 0.007, 8, false), hoseMat);
  zMastGroup.add(airHose);

  // 2-Finger Parallel Pneumatic Gripper Body (Safety Orange industrial actuator)
  const gripBody = makeShadowMesh(new THREE.BoxGeometry(0.18, 0.068, 0.085), M.safetyOrange);
  zMastGroup.add(gripBody);

  // Part-Held Vacuum/Clamp Status LED on front of gripper body
  const heldLed = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.015, 12, 12)), ledGripHeldMat);
  heldLed.position.set(0, 0, 0.048);
  zMastGroup.add(heldLed);

  // Left & Right Sliding Parallel Fingers (open +/-0.095 -> closed +/-0.075)
  const jawLeft = new THREE.Group();
  const jawRight = new THREE.Group();
  const buildFinger = (side) => {
    const fg = new THREE.Group();
    const carrier = makeShadowMesh(new THREE.BoxGeometry(0.026, 0.024, 0.052), M.darkSteel);
    carrier.position.y = -0.042;
    fg.add(carrier);
    const blade = makeShadowMesh(new THREE.BoxGeometry(0.014, 0.088, 0.044), M.stainless);
    blade.position.set(side * -0.004, -0.092, 0);
    fg.add(blade);
    const pad = makeShadowMesh(new THREE.BoxGeometry(0.008, 0.052, 0.048), M.darkSteel);
    pad.position.set(side * -0.011, -0.104, 0);
    fg.add(pad);
    return fg;
  };
  jawLeft.add(buildFinger(-1));
  jawRight.add(buildFinger(+1));
  jawLeft.position.x = -0.095;
  jawRight.position.x = 0.095;
  zMastGroup.add(jawLeft);
  zMastGroup.add(jawRight);

  // Held Workpiece attached inside gripper (local Y = -0.12 => world Y = 0.87 at Z=DOWN!)
  const heldPart = createWorkpieceMesh();
  heldPart.position.set(0, -0.12, 0);
  heldPart.visible = false;
  zMastGroup.add(heldPart);

  // Pulsing Red Jam Halo (visible when Z-axis jams)
  const jamMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: '#ef4444',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    })
  );
  const jamHalo = new THREE.Mesh(trackGeo(new THREE.RingGeometry(0.13, 0.165, 28)), jamMat);
  jamHalo.rotation.x = -Math.PI / 2;
  jamHalo.position.y = 0.02;
  jamHalo.visible = false;
  zMastGroup.add(jamHalo);

  ctx.registerPickable(zMastGroup, 'gantry_z_gripper');

  // =========================================================================
  // 5. LIVE STATE SYNCHRONIZATION (60 FPS)
  // =========================================================================
  function update(state, _dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const xMm = Number(c.x_pos_mm ?? 0);
    const yMm = Number(c.y_pos_mm ?? 110);
    const zMm = Number(c.z_pos_mm ?? 0);
    const gripStroke = Math.max(0, Math.min(1, Number(c.grip_stroke ?? 0)));

    // 1:1 Metric Axis Transforms
    xCarriage.position.x = PICK_TX + xMm / 1000.0;
    ySlide.position.z = (yMm - 110.0) / 1000.0;
    zMastGroup.position.y = -0.48 - zMm / 1000.0;

    // Parallel gripper jaw stroke (0.098 open -> 0.074 clamped around 0.140m part)
    const jawX = 0.098 - gripStroke * 0.024;
    jawLeft.position.x = -jawX;
    jawRight.position.x = jawX;

    // Workpiece visibility across Infeed, Gripper, and 2x2 Pallet
    infeedPart.visible = Boolean(c.part_at_infeed);
    heldPart.visible = Boolean(c.part_held);
    const slots = Array.isArray(c.pallet_slots) ? c.pallet_slots : [];
    for (let i = 0; i < 4; i++) {
      palletPartMeshes[i].visible = Boolean(slots[i]);
    }

    // Live PLC Sensor & Actuator LEDs
    ledInfeedMat.emissiveIntensity = c.part_at_infeed ? 2.6 : 0.08;
    beamMat.color.set(c.part_at_infeed ? '#ef4444' : '#38bdf8');
    beamMat.opacity = c.part_at_infeed ? 0.85 : 0.36;

    ledPickLsMat.emissiveIntensity = c.x_at_pick ? 2.6 : 0.06;
    ledPlaceLsMat.emissiveIntensity = c.x_at_place ? 2.6 : 0.06;
    ledZUpMat.emissiveIntensity = c.z_up ? 2.6 : 0.06;
    ledZDownMat.emissiveIntensity = c.z_down ? 2.6 : 0.06;
    ledGripHeldMat.emissiveIntensity = c.part_held ? 2.8 : c.grip_closed ? 1.1 : 0.06;
    ledPalletFullMat.emissiveIntensity = c.pallet_full ? 2.6 : 0.06;

    // Fault visual cues (Servo Overload & Z-Axis Jam)
    if (c.servo_overload) {
      servoMat.color.set('#dc2626');
      servoMat.emissive.set('#ef4444');
      servoMat.emissiveIntensity = 0.75 + 0.35 * Math.sin(elapsed * 8);
    } else {
      servoMat.color.set('#2563eb');
      servoMat.emissive.set('#000000');
      servoMat.emissiveIntensity = 0;
    }

    jamHalo.visible = Boolean(c.z_jammed);
    if (c.z_jammed) {
      jamMat.opacity = 0.5 + 0.45 * Math.sin(elapsed * 9);
      const s = 1 + 0.1 * Math.sin(elapsed * 7);
      jamHalo.scale.set(s, s, 1);
    }
  }

  function dispose() {
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
  }

  return { root, update, dispose };
}
