import { SceneState } from '../types/sceneState';

export type CameraPreset = 'iso' | 'sorter' | 'cabinet' | 'top' | 'side';

export interface ProjectedAnchor {
  x: number;
  y: number;
  visible: boolean;
}

export interface RendererCallbacks {
  onItemClick?: (itemId: string) => void;
  onDeviceClick?: (deviceId: string | null) => void;
  onAnchorProjected?: (anchor: ProjectedAnchor | null) => void;
}

/**
 * Renderer-agnostic contract shared by 3D WebGL (Three.js)
 * and 2D Engineering Technical Blueprint (Canvas).
 * Both renderers consume the exact same metric 3D SceneState JSON.
 */
export interface ISceneRenderer {
  readonly mode: '2d' | '3d';
  mount(container: HTMLElement, callbacks?: RendererCallbacks): void;
  render(state: SceneState): void;
  resize(width: number, height: number): void;
  setCameraPreset?(preset: CameraPreset): void;
  setCabinetDoorOpen?(open: boolean): void;
  setShowWiring?(show: boolean): void;
  setSelectedDevice?(deviceId: string | null): void;
  focusDevice?(deviceId: string): void;
  dispose(): void;
}
