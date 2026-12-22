function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  const M = ctx.materials;
  const ownMats = [], ownTex = [], picks = [];
  const CZ = 0.14, CAR_X = 0.35, HOME_X = -0.17, REAR_X = 0.87;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- helpers ---------- */
  const mat = (opts, Type) => {
    const m = new (Type || THREE.MeshStandardMaterial)(opts);
    ownMats.push(m);
    return m;
  };
  const add = (p, geo, material, x, y, z) => {
    const m = new THREE.Mesh(geo, material);
    m.position.set(x, y, z);
    p.add(m);
    return m;
  };
  const box = (p, w, h, d, m, x, y, z) => add(p, new THREE.BoxGeometry(w, h, d), m, x, y, z);
  const cyl = (p, r, len, m, x, y, z, axis, seg) => {
    const c = add(p, new THREE.CylinderGeometry(r, r, len, seg || 20), m, x, y, z);
    if (axis === 'x') c.rotation.z = Math.PI / 2;
    if (axis === 'z') c.rotation.x = Math.PI / 2;
    return c;
  };
  const group = (p, id, x, y, z) => {
    const g = new THREE.Group();
    g.position.set(x || 0, y || 0, z || 0);
    p.add(g);
    if (id) picks.push([g, id]);
    return g;
  };
  const tube = (p, pts, r, m) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(a => new THREE.Vector3(a[0], a[1], a[2])));
    return add(p, new THREE.TubeGeometry(curve, 40, r, 8, false), m, 0, 0, 0);
  };
  const ledMat = color => mat({ color, emissive: color, emissiveIntensity: 0.05, roughness: 0.35 });
  const setLed = (m, on) => { m.emissiveIntensity = on ? 2.2 : 0.05; };
  const led = (p, color, x, y, z, r) => {
    const m = ledMat(color);
    add(p, new THREE.SphereGeometry(r || 0.011, 12, 10), m, x, y, z);
    return m;
  };
  const foot = (p, x, z) => {
    cyl(p, 0.018, 0.012, M.darkSteel, x, 0.006, z);
    cyl(p, 0.007, 0.022, M.chrome, x, 0.021, z);
  };
  const canvasPlate = (p, w, h, pw, ph, draw, x, y, z) => {
    const cv = document.createElement('canvas');
    cv.width = pw;
    cv.height = ph;
    const g = cv.getContext('2d');
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    ownTex.push(tex);
    add(p, new THREE.PlaneGeometry(w, h), mat({ map: tex, roughness: 0.55 }), x, y, z);
    return arg => { draw(g, pw, ph, arg); tex.needsUpdate = true; };
  };
  const plateText = (g, w, h, t) => {
    g.fillStyle = '#cfd6df'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#17202e'; g.fillRect(6, 6, w - 12, h - 12);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#f8fafc'; g.font = 'bold ' + Math.round(h * 0.32) + 'px sans-serif';
    g.fillText(t[0], w / 2, h * 0.36, w - 30);
    g.fillStyle = '#facc15'; g.font = Math.round(h * 0.24) + 'px sans-serif';
    g.fillText(t[1], w / 2, h * 0.72, w - 30);
  };

  const rubber = mat({ color: 0x15181d, roughness: 0.85 });
  const black = mat({ color: 0x0b0f16, roughness: 0.5 });
  const red = mat({ color: 0xdc2626, roughness: 0.4 });
  const blueHose = mat({ color: 0x1d6fe0, roughness: 0.35 });
  const bristleA = mat({ color: 0x1677e8, roughness: 0.8 });
  const bristleB = mat({ color: 0xf1f5f9, roughness: 0.8 });

  /* ---------- tracks and end stops ---------- */
  [CZ - 0.35, CZ + 0.35].forEach(z => {
    box(root, 1.50, 0.022, 0.055, M.darkSteel, 0.35, 0.019, z);
    cyl(root, 0.01, 1.48, M.chrome, 0.35, 0.04, z, 'x');
    for (let i = 0; i < 6; i++) box(root, 0.07, 0.008, 0.08, M.stainless, -0.36 + i * 0.284, 0.004, z);
    [-0.39, 1.09].forEach(x => box(root, 0.026, 0.07, 0.055, M.safetyYellow, x, 0.063, z));
  });
  for (let i = 0; i < 16; i++) box(root, 0.06, 0.004, 0.022, i % 2 ? black : M.safetyYellow, -0.1 + i * 0.06, 0.002, CZ + 0.29);

  /* ---------- limit switches ---------- */
  const limitSwitch = (id, x) => {
    const g = group(root, id, x, 0, 0.556);
    box(g, 0.08, 0.008, 0.034, M.stainless, 0, 0.004, 0);
    box(g, 0.022, 0.07, 0.018, M.darkSteel, 0, 0.042, 0);
    box(g, 0.05, 0.042, 0.03, M.safetyOrange, 0, 0.085, 0);
    cyl(g, 0.009, 0.014, M.chrome, 0, 0.112, -0.006, 'z');
    return led(g, 0x22c55e, 0.024, 0.113, 0.006);
  };
  const ledHome = limitSwitch('limit_home', HOME_X);
  const ledRear = limitSwitch('limit_rear', REAR_X);

  /* ---------- vehicle photo-eye ---------- */
  const eye = group(root, 'vehicle_photoeye', CAR_X, 0, 0.552);
  box(eye, 0.07, 0.01, 0.045, M.stainless, 0, 0.005, 0);
  cyl(eye, 0.009, 0.17, M.chrome, 0, 0.09, 0);
  box(eye, 0.045, 0.055, 0.034, M.industrialBlue, 0, 0.19, 0);
  cyl(eye, 0.012, 0.008, black, 0, 0.19, -0.02, 'z');
  const ledEye = led(eye, 0xf59e0b, 0, 0.226, 0);
  const beamMat = mat({ color: 0xff3b30, transparent: true, opacity: 0.55, depthWrite: false }, THREE.MeshBasicMaterial);
  const beam = cyl(root, 0.0035, 0.22, beamMat, CAR_X, 0.19, 0.42, 'z', 8);
  beam.userData.fx = true;

  /* ---------- vehicle ---------- */
  const car = group(root, null, CAR_X, 0, CZ);
  const paint = mat({ color: 0xc81e3a, metalness: 0.35, roughness: 0.6, clearcoat: 0.1 }, THREE.MeshPhysicalMaterial);
  const profile = [[-0.40, 0.23], [-0.27, 0.255], [-0.17, 0.39], [0.09, 0.39], [0.22, 0.265], [0.38, 0.22], [0.40, 0.16]];
  const carTop = x => {
    for (let i = 1; i < profile.length; i++) {
      const a = profile[i - 1], b = profile[i];
      if (x >= a[0] && x <= b[0]) return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
    }
    return 0.14;
  };
  const shapeOf = pts => new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  const bodyShape = shapeOf([[-0.39, 0.075]].concat(profile, [[0.39, 0.075]]));
  add(car, new THREE.ExtrudeGeometry(bodyShape, { depth: 0.30, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.01, bevelSegments: 2 }), paint, 0, 0, -0.15);
  const winGeo = new THREE.ShapeGeometry(shapeOf([[-0.235, 0.265], [-0.158, 0.37], [0.08, 0.37], [0.185, 0.265]]));
  const winMat = mat({ color: 0x1e3a55, metalness: 0.7, roughness: 0.08, side: THREE.DoubleSide });
  const carWheels = [];
  [-0.163, 0.163].forEach(z => {
    add(car, winGeo, winMat, 0, 0, z);
    box(car, 0.012, 0.11, 0.004, paint, -0.03, 0.318, z * 1.015);
    [-0.255, 0.255].forEach(x => {
      const w = group(car, null, x, 0.072, z);
      cyl(w, 0.072, 0.045, rubber, 0, 0, 0, 'z', 28);
      cyl(w, 0.038, 0.049, M.chrome, 0, 0, 0, 'z', 8);
      carWheels.push(w);
    });
  });
  const headMat = mat({ color: 0xfff7d6, emissive: 0xfff1b0, emissiveIntensity: 0.6 });
  [-0.1, 0.1].forEach(z => {
    box(car, 0.012, 0.03, 0.055, headMat, 0.405, 0.135, z);
    box(car, 0.012, 0.03, 0.055, red, -0.405, 0.17, z);
  });

  /* ---------- surface coatings: dirt / foam / water / wax ---------- */
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dummy = new THREE.Object3D();
  const coating = (count, radius, material, lift) => {
    const im = new THREE.InstancedMesh(new THREE.SphereGeometry(radius, 8, 6), material, count);
    for (let i = 0; i < count; i++) {
      const x = -0.38 + rnd() * 0.76, onTop = rnd() < 0.5;
      const side = rnd() < 0.7 ? 1 : -1;
      if (onTop) dummy.position.set(x, carTop(x) + 0.008 + lift, (rnd() - 0.5) * 0.29);
      else dummy.position.set(x, 0.11 + rnd() * (Math.min(carTop(x), 0.25) - 0.12), side * (0.161 + lift));
      const s = 0.5 + rnd() * 0.8;
      dummy.scale.set(s, onTop ? s * 0.35 : s, onTop ? s : s * 0.35);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.count = 0;
    im.frustumCulled = false;
    im.userData.fx = true;
    car.add(im);
    return { im, count };
  };
  const dirt = coating(150, 0.017, mat({ color: 0x6b4a26, roughness: 1 }), 0);
  const foam = coating(230, 0.022, mat({ color: 0xdbeeff, roughness: 0.9, emissive: 0x3b82f6, emissiveIntensity: 0.15 }), 0.005);
  const drops = coating(130, 0.007, mat({ color: 0x9bdcff, metalness: 0.4, roughness: 0.05, transparent: true, opacity: 0.85 }), 0.003);
  const shine = coating(28, 0.006, mat({ color: 0xffffff, emissive: 0xfff4c2, emissiveIntensity: 2.2 }), 0.006);

  /* ---------- gantry frame and drive ---------- */
  const gantry = group(root, null, HOME_X, 0, CZ);
  const drive = group(gantry, 'gantry_drive');
  const wheels = [];
  [-0.35, 0.35].forEach(z => {
    box(drive, 0.32, 0.046, 0.06, M.industrialBlue, 0, 0.128, z);
    [-0.12, 0.12].forEach(x => {
      const w = group(drive, null, x, 0.08, z);
      cyl(w, 0.03, 0.028, M.stainless, 0, 0, 0, 'z');
      box(w, 0.042, 0.007, 0.031, black, 0, 0, 0);
      wheels.push(w);
      box(drive, 0.04, 0.64, 0.05, M.anodizedAlu, x, 0.47, z);
    });
    box(drive, 0.30, 0.05, 0.06, M.anodizedAlu, 0, 0.79, z);
  });
  [-0.12, 0.12].forEach(x => box(drive, 0.045, 0.045, 0.70, M.anodizedAlu, x, 0.80, 0));
  cyl(drive, 0.03, 0.08, M.industrialBlue, 0.19, 0.128, 0.35, 'x');
  for (let i = 0; i < 4; i++) cyl(drive, 0.035, 0.006, M.darkSteel, 0.167 + i * 0.015, 0.128, 0.35, 'x');
  box(drive, 0.02, 0.02, 0.04, M.safetyOrange, 0, 0.11, 0.395);
  const ledDrive = led(drive, 0x22c55e, -0.06, 0.162, 0.375);
  const ledSlow = led(drive, 0xf59e0b, 0.06, 0.162, 0.375);
  const beacon = led(drive, 0xef4444, -0.12, 0.85, 0.35, 0.026);
  const gantryPlate = canvasPlate(drive, 0.30, 0.066, 640, 140, plateText, 0, 0.79, 0.384);
  gantryPlate(['CELL-AI · CW-01', '龍門往復式全自動洗車烘乾線']);

  /* ---------- brushes ---------- */
  const brushes = group(gantry, 'wash_brushes');
  const brush = (radius, len) => {
    const spin = new THREE.Group();
    cyl(spin, 0.016, len + 0.04, M.chrome, 0, 0, 0);
    for (let k = 0; k < 16; k++) {
      const a = k * Math.PI / 8;
      const fin = box(spin, radius, len, 0.007, k % 2 ? bristleA : bristleB, Math.cos(a) * radius / 2, 0, -Math.sin(a) * radius / 2);
      fin.rotation.y = a;
    }
    return spin;
  };
  const sideBrushes = [-1, 1].map(s => {
    const carriage = group(brushes, null, -0.085, 0, s * 0.255);
    const spin = brush(0.07, 0.31);
    spin.position.y = 0.30;
    carriage.add(spin);
    cyl(carriage, 0.014, 0.29, M.darkSteel, 0, 0.625, 0);
    box(carriage, 0.05, 0.04, 0.06, M.safetyOrange, 0, 0.77, 0);
    const lamp = led(carriage, 0x22c55e, 0, 0.83, 0);
    return { carriage, spin, lamp, s };
  });
  const topCarriage = group(brushes, null, 0.06, 0.66, 0);
  const topTilt = group(topCarriage, null);
  topTilt.rotation.x = Math.PI / 2;
  const topSpin = brush(0.058, 0.30);
  topTilt.add(topSpin);
  const topRods = [-0.175, 0.175].map(z => {
    box(topCarriage, 0.035, 0.035, 0.02, M.safetyOrange, 0, 0, z);
    return cyl(brushes, 0.008, 1, M.chrome, 0.06, 0.72, z);
  });
  const ledTop = led(brushes, 0x22c55e, 0.12, 0.838, 0);

  /* ---------- dryer fans ---------- */
  const dryer = group(gantry, 'dryer_fan');
  box(dryer, 0.20, 0.018, 0.44, M.darkSteel, 0, 0.832, 0);
  const fans = [-0.12, 0.12].map(z => {
    cyl(dryer, 0.082, 0.02, M.industrialBlue, 0, 0.85, z, null, 32);
    const rotor = group(dryer, null, 0, 0.872, z);
    cyl(rotor, 0.018, 0.025, M.chrome, 0, 0, 0);
    for (let k = 0; k < 6; k++) {
      const holder = group(rotor, null);
      holder.rotation.y = k * Math.PI / 3;
      box(holder, 0.055, 0.004, 0.026, M.stainless, 0.042, 0, 0).rotation.x = 0.45;
    }
    add(dryer, new THREE.TorusGeometry(0.08, 0.007, 8, 32), M.safetyOrange, 0, 0.885, z).rotation.x = Math.PI / 2;
    return rotor;
  });
  const ledFan = led(dryer, 0xf97316, 0.085, 0.855, 0);
  const airMat = mat({ color: 0xbfefff, transparent: true, opacity: 0.35, depthWrite: false }, THREE.MeshBasicMaterial);
  const air = [];
  for (let i = 0; i < 18; i++) {
    const a = cyl(gantry, 0.003, 0.07, airMat, -0.02 + (i % 3) * 0.02, 0.6, -0.14 + (i % 6) * 0.056, null, 6);
    a.userData.fx = true;
    air.push(a);
  }

  /* ---------- nozzle arch and spray particles ---------- */
  tube(gantry, [[0.145, 0.14, -0.31], [0.145, 0.62, -0.31], [0.145, 0.74, -0.2], [0.145, 0.745, 0.2], [0.145, 0.62, 0.31], [0.145, 0.14, 0.31]], 0.011, M.stainless);
  tube(gantry, [[-0.12, 0.15, -0.38], [-0.155, 0.5, -0.38], [-0.08, 0.77, -0.34], [0.12, 0.77, -0.23], [0.145, 0.74, -0.18]], 0.009, blueHose);
  const nozzles = [];
  [-0.14, 0, 0.14].forEach(z => nozzles.push([[0.145, 0.73, z], [0.1, 0.33, z * 0.8]]));
  [-1, 1].forEach(s => [0.17, 0.30, 0.44].forEach(y => nozzles.push([[0.145, y, s * 0.30], [0.1, y - 0.04, s * 0.15]])));
  nozzles.forEach(n => cyl(gantry, 0.016, 0.026, M.chrome, n[0][0], n[0][1], n[0][2]));
  const sprayMat = mat({ color: 0x8fd3ff, emissive: 0x2563eb, emissiveIntensity: 0.35, transparent: true, opacity: 0.8, depthWrite: false });
  const SPRAY_N = nozzles.length * 12;
  const spray = new THREE.InstancedMesh(new THREE.SphereGeometry(0.008, 6, 5), sprayMat, SPRAY_N);
  spray.frustumCulled = false;
  spray.userData.fx = true;
  spray.visible = false;
  gantry.add(spray);

  /* ---------- cable chain ---------- */
  box(root, 1.20, 0.008, 0.042, M.stainless, 0.22, 0.004, -0.275);
  const chain = [];
  for (let i = 0; i < 44; i++) chain.push(box(root, 0.027, 0.014, 0.036, black, 0, 0.016, -0.275));
  const layChain = gx => {
    const fixed = 0.35, r = 0.032, straight = 1.10;
    const bend = (fixed + gx - straight) / 2, low = fixed - bend, arc = Math.PI * r;
    chain.forEach((link, i) => {
      const d = (i + 0.5) / chain.length * (straight + arc);
      if (d < low) {
        link.position.x = fixed - d;
        link.position.y = 0.016;
        link.rotation.z = 0;
      } else if (d < low + arc) {
        const a = (d - low) / r;
        link.position.x = bend - Math.sin(a) * r;
        link.position.y = 0.016 + r - Math.cos(a) * r;
        link.rotation.z = -a;
      } else {
        link.position.x = bend + d - low - arc;
        link.position.y = 0.016 + 2 * r;
        link.rotation.z = 0;
      }
    });
  };

  /* ---------- high pressure pump ---------- */
  const pump = group(root, 'high_pressure_pump', -0.96, 0, 0.02);
  box(pump, 0.46, 0.028, 0.24, M.darkSteel, 0, 0.042, 0);
  [-0.2, 0.2].forEach(x => [-0.09, 0.09].forEach(z => foot(pump, x, z)));
  cyl(pump, 0.082, 0.19, M.industrialBlue, -0.07, 0.15, 0, 'x', 28);
  for (let i = 0; i < 8; i++) cyl(pump, 0.091, 0.007, M.industrialBlue, -0.14 + i * 0.021, 0.15, 0, 'x', 28);
  box(pump, 0.07, 0.04, 0.07, M.darkSteel, -0.07, 0.25, 0);
  const coupling = group(pump, null, 0.052, 0.15, 0);
  cyl(coupling, 0.042, 0.035, M.chrome, 0, 0, 0, 'x');
  box(coupling, 0.038, 0.09, 0.016, M.safetyOrange, 0, 0, 0);
  box(pump, 0.11, 0.13, 0.13, M.stainless, 0.135, 0.12, 0);
  cyl(pump, 0.026, 0.09, M.stainless, 0.135, 0.22, 0);
  const ledPump = led(pump, 0x22c55e, -0.07, 0.285, 0);
  tube(root, [[-0.825, 0.26, 0.02], [-0.82, 0.35, 0.1], [-0.82, 0.3, 0.26], [-0.80, 0.21, 0.36]], 0.014, blueHose);
  tube(root, [[-0.70, 0.17, 0.36], [-0.56, 0.035, 0.22], [-0.46, 0.03, -0.1], [-0.30, 0.03, -0.27], [0.34, 0.03, -0.285]], 0.011, blueHose);

  /* ---------- detergent tank ---------- */
  const TX = -1.12, TZ = 0.36;
  box(root, 0.19, 0.016, 0.19, M.darkSteel, TX, 0.036, TZ);
  [-0.07, 0.07].forEach(x => [-0.07, 0.07].forEach(z => foot(root, TX + x, TZ + z)));
  const tankShell = cyl(root, 0.085, 0.30, M.glass, TX, 0.195, TZ, null, 28);
  tankShell.userData.fx = true;
  const liquid = cyl(root, 0.076, 0.28, mat({ color: 0x22a7f0, emissive: 0x0b5c99, emissiveIntensity: 0.45 }), TX, 0.185, TZ, null, 28);
  cyl(root, 0.091, 0.022, M.industrialBlue, TX, 0.355, TZ);
  tube(root, [[TX, 0.36, TZ], [TX + 0.05, 0.43, TZ], [-0.92, 0.3, 0.37], [-0.87, 0.2, 0.36]], 0.008, blueHose);

  /* ---------- valve manifold ---------- */
  const valves = group(root, 'spray_valves', -0.78, 0, 0.36);
  box(valves, 0.22, 0.012, 0.11, M.stainless, 0, 0.006, 0);
  [-0.08, 0.08].forEach(x => box(valves, 0.022, 0.13, 0.03, M.darkSteel, x, 0.075, 0));
  box(valves, 0.22, 0.05, 0.06, M.anodizedAlu, 0, 0.165, 0);
  const valveLeds = [0x3b82f6, 0x67e8f9, 0xfbbf24].map((color, i) => {
    const x = -0.07 + i * 0.07;
    box(valves, 0.044, 0.065, 0.048, black, x, 0.222, 0);
    cyl(valves, 0.012, 0.025, M.chrome, x, 0.265, 0);
    return led(valves, color, x, 0.225, 0.03);
  });

  /* ---------- pressure gauge ---------- */
  box(root, 0.09, 0.012, 0.07, M.stainless, -0.59, 0.006, 0.44);
  cyl(root, 0.012, 0.34, M.chrome, -0.59, 0.18, 0.44);
  cyl(root, 0.078, 0.035, M.stainless, -0.59, 0.41, 0.44, 'z', 32);
  const drawGauge = canvasPlate(root, 0.14, 0.14, 256, 256, (g, w, h, p) => {
    g.fillStyle = '#f8fafc'; g.fillRect(0, 0, w, h);
    const ang = v => Math.PI * (0.75 + 1.5 * v / 10);
    g.lineWidth = 16;
    [[0, 2.5, '#dc2626'], [2.5, 10, '#16a34a']].forEach(s => {
      g.strokeStyle = s[2]; g.beginPath(); g.arc(128, 128, 96, ang(s[0]), ang(s[1])); g.stroke();
    });
    g.strokeStyle = '#111827'; g.lineWidth = 7;
    g.beginPath(); g.moveTo(128, 128);
    g.lineTo(128 + Math.cos(ang(p)) * 80, 128 + Math.sin(ang(p)) * 80); g.stroke();
    g.fillStyle = '#111827'; g.textAlign = 'center'; g.font = 'bold 30px sans-serif';
    g.fillText(p.toFixed(1) + ' bar', 128, 202);
  }, -0.59, 0.41, 0.459);
  // clip the square dial to a circle
  const dial = root.children[root.children.length - 1];
  dial.geometry.dispose();
  dial.geometry = new THREE.CircleGeometry(0.07, 32);

  /* ---------- HMI board and release lamps ---------- */
  [1.27, 1.49].forEach(x => {
    box(root, 0.06, 0.012, 0.09, M.stainless, x, 0.006, 0);
    cyl(root, 0.012, 0.40, M.anodizedAlu, x, 0.21, 0);
  });
  box(root, 0.29, 0.19, 0.03, M.darkSteel, 1.38, 0.48, 0);
  const drawBoard = canvasPlate(root, 0.27, 0.17, 432, 272, plateText, 1.38, 0.48, 0.017);
  box(root, 0.09, 0.012, 0.09, M.stainless, 1.30, 0.006, 0.46);
  cyl(root, 0.014, 0.36, M.darkSteel, 1.30, 0.19, 0.46);
  const lampGreen = led(root, 0x22c55e, 1.30, 0.40, 0.46, 0.036);
  const lampRed = led(root, 0xef4444, 1.30, 0.475, 0.46, 0.032);

  /* ---------- fault rings ---------- */
  const ringMat = mat({ color: 0xff1f1f, emissive: 0xff0000, emissiveIntensity: 2.2 });
  const ring = (x, z, r, sx) => {
    const m = add(root, new THREE.TorusGeometry(r, 0.007, 8, 64), ringMat, x, 0.01, z);
    m.rotation.x = Math.PI / 2;
    m.scale.x = sx;
    m.visible = false;
    m.userData.fx = true;
    return m;
  };
  const carRing = ring(CAR_X, CZ, 0.31, 1.7);
  const pumpRing = ring(-0.96, 0.10, 0.20, 1.35);

  root.traverse(o => {
    if (o.isMesh && !o.userData.fx) { o.castShadow = true; o.receiveShadow = true; }
  });
  picks.forEach(p => ctx.registerPickable(p[0], p[1]));

  /* ---------- live update ---------- */
  let gPos = 0, brushW = 0, fanW = 0, lastGauge = '', lastBoard = '';
  layChain(HOME_X);

  function update(state, dt, elapsed) {
    const c = (state && state.world && state.world.custom) || {};
    const out = (state && state.plc && state.plc.outputs) || {};
    const step = clamp(Number(dt) || 0.016, 0, 0.1);
    const t = Number(elapsed) || 0;
    const ease = Math.min(1, step * 14);
    const blink = Math.sin(t * 10) > 0;

    // gantry travel
    const prev = gantry.position.x;
    gPos += (clamp(Number(c.gantry_pos ?? 0), 0, 1) - gPos) * ease;
    const gx = HOME_X + gPos * (REAR_X - HOME_X);
    gantry.position.x = gx;
    wheels.forEach(w => { w.rotation.z -= (gx - prev) / 0.03; });
    layChain(gx);

    // vehicle
    const off = clamp(Number(c.vehicle_offset ?? 0) * 0.5, -0.2, 0.4);
    const carPrev = car.position.x;
    car.position.x = CAR_X + off;
    car.visible = c.vehicle_visible !== false;
    carWheels.forEach(w => { w.rotation.z -= (car.position.x - carPrev) / 0.072; });
    const level = (coat, v) => { coat.im.count = Math.round(coat.count * clamp(Number(v ?? 0), 0, 1)); };
    level(dirt, c.dirt_level);
    level(foam, c.foam_coverage);
    level(drops, c.wetness);
    level(shine, c.wax_coverage);
    const wax = clamp(Number(c.wax_coverage ?? 0), 0, 1);
    const grime = clamp(Number(c.dirt_level ?? 0), 0, 1);
    paint.roughness = 0.22 + grime * 0.45 - wax * 0.12;
    paint.clearcoat = 0.2 + wax * 0.8;

    // brushes
    const left = !!c.brush_left_on, right = !!c.brush_right_on, top = !!c.brush_top_on;
    brushW += ((left || right || top ? 14 : 0) - brushW) * Math.min(1, step * 5);
    sideBrushes.forEach(b => {
      const on = b.s < 0 ? left : right;
      b.carriage.position.z += (b.s * (on ? 0.225 : 0.255) - b.carriage.position.z) * ease;
      if (on) b.spin.rotation.y += b.s * brushW * step;
      setLed(b.lamp, on);
    });
    const rel = gx + 0.06 - car.position.x;
    const roof = car.visible && Math.abs(rel) < 0.42 ? carTop(clamp(rel, -0.4, 0.4)) : 0.18;
    const targetY = top ? roof + 0.05 : 0.66;
    topCarriage.position.y += (targetY - topCarriage.position.y) * Math.min(1, step * 10);
    if (top) topSpin.rotation.y += brushW * step;
    topRods.forEach(rod => {
      const len = Math.max(0.01, 0.80 - topCarriage.position.y);
      rod.scale.y = len;
      rod.position.y = 0.80 - len / 2;
    });
    setLed(ledTop, top);

    // dryer
    const fanOn = !!c.fan_on;
    fanW += ((fanOn ? 28 : 0) - fanW) * Math.min(1, step * 3);
    fans.forEach(f => { f.rotation.y += fanW * step; });
    air.forEach((a, i) => {
      a.visible = fanOn;
      a.position.y = 0.74 - ((t * 1.7 + i * 0.137) % 1) * 0.32;
    });
    setLed(ledFan, fanOn);

    // pump and spray
    const pumpOn = !!c.pump_on;
    if (pumpOn) coupling.rotation.x += 20 * step;
    pump.position.y = pumpOn ? Math.sin(t * 70) * 0.0008 : 0;
    setLed(ledPump, pumpOn);
    const foamOn = !!c.foam_on, rinseOn = !!c.rinse_on, waxOn = !!c.wax_on;
    setLed(valveLeds[0], foamOn);
    setLed(valveLeds[1], rinseOn);
    setLed(valveLeds[2], waxOn);
    spray.visible = pumpOn || foamOn || rinseOn || waxOn;
    if (spray.visible) {
      sprayMat.color.setHex(foamOn ? 0xe0f2fe : waxOn ? 0xfde68a : 0x7dd3fc);
      for (let i = 0; i < SPRAY_N; i++) {
        const n = nozzles[i % nozzles.length];
        const k = (t * 2.2 + Math.floor(i / nozzles.length) / 12) % 1;
        dummy.position.set(
          n[0][0] + (n[1][0] - n[0][0]) * k,
          n[0][1] + (n[1][1] - n[0][1]) * k - 0.04 * k * k,
          n[0][2] + (n[1][2] - n[0][2]) * k + Math.sin(i * 12.9) * 0.025 * k
        );
        dummy.scale.setScalar(foamOn ? 1.2 + k : 0.6 + k * 0.5);
        dummy.updateMatrix();
        spray.setMatrixAt(i, dummy.matrix);
      }
      spray.instanceMatrix.needsUpdate = true;
    }

    // sensors and drive LEDs
    setLed(ledHome, !!c.ls_home);
    setLed(ledRear, !!c.ls_rear_end);
    setLed(ledEye, !!c.vehicle_present);
    beamMat.color.setHex(c.vehicle_present ? 0x22c55e : 0xff3b30);
    beam.visible = !c.vehicle_present || Math.sin(t * 5) > -0.7;
    setLed(ledDrive, Number(c.gantry_dir ?? 0) !== 0 || !!out.Gantry_Fwd || !!out.Gantry_Rev);
    setLed(ledSlow, !!c.gantry_slow && blink);

    // tank level and gauge
    const det = clamp(Number(c.detergent_level ?? 0) / 100, 0.01, 1);
    liquid.scale.y = det;
    liquid.position.y = 0.045 + 0.14 * det;
    const pressure = clamp(Number(c.water_pressure ?? 0), 0, 10);
    if (pressure.toFixed(1) !== lastGauge) {
      lastGauge = pressure.toFixed(1);
      drawGauge(pressure);
    }

    // faults and release
    const lowWater = c.water_pressure !== undefined && pressure < 2.5;
    const jammed = !!c.gantry_jammed;
    const fault = lowWater || jammed || !!out.Q_TowerRed;
    carRing.visible = (jammed || !!out.Q_TowerRed) && blink;
    pumpRing.visible = lowWater && blink;
    setLed(lampRed, fault && blink);
    setLed(beacon, (fault || !!c.maintenance_return) && blink);
    setLed(lampGreen, !!c.release_lamp);

    const phase = jammed ? '龍門卡滯' : lowWater ? '水壓過低' : c.maintenance_return ? '維護回原點' :
      fanOn ? 'PASS 4 烘乾' : (left || right || top) ? 'PASS 2 刷洗' : foamOn ? 'PASS 1 泡沫預洗' :
      (rinseOn || waxOn) ? 'PASS 3 沖洗噴蠟' : c.release_lamp ? '洗車完成 · 放行' : '待機 / 換向';
    const count = '完成 ' + Number(c.completed_count ?? 0) + ' 台 · 洗劑 ' + Math.round(det * 100) + '%';
    if (phase + count !== lastBoard) {
      lastBoard = phase + count;
      drawBoard([phase, count]);
    }
  }

  function dispose() {
    root.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    ownMats.forEach(m => m.dispose());
    ownTex.forEach(t => t.dispose());
  }

  return { root, update, dispose };
}