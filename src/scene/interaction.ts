import type { TerminalRef, Vec2 } from '../core/types';
import { useLab } from '../store/labStore';
import { intersectHorizontal, rayFromClient } from './geometry3d';
import { sceneRefs, setControlsEnabled } from './sceneRefs';

/**
 * Gesto "presionar → arrastrar o soltar" sobre una pieza o un pin.
 * - Si el puntero se mueve más de DRAG_THRESHOLD px, se arrastra la pieza (con lo que lleve encima).
 * - Si se suelta sin moverse, es un clic: selecciona el pin o la pieza.
 * Vive fuera de React para no renderizar en cada movimiento del ratón.
 */

const DRAG_THRESHOLD = 4;

interface Press {
  instanceId: string;
  pin: TerminalRef | null;
  startX: number;
  startY: number;
  planeY: number;
  offset: Vec2 | null;
  dragging: boolean;
}

let press: Press | null = null;
/** Algún objeto 3D ya atendió el clic actual (para no deseleccionar al soltar). */
let consumed = false;

export const isPressing = () => press !== null;
export const wasConsumed = () => consumed;
export const resetConsumed = () => {
  consumed = false;
};
export const markConsumed = () => {
  consumed = true;
};

export function beginPress(instanceId: string, pin: TerminalRef | null, clientX: number, clientY: number, planeY: number) {
  press = { instanceId, pin, startX: clientX, startY: clientY, planeY, offset: null, dragging: false };
  consumed = true;
  setControlsEnabled(false);
}

export function handlePressMove(clientX: number, clientY: number) {
  if (!press) return;
  const { camera, dom } = sceneRefs;
  if (!camera || !dom) return;
  if (!press.dragging) {
    if (Math.hypot(clientX - press.startX, clientY - press.startY) < DRAG_THRESHOLD) return;
    const grab = intersectHorizontal(rayFromClient(camera, dom, press.startX, press.startY), press.planeY);
    const inst = useLab.getState().doc.instances[press.instanceId];
    if (!grab || !inst) return;
    press.offset = { x: inst.position.x - grab.x, z: inst.position.z - grab.z };
    press.dragging = true;
    useLab.getState().beginDrag(press.instanceId);
    document.body.dataset.dragging = 'true';
  }
  const p = intersectHorizontal(rayFromClient(camera, dom, clientX, clientY), press.planeY);
  if (p && press.offset) useLab.getState().dragTo({ x: p.x + press.offset.x, z: p.z + press.offset.z });
}

export function handlePressEnd() {
  if (!press) return;
  const st = useLab.getState();
  if (press.dragging) {
    st.endDrag();
  } else if (press.pin) {
    st.select({ kind: 'pin', ref: press.pin });
  } else {
    st.select({ kind: 'instance', id: press.instanceId });
  }
  delete document.body.dataset.dragging;
  press = null;
  setControlsEnabled(true);
}

export function cancelPress() {
  if (press?.dragging) useLab.getState().endDrag();
  delete document.body.dataset.dragging;
  press = null;
  setControlsEnabled(true);
}
