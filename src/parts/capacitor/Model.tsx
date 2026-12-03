import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import type { PartModelProps } from '../types';
import { capLabel, ceramicCode } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const leadMat = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });
const discMat = new THREE.MeshStandardMaterial({ color: '#c8762b', roughness: 0.55 });
const topMat = new THREE.MeshStandardMaterial({ color: '#b9bec4', metalness: 0.85, roughness: 0.35 });
const INSERT = 2.2;

const legs = (xs: number[], h: number) =>
  xs.map((x) => (
    <mesh key={x} position={[x, (h - INSERT) / 2, 0]} material={leadMat} castShadow>
      <boxGeometry args={[0.5, h + INSERT, 0.5]} />
    </mesh>
  ));

/** Disco cerámico naranja con el código de tres cifras impreso. */
function CeramicImpl({ params }: PartModelProps) {
  const c = Number(params.capacitance) || 100e-9;
  const label = useCanvasTexture(
    128,
    128,
    (ctx) => {
      ctx.clearRect(0, 0, 128, 128);
      ctx.fillStyle = '#3a1f08';
      ctx.font = `700 46px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ceramicCode(c), 64, 66);
    },
    [c],
  );
  return (
    <group>
      {legs([0, 2 * PITCH], 3.5)}
      <group position={[PITCH, 7, 0]}>
        <mesh rotation-x={Math.PI / 2} scale={[1, 1, 1]} material={discMat} castShadow>
          <cylinderGeometry args={[3.4, 3.4, 2.2, 32]} />
        </mesh>
        <mesh position-z={1.12}>
          <planeGeometry args={[5.4, 5.4]} />
          <meshStandardMaterial map={label} transparent roughness={0.6} />
        </mesh>
      </group>
    </group>
  );
}

/** Cilindro de aluminio con funda azul y franja del negativo (hacia el terminal −, en +X). */
function ElectrolyticImpl({ params }: PartModelProps) {
  const c = Number(params.capacitance) || 100e-6;
  const rating = String(params.rating ?? '16');
  const r = c >= 470e-6 ? 4 : c >= 47e-6 ? 3.2 : 2.6;
  const h = c >= 470e-6 ? 13 : c >= 47e-6 ? 11 : 9;
  const sleeve = useCanvasTexture(
    512,
    256,
    (ctx, w, hh) => {
      ctx.fillStyle = '#1f4fa8';
      ctx.fillRect(0, 0, w, hh);
      // franja del negativo, centrada en u = 0 (lado +X de la geometría)
      ctx.fillStyle = '#d8dde6';
      ctx.fillRect(w * 0.18, 0, w * 0.14, hh);
      ctx.fillStyle = '#1f4fa8';
      ctx.font = `700 70px ${FONT}`;
      ctx.textAlign = 'center';
      for (let k = 0; k < 3; k++) ctx.fillText('−', w * 0.25, 70 + k * 70);
      ctx.fillStyle = '#e8edf5';
      ctx.font = `600 40px ${FONT}`;
      ctx.fillText(capLabel(c).replace(' ', ''), w * 0.66, 110);
      ctx.fillText(`${rating}V`, w * 0.66, 170);
    },
    [c, rating],
  );
  const mats = useMemo(() => [new THREE.MeshStandardMaterial({ map: sleeve, roughness: 0.4 }), topMat, topMat], [sleeve]);
  return (
    <group>
      {legs([0, 2 * PITCH], 1.2)}
      <mesh position={[PITCH, 1.2 + h / 2, 0]} material={mats} castShadow>
        <cylinderGeometry args={[r, r, h, 40]} />
      </mesh>
    </group>
  );
}

export const CeramicModel = memo(CeramicImpl);
export const ElectrolyticModel = memo(ElectrolyticImpl);
