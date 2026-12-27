---
name: threejs-industrial-cell
description: Generate studio-grade procedural Three.js 3D factory cell plugins (`cell_3d_plugin.js`) that hot-load into PLC Virtual Factory alongside the live S7-1200 Control Cabinet and Three-Color Stack Light.
---

# Three.js Industrial Cell Plugin Skill

Use this skill whenever generating a **brand-new, template-free 3D industrial production line** for `PLC_Virtual_Factory`.

## 1. Host Environment & Coordinate Contract

Your plugin does **NOT** create a `WebGLRenderer`, camera, lights, floor, Control Cabinet, or Tower Light — the `Three3DRenderer` host already provides studio lighting (`RoomEnvironment` + `PCFSoftShadowMap`), epoxy factory floor with hazard perimeter, and the live S7-1200 Rittal cabinet.

- **Metric Coordinate Mapping (Right-Handed Y-Up)**:
  - `tx = world_x - 2.0` (left-to-right across main cell, usable range `tx ∈ [-1.8, +2.3]`)
  - `ty = world_z` (vertical elevation, **floor is strictly `ty = 0.0`**, never float legs above `0.0` or clip below `0.0`)
  - `tz = world_y` (depth, usable range `tz ∈ [-0.55, +1.05]`, `+Z` faces the default camera)
- **Strict Exclusion Zones (DO NOT place machinery inside these boxes)**:
  - **Rittal Control Cabinet**: `tx ∈ [-1.75, -0.78]`, `tz ∈ [-1.35, -0.70]`
  - **Three-Color Stack Light**: `tx ∈ [-2.50, -2.05]`, `tz ∈ [-0.95, -0.50]`

## 2. Plugin Export Contract (`cell_3d_plugin.js`)

The plugin MUST define a single factory function (no external `import` statements; `THREE` and `ctx` are injected by the host):

```js
// Executed with arguments: (THREE, ctx) -> must return { root, update, dispose? }
function buildCustomCell(THREE, ctx) {
  const root = new THREE.Group();

  // Build procedural meshes using ctx.materials and ctx.toScenePos(wx, wy, wz)
  // Register clickable devices via ctx.registerPickable(meshOrGroup, deviceId)

  function update(state, dt, elapsed) {
    // Read live data from state.world.custom, state.plc.inputs, state.plc.outputs
  }

  return { root, update };
}
```

### Injected `ctx` Toolbox
- `ctx.toScenePos(wx, wy, wz)` → `THREE.Vector3(wx - 2.0, wz, wy)`
- `ctx.registerPickable(obj, deviceId)` → enables bidirectional 3D click ↔ bottom PLC Watch Table highlighting
- `ctx.materials` (pre-calibrated PBR materials matching the workshop studio):
  - `stainless` (brushed stainless steel, metalness 0.85, roughness 0.20)
  - `anodizedAlu` (Bosch/Festo T-slot aluminum extrusion, `#cfd6df`)
  - `darkSteel` (structural painted steel `#2d3542`)
  - `industrialBlue` (Siemens/Festo motor blue `#2563eb`)
  - `safetyOrange` (actuator/clamp accent `#ea580c`)
  - `safetyYellow` (hazard/guard accent `#eab308`)
  - `glass` (translucent polycarbonate/borosilicate)
  - `chrome` (mirror piston rods / linear rails, metalness 0.96, roughness 0.08)

## 3. Visual Quality Rules (Factory I/O / Festo Studio Standard)
1. **Zero external assets**: Never fetch `.glb`, `.png`, or external URLs. Use Three.js primitives (`BoxGeometry`, `CylinderGeometry`, `TubeGeometry`, `TorusGeometry`) + procedural `CanvasTexture` for crisp engraved nameplates or gauge faces.
2. **Every structure must be grounded**: All tables, gantry frames, pedestals, and skids must have visible leveling feet or base plates resting flush on `ty = 0.0`, with `castShadow = true` and `receiveShadow = true`.
3. **Industrial detail cues**: Add cable chains / pneumatic blue hoses (`TubeGeometry`), motor cooling housings, linear rail shafts (`chrome`), glowing status LEDs (`MeshStandardMaterial` with `emissiveIntensity: 2.2`), and hazard striping where appropriate.
4. **Live PLC visual feedback**: Every `Q_*` output and `I_*` sensor must produce an unmistakable visual cue in `update(state)` (e.g. moving axes, rotating shafts, closing gripper jaws, glowing sensor beams/LEDs, fault red rings).

## 4. Plant Scale Mode（大型廠區縮尺漫遊模式）

For multi-unit continuous-process sites (geothermal power plants, municipal water treatment trains, petrochemical tank farms, multi-cell lines), set `"scale_mode": "plant"` in `manifest.json`:

- **Expanded Metric Footprint**: `tx ∈ [-6.5, +6.5]`, `tz ∈ [-4.5, +4.5]`, floor strictly `ty = 0.0`.
- **Host Auto-Adaptation**: `Three3DRenderer` automatically expands the epoxy floor (`64×64 m`), activates a subtle metric plant grid, widens directional shadow frustum (`±12 m`), pushes fog out (`24–60 m`), and extends OrbitControls (`maxDistance = 26 m`) plus wider camera presets (`廠區總覽` / `廠區近景`).
- **Control Cabinet & Stack Light**: Keep exclusion zones clear (`tx ∈ [-1.75, -0.78], tz ∈ [-1.35, -0.70]` and `tx ∈ [-2.50, -2.05], tz ∈ [-0.95, -0.50]`) so the central PLC control station remains clearly visible at the front-left of the plant pad.
- **Process Instrumentation**: Pair analog AI/AQ channels (`scale`/`unit` in `rack.json`) with crisp `CanvasTexture` tank gauges/LCDs and `hud_metrics` (up to 4 KPI tiles) so continuous PID trends stay readable in the Waveform Monitor.

## 5. Verification Protocol (Self-Check Before Accepting)
1. **Closed-loop PLC check**: Run >= 200 closed-loop ticks with `PLC_ST_Auto` `VirtualPLC` verifying 0 ST errors and expected state transitions.
2. **Runtime & WebGL check**: Load in headless Playwright, verify 0 console errors and 0 WebGL warnings.
3. **Visual Audit (Vision-in-the-Loop)**: Capture a 1360×860 screenshot and verify:
   - Legs/bases touch the floor cleanly (no floating).
   - No overlap with the Rittal Control Cabinet or Stack Light.
   - Moving actuators and workpieces align cleanly with stations and sensors.
