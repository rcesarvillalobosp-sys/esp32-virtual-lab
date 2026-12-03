/**
 * Piezas comunes de los módulos de sensores y actuadores ("breakout boards"): PCB con
 * serigrafía, tira de pines macho hacia abajo (se insertan en la protoboard) y LED indicador.
 *
 * Convención de los módulos: pines en x = 0, P, 2P… sobre z = 0; la placa se extiende hacia −Z.
 * La base (y = 0) es donde apoya el espaciador de plástico de la tira de pines.
 */
import { useMemo, type ReactNode } from 'react';
import * as THREE from 'three';
import { PITCH } from '../core/geometry';
import { HEADER_H, PCB_T } from './moduleHeader';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const plastic = new THREE.MeshStandardMaterial({ color: '#141516', roughness: 0.6 });
const gold = new THREE.MeshStandardMaterial({ color: '#d8c27a', metalness: 0.85, roughness: 0.3 });
const pinGeo = new THREE.BoxGeometry(0.64, HEADER_H + PCB_T + 1.4 + 6, 0.64);

export interface ModuleBoardProps {
  /** Número de pines de la tira. */
  pins: number;
  labels: string[];
  /** Tamaño de la PCB (mm) y su desplazamiento en X respecto al primer pin. */
  width: number;
  depth: number;
  offsetX?: number;
  color: string;
  title?: string;
  children?: ReactNode;
}

export function ModuleBoard({ pins, labels, width, depth, offsetX, color, title, children }: ModuleBoardProps) {
  const cx = offsetX ?? ((pins - 1) * PITCH) / 2;
  const tex = useMemo(() => {
    const s = 14;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * s);
    canvas.height = Math.round(depth * s);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // pads y rótulos junto a la fila de pines (borde +Z = parte inferior del lienzo)
    const px = (x: number) => (x - (cx - width / 2)) * s;
    const yPins = canvas.height - 1.8 * s;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.font = `700 ${1.35 * s}px ${FONT}`;
    for (let k = 0; k < pins; k++) {
      ctx.fillStyle = '#c7a24a';
      ctx.beginPath();
      ctx.arc(px(k * PITCH), yPins, 0.9 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#eef1f4';
      ctx.fillText(labels[k] ?? '', px(k * PITCH), yPins - 1.2 * s);
    }
    if (title) {
      ctx.textBaseline = 'top';
      ctx.font = `700 ${1.6 * s}px ${FONT}`;
      ctx.fillText(title, canvas.width / 2, 0.8 * s);
    }
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [pins, labels, width, depth, cx, color, title]);
  const mats = useMemo(() => {
    const side = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const top = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
    return [side, side, top, side, side, side];
  }, [tex, color]);
  const pinXs = Array.from({ length: pins }, (_, k) => k * PITCH);
  return (
    <group>
      <mesh position={[((pins - 1) * PITCH) / 2, HEADER_H / 2, 0]} material={plastic} castShadow>
        <boxGeometry args={[pins * PITCH, HEADER_H, 2.5]} />
      </mesh>
      {pinXs.map((x) => (
        <mesh key={x} geometry={pinGeo} material={gold} position={[x, (HEADER_H + PCB_T + 1.4 - 6) / 2, 0]} castShadow />
      ))}
      <mesh position={[cx, HEADER_H + PCB_T / 2, -depth / 2 + 2]} material={mats} castShadow receiveShadow>
        <boxGeometry args={[width, PCB_T, depth]} />
      </mesh>
      <group position={[0, HEADER_H + PCB_T, 0]}>{children}</group>
    </group>
  );
}

/** LED SMD indicador (encendido según `on`, 0–1). */
export function IndicatorLed({ position, color, on }: { position: [number, number, number]; color: string; on: number }) {
  return (
    <mesh position={position}>
      <boxGeometry args={[1.6, 0.6, 0.9]} />
      <meshStandardMaterial color="#3a2a2a" emissive={color} emissiveIntensity={on * 3} toneMapped={false} />
    </mesh>
  );
}

export { PITCH };
