import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { SceneState, WorkpieceState } from '../types/sceneState';
import { CameraPreset, ISceneRenderer, RendererCallbacks } from './ISceneRenderer';
import { getDeviceById } from '../config/deviceBindings';

interface SensorVisual {
  id: string;
  kind: 'photoelectric' | 'inductive';
  ledMat: THREE.MeshStandardMaterial;
  beamMesh?: THREE.Mesh;
  beamMat?: THREE.MeshBasicMaterial;
  haloMesh?: THREE.Mesh;
  haloMat?: THREE.MeshBasicMaterial;
}

interface ItemVisual {
  group: THREE.Group;
  kind: 'metal' | 'plastic';
  jamRing: THREE.Mesh;
  jamBeacon: THREE.Mesh;
}

interface ConveyorGeomParams {
  beltLen: number;
  pusherX: number;
  entryPeX: number;
  metalSensX: number;
  sortPeX: number;
  exitPeX: number;
}

interface CustomCellPluginInstance {
  root: THREE.Object3D;
  update?: (state: SceneState, dt: number, elapsed: number) => void;
  dispose?: () => void;
}

interface HwLedSpec {
  id: string;
  kind: string;
  index?: number;
  x: number;
  y: number;
  w: number;
  h: number;
  on?: string;
  alt?: string;
}

interface HwModelSpec {
  w: number;
  h: number;
  off: string;
  leds_img: string;
  leds: HwLedSpec[];
}

const DI_INDEX_TAGS = [
  'I_StartPB',
  'I_StopOk',
  'I_ResetPB',
  'I_EStopOk',
  'I_MotorOlOk',
  'I_EntryPE',
  'I_SortPE',
  'I_MetalSens',
  'I_ExitPE',
  'I_PusherRetLS',
  'I_PusherExtLS',
];

const DQ_INDEX_TAGS = [
  'Q_BeltMotor',
  'Q_PusherExtend',
  'Q_TowerGreen',
  'Q_TowerYellow',
  'Q_TowerRed',
  'Q_Buzzer',
];

/**
 * Factory I/O / Festo Studio-grade Three.js WebGL 3D Factory Cell Renderer.
 * Consumes standardized metric 3D SceneState JSON [x, y, z] directly:
 *   Three.js X = world.x - 2.0
 *   Three.js Y = world.z (vertical up, floor = 0)
 *   Three.js Z = world.y (-Z pusher rear, +Z Bin A front reject chute)
 */
export class Three3DRenderer implements ISceneRenderer {
  readonly mode = '3d' as const;

  private container: HTMLElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private rafId: number | null = null;
  private callbacks: RendererCallbacks = {};

  private latestState: SceneState | null = null;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0 };

  // Dynamic scene parts
  private beltTex: THREE.CanvasTexture | null = null;
  private rollers: THREE.Mesh[] = [];
  private motorFan: THREE.Object3D | null = null;
  private motorBodyMat: THREE.MeshStandardMaterial | null = null;

  private pusherRodGroup: THREE.Group | null = null;
  private pusherSolenoidLedMat: THREE.MeshStandardMaterial | null = null;
  private pusherRetLedMat: THREE.MeshStandardMaterial | null = null;
  private pusherExtLedMat: THREE.MeshStandardMaterial | null = null;
  private pusherJamRing: THREE.Mesh | null = null;

  private sensorVisuals = new Map<string, SensorVisual>();

  private towerRedMat: THREE.MeshStandardMaterial | null = null;
  private towerYellowMat: THREE.MeshStandardMaterial | null = null;
  private towerGreenMat: THREE.MeshStandardMaterial | null = null;
  private towerLightPoint: THREE.PointLight | null = null;
  private buzzerRing: THREE.Mesh | null = null;

  private itemsGroup: THREE.Group | null = null;
  private itemMap = new Map<string, ItemVisual>();
  private metalBoxGeo: THREE.BoxGeometry | null = null;
  private metalTopMat: THREE.MeshStandardMaterial | null = null;
  private metalSideMat: THREE.MeshStandardMaterial | null = null;
  private plasticTopMat: THREE.MeshStandardMaterial | null = null;
  private plasticSideMat: THREE.MeshStandardMaterial | null = null;

  private targetCamPos: THREE.Vector3 | null = null;
  private targetOrbit: THREE.Vector3 | null = null;
  private clock = new THREE.Clock();

  // 3D Control Cabinet + Live S7-1200 PLC Front Texture + Field Wiring
  private cabinetDoorPivot: THREE.Group | null = null;
  private cabinetDoorOpen = true;
  private safetyRelayLedMat: THREE.MeshStandardMaterial | null = null;
  private plcFaceCanvas: HTMLCanvasElement | null = null;
  private plcFaceCtx: CanvasRenderingContext2D | null = null;
  private plcFaceTex: THREE.CanvasTexture | null = null;
  private plcModelSpec: HwModelSpec | null = null;
  private plcOffImg: HTMLImageElement | null = null;
  private plcLedsImg: HTMLImageElement | null = null;
  private plcLedSignature = '';

  private wiringGroup: THREE.Group | null = null;
  private wireMats = new Map<string, THREE.MeshStandardMaterial>();

  // Bidirectional Device Picking & 3D Highlight Beacon
  private pickableDevices: THREE.Object3D[] = [];
  private selectedDeviceId: string | null = null;
  private selectionBeacon: THREE.Group | null = null;
  private selectionRing: THREE.Mesh | null = null;
  private selectionPin: THREE.Mesh | null = null;
  private lastProjX = -9999;
  private lastProjY = -9999;
  private lastProjVisible = false;

  // Scene Switch Containers (Conveyor Sorting Cell vs Industrial Tank Level Cell)
  private conveyorCellGroup: THREE.Group | null = null;
  private conveyorStaticGroup: THREE.Group | null = null;
  private conveyorLayoutSig = '';
  private conveyorPickables: THREE.Object3D[] = [];
  private tankCellGroup: THREE.Group | null = null;
  private tankLiquidMesh: THREE.Mesh | null = null;
  private tankMixerShaft: THREE.Group | null = null;
  private tankPumpBodyMat: THREE.MeshStandardMaterial | null = null;
  private tankInletPipeMat: THREE.MeshStandardMaterial | null = null;
  private tankDrainPipeMat: THREE.MeshStandardMaterial | null = null;
  private tankValveHandle: THREE.Object3D | null = null;
  private tankHighFloatGroup: THREE.Group | null = null;
  private tankLowFloatGroup: THREE.Group | null = null;
  private tankHighFloatLedMat: THREE.MeshStandardMaterial | null = null;
  private tankLowFloatLedMat: THREE.MeshStandardMaterial | null = null;
  private tankLevelTxLedMat: THREE.MeshStandardMaterial | null = null;

  // Dynamic Custom 3D Skill Plugin Host (template-free cells loaded at runtime)
  private customCellGroup: THREE.Group | null = null;
  private customPluginUrlLoaded: string | null = null;
  private customPluginLoadingUrl: string | null = null;
  private customPluginInstance: CustomCellPluginInstance | null = null;
  private customPickables: THREE.Object3D[] = [];
  private customPluginMaterials: Record<string, THREE.Material> | null = null;
  private scaleMode: 'cell' | 'plant' = 'cell';
  private keyLight: THREE.DirectionalLight | null = null;
  private floorMesh: THREE.Mesh | null = null;
  private hazardGroup: THREE.Group | null = null;
  private plantGrid: THREE.GridHelper | null = null;

  private toScenePos(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x - 2.0, z, y);
  }

  mount(container: HTMLElement, callbacks?: RendererCallbacks): void {
    this.container = container;
    this.callbacks = callbacks || {};
    container.innerHTML = '';

    const w = container.clientWidth || 960;
    const h = container.clientHeight || 560;

    // Renderer
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    // Scene & Studio Environment
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dfe5ec');
    scene.fog = new THREE.Fog('#dfe5ec', 11, 26);
    this.scene = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem = pmrem;
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.envRT = envRT;
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.65;

    // Camera ??wide studio isometric framing showing tower light, infeed arch, pusher, Bin A & Bin B
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 60);
    camera.position.set(-1.55, 2.85, 4.35);
    this.camera = camera;

    // OrbitControls
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0.0, 0.82, 0.02);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 1.4;
    controls.maxDistance = 10.5;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.update();
    this.controls = controls;

    // Studio Lighting
    const hemi = new THREE.HemisphereLight('#f8fafc', '#94a3b8', 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#fffbf0', 1.65);
    keyLight.position.set(3.2, 6.4, 4.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 16;
    const d = 4.2;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.radius = 3;
    scene.add(keyLight);
    this.keyLight = keyLight;

    const rimLight = new THREE.DirectionalLight('#c7e2ff', 0.55);
    rimLight.position.set(-4.5, 3.0, -3.5);
    scene.add(rimLight);

    // Build Shared Factory Infrastructure + Switchable Scene Cells
    this.buildWorkshopFloor(scene);
    this.conveyorCellGroup = new THREE.Group();
    scene.add(this.conveyorCellGroup);
    this.conveyorStaticGroup = new THREE.Group();
    this.conveyorCellGroup.add(this.conveyorStaticGroup);
    this.initWorkpieceTemplates(this.conveyorCellGroup as unknown as THREE.Scene);
    this.rebuildConveyorCell({
      beltLen: 4.0,
      pusherX: 2.0,
      entryPeX: 0.45,
      metalSensX: 1.75,
      sortPeX: 2.0,
      exitPeX: 3.55,
    });

    this.tankCellGroup = new THREE.Group();
    this.tankCellGroup.visible = false;
    scene.add(this.tankCellGroup);
    this.buildTankLevelCell(this.tankCellGroup);

    this.customCellGroup = new THREE.Group();
    this.customCellGroup.visible = false;
    scene.add(this.customCellGroup);

    this.buildTowerLight(scene);
    this.buildControlCabinet(scene);
    this.buildSelectionBeacon(scene);
    this.loadPlcFrontTextures();

    // Interaction events
    renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    renderer.domElement.addEventListener('pointerup', this.onPointerUp);

    this.startLoop();
  }

  private applyScaleMode(mode: 'cell' | 'plant'): void {
    if (this.scaleMode === mode) return;
    this.scaleMode = mode;
    const isPlant = mode === 'plant';
    if (this.scene) {
      this.scene.fog = new THREE.Fog('#dfe5ec', isPlant ? 24 : 11, isPlant ? 60 : 26);
    }
    if (this.camera) {
      this.camera.far = isPlant ? 110 : 60;
      this.camera.updateProjectionMatrix();
    }
    if (this.controls) {
      this.controls.maxDistance = isPlant ? 26.0 : 10.5;
      this.controls.update();
    }
    if (this.keyLight) {
      const d = isPlant ? 11.5 : 4.2;
      this.keyLight.shadow.camera.left = -d;
      this.keyLight.shadow.camera.right = d;
      this.keyLight.shadow.camera.top = d;
      this.keyLight.shadow.camera.bottom = -d;
      this.keyLight.shadow.camera.far = isPlant ? 30 : 16;
      this.keyLight.shadow.camera.updateProjectionMatrix();
    }
    if (this.floorMesh) {
      const s = isPlant ? 64 / 28 : 1;
      this.floorMesh.scale.set(s, s, 1);
    }
    if (this.hazardGroup) this.hazardGroup.visible = !isPlant;
    if (this.plantGrid) this.plantGrid.visible = isPlant;
    this.setCameraPreset('iso');
  }

  setCameraPreset(preset: CameraPreset): void {
    const isPlant = this.scaleMode === 'plant';
    if (preset === 'iso') {
      this.targetCamPos = isPlant
        ? new THREE.Vector3(-4.2, 6.2, 10.5)
        : new THREE.Vector3(-1.55, 2.85, 4.35);
      this.targetOrbit = isPlant
        ? new THREE.Vector3(0.0, 1.1, 0.0)
        : new THREE.Vector3(0.0, 0.82, 0.02);
    } else if (preset === 'sorter') {
      this.targetCamPos = isPlant
        ? new THREE.Vector3(1.6, 2.6, 4.8)
        : new THREE.Vector3(0.55, 1.55, 1.95);
      this.targetOrbit = new THREE.Vector3(0.0, 0.88, 0.05);
    } else if (preset === 'cabinet') {
      this.cabinetDoorOpen = true;
      this.targetCamPos = new THREE.Vector3(-1.26, 1.12, 0.22);
      this.targetOrbit = new THREE.Vector3(-1.26, 1.04, -1.04);
    } else if (preset === 'top') {
      this.targetCamPos = isPlant
        ? new THREE.Vector3(0.0, 14.0, 0.8)
        : new THREE.Vector3(0.0, 5.4, 0.45);
      this.targetOrbit = new THREE.Vector3(0.0, 0.82, 0.05);
    } else if (preset === 'side') {
      this.targetCamPos = isPlant
        ? new THREE.Vector3(0.0, 3.0, 12.0)
        : new THREE.Vector3(0.0, 1.45, 4.65);
      this.targetOrbit = new THREE.Vector3(0.0, 0.85, 0.0);
    }
  }

  setCabinetDoorOpen(open: boolean): void {
    this.cabinetDoorOpen = open;
  }

  setShowWiring(show: boolean): void {
    if (this.wiringGroup) {
      this.wiringGroup.visible = show;
    }
  }

  setSelectedDevice(deviceId: string | null): void {
    this.selectedDeviceId = deviceId;
    if (!this.selectionBeacon) return;
    if (!deviceId) {
      this.selectionBeacon.visible = false;
      this.callbacks.onAnchorProjected?.(null);
      return;
    }
    const dev = getDeviceById(deviceId);
    if (!dev) {
      this.selectionBeacon.visible = false;
      this.callbacks.onAnchorProjected?.(null);
      return;
    }
    const pos = this.toScenePos(dev.worldAnchor[0], dev.worldAnchor[1], dev.worldAnchor[2]);
    this.selectionBeacon.position.copy(pos);
    const scaleR = dev.highlightRadius / 0.24;
    if (this.selectionRing) {
      this.selectionRing.scale.set(scaleR, scaleR, 1);
    }
    this.selectionBeacon.visible = true;
    this.lastProjX = -9999; // force immediate HUD projection update
  }

  focusDevice(deviceId: string): void {
    const dev = getDeviceById(deviceId);
    if (!dev) return;
    if (deviceId === 'control_cabinet') {
      this.setCameraPreset('cabinet');
      return;
    }
    const tgt = this.toScenePos(dev.worldAnchor[0], dev.worldAnchor[1], dev.worldAnchor[2]);
    this.targetOrbit = tgt.clone();
    this.targetCamPos = new THREE.Vector3(tgt.x - 0.35, Math.max(1.35, tgt.y + 0.85), tgt.z + 1.65);
  }

  resize(width: number, height: number): void {
    const w = Math.max(240, Math.floor(width));
    const h = Math.max(200, Math.floor(height));
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    if (this.renderer) {
      this.renderer.setSize(w, h);
    }
  }

  render(state: SceneState): void {
    this.latestState = state;
    this.syncStateToScene(state);
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.renderer) {
      this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
      this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
    this.controls?.dispose();
    this.pmrem?.dispose();
    this.envRT?.dispose();
    this.beltTex?.dispose();
    this.plcFaceTex?.dispose();
    this.clearCustomPlugin();
    if (this.customPluginMaterials) {
      for (const m of Object.values(this.customPluginMaterials)) {
        m.dispose();
      }
      this.customPluginMaterials = null;
    }
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
    this.itemMap.clear();
    this.sensorVisuals.clear();
    this.pickableDevices = [];
  }

  private onPointerDown = (ev: PointerEvent) => {
    this.pointerDownPos = { x: ev.clientX, y: ev.clientY };
    // User manually grabs camera -> cancel preset glide
    this.targetCamPos = null;
    this.targetOrbit = null;
  };

  private onPointerUp = (ev: PointerEvent) => {
    if (!this.renderer || !this.camera) return;
    const dist = Math.hypot(ev.clientX - this.pointerDownPos.x, ev.clientY - this.pointerDownPos.y);
    if (dist > 6) return; // was an orbit drag, not a click

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    // 1. Check workpieces first (click workpiece -> toggle jam)
    if (this.itemsGroup && this.callbacks.onItemClick) {
      const hits = this.raycaster.intersectObjects(this.itemsGroup.children, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0].object;
        while (obj && !obj.userData?.itemId) {
          obj = obj.parent;
        }
        if (obj?.userData?.itemId) {
          this.callbacks.onItemClick(String(obj.userData.itemId));
          return;
        }
      }
    }

    // 2. Check interactive factory devices (only currently visible scene devices)
    const visibleDevices = this.pickableDevices.filter((obj) => {
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (!cur.visible) return false;
        cur = cur.parent;
      }
      return true;
    });
    if (visibleDevices.length > 0 && this.callbacks.onDeviceClick) {
      const devHits = this.raycaster.intersectObjects(visibleDevices, true);
      if (devHits.length > 0) {
        let obj: THREE.Object3D | null = devHits[0].object;
        while (obj && !obj.userData?.deviceId) {
          obj = obj.parent;
        }
        if (obj?.userData?.deviceId) {
          this.callbacks.onDeviceClick(String(obj.userData.deviceId));
          return;
        }
      }
    }
  };

  private startLoop() {
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, this.clock.getDelta());
      const elapsed = this.clock.elapsedTime;

      if (this.targetCamPos && this.targetOrbit && this.camera && this.controls) {
        this.camera.position.lerp(this.targetCamPos, Math.min(1, dt * 6));
        this.controls.target.lerp(this.targetOrbit, Math.min(1, dt * 6));
        if (
          this.camera.position.distanceTo(this.targetCamPos) < 0.02 &&
          this.controls.target.distanceTo(this.targetOrbit) < 0.02
        ) {
          this.targetCamPos = null;
          this.targetOrbit = null;
        }
      }

      // Smoothly animate cabinet door hinge
      if (this.cabinetDoorPivot) {
        const targetAngle = this.cabinetDoorOpen ? -1.72 : 0.0;
        this.cabinetDoorPivot.rotation.y +=
          (targetAngle - this.cabinetDoorPivot.rotation.y) * Math.min(1, dt * 7);
      }

      // Subtle animated feedback on active buzzer & jammed rings
      if (this.buzzerRing && this.buzzerRing.visible) {
        const s = 1 + ((elapsed * 2.2) % 1) * 1.4;
        this.buzzerRing.scale.set(s, s, 1);
        (this.buzzerRing.material as THREE.MeshBasicMaterial).opacity =
          Math.max(0, 0.75 * (1 - ((elapsed * 2.2) % 1)));
      }
      if (this.pusherJamRing && this.pusherJamRing.visible) {
        const pulse = 0.55 + 0.45 * Math.sin(elapsed * 9);
        (this.pusherJamRing.material as THREE.MeshBasicMaterial).opacity = pulse;
      }
      for (const vis of this.itemMap.values()) {
        if (vis.jamRing.visible) {
          const pulse = 0.5 + 0.5 * Math.sin(elapsed * 9);
          (vis.jamRing.material as THREE.MeshBasicMaterial).opacity = pulse;
          vis.jamBeacon.position.y = 0.14 + Math.sin(elapsed * 6) * 0.015;
        }
      }

      this.controls?.update();

      // Drive hot-loaded custom 3D cell plugin at 60 FPS
      if (this.customCellGroup?.visible && this.customPluginInstance?.update && this.latestState) {
        try {
          this.customPluginInstance.update(this.latestState, dt, elapsed);
        } catch (err) {
          console.error('[CustomCellPlugin] update error:', err);
        }
      }

      if (this.selectionBeacon && this.selectionBeacon.visible && this.camera && this.renderer) {
        const pulse = 1 + 0.1 * Math.sin(elapsed * 5.5);
        if (this.selectionRing) {
          this.selectionRing.rotation.z = elapsed * 0.9;
        }
        if (this.selectionPin) {
          this.selectionPin.position.y = 0.28 + Math.sin(elapsed * 4.5) * 0.03;
          this.selectionPin.scale.setScalar(pulse);
        }
        if (this.callbacks.onAnchorProjected) {
          const anchorWorld = this.selectionBeacon.position.clone().add(new THREE.Vector3(0, 0.36, 0));
          anchorWorld.project(this.camera);
          const cw = this.renderer.domElement.clientWidth || 1;
          const ch = this.renderer.domElement.clientHeight || 1;
          const sx = Math.round(((anchorWorld.x + 1) / 2) * cw);
          const sy = Math.round(((-anchorWorld.y + 1) / 2) * ch);
          const vis = anchorWorld.z < 1 && sx >= 0 && sx <= cw && sy >= 0 && sy <= ch;
          if (Math.abs(sx - this.lastProjX) >= 2 || Math.abs(sy - this.lastProjY) >= 2 || vis !== this.lastProjVisible) {
            this.lastProjX = sx;
            this.lastProjY = sy;
            this.lastProjVisible = vis;
            this.callbacks.onAnchorProjected({ x: sx, y: sy, visible: vis });
          }
        }
      }

      if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }
    };
    tick();
  }

  // ---- Procedural Textures ----
  private createFloorTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 512;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#cfd6de';
    ctx.fillRect(0, 0, 512, 512);

    // Subtle epoxy floor micro-speckle
    for (let i = 0; i < 2400; i++) {
      const x = (i * 97) % 512;
      const y = (i * 223) % 512;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(100,116,139,0.09)';
      ctx.fillRect(x, y, 2, 2);
    }

    // Tile joint lines
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 510, 510);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(256, 0);
    ctx.lineTo(256, 512);
    ctx.moveTo(0, 256);
    ctx.lineTo(512, 256);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(16, 16);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createBeltTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#252a32';
    ctx.fillRect(0, 0, 256, 256);

    // Molded dark rubber cleats/ribs
    for (let x = 0; x < 256; x += 32) {
      ctx.fillStyle = '#1b1f26';
      ctx.fillRect(x, 0, 6, 256);
      ctx.fillStyle = '#323944';
      ctx.fillRect(x + 6, 0, 3, 256);
    }
    // Subtle center tracking strip
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.fillRect(0, 122, 256, 12);

    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(10, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createHazardTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#1f2937';
    for (let x = -64; x < 320; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 24, 0);
      ctx.lineTo(x - 10, 64);
      ctx.lineTo(x - 34, 64);
      ctx.closePath();
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(14, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createWorkpieceTopTexture(kind: 'metal' | 'plastic'): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    if (kind === 'metal') {
      const g = ctx.createLinearGradient(0, 0, 256, 256);
      g.addColorStop(0, '#dde3ea');
      g.addColorStop(0.5, '#b6c0cc');
      g.addColorStop(1, '#cfd7e0');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
      // Brushed hairline streaks
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      for (let y = 0; y < 256; y += 3) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(256, y);
        ctx.stroke();
      }
      // Chamfer border & corner bolts
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 10;
      ctx.strokeRect(12, 12, 232, 232);
      for (const [bx, by] of [[32, 32], [224, 32], [32, 224], [224, 224]]) {
        ctx.beginPath();
        ctx.arc(bx, by, 9, 0, Math.PI * 2);
        ctx.fillStyle = '#475569';
        ctx.fill();
      }
      ctx.fillStyle = '#1e293b';
      ctx.font = 'bold 84px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Fe', 128, 132);
    } else {
      ctx.fillStyle = '#d96b1f';
      ctx.fillRect(0, 0, 256, 256);
      // Molded plastic lid recess
      ctx.fillStyle = '#c45b14';
      ctx.fillRect(24, 24, 208, 208);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 6;
      ctx.strokeRect(20, 20, 216, 216);
      // Structural ribs
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(24, 52, 208, 10);
      ctx.fillRect(24, 194, 208, 10);

      ctx.fillStyle = '#fff7ed';
      ctx.font = 'bold 80px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('PL', 128, 132);
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  // ---- Factory Cell Builders ----
  private buildWorkshopFloor(scene: THREE.Scene) {
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.createFloorTexture(),
      roughness: 0.72,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(28, 28), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
    this.floorMesh = floor;

    // Metric grid visible in Plant Scale Mode
    const grid = new THREE.GridHelper(32, 32, '#94a3b8', '#cbd5e1');
    grid.position.y = 0.003;
    grid.visible = false;
    scene.add(grid);
    this.plantGrid = grid;

    // Safety perimeter marking around single-cell stations
    const hazardGroup = new THREE.Group();
    const hazardMat = new THREE.MeshBasicMaterial({ map: this.createHazardTexture() });
    const stripW = 0.06;
    const minX = -2.65, maxX = 2.95, minZ = -1.25, maxZ = 1.35;
    const addStrip = (cx: number, cz: number, w: number, h: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), hazardMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(cx, 0.002, cz);
      hazardGroup.add(m);
    };
    addStrip((minX + maxX) / 2, minZ, maxX - minX, stripW);
    addStrip((minX + maxX) / 2, maxZ, maxX - minX, stripW);
    addStrip(minX, (minZ + maxZ) / 2, stripW, maxZ - minZ);
    addStrip(maxX, (minZ + maxZ) / 2, stripW, maxZ - minZ);
    scene.add(hazardGroup);
    this.hazardGroup = hazardGroup;
  }

  private rebuildConveyorCell(params: ConveyorGeomParams) {
    if (!this.conveyorStaticGroup) return;
    const sig = `${params.beltLen.toFixed(2)}|${params.pusherX.toFixed(2)}|${params.entryPeX.toFixed(2)}|${params.metalSensX.toFixed(2)}|${params.sortPeX.toFixed(2)}|${params.exitPeX.toFixed(2)}`;
    if (sig === this.conveyorLayoutSig) return;
    this.conveyorLayoutSig = sig;

    // Remove previous conveyor pickables from shared list
    if (this.conveyorPickables.length > 0) {
      const drop = new Set(this.conveyorPickables);
      this.pickableDevices = this.pickableDevices.filter((o) => !drop.has(o));
      this.conveyorPickables = [];
    }

    // Clear previous static conveyor meshes
    while (this.conveyorStaticGroup.children.length > 0) {
      this.conveyorStaticGroup.remove(this.conveyorStaticGroup.children[0]);
    }
    this.rollers = [];
    this.sensorVisuals.clear();
    this.wireMats.clear();
    this.beltTex?.dispose();

    const beforeLen = this.pickableDevices.length;
    const host = this.conveyorStaticGroup as unknown as THREE.Scene;
    this.buildConveyorAssembly(host, params);
    this.buildInfeedArch(host);
    this.buildChutesAndBins(host, params);
    this.buildPneumaticPusher(host, params);
    this.buildSensors(host, params);
    this.buildFieldWiring(host, params);
    this.conveyorPickables = this.pickableDevices.slice(beforeLen);
  }

  private buildConveyorAssembly(scene: THREE.Scene, params: ConveyorGeomParams) {
    const group = new THREE.Group();
    const beltLen = params.beltLen;
    const beltCenterTx = -2.0 + beltLen / 2;
    const beltStartTx = -2.0;
    const beltEndTx = -2.0 + beltLen;
    const pusherTx = params.pusherX - 2.0;
    const beltWid = 0.50;
    const beltTopY = 0.85;
    const bedThick = 0.11;

    const aluMat = new THREE.MeshStandardMaterial({
      color: '#cfd6df',
      metalness: 0.72,
      roughness: 0.28,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: '#2d3542',
      metalness: 0.55,
      roughness: 0.42,
    });
    const stainlessMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      metalness: 0.88,
      roughness: 0.18,
    });

    // Moving rubber belt surface
    this.beltTex = this.createBeltTexture();
    this.beltTex.repeat.set((beltLen / 4.0) * 10, 1);
    const beltMat = new THREE.MeshStandardMaterial({
      map: this.beltTex,
      roughness: 0.82,
      metalness: 0.06,
    });
    const beltMesh = new THREE.Mesh(
      new THREE.BoxGeometry(beltLen - 0.04, 0.025, beltWid - 0.04),
      beltMat
    );
    beltMesh.position.set(beltCenterTx, beltTopY - 0.0125, 0);
    beltMesh.receiveShadow = true;
    beltMesh.castShadow = true;
    group.add(beltMesh);

    // Under-bed steel tray
    const bed = new THREE.Mesh(
      new THREE.BoxGeometry(beltLen - 0.08, bedThick - 0.025, beltWid - 0.04),
      darkSteelMat
    );
    bed.position.set(beltCenterTx, beltTopY - 0.025 - (bedThick - 0.025) / 2, 0);
    bed.castShadow = true;
    bed.receiveShadow = true;
    group.add(bed);

    // Anodized extruded aluminum side rails + T-slot groove
    for (const side of [-1, 1]) {
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(beltLen + 0.04, bedThick + 0.03, 0.042),
        aluMat
      );
      rail.position.set(beltCenterTx, beltTopY - bedThick / 2 + 0.005, side * (beltWid / 2 + 0.01));
      rail.castShadow = true;
      rail.receiveShadow = true;
      group.add(rail);

      const groove = new THREE.Mesh(
        new THREE.BoxGeometry(beltLen + 0.042, 0.018, 0.006),
        darkSteelMat
      );
      groove.position.set(beltCenterTx, beltTopY - bedThick / 2 + 0.005, side * (beltWid / 2 + 0.031));
      group.add(groove);
    }

    // Stainless guide rails above belt (dynamic cutout around pusherTx)
    const addGuideBar = (xStart: number, xEnd: number, zPos: number) => {
      const len = xEnd - xStart;
      if (len < 0.16) return;
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, len, 12), stainlessMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set((xStart + xEnd) / 2, beltTopY + 0.065, zPos);
      bar.castShadow = true;
      group.add(bar);

      for (const px of [xStart + 0.08, xEnd - 0.08]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.085, 10), darkSteelMat);
        post.position.set(px, beltTopY + 0.025, zPos + (zPos > 0 ? 0.015 : -0.015));
        group.add(post);
      }
    };
    addGuideBar(beltStartTx + 0.05, pusherTx - 0.26, -beltWid / 2 + 0.01);
    addGuideBar(pusherTx + 0.26, beltEndTx - 0.05, -beltWid / 2 + 0.01);
    addGuideBar(beltStartTx + 0.05, pusherTx - 0.32, beltWid / 2 - 0.01);
    addGuideBar(pusherTx + 0.32, beltEndTx - 0.05, beltWid / 2 - 0.01);

    // End Drive Drums / Rollers
    for (const rx of [beltStartTx, beltEndTx]) {
      const roller = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.055, beltWid - 0.02, 20),
        stainlessMat
      );
      roller.rotation.x = Math.PI / 2;
      roller.position.set(rx, beltTopY - 0.055, 0);
      roller.castShadow = true;
      group.add(roller);
      this.rollers.push(roller);
    }

    // Structural Support Legs + Cross Braces + Leveling Feet (evenly distributed across beltLen)
    const legH = beltTopY - bedThick;
    const legCount = beltLen >= 4.6 ? 5 : 4;
    const legStart = beltStartTx + 0.25;
    const legEnd = beltEndTx - 0.25;
    const legXs: number[] = [];
    for (let i = 0; i < legCount; i++) {
      legXs.push(legStart + ((legEnd - legStart) * i) / (legCount - 1));
    }
    for (const lx of legXs) {
      for (const side of [-1, 1]) {
        const lz = side * (beltWid / 2 + 0.01);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.055, legH, 0.055), aluMat);
        leg.position.set(lx, legH / 2, lz);
        leg.castShadow = true;
        leg.receiveShadow = true;
        group.add(leg);

        const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.024, 16), darkSteelMat);
        foot.position.set(lx, 0.012, lz);
        foot.receiveShadow = true;
        group.add(foot);
      }
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, beltWid), aluMat);
      tie.position.set(lx, 0.24, 0);
      tie.castShadow = true;
      group.add(tie);
    }
    // Longitudinal lower frame bars
    const longLen = legEnd - legStart + 0.04;
    for (const side of [-1, 1]) {
      const longBar = new THREE.Mesh(new THREE.BoxGeometry(longLen, 0.036, 0.036), aluMat);
      longBar.position.set((legStart + legEnd) / 2, 0.24, side * (beltWid / 2 + 0.01));
      group.add(longBar);
    }

    // 3-Phase Induction Drive Motor + Gearbox at infeed (+Z side)
    const motorGroup = new THREE.Group();
    motorGroup.position.set(-1.55, beltTopY - 0.14, beltWid / 2 + 0.18);

    const gearbox = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), darkSteelMat);
    gearbox.castShadow = true;
    motorGroup.add(gearbox);

    this.motorBodyMat = new THREE.MeshStandardMaterial({
      color: '#2563eb', // Siemens / industrial blue motor housing
      metalness: 0.45,
      roughness: 0.35,
    });
    const motorCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.088, 0.24, 20),
      this.motorBodyMat
    );
    motorCyl.rotation.z = Math.PI / 2;
    motorCyl.position.set(0.19, 0, 0);
    motorCyl.castShadow = true;
    motorGroup.add(motorCyl);

    // Terminal box on top of motor
    const termBox = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.055, 0.08), darkSteelMat);
    termBox.position.set(0.18, 0.10, 0);
    motorGroup.add(termBox);

    // Rotating cooling fan indicator on motor tail
    const fanGroup = new THREE.Group();
    fanGroup.position.set(0.315, 0, 0);
    const bladeMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.6, roughness: 0.3 });
    for (let i = 0; i < 4; i++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.12, 0.022), bladeMat);
      b.rotation.x = (i * Math.PI) / 4;
      fanGroup.add(b);
    }
    motorGroup.add(fanGroup);
    this.motorFan = fanGroup;

    group.add(motorGroup);
    group.userData = { deviceId: 'conveyor' };
    this.pickableDevices.push(group);
    scene.add(group);
  }

  private buildInfeedArch(scene: THREE.Scene) {
    const g = new THREE.Group();
    const archMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.55, roughness: 0.35 });
    const accentMat = new THREE.MeshStandardMaterial({ color: '#0284c7', metalness: 0.3, roughness: 0.4 });
    const x = -1.96;

    for (const side of [-1, 1]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.36, 0.05), archMat);
      col.position.set(x, 0.85 + 0.18, side * 0.27);
      col.castShadow = true;
      g.add(col);
    }
    const header = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.60), accentMat);
    header.position.set(x, 0.85 + 0.36, 0);
    header.castShadow = true;
    g.add(header);
    scene.add(g);
  }

  private buildChutesAndBins(scene: THREE.Scene, params: ConveyorGeomParams) {
    const stainlessMat = new THREE.MeshStandardMaterial({
      color: '#d8e0e8',
      metalness: 0.82,
      roughness: 0.22,
    });
    const darkTrimMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      metalness: 0.5,
      roughness: 0.4,
    });

    // Reject Ramp from Belt aligned directly with pusherX
    const rampLen = 0.42;
    const rampGroup = new THREE.Group();
    rampGroup.position.set(params.pusherX - 2.0, 0.78, 0.40);
    rampGroup.rotation.x = 0.28;

    const rampPlate = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.018, rampLen), stainlessMat);
    rampPlate.receiveShadow = true;
    rampPlate.castShadow = true;
    rampGroup.add(rampPlate);

    for (const side of [-1, 1]) {
      const lip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.065, rampLen), stainlessMat);
      lip.position.set(side * 0.19, 0.035, 0);
      rampGroup.add(lip);
    }
    scene.add(rampGroup);

    // Helper for industrial collection tote bin
    const makeBin = (deviceId: string, wx: number, wy: number, color: string) => {
      const binGroup = new THREE.Group();
      binGroup.userData = { deviceId };
      const pos = this.toScenePos(wx, wy, 0);
      binGroup.position.set(pos.x, 0, pos.z);

      const binMat = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.48,
        metalness: 0.15,
      });
      const w = 0.54, d = 0.54, h = 0.46;
      const standH = 0.24;

      // Steel pallet stand under bin
      const stand = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, standH, d + 0.04), darkTrimMat);
      stand.position.y = standH / 2;
      stand.castShadow = true;
      stand.receiveShadow = true;
      binGroup.add(stand);

      // Hollow industrial tote walls
      const wallT = 0.026;
      const baseY = standH;
      const bottom = new THREE.Mesh(new THREE.BoxGeometry(w, wallT, d), binMat);
      bottom.position.y = baseY + wallT / 2;
      bottom.receiveShadow = true;
      binGroup.add(bottom);

      const front = new THREE.Mesh(new THREE.BoxGeometry(w, h, wallT), binMat);
      front.position.set(0, baseY + h / 2, d / 2 - wallT / 2);
      front.castShadow = true;
      front.receiveShadow = true;
      binGroup.add(front);

      const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, wallT), binMat);
      back.position.set(0, baseY + h / 2, -d / 2 + wallT / 2);
      back.castShadow = true;
      binGroup.add(back);

      for (const side of [-1, 1]) {
        const sWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, h, d - wallT * 2), binMat);
        sWall.position.set(side * (w / 2 - wallT / 2), baseY + h / 2, 0);
        sWall.castShadow = true;
        binGroup.add(sWall);
      }

      // Top reinforced rim
      const rim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, 0.025, d + 0.03), darkTrimMat);
      rim.position.y = baseY + h;
      // keep center open visually by adding 4 rim bars instead of solid cap
      binGroup.remove(rim);
      for (const s of [-1, 1]) {
        const r1 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, 0.028, 0.035), darkTrimMat);
        r1.position.set(0, baseY + h, s * (d / 2));
        binGroup.add(r1);
        const r2 = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.028, d + 0.03), darkTrimMat);
        r2.position.set(s * (w / 2), baseY + h, 0);
        binGroup.add(r2);
      }

      this.pickableDevices.push(binGroup);
      scene.add(binGroup);
    };

    // Bin A (Metal Reject aligned to pusherX) & Bin B (Plastic Pass aligned to beltLen)
    makeBin('bin_metal', params.pusherX, 0.76, '#1e5f8a');
    makeBin('bin_pass', params.beltLen + 0.38, 0.0, '#2e6f52');

    // Short outfeed transfer slide into Bin B
    const outRamp = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.018, 0.44), stainlessMat);
    outRamp.position.set(params.beltLen - 2.0 + 0.08, 0.80, 0);
    outRamp.rotation.z = -0.32;
    outRamp.castShadow = true;
    scene.add(outRamp);
  }

  private buildPneumaticPusher(scene: THREE.Scene, params: ConveyorGeomParams) {
    const group = new THREE.Group();
    const basePos = this.toScenePos(params.pusherX, -0.62, 0.91);

    const aluMat = new THREE.MeshStandardMaterial({ color: '#d4dce6', metalness: 0.78, roughness: 0.24 });
    const darkCapMat = new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.55, roughness: 0.38 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', metalness: 0.96, roughness: 0.08 });
    const hoseMat = new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.4, metalness: 0.1 });

    // Heavy pedestal stand from floor to cylinder
    const pedH = basePos.y - 0.09;
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.26, pedH, 0.34), darkCapMat);
    pedestal.position.set(basePos.x, pedH / 2, basePos.z - 0.02);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    group.add(pedestal);

    // ISO 15552 Square Aluminum Cylinder Barrel
    const barrelLen = 0.42;
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.13, barrelLen), aluMat);
    barrel.position.set(basePos.x, basePos.y, basePos.z);
    barrel.castShadow = true;
    group.add(barrel);

    // Front & Rear Anodized End Caps
    for (const dz of [-barrelLen / 2 - 0.025, barrelLen / 2 + 0.025]) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.145, 0.05), darkCapMat);
      cap.position.set(basePos.x, basePos.y, basePos.z + dz);
      cap.castShadow = true;
      group.add(cap);
    }

    // Blue Pneumatic Air Fittings & Curved Hoses
    for (const dz of [-0.15, 0.15]) {
      const fitting = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.04, 12), chromeMat);
      fitting.position.set(basePos.x - 0.085, basePos.y + 0.02, basePos.z + dz);
      fitting.rotation.z = Math.PI / 2;
      group.add(fitting);

      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(basePos.x - 0.10, basePos.y + 0.02, basePos.z + dz),
        new THREE.Vector3(basePos.x - 0.19, basePos.y - 0.04, basePos.z + dz * 0.8),
        new THREE.Vector3(basePos.x - 0.14, basePos.y - 0.24, basePos.z + dz * 0.4),
      ]);
      const hose = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.008, 8, false), hoseMat);
      group.add(hose);
    }

    // Solenoid Valve Indicator LED on top of cylinder rear
    this.pusherSolenoidLedMat = new THREE.MeshStandardMaterial({
      color: '#451a03',
      emissive: '#f59e0b',
      emissiveIntensity: 0,
    });
    const solLed = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.026, 0.07), this.pusherSolenoidLedMat);
    solLed.position.set(basePos.x, basePos.y + 0.08, basePos.z - 0.14);
    group.add(solLed);

    // Reed-Switch Limit Sensors clipped to cylinder barrel (RET LS & EXT LS)
    this.pusherRetLedMat = new THREE.MeshStandardMaterial({
      color: '#14532d',
      emissive: '#22c55e',
      emissiveIntensity: 0,
    });
    const retLs = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.028, 0.045), this.pusherRetLedMat);
    retLs.position.set(basePos.x + 0.078, basePos.y + 0.04, basePos.z - 0.12);
    group.add(retLs);

    this.pusherExtLedMat = new THREE.MeshStandardMaterial({
      color: '#0c4a6e',
      emissive: '#38bdf8',
      emissiveIntensity: 0,
    });
    const extLs = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.028, 0.045), this.pusherExtLedMat);
    extLs.position.set(basePos.x + 0.078, basePos.y + 0.04, basePos.z + 0.12);
    group.add(extLs);

    // Moving Piston Rod + Pusher Paddle Group (translates along +Z by stroke * 0.56)
    const rodGroup = new THREE.Group();
    rodGroup.position.set(basePos.x, basePos.y, -0.28);

    // Main mirror-chrome piston rod extending back into barrel
    const rodLen = 0.62;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, rodLen, 18), chromeMat);
    rod.rotation.x = Math.PI / 2;
    rod.position.set(0, 0, -rodLen / 2 - 0.015);
    rod.castShadow = true;
    rodGroup.add(rod);

    // Twin guide shafts
    for (const dx of [-0.055, 0.055]) {
      const gRod = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, rodLen, 12), chromeMat);
      gRod.rotation.x = Math.PI / 2;
      gRod.position.set(dx, 0, -rodLen / 2 - 0.015);
      rodGroup.add(gRod);
    }

    // Pusher Paddle + Rubber Bumper
    const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.11, 0.024), aluMat);
    paddle.position.set(0, 0, -0.012);
    paddle.castShadow = true;
    rodGroup.add(paddle);

    const bumper = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.095, 0.012),
      new THREE.MeshStandardMaterial({ color: '#d97706', roughness: 0.6 })
    );
    bumper.position.set(0, 0, 0.004);
    rodGroup.add(bumper);

    this.pusherRodGroup = rodGroup;
    group.add(rodGroup);

    // Jam warning ring around cylinder (hidden unless jammed)
    this.pusherJamRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.015, 10, 28),
      new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.9 })
    );
    this.pusherJamRing.rotation.x = Math.PI / 2;
    this.pusherJamRing.position.set(basePos.x, basePos.y + 0.12, basePos.z);
    this.pusherJamRing.visible = false;
    group.add(this.pusherJamRing);

    group.userData = { deviceId: 'pusher_cyl' };
    this.pickableDevices.push(group);
    scene.add(group);
  }

  private buildSensors(scene: THREE.Scene, params: ConveyorGeomParams) {
    const bracketMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.65, roughness: 0.35 });
    const housingMat = new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.45, metalness: 0.25 });
    const brassMat = new THREE.MeshStandardMaterial({ color: '#d4a137', metalness: 0.85, roughness: 0.25 });

    const peSpecs = [
      { id: 'entry_pe', x: params.entryPeX },
      { id: 'sort_pe', x: params.sortPeX },
      { id: 'exit_pe', x: params.exitPeX },
    ];

    for (const sp of peSpecs) {
      const tx = sp.x - 2.0;
      const g = new THREE.Group();

      // Emitter post (-Z) & Reflector post (+Z)
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.16, 10), bracketMat);
        post.position.set(tx, 0.88, side * 0.29);
        g.add(post);

        const head = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.052, 0.028), housingMat);
        head.position.set(tx, 0.93, side * 0.275);
        head.castShadow = true;
        g.add(head);
      }

      // Status LED on emitter top
      const ledMat = new THREE.MeshStandardMaterial({
        color: '#0c4a6e',
        emissive: '#ef4444',
        emissiveIntensity: 0,
      });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 10), ledMat);
      led.position.set(tx, 0.962, -0.275);
      g.add(led);

      // Laser Beam across belt
      const beamMat = new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.48,
      });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.52, 8), beamMat);
      beam.rotation.x = Math.PI / 2;
      beam.position.set(tx, 0.92, 0);
      g.add(beam);

      // Generous invisible pick volume so clicking any sensor is effortless
      const hitCol = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.24, 0.64),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitCol.position.set(tx, 0.93, 0);
      g.add(hitCol);
      g.userData = { deviceId: sp.id };
      this.pickableDevices.push(g);

      scene.add(g);
      this.sensorVisuals.set(sp.id, {
        id: sp.id,
        kind: 'photoelectric',
        ledMat,
        beamMesh: beam,
        beamMat,
      });
    }

    // Inductive Metal Sensor Gantry at params.metalSensX
    const mx = params.metalSensX - 2.0;
    const mg = new THREE.Group();
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.34, 0.035), bracketMat);
    pillar.position.set(mx, 0.85 + 0.17, -0.29);
    mg.add(pillar);

    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.03, 0.34), bracketMat);
    arm.position.set(mx, 0.85 + 0.32, -0.14);
    mg.add(arm);

    const probe = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.11, 16), brassMat);
    probe.position.set(mx, 0.85 + 0.25, 0);
    probe.castShadow = true;
    mg.add(probe);

    const ledMat = new THREE.MeshStandardMaterial({
      color: '#422006',
      emissive: '#facc15',
      emissiveIntensity: 0,
    });
    const led = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.016, 16), ledMat);
    led.position.set(mx, 0.85 + 0.31, 0);
    mg.add(led);

    const haloMat = new THREE.MeshBasicMaterial({
      color: '#facc15',
      transparent: true,
      opacity: 0.2,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.11, 24), haloMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(mx, 0.855, 0);
    mg.add(halo);

    const mHit = new THREE.Mesh(
      new THREE.BoxGeometry(0.20, 0.36, 0.42),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    mHit.position.set(mx, 1.02, -0.08);
    mg.add(mHit);
    mg.userData = { deviceId: 'metal_sensor' };
    this.pickableDevices.push(mg);

    scene.add(mg);
    this.sensorVisuals.set('metal_sensor', {
      id: 'metal_sensor',
      kind: 'inductive',
      ledMat,
      haloMesh: halo,
      haloMat,
    });
  }

  private buildTowerLight(scene: THREE.Scene) {
    const pos = this.toScenePos(-0.28, -0.72, 0);
    const g = new THREE.Group();
    g.position.set(pos.x, 0, pos.z);

    const baseMat = new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.55, roughness: 0.4 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', metalness: 0.9, roughness: 0.15 });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.06, 20), baseMat);
    base.position.y = 0.03;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.32, 16), chromeMat);
    pole.position.y = 0.69;
    pole.castShadow = true;
    g.add(pole);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.045, 0.06, 20), baseMat);
    collar.position.y = 1.36;
    g.add(collar);

    const makeLens = (y: number, offHex: string, onHex: string) => {
      const mat = new THREE.MeshStandardMaterial({
        color: offHex,
        emissive: onHex,
        emissiveIntensity: 0.05,
        roughness: 0.18,
        metalness: 0.05,
        transparent: true,
        opacity: 0.92,
      });
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.11, 24), mat);
      mesh.position.y = y;
      mesh.castShadow = true;
      g.add(mesh);
      return mat;
    };

    this.towerGreenMat = makeLens(1.45, '#164e2e', '#22c55e');
    this.towerYellowMat = makeLens(1.57, '#6b4c0e', '#facc15');
    this.towerRedMat = makeLens(1.69, '#691818', '#ef4444');

    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.045, 20), baseMat);
    topCap.position.y = 1.77;
    g.add(topCap);

    // Dynamic glow PointLight
    const pt = new THREE.PointLight('#22c55e', 0, 2.2);
    pt.position.set(0, 1.60, 0);
    g.add(pt);
    this.towerLightPoint = pt;

    // Acoustic Buzzer Ripple Ring
    this.buzzerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.08, 0.10, 24),
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
      })
    );
    this.buzzerRing.rotation.x = -Math.PI / 2;
    this.buzzerRing.position.y = 1.79;
    this.buzzerRing.visible = false;
    g.add(this.buzzerRing);

    g.userData = { deviceId: 'tower_light' };
    this.pickableDevices.push(g);
    scene.add(g);
  }

  private buildControlCabinet(scene: THREE.Scene) {
    // Rittal-style floor-standing electrical enclosure behind left-center conveyor
    const cab = new THREE.Group();
    const cx = -1.26;
    const cz = -1.04;
    cab.position.set(cx, 0, cz);

    const w = 0.72;
    const h = 1.52;
    const d = 0.34;
    const plinthH = 0.12;
    const wallT = 0.022;

    const rittalGray = new THREE.MeshStandardMaterial({
      color: '#d6dde5',
      metalness: 0.35,
      roughness: 0.42,
    });
    const plinthMat = new THREE.MeshStandardMaterial({
      color: '#262c35',
      metalness: 0.4,
      roughness: 0.55,
    });
    const backplateMat = new THREE.MeshStandardMaterial({
      color: '#b8c3cf',
      metalness: 0.65,
      roughness: 0.35,
    });
    const dinRailMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      metalness: 0.85,
      roughness: 0.22,
    });
    const ductMat = new THREE.MeshStandardMaterial({
      color: '#64748b',
      roughness: 0.65,
      metalness: 0.1,
    });

    // Plinth base
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(w, plinthH, d), plinthMat);
    plinth.position.y = plinthH / 2;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    cab.add(plinth);

    const bodyH = h - plinthH;
    const bodyBaseY = plinthH;

    // Back wall, Top, Bottom, Left & Right walls (hollow cabinet interior)
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, bodyH, wallT), rittalGray);
    back.position.set(0, bodyBaseY + bodyH / 2, -d / 2 + wallT / 2);
    back.castShadow = true;
    back.receiveShadow = true;
    cab.add(back);

    const top = new THREE.Mesh(new THREE.BoxGeometry(w, wallT, d), rittalGray);
    top.position.set(0, bodyBaseY + bodyH - wallT / 2, 0);
    top.castShadow = true;
    cab.add(top);

    const bot = new THREE.Mesh(new THREE.BoxGeometry(w, wallT, d), rittalGray);
    bot.position.set(0, bodyBaseY + wallT / 2, 0);
    cab.add(bot);

    for (const side of [-1, 1]) {
      const sWall = new THREE.Mesh(new THREE.BoxGeometry(wallT, bodyH, d), rittalGray);
      sWall.position.set(side * (w / 2 - wallT / 2), bodyBaseY + bodyH / 2, 0);
      sWall.castShadow = true;
      sWall.receiveShadow = true;
      cab.add(sWall);
    }

    // Galvanized mounting backplate inside cabinet
    const bpZ = -d / 2 + wallT + 0.015;
    const backplate = new THREE.Mesh(new THREE.BoxGeometry(w - 0.08, bodyH - 0.08, 0.012), backplateMat);
    backplate.position.set(0, bodyBaseY + bodyH / 2, bpZ);
    backplate.receiveShadow = true;
    cab.add(backplate);

    // Top DIN Rail (y = 1.14m)
    const railTopY = 1.14;
    const railTop = new THREE.Mesh(new THREE.BoxGeometry(w - 0.12, 0.035, 0.016), dinRailMat);
    railTop.position.set(0, railTopY, bpZ + 0.014);
    cab.add(railTop);

    // 24V DC Power Supply (left of PLC)
    const psuMat = new THREE.MeshStandardMaterial({ color: '#334155', metalness: 0.45, roughness: 0.4 });
    const psu = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.22, 0.11), psuMat);
    psu.position.set(-0.22, railTopY, bpZ + 0.07);
    psu.castShadow = true;
    cab.add(psu);
    const psuLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.01, 0.008),
      new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 2.2 })
    );
    psuLed.position.set(-0.22, railTopY + 0.06, bpZ + 0.128);
    cab.add(psuLed);

    // S7-1200 CPU 1214C Module (center) with Live CanvasTexture front panel
    const plcW = 0.25;
    const plcH = 0.236;
    const plcD = 0.105;
    this.plcFaceCanvas = document.createElement('canvas');
    this.plcFaceCanvas.width = 660;
    this.plcFaceCanvas.height = 624;
    this.plcFaceCtx = this.plcFaceCanvas.getContext('2d');
    if (this.plcFaceCtx) {
      this.plcFaceCtx.fillStyle = '#363d46';
      this.plcFaceCtx.fillRect(0, 0, 660, 624);
      this.plcFaceCtx.fillStyle = '#e2e8f0';
      this.plcFaceCtx.font = 'bold 28px ui-monospace, monospace';
      this.plcFaceCtx.fillText('S7-1200 CPU 1214C', 48, 90);
    }
    this.plcFaceTex = new THREE.CanvasTexture(this.plcFaceCanvas);
    this.plcFaceTex.colorSpace = THREE.SRGBColorSpace;
    this.plcFaceTex.anisotropy = 4;

    const plcSideMat = new THREE.MeshStandardMaterial({ color: '#3a424d', roughness: 0.45, metalness: 0.2 });
    const plcFrontMat = new THREE.MeshStandardMaterial({
      map: this.plcFaceTex,
      roughness: 0.35,
      metalness: 0.15,
    });
    const plcBox = new THREE.Mesh(
      new THREE.BoxGeometry(plcW, plcH, plcD),
      [plcSideMat, plcSideMat, plcSideMat, plcSideMat, plcFrontMat, plcSideMat]
    );
    plcBox.position.set(0.0, railTopY, bpZ + 0.068);
    plcBox.castShadow = true;
    cab.add(plcBox);

    // Safety Relay (Pilz/Siemens Yellow Module right of PLC)
    const relayMat = new THREE.MeshStandardMaterial({ color: '#eab308', roughness: 0.4, metalness: 0.15 });
    const relay = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.19, 0.105), relayMat);
    relay.position.set(0.21, railTopY, bpZ + 0.068);
    relay.castShadow = true;
    cab.add(relay);

    this.safetyRelayLedMat = new THREE.MeshStandardMaterial({
      color: '#14532d',
      emissive: '#22c55e',
      emissiveIntensity: 2.0,
    });
    const relayLed = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.008), this.safetyRelayLedMat);
    relayLed.position.set(0.21, railTopY + 0.055, bpZ + 0.123);
    cab.add(relayLed);

    // Slotted Horizontal Cable Ducts (top & middle)
    for (const dy of [1.34, 0.90, 0.56]) {
      const duct = new THREE.Mesh(new THREE.BoxGeometry(w - 0.10, 0.048, 0.055), ductMat);
      duct.position.set(0, dy, bpZ + 0.036);
      cab.add(duct);
    }

    // Lower DIN Terminal Block Row (y = 0.72m) with 17 colored terminals + internal wire bundles
    const termY = 0.72;
    const termRail = new THREE.Mesh(new THREE.BoxGeometry(w - 0.14, 0.032, 0.014), dinRailMat);
    termRail.position.set(0, termY, bpZ + 0.014);
    cab.add(termRail);

    const termColors = ['#3b82f6', '#3b82f6', '#3b82f6', '#ef4444', '#ef4444', '#64748b', '#64748b', '#64748b', '#64748b', '#64748b', '#64748b', '#16a34a', '#f59e0b', '#16a34a', '#eab308', '#ef4444', '#ef4444'];
    for (let i = 0; i < 17; i++) {
      const tx = -0.24 + i * 0.03;
      const tBlock = new THREE.Mesh(
        new THREE.BoxGeometry(0.022, 0.095, 0.065),
        new THREE.MeshStandardMaterial({ color: termColors[i], roughness: 0.55 })
      );
      tBlock.position.set(tx, termY, bpZ + 0.042);
      cab.add(tBlock);

      // Internal wire jumper rising from terminal into middle cable duct
      const wire = new THREE.Mesh(
        new THREE.CylinderGeometry(0.003, 0.003, 0.14, 6),
        new THREE.MeshStandardMaterial({ color: i < 11 ? '#2563eb' : '#16a34a', roughness: 0.5 })
      );
      wire.position.set(tx, termY + 0.11, bpZ + 0.042);
      cab.add(wire);
    }

    // Hinged Front Viewing Door (pivots on left edge)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-w / 2, bodyBaseY, d / 2);
    doorPivot.rotation.y = this.cabinetDoorOpen ? -1.72 : 0.0;

    const frameT = 0.048;
    const doorD = 0.02;
    // Top & bottom door frame rails
    const dTop = new THREE.Mesh(new THREE.BoxGeometry(w, frameT, doorD), rittalGray);
    dTop.position.set(w / 2, bodyH - frameT / 2, 0);
    doorPivot.add(dTop);
    const dBot = new THREE.Mesh(new THREE.BoxGeometry(w, frameT * 2.2, doorD), rittalGray);
    dBot.position.set(w / 2, frameT * 1.1, 0);
    doorPivot.add(dBot);
    // Left & right door frame stiles
    const dLeft = new THREE.Mesh(new THREE.BoxGeometry(frameT, bodyH, doorD), rittalGray);
    dLeft.position.set(frameT / 2, bodyH / 2, 0);
    doorPivot.add(dLeft);
    const dRight = new THREE.Mesh(new THREE.BoxGeometry(frameT, bodyH, doorD), rittalGray);
    dRight.position.set(w - frameT / 2, bodyH / 2, 0);
    doorPivot.add(dRight);

    // Clear Acrylic Viewing Window
    const glass = new THREE.Mesh(
      new THREE.BoxGeometry(w - frameT * 2, bodyH - frameT * 3.2, 0.006),
      new THREE.MeshPhysicalMaterial({
        color: '#e0f2fe',
        transparent: true,
        opacity: 0.24,
        roughness: 0.1,
        metalness: 0.05,
      })
    );
    glass.position.set(w / 2, bodyH / 2 + frameT * 0.6, 0);
    doorPivot.add(glass);

    // Chrome Door Latch Handle
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.09, 0.025), plinthMat);
    latch.position.set(w - 0.028, bodyH * 0.52, 0.015);
    doorPivot.add(latch);

    cab.add(doorPivot);
    this.cabinetDoorPivot = doorPivot;

    // Subtle interior inspection light so PLC LEDs & rails read clearly
    const cabLight = new THREE.PointLight('#ffffff', 0.45, 1.4);
    cabLight.position.set(0, 1.36, 0.06);
    cab.add(cabLight);

    cab.userData = { deviceId: 'control_cabinet' };
    this.pickableDevices.push(cab);
    scene.add(cab);
  }

  private buildSelectionBeacon(scene: THREE.Scene) {
    const g = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#0ea5e9',
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.19, 0.24, 36), ringMat);
    ring.rotation.x = -Math.PI / 2;
    g.add(ring);
    this.selectionRing = ring;

    const pinMat = new THREE.MeshBasicMaterial({ color: '#0284c7' });
    const pin = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.13, 4), pinMat);
    pin.rotation.x = Math.PI; // point downward at device
    pin.position.y = 0.28;
    g.add(pin);
    this.selectionPin = pin;

    g.visible = false;
    this.selectionBeacon = g;
    scene.add(g);
  }

  private buildFieldWiring(scene: THREE.Scene, params: ConveyorGeomParams) {
    // Physical field cable tray & live signal conduits dynamically routed to current device coordinates
    const g = new THREE.Group();
    const trayMat = new THREE.MeshStandardMaterial({ color: '#475569', metalness: 0.5, roughness: 0.5 });
    const pusherTx = params.pusherX - 2.0;
    const sortTx = params.sortPeX - 2.0;
    const metalTx = params.metalSensX - 2.0;
    const exitTx = params.exitPeX - 2.0;

    // Main floor cable duct from cabinet plinth along rear of conveyor
    const trayEnd = Math.max(1.6, exitTx + 0.15);
    const trayLen = trayEnd - -1.90;
    const mainTray = new THREE.Mesh(new THREE.BoxGeometry(trayLen, 0.028, 0.09), trayMat);
    mainTray.position.set((-1.90 + trayEnd) / 2, 0.014, -0.82);
    mainTray.receiveShadow = true;
    g.add(mainTray);

    const addCable = (key: string, points: Array<[number, number, number]>, baseHex: string) => {
      const mat = new THREE.MeshStandardMaterial({
        color: baseHex,
        emissive: baseHex,
        emissiveIntensity: 0.0,
        roughness: 0.45,
        metalness: 0.15,
      });
      const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.010, 8, false), mat);
      mesh.castShadow = true;
      g.add(mesh);
      this.wireMats.set(key, mat);
    };

    // Q_BeltMotor cable (Cabinet -> Drive Motor)
    addCable(
      'Q_BeltMotor',
      [
        [-1.34, 0.16, -0.88],
        [-1.48, 0.04, -0.80],
        [-1.55, 0.04, 0.43],
        [-1.55, 0.62, 0.43],
      ],
      '#16a34a'
    );

    // Q_PusherExtend cable (Cabinet -> Pneumatic Pusher Solenoid at pusherTx)
    addCable(
      'Q_PusherExtend',
      [
        [-1.18, 0.16, -0.88],
        [(-1.18 + pusherTx) / 2, 0.04, -0.82],
        [pusherTx - 0.08, 0.04, -0.82],
        [pusherTx - 0.08, 0.85, -0.74],
      ],
      '#f59e0b'
    );

    // Sensor signal bus (Cabinet -> Sort PE, Metal Sensor, Exit PE)
    addCable(
      'I_SortPE',
      [
        [-1.22, 0.16, -0.88],
        [(-1.22 + sortTx) / 2, 0.04, -0.80],
        [sortTx, 0.04, -0.35],
        [sortTx, 0.86, -0.29],
      ],
      '#0284c7'
    );

    addCable(
      'I_MetalSens',
      [
        [-1.24, 0.16, -0.88],
        [(-1.24 + metalTx) / 2, 0.04, -0.78],
        [metalTx, 0.04, -0.32],
        [metalTx, 0.86, -0.29],
      ],
      '#eab308'
    );

    addCable(
      'I_ExitPE',
      [
        [-1.15, 0.16, -0.88],
        [(-1.15 + exitTx) / 2, 0.04, -0.82],
        [exitTx, 0.04, -0.82],
        [exitTx, 0.86, -0.29],
      ],
      '#38bdf8'
    );

    // Stack Light cable (Cabinet -> Tower Light at (-2.28, 0.03, -0.72))
    addCable(
      'Q_Tower',
      [
        [-1.40, 0.16, -0.88],
        [-1.85, 0.04, -0.80],
        [-2.28, 0.04, -0.72],
      ],
      '#64748b'
    );

    this.wiringGroup = g;
    scene.add(g);
  }

  private async loadPlcFrontTextures() {
    try {
      const idxRes = await fetch('/api/hw/s7_1200/index.json');
      if (!idxRes.ok) return;
      const idxData = await idxRes.json();
      const spec: HwModelSpec | undefined = idxData?.models?.['CPU 1214C DC/DC/DC'];
      if (!spec) return;
      this.plcModelSpec = spec;

      const loadImg = (url: string) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = url;
        });

      const [offImg, ledsImg] = await Promise.all([
        loadImg(`/api/hw/s7_1200/${spec.off}`),
        loadImg(`/api/hw/s7_1200/${spec.leds_img}`),
      ]);
      this.plcOffImg = offImg;
      this.plcLedsImg = ledsImg;
      this.plcLedSignature = '';
      if (this.latestState) {
        this.redrawPlcFrontTexture(this.latestState);
      }
    } catch {
      // Fallback placeholder already drawn
    }
  }

  private redrawPlcFrontTexture(state: SceneState) {
    if (!this.plcFaceCtx || !this.plcFaceTex || !this.plcModelSpec || !this.plcOffImg || !this.plcLedsImg) {
      return;
    }
    const spec = this.plcModelSpec;
    const inputs = state.plc.inputs || {};
    const outputs = state.plc.outputs || {};
    const running = state.sim.running;
    const isAlarm = state.plc.alarm_code !== 0;
    const rxBlink = running && (state.sim.plc_cycles % 10 < 5);

    const bits: string[] = [
      state.scene_id,
      running ? 'R' : 'S',
      isAlarm ? 'E' : '0',
      rxBlink ? 'X' : '0',
      ...Object.values(inputs).map((v) => (v ? '1' : '0')),
      ...Object.values(outputs).map((v) => (v ? '1' : '0')),
    ];
    const sig = bits.join('');
    if (sig === this.plcLedSignature) return;
    this.plcLedSignature = sig;

    const diTags =
      state.scene_id === 'tank_level'
        ? ['I_StartPB', 'I_StopOk', 'I_ResetPB', 'I_EStopOk', 'I_MotorOlOk', 'I_HighFloat', 'I_LowFloat']
        : state.scene_id === 'conveyor_sorting'
        ? DI_INDEX_TAGS
        : Object.entries(inputs)
            .filter(([, v]) => typeof v === 'boolean')
            .map(([k]) => k);
    const dqTags =
      state.scene_id === 'tank_level'
        ? ['Q_InletPump', 'Q_Mixer', 'Q_DrainValve', 'Q_TowerGreen', 'Q_TowerYellow', 'Q_TowerRed', 'Q_Buzzer']
        : state.scene_id === 'conveyor_sorting'
        ? DQ_INDEX_TAGS
        : Object.entries(outputs)
            .filter(([, v]) => typeof v === 'boolean')
            .map(([k]) => k);

    const ctx = this.plcFaceCtx;
    ctx.clearRect(0, 0, spec.w, spec.h);
    ctx.drawImage(this.plcOffImg, 0, 0, spec.w, spec.h);

    const pad = 2;
    const blitLed = (led: HwLedSpec, useAlt = false) => {
      const sx = Math.max(0, Math.floor(led.x - pad));
      const syBase = Math.max(0, Math.floor(led.y - pad));
      const sy = useAlt ? syBase + spec.h : syBase;
      const sw = Math.ceil(led.w + pad * 2);
      const sh = Math.ceil(led.h + pad * 2);
      ctx.drawImage(this.plcLedsImg!, sx, sy, sw, sh, sx, syBase, sw, sh);
    };

    for (const led of spec.leds) {
      if (led.id === 'RUN') {
        blitLed(led, !running);
      } else if (led.id === 'ERROR' && isAlarm) {
        blitLed(led, false);
      } else if (led.id === 'P1.LINK') {
        blitLed(led, false);
      } else if (led.id === 'P1.RXTX' && rxBlink) {
        blitLed(led, false);
      } else if (led.kind === 'DI' && typeof led.index === 'number') {
        const tag = diTags[led.index];
        if (tag && inputs[tag]) blitLed(led, false);
      } else if (led.kind === 'DQ' && typeof led.index === 'number') {
        const tag = dqTags[led.index];
        if (tag && outputs[tag]) blitLed(led, false);
      }
    }

    this.plcFaceTex.needsUpdate = true;
  }

  private buildTankLevelCell(parent: THREE.Group) {
    const stainlessMat = new THREE.MeshStandardMaterial({
      color: '#cfd8e3',
      metalness: 0.82,
      roughness: 0.22,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: '#2d3542',
      metalness: 0.55,
      roughness: 0.42,
    });

    // 1. Main Translucent Process Tank (center at world x=2.15, y=0.10 -> tx=0.15, tz=0.10)
    const tankRoot = new THREE.Group();
    const tx = 0.15;
    const tz = 0.10;
    const rad = 0.62;
    const tankH = 1.48;
    const baseLift = 0.34;
    tankRoot.position.set(tx, 0, tz);

    // 4 heavy support legs + ring cradle
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, baseLift + 0.12, 14), darkSteelMat);
      leg.position.set(Math.cos(ang) * (rad - 0.04), (baseLift + 0.12) / 2, Math.sin(ang) * (rad - 0.04));
      leg.castShadow = true;
      tankRoot.add(leg);
    }

    // Bottom & Top Stainless Flanges
    const botFlange = new THREE.Mesh(new THREE.CylinderGeometry(rad + 0.04, rad + 0.04, 0.07, 36), stainlessMat);
    botFlange.position.y = baseLift;
    botFlange.castShadow = true;
    botFlange.receiveShadow = true;
    tankRoot.add(botFlange);

    const topFlange = new THREE.Mesh(new THREE.CylinderGeometry(rad + 0.04, rad + 0.04, 0.06, 36), stainlessMat);
    topFlange.position.y = baseLift + tankH;
    topFlange.castShadow = true;
    tankRoot.add(topFlange);

    // Clear Borosilicate Glass Shell
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: '#e0f2fe',
      transparent: true,
      opacity: 0.28,
      roughness: 0.08,
      metalness: 0.05,
      depthWrite: false,
    });
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, tankH, 40, 1, true), glassMat);
    shell.position.y = baseLift + tankH / 2;
    tankRoot.add(shell);

    // Animated Water / Process Liquid Column inside tank
    const liquidMat = new THREE.MeshPhysicalMaterial({
      color: '#0ea5e9',
      transparent: true,
      opacity: 0.72,
      roughness: 0.12,
      metalness: 0.05,
    });
    const liquidGeo = new THREE.CylinderGeometry(rad - 0.03, rad - 0.03, 1.0, 36);
    this.tankLiquidMesh = new THREE.Mesh(liquidGeo, liquidMat);
    this.tankLiquidMesh.position.y = baseLift + 0.04 + 0.25;
    this.tankLiquidMesh.scale.y = 0.45;
    tankRoot.add(this.tankLiquidMesh);

    // Top-Mounted Industrial Agitator / Mixer (M-01)
    const mixerMotor = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.24, 20),
      new THREE.MeshStandardMaterial({ color: '#1e40af', metalness: 0.45, roughness: 0.35 })
    );
    mixerMotor.position.y = baseLift + tankH + 0.15;
    mixerMotor.castShadow = true;
    tankRoot.add(mixerMotor);

    const shaftGroup = new THREE.Group();
    shaftGroup.position.y = baseLift + 0.08;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, tankH - 0.06, 14), stainlessMat);
    shaft.position.y = (tankH - 0.06) / 2;
    shaftGroup.add(shaft);
    for (const bladeY of [0.22, 0.62]) {
      for (let i = 0; i < 4; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.055, 0.018), stainlessMat);
        blade.position.y = bladeY;
        blade.rotation.y = (i * Math.PI) / 2;
        blade.rotation.x = 0.35;
        shaftGroup.add(blade);
      }
    }
    this.tankMixerShaft = shaftGroup;
    tankRoot.add(shaftGroup);

    tankRoot.userData = { deviceId: 'main_tank' };
    this.pickableDevices.push(tankRoot);
    parent.add(tankRoot);

    // 2. Ultrasonic Analog Level Transmitter LT-01 (top-front of tank)
    const txGroup = new THREE.Group();
    txGroup.position.set(tx + 0.32, baseLift + tankH + 0.08, tz + 0.18);
    const txBody = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.16, 16), darkSteelMat);
    txGroup.add(txBody);
    this.tankLevelTxLedMat = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      emissive: '#38bdf8',
      emissiveIntensity: 2.0,
    });
    const txLed = new THREE.Mesh(new THREE.SphereGeometry(0.02, 12, 12), this.tankLevelTxLedMat);
    txLed.position.y = 0.09;
    txGroup.add(txLed);
    txGroup.userData = { deviceId: 'level_tx' };
    this.pickableDevices.push(txGroup);
    parent.add(txGroup);

    // 3. High & Low Float Switches (LS-H & LS-L) on right side of tank
    const makeFloat = (deviceId: string, yHeight: number, colorHex: string) => {
      const fg = new THREE.Group();
      fg.position.set(tx + rad + 0.08, yHeight, tz);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, 0.09), darkSteelMat);
      fg.add(box);
      const ledMat = new THREE.MeshStandardMaterial({
        color: '#334155',
        emissive: colorHex,
        emissiveIntensity: 0,
      });
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.022, 12, 12), ledMat);
      led.position.set(0.05, 0.01, 0);
      fg.add(led);
      fg.userData = { deviceId };
      this.pickableDevices.push(fg);
      parent.add(fg);
      return { fg, ledMat };
    };
    const hiF = makeFloat('high_float', baseLift + tankH * 0.80, '#ef4444');
    this.tankHighFloatGroup = hiF.fg;
    this.tankHighFloatLedMat = hiF.ledMat;
    const loF = makeFloat('low_float', baseLift + tankH * 0.25, '#f59e0b');
    this.tankLowFloatGroup = loF.fg;
    this.tankLowFloatLedMat = loF.ledMat;

    // 4. Centrifugal Inlet Pump P-01 + Overhead Feed Pipe (left of tank)
    const pumpGroup = new THREE.Group();
    pumpGroup.position.set(-1.15, 0, 0.15);
    const skid = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.08, 0.34), darkSteelMat);
    skid.position.y = 0.04;
    skid.castShadow = true;
    pumpGroup.add(skid);

    this.tankPumpBodyMat = new THREE.MeshStandardMaterial({
      color: '#2563eb',
      metalness: 0.45,
      roughness: 0.35,
    });
    const pMotor = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.28, 20), this.tankPumpBodyMat);
    pMotor.rotation.z = Math.PI / 2;
    pMotor.position.set(-0.08, 0.20, 0);
    pMotor.castShadow = true;
    pumpGroup.add(pMotor);

    const volute = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.10, 20), stainlessMat);
    volute.rotation.x = Math.PI / 2;
    volute.position.set(0.14, 0.20, 0);
    volute.castShadow = true;
    pumpGroup.add(volute);

    // Overhead feed pipe into tank top
    this.tankInletPipeMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      emissive: '#0284c7',
      emissiveIntensity: 0,
      metalness: 0.65,
      roughness: 0.28,
    });
    const inletCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.14, 0.32, 0),
      new THREE.Vector3(0.14, 1.92, 0),
      new THREE.Vector3(0.96, 1.92, -0.05),
      new THREE.Vector3(0.96, 1.80, -0.05),
    ]);
    const inletPipe = new THREE.Mesh(new THREE.TubeGeometry(inletCurve, 28, 0.036, 12, false), this.tankInletPipeMat);
    inletPipe.castShadow = true;
    pumpGroup.add(inletPipe);

    pumpGroup.userData = { deviceId: 'inlet_pump' };
    this.pickableDevices.push(pumpGroup);
    parent.add(pumpGroup);

    // 5. Proportional Drain Valve V-02 + Outlet Pipe + Sump (right of tank)
    const valveGroup = new THREE.Group();
    valveGroup.position.set(tx + rad + 0.38, 0, tz);

    this.tankDrainPipeMat = new THREE.MeshStandardMaterial({
      color: '#94a3b8',
      emissive: '#10b981',
      emissiveIntensity: 0,
      metalness: 0.65,
      roughness: 0.28,
    });
    const drainCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.38, 0.42, 0),
      new THREE.Vector3(0.0, 0.42, 0),
      new THREE.Vector3(0.45, 0.42, 0),
      new THREE.Vector3(0.45, 0.14, 0),
    ]);
    const drainPipe = new THREE.Mesh(new THREE.TubeGeometry(drainCurve, 22, 0.036, 12, false), this.tankDrainPipeMat);
    drainPipe.castShadow = true;
    valveGroup.add(drainPipe);

    // Motorized proportional valve actuator box (orange industrial actuator)
    const actBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.14, 0.14),
      new THREE.MeshStandardMaterial({ color: '#ea580c', roughness: 0.4, metalness: 0.2 })
    );
    actBox.position.set(0, 0.56, 0);
    actBox.castShadow = true;
    valveGroup.add(actBox);

    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.03), stainlessMat);
    handle.position.set(0, 0.65, 0);
    this.tankValveHandle = handle;
    valveGroup.add(handle);

    // Discharge collection sump
    const sump = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.28, 0.44),
      new THREE.MeshStandardMaterial({ color: '#1e5f8a', roughness: 0.5 })
    );
    sump.position.set(0.45, 0.14, 0);
    sump.castShadow = true;
    sump.receiveShadow = true;
    valveGroup.add(sump);

    valveGroup.userData = { deviceId: 'drain_valve' };
    this.pickableDevices.push(valveGroup);
    parent.add(valveGroup);
  }

  private initWorkpieceTemplates(scene: THREE.Scene) {
    this.itemsGroup = new THREE.Group();
    scene.add(this.itemsGroup);

    this.metalBoxGeo = new THREE.BoxGeometry(0.16, 0.12, 0.16);
    this.metalTopMat = new THREE.MeshStandardMaterial({
      map: this.createWorkpieceTopTexture('metal'),
      metalness: 0.82,
      roughness: 0.24,
    });
    this.metalSideMat = new THREE.MeshStandardMaterial({
      color: '#b8c4d0',
      metalness: 0.86,
      roughness: 0.26,
    });

    this.plasticTopMat = new THREE.MeshStandardMaterial({
      map: this.createWorkpieceTopTexture('plastic'),
      metalness: 0.05,
      roughness: 0.52,
    });
    this.plasticSideMat = new THREE.MeshStandardMaterial({
      color: '#d96b1f',
      metalness: 0.04,
      roughness: 0.55,
    });
  }

  private createItemVisual(item: WorkpieceState): ItemVisual {
    const group = new THREE.Group();
    group.userData = { itemId: item.id };

    const topMat = item.kind === 'metal' ? this.metalTopMat! : this.plasticTopMat!;
    const sideMat = item.kind === 'metal' ? this.metalSideMat! : this.plasticSideMat!;
    const mats = [sideMat, sideMat, topMat, sideMat, sideMat, sideMat];

    const mesh = new THREE.Mesh(this.metalBoxGeo!, mats);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    // Jammed visual halo & floating warning pyramid
    const jamRing = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.135, 24),
      new THREE.MeshBasicMaterial({
        color: '#ef4444',
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      })
    );
    jamRing.rotation.x = -Math.PI / 2;
    jamRing.position.y = -0.055;
    jamRing.visible = false;
    group.add(jamRing);

    const jamBeacon = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.032, 0),
      new THREE.MeshBasicMaterial({ color: '#ef4444' })
    );
    jamBeacon.position.y = 0.14;
    jamBeacon.visible = false;
    group.add(jamBeacon);

    return { group, kind: item.kind, jamRing, jamBeacon };
  }

  // ---- Dynamic Custom 3D Skill Plugin Host ----
  private getPluginMaterials(): Record<string, THREE.Material> {
    if (!this.customPluginMaterials) {
      this.customPluginMaterials = {
        stainless: new THREE.MeshStandardMaterial({
          color: '#e2e8f0',
          metalness: 0.85,
          roughness: 0.2,
        }),
        anodizedAlu: new THREE.MeshStandardMaterial({
          color: '#cfd6df',
          metalness: 0.72,
          roughness: 0.28,
        }),
        darkSteel: new THREE.MeshStandardMaterial({
          color: '#2d3542',
          metalness: 0.55,
          roughness: 0.42,
        }),
        industrialBlue: new THREE.MeshStandardMaterial({
          color: '#2563eb',
          metalness: 0.45,
          roughness: 0.35,
        }),
        safetyOrange: new THREE.MeshStandardMaterial({
          color: '#ea580c',
          metalness: 0.25,
          roughness: 0.42,
        }),
        safetyYellow: new THREE.MeshStandardMaterial({
          color: '#eab308',
          metalness: 0.2,
          roughness: 0.45,
        }),
        glass: new THREE.MeshPhysicalMaterial({
          color: '#dbeafe',
          transparent: true,
          opacity: 0.34,
          roughness: 0.08,
          metalness: 0.05,
        }),
        chrome: new THREE.MeshStandardMaterial({
          color: '#f1f5f9',
          metalness: 0.96,
          roughness: 0.08,
        }),
      };
    }
    return this.customPluginMaterials;
  }

  private clearCustomPlugin(): void {
    if (this.customPickables.length > 0) {
      const drop = new Set(this.customPickables);
      this.pickableDevices = this.pickableDevices.filter((o) => !drop.has(o));
      this.customPickables = [];
    }
    if (this.customPluginInstance?.dispose) {
      try {
        this.customPluginInstance.dispose();
      } catch (err) {
        console.error('[CustomCellPlugin] dispose error:', err);
      }
    }
    this.customPluginInstance = null;
    this.customPluginUrlLoaded = null;
    if (this.customCellGroup) {
      while (this.customCellGroup.children.length > 0) {
        this.customCellGroup.remove(this.customCellGroup.children[0]);
      }
    }
  }

  private async loadCustomPlugin(url: string): Promise<void> {
    if (this.customPluginUrlLoaded === url || this.customPluginLoadingUrl === url) return;
    this.customPluginLoadingUrl = url;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching ${url}`);
      }
      const code = await res.text();
      // Abort if another scene took over while fetching
      if (!this.customCellGroup || this.latestState?.custom_plugin_url !== url) {
        return;
      }
      this.clearCustomPlugin();
      const ctx = {
        toScenePos: (wx: number, wy: number, wz: number) => this.toScenePos(wx, wy, wz),
        registerPickable: (obj: THREE.Object3D, deviceId: string) => {
          obj.userData = { ...(obj.userData || {}), deviceId };
          this.pickableDevices.push(obj);
          this.customPickables.push(obj);
        },
        materials: this.getPluginMaterials(),
      };
      // Compile plugin strictly against (THREE, ctx) contract defined in skills/threejs-industrial-cell/SKILL.md
      const factory = new Function(
        'THREE',
        'ctx',
        `${code}\nif (typeof buildCustomCell !== 'function') { throw new Error('Plugin must define buildCustomCell(THREE, ctx)'); }\nreturn buildCustomCell(THREE, ctx);`
      ) as (threeLib: typeof THREE, pluginCtx: typeof ctx) => CustomCellPluginInstance;
      const instance = factory(THREE, ctx);
      if (!instance || !instance.root) {
        throw new Error('buildCustomCell must return { root, update }');
      }
      this.customCellGroup.add(instance.root);
      this.customPluginInstance = instance;
      this.customPluginUrlLoaded = url;
      if (this.latestState && instance.update) {
        instance.update(this.latestState, 0.016, this.clock.elapsedTime);
      }
    } catch (err) {
      console.error('[CustomCellPlugin] load error:', err);
    } finally {
      if (this.customPluginLoadingUrl === url) {
        this.customPluginLoadingUrl = null;
      }
    }
  }

  // ---- Real-time State Synchronization ----
  private syncStateToScene(state: SceneState) {
    const customUrl = state.custom_plugin_url || null;
    const isCustom = Boolean(customUrl);
    const isTank = !isCustom && state.scene_id === 'tank_level';
    const isConveyor = !isCustom && !isTank;
    const wantScale: 'cell' | 'plant' = state.custom_meta?.scale_mode === 'plant' ? 'plant' : 'cell';
    this.applyScaleMode(wantScale);

    if (this.conveyorCellGroup) this.conveyorCellGroup.visible = isConveyor;
    if (this.tankCellGroup) this.tankCellGroup.visible = isTank;
    if (this.customCellGroup) this.customCellGroup.visible = isCustom;

    if (isCustom && customUrl) {
      if (this.customPluginUrlLoaded !== customUrl) {
        void this.loadCustomPlugin(customUrl);
      } else if (this.customPluginInstance?.update) {
        try {
          this.customPluginInstance.update(state, 0.016, this.clock.elapsedTime);
        } catch (err) {
          console.error('[CustomCellPlugin] sync update error:', err);
        }
      }
    }

    // Dynamically rebuild 3D conveyor geometry whenever Mode B/C layout changes!
    if (isConveyor) {
      const cv0 = state.world.conveyors[0];
      const act0 = state.world.actuators[0];
      if (cv0 && act0) {
        const sMap = new Map(state.world.sensors.map((s) => [s.id, s.position[0]]));
        this.rebuildConveyorCell({
          beltLen: cv0.size[0],
          pusherX: act0.base_position[0],
          entryPeX: sMap.get('entry_pe') ?? 0.45,
          metalSensX: sMap.get('metal_sensor') ?? 1.75,
          sortPeX: sMap.get('sort_pe') ?? act0.base_position[0],
          exitPeX: sMap.get('exit_pe') ?? Math.max(2.6, cv0.size[0] - 0.45),
        });
      }
    }

    if (isTank) {
      const tk = state.world.tanks?.[0];
      if (tk) {
        const baseLift = 0.34;
        const tankH = 1.48;
        const maxLiqH = 1.40;
        const h = Math.max(0.02, (tk.level_pct / 100) * maxLiqH);
        if (this.tankLiquidMesh) {
          this.tankLiquidMesh.scale.y = h;
          this.tankLiquidMesh.position.y = baseLift + 0.035 + h / 2;
        }
        if (this.tankHighFloatGroup) {
          this.tankHighFloatGroup.position.y = baseLift + tankH * (tk.high_setpoint_pct / 100);
        }
        if (this.tankLowFloatGroup) {
          this.tankLowFloatGroup.position.y = baseLift + tankH * (tk.low_setpoint_pct / 100);
        }
        if (this.tankMixerShaft) {
          this.tankMixerShaft.rotation.y = tk.mixer_angle_rad;
        }
        if (this.tankPumpBodyMat) {
          this.tankPumpBodyMat.color.set(tk.pump_overloaded ? '#dc2626' : tk.cavitation ? '#d97706' : '#2563eb');
          this.tankPumpBodyMat.emissive.set(tk.pump_overloaded ? '#ef4444' : '#000000');
          this.tankPumpBodyMat.emissiveIntensity = tk.pump_overloaded ? 0.7 : 0;
        }
        if (this.tankInletPipeMat) {
          this.tankInletPipeMat.emissiveIntensity = tk.inlet_active && !tk.cavitation ? 1.2 : 0;
        }
        if (this.tankDrainPipeMat) {
          this.tankDrainPipeMat.emissiveIntensity = tk.drain_active ? 1.1 : 0;
        }
        if (this.tankValveHandle) {
          this.tankValveHandle.rotation.y = (tk.drain_opening_pct / 100) * (Math.PI / 2);
        }
        if (this.tankHighFloatLedMat) {
          this.tankHighFloatLedMat.emissiveIntensity = tk.high_float ? 2.6 : 0;
        }
        if (this.tankLowFloatLedMat) {
          this.tankLowFloatLedMat.emissiveIntensity = tk.low_float ? 2.6 : 0;
        }
        if (this.tankLevelTxLedMat) {
          const frozen = state.world.sensors.some((s) => s.id === 'level_tx' && s.fault);
          this.tankLevelTxLedMat.emissive.set(frozen ? '#f59e0b' : '#38bdf8');
        }
      }
    }

    // 1. Conveyor Belt UV & Motor
    const cv = state.world.conveyors[0];
    if (cv) {
      if (this.beltTex) {
        // Belt moves toward +X -> scroll texture offset smoothly
        this.beltTex.offset.x = -(cv.belt_offset_m * 2.5) % 1;
      }
      const rot = -cv.belt_offset_m / 0.055;
      for (const r of this.rollers) {
        r.rotation.z = rot;
      }
      if (this.motorFan) {
        this.motorFan.rotation.x = rot * 2.2;
      }
      if (this.motorBodyMat) {
        this.motorBodyMat.color.set(cv.overloaded ? '#dc2626' : '#2563eb');
        this.motorBodyMat.emissive.set(cv.overloaded ? '#ef4444' : '#000000');
        this.motorBodyMat.emissiveIntensity = cv.overloaded ? 0.65 : 0;
      }
    }

    // 2. Pneumatic Pusher Cylinder
    const act = state.world.actuators[0];
    if (act && this.pusherRodGroup) {
      this.pusherRodGroup.position.z = -0.28 + act.stroke * act.max_stroke_m;
      if (this.pusherSolenoidLedMat) {
        this.pusherSolenoidLedMat.emissiveIntensity = act.cmd_extend ? 2.4 : 0;
      }
      if (this.pusherRetLedMat) {
        this.pusherRetLedMat.emissiveIntensity = act.retracted_ls ? 2.4 : 0;
      }
      if (this.pusherExtLedMat) {
        this.pusherExtLedMat.emissiveIntensity = act.extended_ls ? 2.4 : 0;
      }
      if (this.pusherJamRing) {
        this.pusherJamRing.visible = act.jammed;
      }
    }

    // 3. Sensors
    for (const s of state.world.sensors) {
      const vis = this.sensorVisuals.get(s.id);
      if (!vis) continue;
      if (vis.kind === 'photoelectric') {
        vis.ledMat.emissive.set(s.fault ? '#f59e0b' : s.active ? '#ef4444' : '#38bdf8');
        vis.ledMat.emissiveIntensity = s.active || s.fault ? 2.8 : 0.4;
        if (vis.beamMat) {
          vis.beamMat.color.set(s.fault ? '#f59e0b' : s.active ? '#ef4444' : '#38bdf8');
          vis.beamMat.opacity = s.active ? 0.85 : 0.42;
        }
      } else if (vis.kind === 'inductive') {
        vis.ledMat.emissiveIntensity = s.active ? 3.0 : 0;
        if (vis.haloMat) {
          vis.haloMat.opacity = s.active ? 0.72 : 0.14;
        }
      }
    }

    // 4. Tower Light
    const tl = state.world.tower_light;
    if (tl) {
      if (this.towerRedMat) this.towerRedMat.emissiveIntensity = tl.red ? 3.2 : 0.04;
      if (this.towerYellowMat) this.towerYellowMat.emissiveIntensity = tl.yellow ? 2.6 : 0.04;
      if (this.towerGreenMat) this.towerGreenMat.emissiveIntensity = tl.green ? 2.6 : 0.04;
      if (this.buzzerRing) this.buzzerRing.visible = tl.buzzer;

      if (this.towerLightPoint) {
        if (tl.red) {
          this.towerLightPoint.color.set('#ef4444');
          this.towerLightPoint.intensity = 1.6;
        } else if (tl.yellow) {
          this.towerLightPoint.color.set('#facc15');
          this.towerLightPoint.intensity = 1.1;
        } else if (tl.green) {
          this.towerLightPoint.color.set('#22c55e');
          this.towerLightPoint.intensity = 1.1;
        } else {
          this.towerLightPoint.intensity = 0;
        }
      }
    }

    // 5. Workpieces
    if (this.itemsGroup) {
      const activeIds = new Set<string>();
      for (const item of state.world.items) {
        activeIds.add(item.id);
        let vis = this.itemMap.get(item.id);
        if (!vis) {
          vis = this.createItemVisual(item);
          this.itemMap.set(item.id, vis);
          this.itemsGroup.add(vis.group);
        }
        const pos = this.toScenePos(item.position[0], item.position[1], item.position[2]);
        vis.group.position.copy(pos);
        // Subtle realistic tilt when sliding into chute or jammed
        if (item.jammed) {
          vis.group.rotation.set(0, 0.22, 0.06);
        } else if (item.state === 'in_chute_metal') {
          vis.group.rotation.set(0.24, 0, 0);
        } else if (item.state === 'in_chute_pass') {
          vis.group.rotation.set(0, 0, -0.25);
        } else {
          vis.group.rotation.set(0, 0, 0);
        }
        vis.jamRing.visible = item.jammed;
        vis.jamBeacon.visible = item.jammed;
      }

      for (const [id, vis] of this.itemMap.entries()) {
        if (!activeIds.has(id)) {
          this.itemsGroup.remove(vis.group);
          this.itemMap.delete(id);
        }
      }
    }

    // 6. Control Cabinet Live S7-1200 LEDs, Safety Relay & Field Wiring Signal Glow
    this.redrawPlcFrontTexture(state);

    // Keep selection beacon aligned with dynamic Mode B/C moved devices
    if (this.selectionBeacon && this.selectionBeacon.visible && this.selectedDeviceId) {
      const id = this.selectedDeviceId;
      let dynWorld: [number, number, number] | null = null;
      const sens = state.world.sensors.find((s) => s.id === id);
      if (sens) dynWorld = sens.position;
      else if (id === 'pusher_cyl' && state.world.actuators[0]) {
        const bp = state.world.actuators[0].base_position;
        dynWorld = [bp[0], bp[1], bp[2] + 0.04];
      } else if (id === 'bin_metal' || id === 'bin_pass') {
        const ch = state.world.chutes.find((c) => c.id === id);
        if (ch) dynWorld = ch.position;
      } else if (id === 'gantry_z_gripper' && state.world.custom) {
        const c = state.world.custom as Record<string, any>;
        const wx = 1.25 + Number(c.x_pos_mm ?? 0) / 1000.0;
        const wy = 0.15 + (Number(c.y_pos_mm ?? 110) - 110.0) / 1000.0;
        const wz = 1.54 - Number(c.z_pos_mm ?? 0) / 1000.0;
        dynWorld = [wx, wy, wz];
      }
      if (dynWorld) {
        this.selectionBeacon.position.copy(this.toScenePos(dynWorld[0], dynWorld[1], dynWorld[2]));
      }
    }

    if (this.safetyRelayLedMat) {
      const estopOk = Boolean(state.plc.inputs?.I_EStopOk);
      this.safetyRelayLedMat.emissive.set(estopOk ? '#22c55e' : '#ef4444');
      this.safetyRelayLedMat.emissiveIntensity = 2.4;
    }

    const setWireGlow = (key: string, active: boolean, activeHex?: string) => {
      const mat = this.wireMats.get(key);
      if (!mat) return;
      if (activeHex) mat.emissive.set(activeHex);
      mat.emissiveIntensity = active ? 1.45 : 0.0;
    };
    setWireGlow('Q_BeltMotor', Boolean(state.plc.outputs?.Q_BeltMotor));
    setWireGlow('Q_PusherExtend', Boolean(state.plc.outputs?.Q_PusherExtend));
    setWireGlow('I_SortPE', Boolean(state.plc.inputs?.I_SortPE));
    setWireGlow('I_MetalSens', Boolean(state.plc.inputs?.I_MetalSens));
    setWireGlow('I_ExitPE', Boolean(state.plc.inputs?.I_ExitPE));
    const towerActive = Boolean(
      state.plc.outputs?.Q_TowerRed || state.plc.outputs?.Q_TowerYellow || state.plc.outputs?.Q_TowerGreen
    );
    const towerColor = state.plc.outputs?.Q_TowerRed
      ? '#ef4444'
      : state.plc.outputs?.Q_TowerGreen
      ? '#22c55e'
      : '#eab308';
    setWireGlow('Q_Tower', towerActive, towerColor);
  }
}
