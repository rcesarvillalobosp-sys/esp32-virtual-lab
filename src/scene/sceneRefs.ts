import type { CameraControls } from '@react-three/drei';
import * as THREE from 'three';

/**
 * Referencias mutables compartidas por la escena (no forman parte del estado de React para no
 * provocar renderizados): controles de cámara y superficies sobre las que se apoyan piezas.
 */
export const sceneRefs = {
  controls: null as CameraControls | null,
  camera: null as THREE.Camera | null,
  dom: null as HTMLElement | null,
  /** Superficies de montaje (cara superior de las protoboards). userData.instanceId = dueño. */
  surfaces: new Set<THREE.Object3D>(),
};

export function setControlsEnabled(enabled: boolean) {
  const c = sceneRefs.controls;
  if (c && c.enabled !== enabled) c.enabled = enabled;
}
