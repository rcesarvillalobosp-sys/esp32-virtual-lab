import * as THREE from 'three';
import { footprintWorld } from '../core/geometry';
import { getDefinition, resolveParams } from '../core/registry';
import { getNetlist, useLab } from '../store/labStore';
import { sceneRefs } from './sceneRefs';

export type ViewName = 'perspective' | 'top' | 'front';

export const VIEW_LABELS: Record<ViewName, string> = {
  perspective: 'Perspectiva',
  top: 'Superior',
  front: 'Frontal',
};

const target = new THREE.Vector3();

export function setView(view: ViewName) {
  const c = sceneRefs.controls;
  if (!c) return;
  c.getTarget(target);
  const t = target;
  switch (view) {
    case 'perspective':
      void c.setLookAt(t.x, t.y + 168, t.z + 130, t.x, t.y, t.z, true);
      break;
    case 'top':
      void c.setLookAt(t.x, t.y + 260, t.z + 0.01, t.x, t.y, t.z, true);
      break;
    case 'front':
      void c.setLookAt(t.x, t.y + 55, t.z + 235, t.x, t.y, t.z, true);
      break;
  }
}

/** Encuadra la pieza seleccionada (o todo el montaje si no hay selección). */
export function focusSelection() {
  const c = sceneRefs.controls;
  if (!c) return;
  const { doc, selection } = useLab.getState();
  const nl = getNetlist(doc);
  const ids = selection?.kind === 'instance' ? [selection.id] : doc.order;
  const box = new THREE.Box3();
  for (const id of ids) {
    const inst = doc.instances[id];
    const def = inst && getDefinition(inst.type);
    if (!inst || !def) continue;
    const fp = def.footprint(resolveParams(def, inst.params));
    const w = footprintWorld(fp, inst.position, inst.rotation);
    const y = nl.mounts.get(id)?.baseY ?? 0;
    box.expandByPoint(new THREE.Vector3(w.minX, y, w.minZ));
    box.expandByPoint(new THREE.Vector3(w.maxX, y + fp.height, w.maxZ));
  }
  if (box.isEmpty()) {
    void c.setLookAt(0, 230, 330, 0, 0, 30, true);
    return;
  }
  void c.fitToBox(box, true, { paddingTop: 12, paddingBottom: 12, paddingLeft: 12, paddingRight: 12 });
}
