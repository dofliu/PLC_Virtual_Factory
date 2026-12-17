function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();
  root.name = "CELL-AI · 全自動立體倉儲堆垛機工作站";
  root.position.copy(ctx.toScenePos(2, 0, 0));
  const M = ctx.materials, PI = Math.PI;
  const steel = M.darkSteel, alu = M.anodizedAlu, inox = M.stainless;
  const blue = M.industrialBlue, orange = M.safetyOrange, yellow = M.safetyYellow;
  const chrome = M.chrome, owned = new Set(), textures = new Set();
  const geometries = new Map(), devices = {};
  const X = mm => -.30 + mm * .00125;
  const Y = mm => .32 + mm * .001;
  const rackZ = -.08, aisleZ = .27;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d = 0) => Number.isFinite(Number(v ?? d)) ? Number(v ?? d) : d;

  function material(color, metalness = .35, roughness = .4) {
    const m = new THREE.MeshStandardMaterial({ color, metalness, roughness });
    owned.add(m);
    return m;
  }
  const black = material(0x141c26), rubber = material(0x222934, .05, .83);
  const toteBlue = material(0x087b9e, .12, .34), rim = material(0x19afc5, .18, .32);
  const navy = material(0x12345a), white = material(0xe6edf2, .15);
  const red = material(0xc62621), hoseBlue = material(0x087bdb, .1);
  const brass = material(0xc99b45, .72), belt = material(0x303b45, .12, .75);

  function group(parent, name, x = 0, y = 0, z = 0) {
    const g = new THREE.Group();
    g.name = name; g.position.set(x, y, z); parent.add(g);
    return g;
  }
  function device(parent, id, x = 0, y = 0, z = 0) {
    const g = group(parent, id, x, y, z);
    devices[id] = g;
    return g;
  }
  function mesh(p, geo, mat, x, y, z) {
    const o = new THREE.Mesh(geo, mat);
    o.position.set(x, y, z);
    o.castShadow = true; o.receiveShadow = true; p.add(o);
    return o;
  }
  function geo(key, fn) {
    if (!geometries.has(key)) geometries.set(key, fn());
    return geometries.get(key);
  }
  function box(p, m, x, y, z, w, h, d) {
    return mesh(p, geo(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w,h,d)), m,x,y,z);
  }
  function cyl(p, m, x, y, z, r, h, axis = "y", n = 20) {
    const o = mesh(p, geo(`c${r},${h},${n}`, () => new THREE.CylinderGeometry(r,r,h,n)), m,x,y,z);
    if (axis === "x") o.rotation.z = PI / 2;
    if (axis === "z") o.rotation.x = PI / 2;
    return o;
  }
  function tube(p, m, points, radius = .006) {
    const curve = new THREE.CatmullRomCurve3(points.map(v => new THREE.Vector3(...v)));
    const geometry = new THREE.TubeGeometry(curve, 30, radius, 8, false);
    geometries.set(geometry.uuid, geometry);
    return mesh(p, geometry, m, 0, 0, 0);
  }
  function brace(p, m, a, b, width = .014) {
    const v = new THREE.Vector3(...a), u = new THREE.Vector3(...b);
    const mid = v.clone().lerp(u,.5), delta = u.sub(v);
    const o = box(p,m,mid.x,mid.y,mid.z,width,delta.length(),width);
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),delta.normalize());
    return o;
  }
  function foot(p, x, z, top, size = .056) {
    cyl(p,rubber,x,.009,z,.042,.018);
    cyl(p,inox,x,.023,z,.036,.010);
    cyl(p,chrome,x,.045,z,.012,.034);
    cyl(p,steel,x,.055,z,.021,.012,"y",6);
    box(p,steel,x,.069,z,.083,.016,.077);
    box(p,alu,x,(top+.077)/2,z,size,top-.077,size);
    box(p,steel,x,(top+.08)/2,z+size/2+.0005,.008,top-.08,.002);
  }
  function led(p,x,y,z,color,r=.009) {
    const m = material(color,.08,.22);
    m.emissive.setHex(color); m.emissiveIntensity = 0;
    cyl(p,black,x,y,z,r*1.35,.009,"z");
    const lens = cyl(p,m,x,y,z+.006,r,.007,"z");
    const base = new THREE.Color(color);
    return on => {
      m.color.copy(base).multiplyScalar(on ? 1 : .23);
      m.emissiveIntensity = on ? 2.2 : 0;
      lens.scale.setScalar(on ? 1.08 : 1);
    };
  }
  function plaque(p,x,y,z,w,h,text,bg="#102a42",fg="#e6f5ff") {
    const canvas = document.createElement("canvas");
    canvas.width = 768; canvas.height = Math.max(96,Math.round(768*h/w));
    const c = canvas.getContext("2d"), H = canvas.height;
    const tex = new THREE.CanvasTexture(canvas);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4; textures.add(tex);
    const m = new THREE.MeshBasicMaterial({map:tex,toneMapped:false});
    owned.add(m);
    const face = mesh(p,geo(`p${w},${h}`,()=>new THREE.PlaneGeometry(w,h)),m,x,y,z);
    face.castShadow = false; face.receiveShadow = false;
    let previous = null;
    function write(value) {
      if (previous === value) return;
      previous = value;
      c.fillStyle = bg; c.fillRect(0,0,768,H);
      c.strokeStyle = "#7895a8"; c.lineWidth = 5; c.strokeRect(5,5,758,H-10);
      c.fillStyle = fg; c.textAlign = "center"; c.textBaseline = "middle";
      const lines = String(value).split("\n");
      c.font = `bold ${Math.floor(H*.67/lines.length)}px Arial, sans-serif`;
      lines.forEach((s,i)=>c.fillText(s,384,H*(i+.5)/lines.length,724));
      tex.needsUpdate = true;
    }
    write(text);
    return write;
  }
  function hazard(p,x,y,z,w) {
    box(p,yellow,x,y,z,w,.033,.004);
    for (let i=-w/2+.029;i<w/2-.018;i+=.046) {
      box(p,black,x+i,y,z+.0026,.017,.033,.001).rotation.z = -.47;
    }
  }

  // 六儲位鋼構料架：橫梁低於貨叉，兩側托軌支承料箱底腳。
  const rack = group(root,"AS/RS · 03 × 02");
  for (const x of [-.05,.45,.95,1.45]) {
    for (const z of [-.235,.075]) {
      foot(rack,x,z,.125,.039);
      box(rack,navy,x,.6275,z,.039,1.005,.039);
      for (let i=0;i<12;i++) box(rack,black,x,.19+i*.079,z+.020,.009,.021,.002);
      box(rack,yellow,x,.151,z,.048,.105,.048);
    }
    box(rack,alu,x,1.108,rackZ,.041,.039,.31);
    for (let j=0;j<2;j++) {
      const y=.154+j*.45;
      brace(rack,alu,[x,y,-.215],[x,y+.426,.055]);
      brace(rack,alu,[x,y,.055],[x,y+.426,-.215]);
    }
  }
  for (const y of [.332,.732,1.103]) {
    for (const z of [-.235,.075]) box(rack,orange,.70,y,z,1.50,.049,.038);
  }
  for (let i=0;i<3;i++) {
    const x=.2+i*.5;
    brace(rack,steel,[x-.225,.17,-.258],[x+.225,1.08,-.258],.012);
    brace(rack,steel,[x+.225,.17,-.26],[x-.225,1.08,-.26],.012);
  }
  box(rack,steel,.7,1.158,.075,1.53,.095,.042);
  plaque(rack,.7,1.158,.097,1.49,.078,"CELL-AI   /   AS·RS     —     AUTOMATED STORAGE     02 × 03");
  const slotLamps = [], targets = [], slots = [];
  function tote(parent,name) {
    const g = group(parent,name);
    box(g,toteBlue,0,.078,0,.282,.156,.212);
    box(g,rim,0,.156,0,.299,.018,.227);
    box(g,navy,0,.166,0,.272,.006,.199);
    for (const s of [-1,1]) {
      box(g,navy,s*.111,-.025,0,.039,.05,.202);
      box(g,rim,s*.136,.074,0,.012,.141,.221);
      box(g,navy,s*.145,.108,0,.005,.022,.081);
    }
    for (const x of [-.105,-.055,.055,.105]) box(g,rim,x,.067,.108,.009,.125,.008);
    box(g,white,0,.091,.111,.088,.043,.004);
    const tag = plaque(g,0,.091,.1135,.084,.039,"BX 00","#edf4f5","#142d3b");
    g.visible = false;
    return {g,tag};
  }
  for (let i=0;i<6;i++) {
    const x=X((i%3+1)*400), y=Y(i<3?100:500);
    for (const s of [-1,1]) {
      box(rack,alu,x+s*.112,y-.063,rackZ,.059,.026,.309);
      box(rack,steel,x+s*.112,y-.081,rackZ,.025,.012,.309);
    }
    box(rack,navy,x,y-.088,.098,.179,.046,.009);
    plaque(rack,x,y-.088,.103,.165,.039,`BIN  0${i+1}`);
    slotLamps.push(led(rack,x+.118,y-.088,.098,0x20ff8a,.011));
    targets.push(led(rack,x-.118,y-.088,.098,0xffb20b,.011));
    slots.push(tote(rack,`Storage bin ${i+1}`));
  }

  // 雙向入出庫滾筒輸送台與光電感測器。
  const conv = device(root,"infeed_conveyor"), rollers = [];
  for (const x of [-1.125,-.18]) for (const z of [-.208,.048]) foot(conv,x,z,.30);
  for (const z of [-.218,.058]) {
    box(conv,alu,-.674,.307,z,1.052,.075,.036);
    box(conv,steel,-.674,.309,z+.0185,1.045,.012,.003);
  }
  for (let i=0;i<21;i++) {
    const x=-1.174+i*.05;
    const g=group(conv,"Driven roller",x,.349,rackZ);
    cyl(g,inox,0,0,0,.021,.24,"z");
    box(g,belt,0,.0205,0,.006,.0015,.235);
    cyl(conv,steel,x,.35,.078,.009,.008,"z",8);
    rollers.push(g);
  }
  box(conv,steel,-.95,.211,-.08,.25,.089,.20);
  cyl(conv,blue,-.95,.211,.052,.059,.135,"z");
  for(let i=0;i<6;i++) cyl(conv,navy,-.95,.211,.006+i*.017,.064,.006,"z");
  const motorHub=cyl(conv,chrome,-.95,.211,.126,.031,.018,"z");
  box(motorHub,black,0,.006,0,.041,.009,.019);
  hazard(conv,-.678,.307,.08,.40);
  const inLamp=led(conv,-.34,.31,.081,0x21f39c);
  const outLamp=led(conv,-.39,.31,.081,0x43bbff);
  function sensor(id,x) {
    const g=device(root,id,x,0,0);
    box(g,steel,0,.389,-.224,.037,.153,.028);
    box(g,blue,0,.455,-.211,.047,.052,.049);
    cyl(g,black,0,.455,-.182,.016,.012,"z");
    return {lamp:led(g,0,.455,-.172,0xff3827,.011),g};
  }
  const pe=sensor("infeed_photoelectric",-.30), downstream=sensor("outfeed_ready_sensor",-1.05);
  const beamMat=material(0xff3021,0,.3);
  beamMat.transparent=true; beamMat.opacity=.48; beamMat.depthWrite=false;
  beamMat.emissive.setHex(0xff1700); beamMat.emissiveIntensity=1.3;
  const beam=cyl(pe.g,beamMat,0,.455,-.047,.002,.242,"z",8);
  beam.castShadow=false;
  const readyLamp=led(downstream.g,0,.422,-.17,0x35ff91);
  const incoming=tote(conv,"Infeed / discharge tote");

  // X 軸雙導軌、齒條與移動底座。
  const axis=device(root,"x_travel_axis");
  for (const x of [-.50,.09,.78,1.40]) for(const z of [.174,.427]) foot(axis,x,z,.116,.044);
  for (const z of [.174,.427]) {
    box(axis,steel,.45,.137,z,2.026,.044,.067);
    cyl(axis,chrome,.45,.168,z,.014,2.012,"x");
  }
  for(let i=0;i<9;i++) box(axis,alu,-.53+i*.245,.119,.30,.036,.034,.259);
  box(axis,black,.45,.142,.466,2.018,.032,.015);
  for(let i=0;i<=40;i++) box(axis,inox,-.53+i*.049,.146,.475,.003,i%5===0?.023:.012,.003);
  for(const x of [-.53,1.43]) box(axis,yellow,x,.185,.30,.039,.083,.319);
  const carriage=group(axis,"X · traversing carriage",X(0),0,0);
  for(const x of [-.132,.132]) for(const z of [.174,.427])
    box(carriage,blue,x,.187,z,.072,.041,.061);
  box(carriage,steel,0,.219,.30,.36,.046,.32);
  hazard(carriage,0,.219,.463,.336);
  const encoder=device(carriage,"x_position_encoder",-.123,.18,.476);
  box(encoder,navy,0,0,0,.078,.060,.043);
  cyl(encoder,chrome,0,0,.025,.023,.015,"z");
  const encoderLED=led(encoder,0,0,.036,0x00eaff,.009);
  const xMarker=box(axis,yellow,X(0),.142,.487,.011,.044,.007);
  const drive=device(carriage,"stacker_servo_drive",.104,.301,.428);
  box(drive,blue,0,0,0,.132,.135,.083);
  for(let i=0;i<7;i++) box(drive,navy,-.052+i*.017,0,.044,.007,.114,.012);
  const servoLamp=led(drive,-.041,.044,.055,0x29ff8b);
  const readyServo=led(drive,0,.044,.055,0x00ceff);
  const overload=led(drive,.041,.044,.055,0xff2012);
  const stillLamp=led(drive,0,-.042,.055,0xffce23);
  const xRun=led(carriage,-.121,.223,.468,0x39ddff);
  const zRun=led(carriage,.121,.223,.468,0x39ddff);

  // 雙柱升降機與三段伸縮式貨叉，局部 Z 負向為伸出方向。
  for(const s of [-1,1]) {
    const x=s*.17;
    box(carriage,alu,x,.71,.385,.043,.944,.055);
    box(carriage,steel,x,.71,.414,.009,.914,.004);
    cyl(carriage,chrome,x,.708,.34,.013,.938);
    box(carriage,steel,x,.261,.359,.059,.032,.113);
  }
  box(carriage,steel,0,1.176,.371,.39,.051,.108);
  cyl(carriage,blue,0,1.221,.37,.045,.185,"x");
  for(let i=0;i<8;i++) cyl(carriage,navy,-.075+i*.021,1.221,.37,.048,.005,"x");
  tube(carriage,hoseBlue,[[.14,.32,.435],[.185,.46,.448],[.19,1.10,.443],[.12,1.20,.414],[.08,1.22,.39]]);
  const lift=group(carriage,"Z · lifting crosshead",0,Y(100),0);
  for(const s of [-1,1]) box(lift,blue,s*.17,-.045,.34,.052,.117,.064);
  box(lift,navy,0,-.072,.343,.353,.045,.074);
  box(lift,steel,0,-.055,.276,.27,.033,.196);
  const midFork=group(lift,"Telescopic intermediate stage",0,0,aisleZ);
  const forks=group(lift,"Fork carriage",0,0,aisleZ);
  for(const s of [-1,1]) {
    box(midFork,alu,s*.057,-.035,0,.046,.021,.242);
    box(forks,orange,s*.057,-.012,0,.039,.024,.245);
    box(forks,chrome,s*.057,-.009,-.116,.04,.018,.018);
  }
  const carried=tote(forks,"Fork payload");
  const forkHome=led(lift,-.121,-.07,.385,0x27ff87);
  const forkEnd=led(lift,-.081,-.07,.385,0xffbd12);
  const forkFault=led(lift,.121,-.07,.385,0xff2010,.013);
  const brake=led(lift,.078,-.07,.385,0x26eaff);
  const liftFault=led(carriage,.15,1.174,.429,0xff2010,.014);
  const zValid=led(carriage,-.15,1.174,.429,0x24f1ff,.012);
  const zMarker=box(carriage,yellow,-.17,Y(100),.42,.044,.012,.009);

  // 操作盤與主機燈塔同步的盤面複示燈；不另建獨立燈塔。
  const panel=device(root,"operator_panel",-.957,0,.405);
  foot(panel,0,0,.63,.077);
  box(panel,steel,0,.723,0,.40,.245,.124);
  box(panel,alu,0,.723,.065,.385,.229,.009);
  box(panel,black,0,.756,.073,.347,.129,.013);
  const display=plaque(panel,0,.756,.081,.334,.115,"CELL-AI  /  AS·RS\nINITIALIZING","#061d29","#73f7dc");
  const buttons=[0x16ea65,0xff4020,0x40aaff,0xff2010,0xffc520].map((col,i)=>{
    const x=-.148+i*.074;
    cyl(panel,i===3?yellow:steel,x,.646,.079,i===3?.029:.023,.017,"z");
    return led(panel,x,.646,.093,col,i===3?.020:.015);
  });
  plaque(panel,0,.599,.071,.36,.021,"START      STOP      RESET      E-STOP      CLEAR");
  const signal=device(panel,"signal_tower",0,.867,0);
  box(signal,steel,0,0,0,.28,.056,.09);
  const tower=[0x21ff70,0xffbe0b,0xff261b].map((col,i)=>led(signal,-.095+i*.063,0,.047,col,.019));
  const buzzer=led(signal,.104,0,.047,0xff5c18,.014);
  for(let i=0;i<3;i++) box(signal,black,.066,-.010+i*.010,.047,.023,.004,.005);
  const alarmMat=material(0xff2419,.16,.3);
  alarmMat.emissive.setHex(0xff1600);
  const alarmRing=mesh(panel,geo("alarmRing",()=>new THREE.TorusGeometry(.029,.004,8,32)),alarmMat,.074,.646,.102);
  const io=group(panel,"SM 1221 DI8 / SM 1231 AI4",0,.499,.035);
  box(io,navy,0,0,0,.295,.123,.063);
  plaque(io,0,.035,.033,.278,.035,"SM 1221 DI8    |    SM 1231 AI4");
  const ioLED=Array.from({length:8},(_,i)=>led(io,-.119+i*.034,-.014,.034,0x45ff86,.006));
  const aiText=plaque(io,0,-.043,.034,.265,.023,"X 0000     Z 0100 mm","#071e27","#88f6ff");
  for(const [id,obj] of Object.entries(devices)) ctx.registerPickable(obj,id);

  let rollerAngle=0, clock=0, disposed=false;
  function showTote(t,present,id,x,y,z) {
    t.g.visible=!!present;
    if(!present) return;
    t.g.position.set(x,y,z);
    t.tag(`BX ${String(Math.trunc(num(id))).padStart(2,"0")}`);
  }
  function update(state,dt,elapsed) {
    if(disposed) return;
    const c=state?.world?.custom??{}, I=state?.plc?.inputs??{}, Q=state?.plc?.outputs??{};
    const q=(key,fallback=false)=>Q[key]??fallback;
    const input=(key,fallback=false)=>I[key]??fallback;
    const delta=clamp(num(dt,.0167),0,.1);
    clock=num(elapsed,clock+delta);
    const blink=Math.floor(clock*3)%2===0;
    const x=clamp(num(c.x_position_mm??c.x_mm??I.I_XPosition_mm),0,1200);
    const z=clamp(num(c.z_height_mm??c.z_mm??I.I_ZHeight_mm,100),100,560);
    const stroke=Math.max(1,num(c.fork_stroke_mm,350));
    const extension=clamp(num(c.fork_extension_mm??c.fork_position_mm,
      num(c.fork_extension_ratio??c.fork_extension,num(c.fork_extension_pct)/100)*stroke)/stroke,0,1);
    carriage.position.x=X(x); lift.position.y=Y(z);
    midFork.position.z=aisleZ-.175*extension;
    forks.position.z=aisleZ-.35*extension;
    xMarker.position.x=X(clamp(num(q("Q_XTarget_mm",c.x_target_mm)),0,1200));
    zMarker.position.y=Y(clamp(num(q("Q_ZTarget_mm",c.z_target_mm),100),100,560));
    const loaded=!!(c.fork_loaded??c.fork_load);
    showTote(carried,loaded,c.fork_box_id,0,0,0);
    const present=c.conveyor_box_present??c.infeed_box_present??c.infeed_pe;
    const cx=clamp(num(c.conveyor_box_x_mm,num(c.conveyor_box_position_mm,
      num(c.conveyor_box_progress)*600)-600),-600,0);
    showTote(incoming,present,c.conveyor_box_id,X(cx),Y(100),rackZ);
    const target=num(q("Q_TargetSlot",c.target_slot));
    let count=0;
    for(let i=0;i<6;i++) {
      const occupied=c.slot_occupied?.[i]??c.rack_slots?.[i]??c[`slot_${i+1}_occupied`]??
        c.plc_slot_occupied?.[i]??q(`Q_Slot${i+1}Occupied`);
      if(occupied) count++;
      const sx=clamp(num(c.slot_x_mm?.[i],(i%3+1)*400),400,1200);
      const sz=clamp(num(c.slot_z_mm?.[i],i<3?100:500),100,500);
      showTote(slots[i],occupied,c.slot_box_ids?.[i]??c[`slot_${i+1}_box_id`],X(sx),Y(sz),rackZ);
      slotLamps[i](occupied); targets[i](target===i+1&&blink);
    }
    const forward=q("Q_InfeedConveyor",c.cmd_infeed??c.infeed_running);
    const reverse=q("Q_OutfeedConveyor",c.cmd_outfeed??c.outfeed_running);
    const velocity=num(c.conveyor_velocity_mm_s,(Number(!!forward)-Number(!!reverse))*350);
    rollerAngle=(rollerAngle-velocity*.00125*delta/.021)%(PI*2);
    for(const r of rollers) r.rotation.z=rollerAngle;
    motorHub.rotation.y=rollerAngle;
    inLamp(forward); outLamp(reverse);
    const detected=input("I_InfeedPE",c.infeed_pe), ready=input("I_OutfeedReady",c.outfeed_ready);
    pe.lamp(detected); beam.visible=!detected; downstream.lamp(!ready); readyLamp(ready);
    const over=input("I_ServoOverload",c.servo_overload), jam=input("I_LiftJam",c.lift_jam);
    const home=input("I_ForkHome",c.fork_home??extension<.001);
    const forkError=!!(c.fork_not_retracted||c.fork_limit_conflict||(!home&&q("Q_XMoveEnable",c.cmd_x_move)));
    const xv=input("I_XEncoderValid",c.x_encoder_valid??true)&&!c.x_encoder_fault;
    const zv=input("I_ZEncoderValid",c.z_encoder_valid??true)&&!c.z_encoder_fault;
    const auto=q("Q_AutoRunning",c.auto_running), clear=q("Q_ClearActive",c.clear_active);
    const full=q("Q_RackFull",c.rack_full??count===6);
    const fault=!!(q("Q_AlarmActive",c.alarm_active)||over||jam||forkError||!xv||!zv||c.estop_latched);
    servoLamp(q("Q_ServoEnable",c.cmd_servo_enable??c.servo_enabled));
    readyServo(input("I_ServoReady",c.servo_ready)); overload(over);
    stillLamp(input("I_AxisStandstill",c.axis_standstill));
    xRun(q("Q_XMoveEnable",c.cmd_x_move??c.x_moving));
    zRun(q("Q_ZMoveEnable",c.cmd_z_move??c.z_moving));
    encoderLED(xv); zValid(zv); liftFault(jam||!zv);
    forkHome(home); forkEnd(input("I_ForkEnd",c.fork_end??extension>.999));
    forkFault(forkError); brake(q("Q_LiftBrakeRelease",c.cmd_brake_release??c.lift_brake_released));
    tower[0](q("Q_TowerGreen",!fault&&(clear?blink:auto&&!full)));
    tower[1](q("Q_TowerYellow",!fault&&(full||clear||!auto)));
    tower[2](fault||q("Q_TowerRed")); buzzer(q("Q_Buzzer",fault&&blink));
    alarmRing.visible=fault; alarmMat.emissiveIntensity=blink?2.2:.5;
    const pb=[input("I_StartPB"),input("I_StopOk",true),input("I_ResetPB"),
      input("I_EStopOk",!c.estop_latched),input("I_ClearRackPB",c.clear_rack_pb)];
    buttons[0](pb[0]||auto); buttons[1](!pb[1]); buttons[2](pb[2]);
    buttons[3](!pb[3]||fault); buttons[4](pb[4]||clear||(full&&blink));
    [...pb,detected,home,ready].forEach((v,i)=>ioLED[i](v));
    const code=num(q("Q_AlarmCode",c.alarm_code)), seq=num(q("Q_StateNo",c.state_no));
    const status=over?"SERVO OVERLOAD":jam?"LIFT JAM":forkError?"FORK LOCK":
      !xv||!zv?"ENCODER FAULT":fault?`ALARM ${code}`:clear?"CLEAR":full?"FULL":auto?"AUTO":"STANDBY";
    const motion=q("Q_ForkExtend",c.cmd_fork_extend)?"EXT":q("Q_ForkRetract",c.cmd_fork_retract)?"RET":"---";
    display(`${status}   S${seq}   ${count}/6\nBIN ${target}   ${motion}   C${num(q("Q_CycleCount",c.cycle_count))}`);
    aiText(`X ${Math.round(x)}   Z ${Math.round(z)} mm   ${xv&&zv?"OK":"ERR"}`);
  }

  function dispose() {
    if(disposed) return;
    disposed=true;
    if(typeof ctx.unregisterPickable==="function")
      for(const [id,obj] of Object.entries(devices)) ctx.unregisterPickable(obj,id);
    for(const g of geometries.values()) g.dispose();
    for(const m of owned) m.dispose();
    for(const t of textures) t.dispose();
    geometries.clear(); owned.clear(); textures.clear();
    root.removeFromParent(); root.clear();
  }
  update({},0,0);
  return { root, update, dispose };
}