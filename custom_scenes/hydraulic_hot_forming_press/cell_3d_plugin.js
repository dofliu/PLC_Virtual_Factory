function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const disposables = [];

  const track = (obj) => {
    if (obj) disposables.push(obj);
    return obj;
  };

  function makeMesh(geom, mat, x, y, z, parent) {
    track(geom);
    const m = new THREE.Mesh(geom, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    (parent || root).add(m);
    return m;
  }

  function makeEmissiveMat(hex, intensity = 1.6) {
    return track(new THREE.MeshStandardMaterial({
      color: hex,
      emissive: hex,
      emissiveIntensity: intensity,
      roughness: 0.25,
      metalness: 0.2
    }));
  }

  function makePlateTex(title, sub, accent = '#38bdf8') {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 160;
    const g = c.getContext('2d');
    g.fillStyle = '#0f172a';
    g.fillRect(0, 0, 512, 160);
    g.strokeStyle = accent;
    g.lineWidth = 8;
    g.strokeRect(6, 6, 500, 148);
    g.fillStyle = accent;
    g.font = 'bold 34px sans-serif';
    g.fillText(title, 24, 62);
    g.fillStyle = '#e2e8f0';
    g.font = '24px monospace';
    g.fillText(sub, 24, 115);
    const tex = track(new THREE.CanvasTexture(c));
    tex.needsUpdate = true;
    return track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0.3 }));
  }

  function addLevelingFoot(x, z, parent) {
    makeMesh(new THREE.CylinderGeometry(0.055, 0.065, 0.025, 16), M.darkSteel, x, 0.0125, z, parent);
    makeMesh(new THREE.CylinderGeometry(0.022, 0.022, 0.055, 12), M.chrome, x, 0.045, z, parent);
  }

  function addTube(pts, radius, mat, parent) {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const geom = new THREE.TubeGeometry(curve, 24, radius, 10, false);
    const mesh = makeMesh(geom, mat, 0, 0, 0, parent);
    return mesh;
  }

  // Custom dynamic materials
  const matHoseBlue = track(new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.15 }));
  const matHydBlack = track(new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.3 }));
  const matHeaterGlow = makeEmissiveMat(0xff4500, 0.15);
  const matBeamSafe = track(new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x22c55e,
    emissiveIntensity: 1.8,
    transparent: true,
    opacity: 0.55
  }));
  const matLedPump = makeEmissiveMat(0x22c55e, 0.15);
  const matLedFault = makeEmissiveMat(0xef4444, 0.1);
  const matLedHold = makeEmissiveMat(0x38bdf8, 0.1);
  const matRawPart = track(new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.82, roughness: 0.28 }));
  const matActivePart = track(new THREE.MeshStandardMaterial({
    color: 0xb8c4d0,
    emissive: 0xff3b00,
    emissiveIntensity: 0.0,
    metalness: 0.8,
    roughness: 0.25
  }));
  const matDonePart = track(new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.75, roughness: 0.3 }));

  // Cell layout anchor: safely centered in tx ∈ [-1.15, +1.35], tz ∈ [-0.28, +0.56]
  const CX = 0.0;
  const CZ = 0.0;
  const TABLE_Y = 0.76;

  // 1. Heavy Press Base Frame & Hydraulic Power Unit (grounded at ty = 0.0)
  const baseFrame = new THREE.Group();
  root.add(baseFrame);
  for (const fx of [-0.52, 0.52]) {
    for (const fz of [-0.24, 0.24]) {
      addLevelingFoot(CX + fx, CZ + fz, baseFrame);
      makeMesh(new THREE.BoxGeometry(0.11, TABLE_Y - 0.06, 0.11), M.darkSteel, CX + fx * 0.9, (TABLE_Y + 0.04) * 0.5, CZ + fz * 0.85, baseFrame);
    }
  }
  // Lower cross braces & main bolster plate
  makeMesh(new THREE.BoxGeometry(1.06, 0.08, 0.52), M.darkSteel, CX, 0.16, CZ, baseFrame);
  makeMesh(new THREE.BoxGeometry(1.16, 0.09, 0.58), M.darkSteel, CX, TABLE_Y - 0.045, CZ, baseFrame);
  makeMesh(new THREE.BoxGeometry(0.98, 0.03, 0.48), M.stainless, CX, TABLE_Y + 0.015, CZ, baseFrame);

  // Left Hydraulic Power Unit (HPU) skid at tx ∈ [-1.08, -0.62], tz ∈ [-0.22, 0.22]
  const hpuGroup = new THREE.Group();
  root.add(hpuGroup);
  for (const fx of [-1.02, -0.68]) {
    for (const fz of [-0.18, 0.18]) addLevelingFoot(fx, fz, hpuGroup);
  }
  makeMesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), M.industrialBlue, -0.85, 0.26, 0.0, hpuGroup);
  makeMesh(new THREE.BoxGeometry(0.44, 0.03, 0.44), M.stainless, -0.85, 0.48, 0.0, hpuGroup);
  // Pump motor + cooling fins + spinning fan shaft
  makeMesh(new THREE.CylinderGeometry(0.095, 0.095, 0.26, 20), M.industrialBlue, -0.85, 0.62, -0.04, hpuGroup);
  const pumpRotor = makeMesh(new THREE.BoxGeometry(0.14, 0.03, 0.14), M.safetyOrange, -0.85, 0.76, -0.04, hpuGroup);
  makeMesh(new THREE.CylinderGeometry(0.045, 0.045, 0.025, 18), M.chrome, -0.71, 0.58, 0.12, hpuGroup); // Pressure gauge body
  const gaugeNeedle = makeMesh(new THREE.BoxGeometry(0.008, 0.034, 0.006), M.safetyOrange, -0.71, 0.59, 0.136, hpuGroup);
  makeMesh(new THREE.SphereGeometry(0.022, 12, 12), matLedPump, -0.96, 0.52, 0.15, hpuGroup);
  makeMesh(new THREE.SphereGeometry(0.022, 12, 12), matLedFault, -0.89, 0.52, 0.15, hpuGroup);

  // Nameplate on front of press bolster
  const plateMat = makePlateTex('CELL-AI HOT FORMING PRESS', '180°C · 200 BAR · DUAL-POST', '#38bdf8');
  makeMesh(new THREE.BoxGeometry(0.46, 0.13, 0.015), plateMat, CX - 0.28, 0.56, 0.295, baseFrame);

  // 2. Twin-Post Hydraulic Press Crown & Ram (device: hydraulic_press_ram)
  const pressGroup = new THREE.Group();
  root.add(pressGroup);
  // Two heavy chrome guide columns
  for (const gx of [-0.36, 0.36]) {
    makeMesh(new THREE.CylinderGeometry(0.042, 0.042, 0.96, 24), M.chrome, CX + gx, TABLE_Y + 0.49, CZ, pressGroup);
    makeMesh(new THREE.CylinderGeometry(0.065, 0.065, 0.05, 20), M.darkSteel, CX + gx, TABLE_Y + 0.04, CZ, pressGroup);
  }
  // Top crown beam
  makeMesh(new THREE.BoxGeometry(0.96, 0.16, 0.44), M.darkSteel, CX, TABLE_Y + 1.02, CZ, pressGroup);
  makeMesh(new THREE.BoxGeometry(0.98, 0.03, 0.46), M.safetyYellow, CX, TABLE_Y + 1.11, CZ, pressGroup);
  // Main hydraulic cylinder barrel on top crown
  makeMesh(new THREE.CylinderGeometry(0.13, 0.13, 0.34, 24), M.industrialBlue, CX, TABLE_Y + 1.26, CZ, pressGroup);
  makeMesh(new THREE.CylinderGeometry(0.15, 0.15, 0.04, 24), M.darkSteel, CX, TABLE_Y + 1.11, CZ, pressGroup);
  makeMesh(new THREE.SphereGeometry(0.026, 14, 14), matLedHold, CX + 0.34, TABLE_Y + 1.02, 0.23, pressGroup);

  // Hydraulic high-pressure hoses from HPU to top cylinder
  addTube([[-0.76, 0.49, -0.05], [-0.58, 1.15, -0.16], [-0.14, TABLE_Y + 1.32, -0.08]], 0.016, matHydBlack, pressGroup);
  addTube([[-0.72, 0.49, 0.05], [-0.54, 1.05, -0.12], [-0.14, TABLE_Y + 1.18, 0.06]], 0.016, matHydBlack, pressGroup);

  // Moving Ram Assembly + Chrome Piston Rod
  const ramPiston = makeMesh(new THREE.CylinderGeometry(0.062, 0.062, 0.52, 20), M.chrome, CX, TABLE_Y + 0.84, CZ, pressGroup);
  const ramPlaten = new THREE.Group();
  ramPlaten.position.set(CX, TABLE_Y + 0.62, CZ);
  pressGroup.add(ramPlaten);
  makeMesh(new THREE.BoxGeometry(0.84, 0.10, 0.36), M.darkSteel, 0, 0.05, 0, ramPlaten);
  for (const gx of [-0.36, 0.36]) {
    makeMesh(new THREE.CylinderGeometry(0.062, 0.062, 0.16, 20), M.safetyOrange, gx, 0.06, 0, ramPlaten);
  }
  // Upper forming punch tool
  makeMesh(new THREE.BoxGeometry(0.30, 0.09, 0.26), M.stainless, 0, -0.045, 0, ramPlaten);
  makeMesh(new THREE.BoxGeometry(0.18, 0.045, 0.16), M.chrome, 0, -0.11, 0, ramPlaten);

  ctx.registerPickable(pressGroup, 'hydraulic_press_ram');

  // 3. 180°C Heated Lower Die (device: heated_lower_die)
  const lowerDieGroup = new THREE.Group();
  root.add(lowerDieGroup);
  makeMesh(new THREE.BoxGeometry(0.38, 0.035, 0.34), M.darkSteel, CX, TABLE_Y + 0.045, CZ, lowerDieGroup);
  makeMesh(new THREE.BoxGeometry(0.34, 0.085, 0.30), M.stainless, CX, TABLE_Y + 0.105, CZ, lowerDieGroup);
  // Die cavity rim walls
  makeMesh(new THREE.BoxGeometry(0.34, 0.022, 0.045), M.stainless, CX, TABLE_Y + 0.158, CZ - 0.125, lowerDieGroup);
  makeMesh(new THREE.BoxGeometry(0.34, 0.022, 0.045), M.stainless, CX, TABLE_Y + 0.158, CZ + 0.125, lowerDieGroup);
  // Embedded glowing cartridge heater rods (3 slots)
  for (const hx of [-0.10, 0.0, 0.10]) {
    makeMesh(new THREE.CylinderGeometry(0.014, 0.014, 0.32, 12), matHeaterGlow, CX + hx, TABLE_Y + 0.095, CZ, lowerDieGroup).rotation.x = Math.PI * 0.5;
  }
  // Temp nameplate & thermocouple cable
  const tempPlate = makePlateTex('HEATED DIE 180°C', 'PID HYSTERESIS · AI.1', '#fb923c');
  makeMesh(new THREE.BoxGeometry(0.24, 0.065, 0.01), tempPlate, CX, TABLE_Y + 0.085, CZ - 0.156, lowerDieGroup);
  ctx.registerPickable(lowerDieGroup, 'heated_lower_die');

  // 4. Safety Light Curtain (device: safety_light_curtain)
  const curtainGroup = new THREE.Group();
  root.add(curtainGroup);
  const LC_Z = 0.255;
  const curtainBeams = [];
  for (const lx of [-0.47, 0.47]) {
    makeMesh(new THREE.BoxGeometry(0.045, 0.68, 0.045), M.safetyYellow, CX + lx, TABLE_Y + 0.37, LC_Z, curtainGroup);
    makeMesh(new THREE.BoxGeometry(0.052, 0.04, 0.052), M.darkSteel, CX + lx, TABLE_Y + 0.04, LC_Z, curtainGroup);
    makeMesh(new THREE.BoxGeometry(0.052, 0.04, 0.052), M.darkSteel, CX + lx, TABLE_Y + 0.71, LC_Z, curtainGroup);
  }
  for (let i = 0; i < 6; i++) {
    const by = TABLE_Y + 0.14 + i * 0.095;
    const beam = makeMesh(new THREE.CylinderGeometry(0.005, 0.005, 0.90, 8), matBeamSafe, CX, by, LC_Z, curtainGroup);
    beam.rotation.z = Math.PI * 0.5;
    curtainBeams.push(beam);
  }
  // Side polycarbonate guards
  makeMesh(new THREE.BoxGeometry(0.015, 0.62, 0.42), M.glass, CX - 0.49, TABLE_Y + 0.36, CZ, pressGroup);
  ctx.registerPickable(curtainGroup, 'safety_light_curtain');

  // 5. Front Feed Cylinder & Blank Magazine (device: feed_cylinder, tz ∈ [0.27, 0.57])
  const feedGroup = new THREE.Group();
  root.add(feedGroup);
  for (const fx of [-0.18, 0.18]) addLevelingFoot(CX + fx, 0.50, feedGroup);
  makeMesh(new THREE.BoxGeometry(0.42, TABLE_Y - 0.04, 0.08), M.anodizedAlu, CX, (TABLE_Y + 0.02) * 0.5, 0.50, feedGroup);
  makeMesh(new THREE.BoxGeometry(0.36, 0.04, 0.36), M.anodizedAlu, CX, TABLE_Y + 0.01, 0.39, feedGroup);
  // Slide rails leading into lower die
  for (const rx of [-0.12, 0.12]) {
    makeMesh(new THREE.BoxGeometry(0.025, 0.025, 0.34), M.chrome, CX + rx, TABLE_Y + 0.135, 0.32, feedGroup);
  }
  // Vertical blank magazine hopper at z = 0.31
  for (const mx of [-0.115, 0.115]) {
    for (const mz of [0.25, 0.37]) {
      makeMesh(new THREE.BoxGeometry(0.018, 0.24, 0.018), M.anodizedAlu, CX + mx, TABLE_Y + 0.27, mz, feedGroup);
    }
  }
  // Magazine stacked blanks pool (up to 8 visible)
  const magBlanks = [];
  for (let i = 0; i < 8; i++) {
    const b = makeMesh(new THREE.BoxGeometry(0.19, 0.018, 0.13), matRawPart, CX, TABLE_Y + 0.165 + i * 0.022, 0.31, feedGroup);
    magBlanks.push(b);
  }
  // Pneumatic Feed Cylinder mounted at front z = 0.49 pushing -Z toward z = 0.0
  makeMesh(new THREE.BoxGeometry(0.09, 0.09, 0.22), M.anodizedAlu, CX, TABLE_Y + 0.17, 0.48, feedGroup);
  makeMesh(new THREE.BoxGeometry(0.10, 0.10, 0.025), M.safetyOrange, CX, TABLE_Y + 0.17, 0.37, feedGroup);
  addTube([[CX + 0.05, TABLE_Y + 0.21, 0.55], [CX + 0.22, TABLE_Y + 0.10, 0.48], [-0.62, 0.44, 0.18]], 0.009, matHoseBlue, feedGroup);

  const feedPusher = new THREE.Group();
  feedPusher.position.set(CX, TABLE_Y + 0.155, 0.34);
  feedGroup.add(feedPusher);
  makeMesh(new THREE.CylinderGeometry(0.016, 0.016, 0.32, 14), M.chrome, 0, 0.015, 0.14, feedPusher).rotation.x = Math.PI * 0.5;
  makeMesh(new THREE.BoxGeometry(0.16, 0.026, 0.03), M.safetyOrange, 0, 0.0, -0.02, feedPusher);

  ctx.registerPickable(feedGroup, 'feed_cylinder');

  // 6. Eject Cylinder & Right Finished-Part Chute (device: eject_cylinder_chute)
  const ejectGroup = new THREE.Group();
  root.add(ejectGroup);
  // Left-side transverse pneumatic eject cylinder pushing +X across lower die
  makeMesh(new THREE.BoxGeometry(0.24, 0.085, 0.085), M.anodizedAlu, CX - 0.46, TABLE_Y + 0.17, CZ, ejectGroup);
  makeMesh(new THREE.BoxGeometry(0.025, 0.095, 0.095), M.safetyOrange, CX - 0.34, TABLE_Y + 0.17, CZ, ejectGroup);
  addTube([[CX - 0.56, TABLE_Y + 0.21, 0.02], [-0.66, 0.56, 0.08]], 0.009, matHoseBlue, ejectGroup);

  const ejectPusher = new THREE.Group();
  ejectPusher.position.set(CX - 0.25, TABLE_Y + 0.165, CZ);
  ejectGroup.add(ejectPusher);
  makeMesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 14), M.chrome, -0.17, 0.005, 0, ejectPusher).rotation.z = Math.PI * 0.5;
  makeMesh(new THREE.BoxGeometry(0.028, 0.04, 0.16), M.safetyOrange, 0, 0, 0, ejectPusher);

  // Right-side inclined stainless exit chute & collection bin (tx ∈ [0.36, 1.28], grounded at ty = 0.0)
  for (const fx of [0.68, 1.18]) {
    for (const fz of [-0.16, 0.16]) addLevelingFoot(fx, fz, ejectGroup);
  }
  makeMesh(new THREE.BoxGeometry(0.08, 0.56, 0.34), M.anodizedAlu, 0.68, 0.31, CZ, ejectGroup);
  makeMesh(new THREE.BoxGeometry(0.46, 0.36, 0.38), M.darkSteel, 1.08, 0.21, CZ, ejectGroup); // Finished bin

  const chuteRamp = new THREE.Group();
  chuteRamp.position.set(0.68, TABLE_Y + 0.04, CZ);
  chuteRamp.rotation.z = -0.34;
  ejectGroup.add(chuteRamp);
  makeMesh(new THREE.BoxGeometry(0.68, 0.02, 0.26), M.stainless, 0, 0, 0, chuteRamp);
  makeMesh(new THREE.BoxGeometry(0.68, 0.06, 0.018), M.safetyYellow, 0, 0.03, -0.13, chuteRamp);
  makeMesh(new THREE.BoxGeometry(0.68, 0.06, 0.018), M.safetyYellow, 0, 0.03, 0.13, chuteRamp);

  // Finished stamped parts visible inside chute/bin
  const chuteParts = [];
  for (let i = 0; i < 6; i++) {
    const fp = new THREE.Group();
    const px = 0.86 + (i % 3) * 0.11;
    const pz = (i < 3 ? -0.06 : 0.06);
    fp.position.set(px, 0.41 + Math.floor(i / 2) * 0.025, pz);
    makeMesh(new THREE.BoxGeometry(0.14, 0.016, 0.11), matDonePart, 0, 0, 0, fp);
    makeMesh(new THREE.BoxGeometry(0.09, 0.024, 0.07), matDonePart, 0, 0.016, 0, fp);
    ejectGroup.add(fp);
    chuteParts.push(fp);
  }

  ctx.registerPickable(ejectGroup, 'eject_cylinder_chute');

  // 7. Dynamic Active Workpiece (morphs from flat blank to deep-drawn formed part & glows with heat)
  const activePart = new THREE.Group();
  root.add(activePart);
  const partBase = makeMesh(new THREE.BoxGeometry(0.19, 0.018, 0.14), matActivePart, 0, 0.009, 0, activePart);
  const partDome = makeMesh(new THREE.BoxGeometry(0.13, 0.036, 0.095), matActivePart, 0, 0.024, 0, activePart);
  partDome.scale.y = 0.05;

  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const feedPos = Math.max(0, Math.min(1, Number(c.feed_pos ?? 0)));
    const pressPos = Math.max(0, Math.min(1, Number(c.press_pos ?? 0)));
    const ejectPos = Math.max(0, Math.min(1, Number(c.eject_pos ?? 0)));
    const moldTemp = Number(c.mold_temp_c ?? 180);
    const hydBar = Number(c.hyd_pressure_bar ?? 0);
    const pumpOn = Boolean(c.hyd_pump_on);
    const heaterOn = Boolean(c.mold_heater_on);
    const lcOk = c.light_curtain_ok !== false;
    const jammed = Boolean(c.press_jammed);
    const magCount = Math.max(0, Math.min(8, Math.round(Number(c.magazine_count ?? 8))));
    const doneCount = Math.max(0, Math.round(Number(c.chute_count ?? c.completed_count ?? 0)));
    const hasPart = Boolean(c.has_active_part);
    const partX = Number(c.part_x ?? 0);
    const partZ = Number(c.part_z ?? 0);
    const formedRatio = Math.max(0, Math.min(1, Number(c.part_formed_ratio ?? 0)));
    const partTemp = Number(c.part_temp_c ?? 26);
    const holdProg = Math.max(0, Math.min(1, Number(c.hold_progress ?? 0)));

    // 1) Hydraulic Press Ram stroke (press_pos: 0 -> open at +0.62, 1 -> closed on lower die at +0.28)
    const ramY = TABLE_Y + 0.62 - pressPos * 0.335;
    ramPlaten.position.y = ramY;
    ramPiston.position.y = ramY + 0.29;

    // 2) Front Feed Cylinder stroke (pushes blank from z = 0.31 into z = 0.0)
    feedPusher.position.z = 0.33 - feedPos * 0.24;

    // 3) Transverse Eject Cylinder stroke (pushes formed part from x = 0.0 onto chute x = +0.38)
    ejectPusher.position.x = CX - 0.25 + ejectPos * 0.44;

    // 4) HPU Motor rotation, Pressure Gauge needle & status LEDs
    if (pumpOn) {
      pumpRotor.rotation.y = elapsed * 18.0;
      matLedPump.emissiveIntensity = 2.2;
    } else {
      matLedPump.emissiveIntensity = 0.15;
    }
    gaugeNeedle.rotation.z = 1.1 - Math.min(1.2, hydBar / 200.0) * 2.2;

    // Hold-press indicator LED pulses during 1.5s dwell
    matLedHold.emissiveIntensity = holdProg > 0.01 ? 1.4 + Math.sin(elapsed * 16) * 0.8 : (pressPos > 0.95 ? 1.8 : 0.12);

    // Fault / Jam / Overtemp alarm LED
    const isFault = !lcOk || jammed || moldTemp >= 218;
    matLedFault.emissiveIntensity = isFault ? (1.6 + Math.sin(elapsed * 14) * 0.9) : 0.08;

    // 5) Heated Lower Die thermal glow (180°C nominal, brighter when Q_MoldHeater active)
    const heatNorm = Math.max(0, Math.min(1.4, (moldTemp - 60) / 140));
    matHeaterGlow.emissiveIntensity = (heaterOn ? 1.5 : 0.45) + heatNorm * 0.9;

    // 6) Safety Light Curtain beams (green when clear, flashing red when interrupted)
    matBeamSafe.color.setHex(lcOk ? 0x22c55e : 0xef4444);
    matBeamSafe.emissive.setHex(lcOk ? 0x22c55e : 0xef4444);
    matBeamSafe.emissiveIntensity = lcOk ? 1.8 : (1.5 + Math.sin(elapsed * 20) * 1.0);
    for (let i = 0; i < curtainBeams.length; i++) {
      curtainBeams[i].scale.y = lcOk ? 1.0 : (i === 2 || i === 3 ? 0.35 : 1.0);
    }

    // 7) Magazine blank stack & Chute finished parts count
    for (let i = 0; i < magBlanks.length; i++) {
      magBlanks[i].visible = i < magCount;
    }
    const visibleDone = Math.min(chuteParts.length, doneCount);
    for (let i = 0; i < chuteParts.length; i++) {
      chuteParts[i].visible = i < visibleDone;
    }

    // 8) Active Workpiece trajectory, forming deformation & thermal glow
    activePart.visible = hasPart;
    if (hasPart) {
      // Map simulation part_z (0.85 -> 0.0) & part_x (0.0 -> 0.75) smoothly onto 3D die & chute coordinates
      const mappedZ = CZ + (partZ / 0.85) * 0.31;
      const mappedX = CX + Math.min(0.85, partX * 0.92);
      let mappedY = TABLE_Y + 0.148;
      if (mappedX > 0.35) {
        mappedY = Math.max(0.42, TABLE_Y + 0.148 - (mappedX - 0.35) * 0.36);
        activePart.rotation.z = -0.34;
      } else {
        activePart.rotation.z = 0;
      }
      activePart.position.set(mappedX, mappedY, mappedZ);

      // Deep-drawing geometry morphing
      partBase.scale.set(1.0 - formedRatio * 0.12, 1.0, 1.0 - formedRatio * 0.12);
      partDome.scale.y = 0.08 + formedRatio * 0.95;

      // Thermal orange glow proportional to part_temp_c (26°C -> 180°C)
      const pHeat = Math.max(0, Math.min(1, (partTemp - 35) / 135));
      matActivePart.emissiveIntensity = pHeat * 1.65;
    }
  }

  function dispose() {
    for (const d of disposables) {
      if (d && typeof d.dispose === 'function') d.dispose();
    }
  }

  return { root, update, dispose };
}