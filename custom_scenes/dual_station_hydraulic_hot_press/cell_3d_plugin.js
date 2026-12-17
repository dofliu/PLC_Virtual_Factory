function buildCustomCell(THREE, ctx) {
  // CELL-AI | Dual-station hydraulic hot forming press
  // Read-only digital twin: safety and process decisions remain with the host.
  const root = new THREE.Group();
  root.name = "CELL-AI · 雙工位液壓熱壓成型沖床";
  root.position.copy(ctx.toScenePos(2, 0, 0));
  const M = ctx.materials, PI = Math.PI;
  const steel = M.stainless, alu = M.anodizedAlu, dark = M.darkSteel;
  const blue = M.industrialBlue, yellow = M.safetyYellow;
  const orange = M.safetyOrange, chrome = M.chrome;
  const geometries = new Set(), materials = new Set(), textures = new Set();
  const cache = new Map(), devices = {}, stations = [];
  const clamp = v => Math.max(0, Math.min(1, Number(v) || 0));
  const num = v => Number.isFinite(Number(v)) ? Number(v) : 0;

  function own(m) { materials.add(m); return m; }
  function paint(color, metalness = .35, roughness = .36) {
    return own(new THREE.MeshStandardMaterial({ color, metalness, roughness }));
  }
  const enamel = paint(0xe4e9ed), black = paint(0x101923, .3, .48);
  const rubber = paint(0x171c23, .05, .78), copper = paint(0xbe7542, .78, .27);
  const billet = paint(0xb8c5d0, .82, .25), finished = paint(0xd9ae65, .8, .21);
  const red = paint(0xc52228), hoseBlue = paint(0x0879db, .15, .3);

  function group(parent = root, x = 0, y = 0, z = 0) {
    const g = new THREE.Group();
    g.position.set(x, y, z); parent.add(g); return g;
  }
  function device(id) {
    const g = group(); g.name = id; devices[id] = g;
    return g;
  }
  function geometry(key, make) {
    if (!cache.has(key)) {
      const a = make(); cache.set(key, a); geometries.add(a);
    }
    return cache.get(key);
  }
  function mesh(p, geo, mat, x, y, z) {
    const a = new THREE.Mesh(geo, mat);
    a.position.set(x, y, z); a.castShadow = a.receiveShadow = true;
    p.add(a); return a;
  }
  function box(p, m, x, y, z, w, h, d) {
    return mesh(p, geometry("box", () => new THREE.BoxGeometry(1, 1, 1)), m, x, y, z)
      .scale.set(w, h, d) && p.children[p.children.length - 1];
  }
  function cyl(p, m, x, y, z, r, h, axis = "y", sides = 32) {
    const a = mesh(p, geometry("c" + sides, () =>
      new THREE.CylinderGeometry(1, 1, 1, sides)), m, x, y, z);
    a.scale.set(r, h, r);
    if (axis === "z") a.rotation.x = PI / 2;
    if (axis === "x") a.rotation.z = PI / 2;
    return a;
  }
  function ring(p, m, x, y, z, r, t, horizontal = false) {
    const a = mesh(p, geometry(`r${r}/${t}`, () =>
      new THREE.TorusGeometry(r, t, 8, 40)), m, x, y, z);
    if (horizontal) a.rotation.x = PI / 2;
    return a;
  }
  function hose(p, m, points, radius = .009) {
    const curve = new THREE.CatmullRomCurve3(points.map(a => new THREE.Vector3(...a)));
    const geo = new THREE.TubeGeometry(curve, 28, radius, 8, false);
    geometries.add(geo); return mesh(p, geo, m, 0, 0, 0);
  }
  function lamp(p, x, y, z, color, r = .012) {
    const m = paint(0x23313a, .15, .24);
    m.emissive.setHex(color); m.emissiveIntensity = 0;
    cyl(p, black, x, y, z, r * 1.35, .012, "z");
    const a = cyl(p, m, x, y, z + .008, r, .009, "z");
    return on => {
      m.color.setHex(on ? color : 0x26323b);
      m.emissiveIntensity = on ? 2.2 : 0;
      a.scale.y = on ? .012 : .009;
    };
  }
  function screen(p, x, y, z, w, h, W, H) {
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const pen = canvas.getContext("2d"), tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; textures.add(tex);
    const mat = own(new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
    const geo = geometry("plane", () => new THREE.PlaneGeometry(1, 1));
    const face = mesh(p, geo, mat, x, y, z);
    face.scale.set(w, h, 1); face.castShadow = face.receiveShadow = false;
    return { pen, tex, W, H };
  }
  function plate(p, x, y, z, w, h, title, subtitle) {
    const { pen: a, tex } = screen(p, x, y, z, w, h, 1024, 192);
    a.fillStyle = "#142536"; a.fillRect(0, 0, 1024, 192);
    a.fillStyle = "#00b9c5"; a.fillRect(0, 0, 18, 192);
    a.fillStyle = "#f5f8fc"; a.font = "bold 76px sans-serif"; a.fillText(title, 44, 86);
    a.fillStyle = "#9ecbd9"; a.font = "bold 39px monospace"; a.fillText(subtitle, 47, 153);
    tex.needsUpdate = true;
  }

  const panel = device("operator_panel"), signal = device("signal_tower");
  const curtain = device("safety_light_curtain");
  const safety = device("independent_safety_controller");
  const feed = device("feed_cylinder"), moldA = device("lower_mold_a");
  const bins = [device("blank_bin_a"), device("blank_bin_b")];

  // Grounded welded skid, adjustable feet and removable service panels.
  function leg(x, z, top) {
    cyl(root, rubber, x, .012, z, .057, .024);
    cyl(root, steel, x, .030, z, .054, .012);
    cyl(root, chrome, x, .060, z, .017, .048);
    cyl(root, dark, x, .075, z, .030, .019, "y", 6);
    box(root, dark, x, (top + .084) / 2, z, .079, top - .084, .079);
    box(root, alu, x, .100, z, .103, .032, .103);
  }
  for (const x of [-1.13, -.64, .65, 1.39])
    for (const z of [-.195, .455]) leg(x, z, x > 1 ? .43 : .79);
  for (const z of [-.195, .455]) {
    box(root, dark, -.225, .175, z, 1.89, .080, .078);
    box(root, dark, .995, .175, z, .79, .080, .078);
  }
  box(root, dark, -.22, .754, .125, 1.92, .092, .764);
  box(root, alu, -.22, .817, .125, 1.92, .034, .764);
  box(root, enamel, -.02, .483, -.196, 1.27, .45, .068);
  box(root, dark, .01, .261, .122, 1.34, .052, .62);
  for (const x of [-.61, .61]) {
    box(root, dark, x, .497, .12, .048, .43, .64);
    box(root, yellow, x, .797, .511, .095, .06, .012);
  }

  // Two-column press frame, crown, hydraulic ram and moving crosshead.
  box(root, dark, 0, .868, .005, 1.43, .068, .46);
  box(root, steel, 0, .911, .005, 1.39, .018, .44);
  for (const x of [-.64, .64]) {
    cyl(root, steel, x, .946, -.153, .079, .053);
    cyl(root, chrome, x, 1.310, -.153, .045, .728);
    cyl(root, dark, x, 1.652, -.153, .070, .074);
    cyl(root, steel, x, 1.792, -.153, .060, .038, "y", 6);
    for (const s of [-1, 1])
      cyl(root, chrome, x + s * .057, .975, -.153, .009, .012, "y", 6);
  }
  box(root, blue, 0, 1.70, -.032, 1.45, .154, .432);
  box(root, dark, 0, 1.617, -.032, 1.46, .020, .445);
  box(root, alu, 0, 1.785, -.032, 1.46, .016, .445);
  plate(root, 0, 1.703, .185, .775, .130, "CELL-AI  /  HP-02", "DUAL HOT PRESS   •   180°C   /   102 bar");
  for (const x of [-.67, -.54, .54, .67])
    for (const y of [1.655, 1.745]) cyl(root, steel, x, y, .19, .014, .015, "z", 6);
  cyl(root, dark, 0, 1.817, .005, .159, .047);
  cyl(root, blue, 0, 1.948, .005, .128, .235);
  cyl(root, steel, 0, 2.075, .005, .145, .025);
  cyl(root, dark, 0, 1.600, .005, .113, .043);
  for (const x of [-.098, .098]) for (const z of [-.087, .097])
    cyl(root, chrome, x, 1.955, z, .009, .267);
  const ram = cyl(root, chrome, 0, 1.5, .005, .076, .15);
  const head = group();
  box(head, dark, 0, .086, -.024, 1.38, .100, .346);
  box(head, alu, 0, .144, -.024, 1.375, .016, .342);
  box(head, yellow, 0, .086, .153, 1.36, .067, .009);
  for (let j = -8; j <= 8; j++)
    box(head, black, j * .076, .086, .159, .031, .071, .003).rotation.z = -.48;
  for (const x of [-.64, .64]) {
    cyl(head, steel, x, .090, -.153, .064, .165);
    cyl(head, dark, x, .166, -.153, .067, .016);
  }
  const heatMat = paint(0xa34d23, .6, .33);
  heatMat.emissive.setHex(0xff4908);
  const feedSlide = group(feed);
  box(feed, dark, 0, .862, .322, 1.03, .055, .36);
  box(feed, alu, 0, .902, .322, 1.02, .025, .36);
  box(feed, blue, 0, .937, .320, .079, .043, .37);
  for (const x of [-.055, .055]) cyl(feed, chrome, x, .944, .300, .009, .404, "z");
  box(feedSlide, orange, 0, .967, 0, .635, .032, .027);
  box(feedSlide, steel, 0, .949, 0, .119, .029, .051);
  const feedLED = [-.078, -.026, .026, .078].map(x => lamp(feed, x, .866, .510, 0x36efae, .010));
  hose(feed, hoseBlue, [[0,.934,.5],[.12,.90,.53],[.35,.825,.535],[.47,.71,.465],[.48,.60,.31]]);

  // Individual blank magazines, heated dies, seating switches and moving workpieces.
  for (let i = 0; i < 2; i++) {
    const x = i ? .235 : -.235, bin = bins[i], die = i ? group() : moldA;
    box(die, dark, x, .932, .04, .248, .024, .22);
    cyl(die, heatMat, x, .954, .04, .106, .020);
    cyl(die, steel, x, .972, .04, .099, .016);
    ring(die, copper, x, .981, .04, .084, .003, true);
    cyl(head, steel, x, .022, .04, .102, .044);
    cyl(head, dark, x, .003, .04, .081, .008);
    for (const s of [-1, 1]) {
      box(bin, alu, x + s * .103, .948, .320, .016, .066, .262);
      box(bin, dark, x + s * .096, 1.037, .339, .013, .145, .018);
      cyl(bin, chrome, x + s * .096, 1.115, .339, .009, .013);
    }
    box(bin, steel, x, .965, .329, .185, .029, .252);
    box(feedSlide, orange, x, .987, 0, .128, .034, .020);
    const stock = group(bin, x, .980, .335);
    for (let j = 0; j < 12; j++) cyl(stock, billet, 0, .006 + j * .010, 0, .077, .009);
    const part = group(), raw = cyl(part, billet, 0, .009, 0, .077, .018);
    const formed = group(part);
    cyl(formed, finished, 0, .006, 0, .078, .012);
    ring(formed, finished, 0, .015, 0, .065, .008, true);
    cyl(formed, copper, 0, .015, 0, .045, .012);
    const ready = lamp(bin, x, .932, .460, 0x35ffa4);
    const seated = lamp(die, x + .114, .956, .144, 0x29e8ff, .010);
    box(die, black, x + .114, .951, .126, .027, .037, .034);
    stations.push({ x, stock, part, raw, formed, ready, seated });
  }

  // Transverse ejector with telescopic rod and gravity discharge chute.
  const eject = group(), ejectSlide = group(eject);
  cyl(eject, blue, -.526, 1.009, -.083, .032, .345, "x");
  cyl(eject, steel, -.353, 1.009, -.083, .038, .029, "x");
  box(eject, dark, -.509, .967, -.083, .290, .048, .081);
  const ejectRod = cyl(eject, chrome, -.33, 1.009, -.083, .015, .03, "x");
  box(ejectSlide, orange, 0, 1.007, -.026, .018, .039, .135);
  hose(eject, hoseBlue, [[-.69,1.01,-.08],[-.76,.97,-.12],[-.78,.85,.01],[-.72,.74,.28]]);
  box(root, steel, .710, .962, .04, .737, .028, .212);
  const chute = group(root, 1.063, .974, .04);
  chute.rotation.z = -.69;
  box(chute, steel, .240, -.012, 0, .48, .022, .241);
  for (const s of [-1, 1]) {
    box(chute, yellow, .240, .024, s * .121, .48, .073, .014);
    box(root, dark, 1.27, .505, .04 + s * .174, .473, .170, .020);
  }
  box(root, dark, 1.27, .432, .040, .48, .039, .366);
  box(root, blue, 1.27, .456, .040, .456, .016, .329);
  for (const x of [1.044, 1.496]) box(root, blue, x, .522, .04, .016, .148, .34);
  const products = [];
  for (let j = 0; j < 12; j++) {
    const a = group(root, 1.17 + (j % 2) * .194, .47 + Math.floor(j / 2) * .025, .04);
    cyl(a, finished, 0, .007, 0, .076, .014);
    ring(a, copper, 0, .015, 0, .063, .005, true); products.push(a);
  }
  const chuteLED = lamp(root, 1.27, .526, .231, 0x35ff9d, .017);

  // Pump skid, motor cooling fins, exposed coupling and hydraulic service lines.
  box(root, dark, -.165, .320, .185, .784, .091, .407);
  cyl(root, blue, -.278, .489, .225, .115, .324, "z");
  for (let j = 0; j < 9; j++) cyl(root, blue, -.278, .489, .096 + j * .032, .124, .011, "z");
  cyl(root, dark, -.278, .489, .397, .119, .025, "z");
  const fan = group(root, -.278, .489, .421);
  for (let j = 0; j < 6; j++) {
    const blade = group(fan); blade.rotation.z = j * PI / 3;
    box(blade, alu, .056, 0, 0, .075, .020, .012);
  }
  cyl(fan, steel, 0, 0, .01, .031, .026, "z");
  const pumpRing = ring(root, paint(0x303f4c), -.278, .489, .438, .109, .007);
  for (const x of [-.54, -.49])
    hose(root, black, [[-.31,.55,.09],[x,.66,-.08],[x,-.00+1.35,-.265],[x,1.90,-.235],[0,1.96,-.12]], .014);
  const pumpLED = lamp(root, -.10, .484, .394, 0x3dff94, .016);

  // Front light curtain: translucent plane with discrete emitter lines.
  const beamMat = own(new THREE.MeshBasicMaterial({
    color: 0x28d9ff, transparent: true, opacity: .17, depthWrite: false
  }));
  for (const x of [-.712, .712]) {
    box(curtain, dark, x, .865, .48, .077, .064, .070);
    box(curtain, yellow, x, 1.264, .48, .043, .797, .042);
    box(curtain, black, x, 1.264, .504, .024, .753, .009);
  }
  for (let j = 0; j < 13; j++) {
    const b = box(curtain, beamMat, 0, 1.006 + j * .047, .480, 1.386, .0017, .002);
    b.castShadow = b.receiveShadow = false;
  }
  const safetyLED = lamp(curtain, -.712, 1.625, .51, 0x22ff91);
  const blockedLED = lamp(curtain, .712, 1.625, .51, 0xff2436);

  // Independent safety status module and DI8 / AI4 monitoring fascia.
  box(safety, dark, .324, .489, .324, .493, .336, .178);
  box(safety, yellow, .183, .492, .419, .174, .295, .023);
  box(safety, alu, .412, .492, .419, .262, .295, .023);
  plate(safety, .413, .593, .432, .243, .047, "SM 1221 / 1231", "DI 8     •     AI 4");
  const safeBits = Array.from({ length: 5 }, (_, j) =>
    lamp(safety, .182, .585 - j * .046, .438, 0x25ee89, .012));
  const ioBits = Array.from({ length: 12 }, (_, j) =>
    lamp(safety, .321 + (j % 4) * .060, .534 - Math.floor(j / 4) * .060, .438, 0x36e6ff, .010));

  // Local HMI and tower-output repeater; the host owns the physical stack light.
  box(panel, dark, -.962, 1.017, .132, .102, .366, .100);
  box(panel, alu, -.962, 1.299, .245, .435, .441, .173);
  box(panel, dark, -.962, 1.330, .337, .408, .323, .021);
  const display = screen(panel, -.962, 1.331, .349, .383, .292, 768, 576);
  const buttons = [0x20f58b, 0xff4337, 0x349bff, 0xff1b27].map((col, j) => {
    const x = -1.11 + j * .096;
    cyl(panel, j === 3 ? yellow : black, x, 1.124, .352, .035, .022, "z");
    return lamp(panel, x, 1.124, .373, col, j === 3 ? .027 : .021);
  });
  box(signal, black, -.962, 1.550, .248, .397, .063, .102);
  const tower = [0x13ff80, 0xffba16, 0xff253b, 0x41d6ff].map((col, j) =>
    lamp(signal, -1.101 + j * .092, 1.55, .306, col, .019));
  const faultLamp = lamp(panel, -1.143, 1.481, .354, 0xff1837, .010);
  const axisLED = Array.from({ length: 10 }, (_, j) =>
    lamp(root, -.45 + j * .10, .770, .513, 0x26edb2, .012));
  Object.entries(devices).forEach(([id, obj]) => ctx.registerPickable(obj, id));

  let lastDisplay = "", disposed = false;
  function update(state, dt, elapsed) {
    if (disposed) return;
    const c = state?.world?.custom ?? {};
    const I = state?.plc?.inputs ?? {}, Q = state?.plc?.outputs ?? {};
    const input = (key, fallback = false) => Boolean(I[key] ?? c[key] ?? fallback);
    const output = (key, fallback = false) => Boolean(Q[key] ?? c[key] ?? fallback);
    const f = clamp(c.feed_pos ?? c.feed_position ?? 0);
    const p = clamp(c.press_pos ?? c.press_position ?? c.upper_mold_pos ?? 0);
    const e = clamp(c.eject_pos ?? c.eject_position ?? 0);
    const t = num(c.simulation_time_s ?? elapsed ?? 0);
    const pressure = num(c.pressure_bar ?? c.hydraulic_pressure ?? c.I_HydraulicPressure ?? I.I_HydraulicPressure ?? 0);
    const temp = num(c.temperature_c ?? c.mold_temperature ?? c.I_MoldTemperature ?? I.I_MoldTemperature ?? 0);
    const safe = input("I_SafetyReady", c.safety_ready) && !c.safety_stop_latched;
    const estop = input("I_EStopOk", !c.estop_latched);
    const clear = input("I_LightCurtainOk", c.light_curtain_ok) && !c.light_curtain_blocked;
    const hydOK = input("I_HydraulicSafe", c.hydraulic_safe) && !c.pump_overload;
    const heatOK = input("I_HeaterOvertempOk", !c.heater_overtemp);
    const alarm = output("Q_AlarmActive", c.alarm_active) || !estop || !clear ||
      !hydOK || !heatOK || !!c.safety_stop_latched || !!c.command_conflict;
    const auto = output("Q_AutoRunning", c.auto_running);
    const heating = output("Q_Heating", c.heater_active ?? c.heating);
    const running = input("I_PumpRunning", c.pump_running);
    const blink = Math.floor(t * 3) % 2 === 0;
    const code = num(Q.Q_AlarmCode ?? c.Q_AlarmCode ?? c.alarm_code ?? 0);

    // Exact feedback positions; never extrapolate motion through a safety stop.
    head.position.y = 1.337 - .338 * p;
    const ramBottom = head.position.y + .152;
    ram.position.y = (1.585 + ramBottom) / 2;
    ram.scale.y = Math.max(.002, 1.585 - ramBottom);
    feedSlide.position.z = .423 - .295 * f;
    ejectSlide.position.x = -.325 + .830 * e;
    ejectRod.scale.y = .030 + .830 * e;
    ejectRod.position.x = -.340 + ejectRod.scale.y / 2;
    fan.rotation.z = -num(c.pump_angle_deg ?? 0) * PI / 180;
    pumpLED(running);
    pumpRing.material.color.setHex(c.pump_overload ? 0xff1d2c : running ? 0x22cc98 : 0x354652);
    pumpRing.material.emissive.setHex(c.pump_overload ? 0xff1425 : 0x000000);
    pumpRing.material.emissiveIntensity = c.pump_overload ? 2.2 : 0;
    heatMat.emissiveIntensity = !heatOK ? 2.2 : heating ? 1.15 : .15 * clamp(temp / 180);

    const transfer = clamp(c.chute_progress ?? 0);
    stations.forEach((s, j) => {
      const k = j ? "b" : "a", suffix = j ? "B" : "A";
      const count = Math.max(0, Math.floor(num(c["blank_count_" + k] ?? c.station_blank_counts?.[j] ?? 0)));
      const ready = input("I_BlankReady" + suffix, c["blank_ready_" + k]);
      const seated = input("I_BlankSeated" + suffix, c["blank_seated_" + k] ?? c.station_seated?.[j]);
      const feeding = !!c["blank_feeding_" + k];
      const formed = !!(c["formed_" + k] ?? c.station_formed?.[j]);
      const status = String(c["workpiece_state_" + k] ?? c.workpiece_states?.[j] ?? "").toLowerCase();
      const movingOut = !!c.chute_transfer_active;
      const ejecting = !movingOut && !c.batch_ejected && (formed || status === "ejecting") && e > 0;
      s.stock.children.forEach((a, n) => { a.visible = n < Math.min(12, count) && (n > 0 || !feeding); });
      s.ready(ready); s.seated(seated);
      s.part.visible = feeding || seated || ejecting || movingOut || (formed && !c.batch_ejected);
      s.part.position.set(s.x, .980, feeding && !seated ? .335 - .295 * f : .04);
      s.part.rotation.z = 0;
      if (ejecting) s.part.position.x += .830 * e;
      if (movingOut) {
        const start = s.x + .830;
        const end = j ? 1.367 : 1.173;
        const u = clamp(transfer * 1.35);
        s.part.position.x = start + (1.063 - start) * clamp(u * 2);
        if (u > .5) {
          const q = (u - .5) * 2;
          s.part.position.x = 1.063 + .37 * q;
          s.part.position.y = .980 - .305 * q;
          s.part.rotation.z = -.69;
        }
        if (transfer > .74) {
          const q = clamp((transfer - .74) / .26);
          s.part.position.set(1.433 + (end - 1.433) * q, .675 - .19 * q, .04);
          s.part.rotation.z = -.69 * (1 - q);
        }
      }
      const shaped = formed || movingOut || ejecting || status === "formed";
      s.raw.visible = !shaped; s.formed.visible = shaped;
      s.raw.scale.y = .018 - .006 * clamp(c.forming_progress ?? 0);
    });
    products.forEach((a, j) => { a.visible = j < Math.min(12, num(c.chute_count ?? 0)); });
    chuteLED(input("I_ChuteClear", c.chute_clear));
    beamMat.color.setHex(clear ? 0x27cfff : 0xff1229);
    beamMat.opacity = clear ? .13 : blink ? .88 : .46;
    safetyLED(clear && safe && estop); blockedLED(!clear || !safe || !estop);
    [estop, clear, safe, hydOK, heatOK].forEach((v, j) => safeBits[j](v));
    [input("I_FeedHome", c.feed_home), input("I_FeedExtended", c.feed_extended),
      input("I_PressTop", c.press_top), input("I_PressBottom", c.press_bottom),
      input("I_EjectHome", c.eject_home), input("I_EjectExtended", c.eject_extended),
      input("I_BlankReadyA", c.blank_ready_a), input("I_BlankReadyB", c.blank_ready_b),
      input("I_BlankSeatedA", c.blank_seated_a), input("I_BlankSeatedB", c.blank_seated_b),
      c.analog_healthy && pressure >= 0, c.analog_healthy && temp >= 0
    ].forEach((v, j) => ioBits[j](v));
    [output("Q_FeedExtend", c.cmd_feed_extend), output("Q_FeedRetract", c.cmd_feed_retract),
      input("I_FeedHome", c.feed_home), input("I_FeedExtended", c.feed_extended)
    ].forEach((v, j) => feedLED[j](v));
    [output("Q_HydraulicPump", c.cmd_hydraulic_pump), output("Q_PressDown", c.cmd_press_down),
      output("Q_PressUp", c.cmd_press_up), output("Q_PressHold", c.cmd_press_hold),
      output("Q_PressRelease", c.cmd_press_release), output("Q_MoldHeater", c.cmd_mold_heater),
      output("Q_EjectExtend", c.cmd_eject_extend), output("Q_EjectRetract", c.cmd_eject_retract),
      output("Q_PressureReady", c.pressure_ready), output("Q_TemperatureReady", c.temperature_ready)
    ].forEach((v, j) => axisLED[j](v));
    [input("I_StartPB"), !input("I_StopOk", true), input("I_ResetPB"), !estop]
      .forEach((v, j) => buttons[j](v));
    [output("Q_TowerGreen", auto), output("Q_TowerYellow", !auto && !alarm),
      output("Q_TowerRed", alarm), output("Q_Buzzer", false)].forEach((v, j) => tower[j](v));
    faultLamp(alarm && blink);

    // Redraw only when displayed telemetry changes.
    const phase = String(c.machine_phase ?? "IDLE");
    const hold = num(c.hold_elapsed_s ?? 0), target = num(c.hold_target_s ?? 1.5);
    const cycles = num(Q.Q_CycleCount ?? c.Q_CycleCount ?? c.cycle_count ?? 0);
    const qty = num(Q.Q_ProductCount ?? c.Q_ProductCount ?? c.product_count ?? 0);
    const complete = output("Q_CycleComplete", c.cycle_complete);
    const key = [phase, pressure.toFixed(1), temp.toFixed(1), hold.toFixed(2), target,
      cycles, qty, alarm, code, auto, complete, safe, c.restart_inhibit,
      c.blank_count_a, c.blank_count_b, c.chute_count, c.effective_hold,
      c.pump_overload, c.heater_overtemp, c.motion_permitted, c.analog_healthy,
      Math.round(clamp(c.hold_progress ?? 0) * 100)].join("|");
    if (key !== lastDisplay) {
      lastDisplay = key;
      const { pen: a, tex } = display;
      const text = (s, x, y, size, color = "#d6e9f6") => {
        a.font = `bold ${size}px monospace`; a.fillStyle = color; a.fillText(s, x, y);
      };
      a.fillStyle = "#081823"; a.fillRect(0, 0, 768, 576);
      a.fillStyle = alarm ? "#ac2334" : "#075868"; a.fillRect(0, 0, 768, 76);
      text("HP-02", 22, 53, 43, "#ffffff");
      text(alarm ? "ALARM " + code : phase.slice(0, 18), 225, 52, 36, "#ffffff");
      text("HYDRAULIC / bar", 22, 126, 29, "#8caec4");
      text("MOLD / °C", 422, 126, 29, "#8caec4");
      text(pressure.toFixed(1), 22, 209, 73, c.pump_overload ? "#ff5252" : "#40e1ff");
      text(temp.toFixed(1), 422, 209, 73, c.heater_overtemp ? "#ff5252" : "#ffb854");
      text(`HOLD  ${hold.toFixed(2)} / ${target.toFixed(2)} s`, 24, 276, 36);
      a.fillStyle = "#254050"; a.fillRect(24, 299, 720, 22);
      a.fillStyle = c.effective_hold ? "#23e6a2" : "#2694c2";
      a.fillRect(24, 299, 720 * clamp(c.hold_progress ?? hold / Math.max(.01, target)), 22);
      text(`A ${num(c.blank_count_a)}   B ${num(c.blank_count_b)}   OUT ${num(c.chute_count)}`, 24, 382, 37);
      text(`CYC ${cycles}     PCS ${qty}`, 24, 437, 36, complete ? "#55ffae" : "#c8deec");
      const status = c.restart_inhibit ? "RESTART INHIBIT" : !safe ? "SAFETY STOP" :
        !c.analog_healthy ? "AI FAULT" : auto ? "AUTO RUN" : "STANDBY";
      text(status, 24, 506, 39, alarm ? "#ff6070" : "#56f7bd");
      text(c.motion_permitted ? "MOTION PERMITTED" : "MOTION DISABLED", 25, 552, 25, "#8baaba");
      tex.needsUpdate = true;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (typeof ctx.unregisterPickable === "function")
      Object.entries(devices).forEach(([id, obj]) => ctx.unregisterPickable(obj, id));
    geometries.forEach(g => g.dispose());
    materials.forEach(m => m.dispose());
    textures.forEach(t => t.dispose());
    cache.clear(); geometries.clear(); materials.clear(); textures.clear();
    root.clear();
  }

  update({ world: { custom: {
    machine_phase: "IDLE", feed_pos: 0, press_pos: 0, eject_pos: 0,
    feed_home: true, press_top: true, eject_home: true, temperature_c: 180,
    blank_count_a: 12, blank_count_b: 12, blank_ready_a: true, blank_ready_b: true,
    light_curtain_ok: true, safety_ready: true, hydraulic_safe: true,
    analog_healthy: true, chute_clear: true, hold_target_s: 1.5
  } } }, 0, 0);
  return { root, update, dispose };
}