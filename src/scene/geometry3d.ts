import * as THREE from 'three';
import type { Netlist } from '../core/netlist';
import type { TerminalRef } from '../core/types';
import { terminalKey } from '../core/types';

/** Altura de la base de una instancia: 0 en la mesa o la cara superior de su protoboard. */
export const baseYOf = (nl: Netlist, instanceId: string) => nl.mounts.get(instanceId)?.baseY ?? 0;

/** Punto de enganche de un cable en coordenadas de mundo (mm). */
export function terminalPoint(nl: Netlist, ref: TerminalRef, out = new THREE.Vector3()) {
  const p = nl.pins.get(terminalKey(ref));
  if (!p) return null;
  return out.set(p.world.x, baseYOf(nl, ref.instance) + p.pin.attachY, p.world.z);
}

const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const hit = new THREE.Vector3();

export function rayFromClient(camera: THREE.Camera, dom: HTMLElement, clientX: number, clientY: number) {
  const r = dom.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return raycaster;
}

/** Intersección del rayo con el plano horizontal y = h. */
export function intersectHorizontal(ray: THREE.Raycaster, h: number) {
  plane.constant = -h;
  return ray.ray.intersectPlane(plane, hit) ? hit.clone() : null;
}

/**
 * Punto de la superficie bajo el cursor: la cara superior de una protoboard o la mesa.
 * `exclude` evita apoyar una pieza sobre sí misma o sobre lo que arrastra.
 */
export function surfacePoint(
  ray: THREE.Raycaster,
  surfaces: Iterable<THREE.Object3D>,
  exclude: Set<string> = new Set(),
) {
  const objs = [...surfaces].filter((o) => !exclude.has(o.userData.instanceId));
  const hits = objs.length ? ray.intersectObjects(objs, false) : [];
  if (hits.length) return { point: hits[0].point.clone(), surface: hits[0].object.userData.instanceId as string };
  const p = intersectHorizontal(ray, 0);
  return p ? { point: p, surface: null } : null;
}
