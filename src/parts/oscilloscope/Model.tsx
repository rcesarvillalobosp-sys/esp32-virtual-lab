import { RoundedBox } from '@react-three/drei';
import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { paintScope, scopeView, TRACE_COLORS } from '../../instruments/scopeScreen';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import { useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { SCOPE_DIM, SCOPE_FRONT_Z, SCOPE_POST, SCOPE_SCREEN } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const { w: W, h: H, d: D } = SCOPE_DIM;
const caseMat = new THREE.MeshStandardMaterial({ color: '#3d4a52', roughness: 0.55, metalness: 0.3 });
const bezelMat = new THREE.MeshStandardMaterial({ color: '#15191b', roughness: 0.5 });
const knobMat = new THREE.MeshStandardMaterial({ color: '#202426', roughness: 0.45 });
const metalMat = new THREE.MeshStandardMaterial({ color: '#d4d7da', metalness: 0.95, roughness: 0.25 });
const footMat = new THREE.MeshStandardMaterial({ color: '#1d2023', roughness: 0.8 });
const POSTS = [
  ['ch1', SCOPE_POST.ch1X, TRACE_COLORS[0]],
  ['ch2', SCOPE_POST.ch2X, TRACE_COLORS[1]],
  ['gnd', SCOPE_POST.gndX, '#1b1d1f'],
] as const;
/** Mandos decorativos (vertical, horizontal y disparo) a la derecha de la pantalla. */
const KNOBS: [number, number, number][] = [
  [62, 108, 8],
  [86, 108, 8],
  [62, 76, 6.5],
  [86, 76, 6.5],
  [108, 92, 7],
];

function usePanel() {
  return useCanvasTexture(
    W * 6,
    H * 6,
    (ctx, cw, ch) => {
      const s = 6;
      const px = (x: number) => (x + W / 2) * s;
      const py = (y: number) => (H - y) * s;
      const g = ctx.createLinearGradient(0, 0, 0, ch);
      g.addColorStop(0, '#e4e7e3');
      g.addColorStop(1, '#d6dad5');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#2b3236';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${3.4 * s}px ${FONT}`;
      ctx.fillText('VERTICAL', px(74), py(122));
      ctx.fillText('HORIZONTAL · DISPARO', px(86), py(64));
      ctx.font = `600 ${3 * s}px ${FONT}`;
      ctx.fillText('CH1', px(SCOPE_POST.ch1X), py(SCOPE_POST.y + 13));
      ctx.fillText('CH2', px(SCOPE_POST.ch2X), py(SCOPE_POST.y + 13));
      ctx.fillText('GND', px(SCOPE_POST.gndX), py(SCOPE_POST.y + 13));
      ctx.fillText('1 MΩ · 300 V máx.', px(85), py(SCOPE_POST.y - 13));
      ctx.font = `600 ${2.6 * s}px ${FONT}`;
      ctx.fillStyle = '#5b666b';
      ctx.textAlign = 'left';
      ctx.fillText('Osciloscopio digital · 2 canales', px(-W / 2 + 8), py(H - 7));
    },
    [],
  );
}

function ScopeModelImpl({ instance, params }: PartModelProps) {
  const panel = usePanel();
  const cap = useLab((s) => s.captures[instance.id]);
  const busy = useLab((s) => Boolean(s.scopeBusy[instance.id]));
  const view = scopeView(params);
  const viewKey = JSON.stringify(view);
  const screen = useCanvasTexture(600, 384, (ctx, w, h) => paintScope(ctx, w, h, cap, view, busy && !cap), [cap, viewKey, busy && !cap]);
  const frontMats = useMemo(() => {
    const front = new THREE.MeshStandardMaterial({ map: panel, roughness: 0.55 });
    return [caseMat, caseMat, caseMat, caseMat, front, caseMat];
  }, [panel]);
  const Z = SCOPE_FRONT_Z;
  return (
    <group>
      <RoundedBox args={[W, H - 6, D]} radius={4} smoothness={3} position={[0, (H - 6) / 2 + 6, 0]} material={caseMat} castShadow receiveShadow />
      <mesh position={[0, H / 2, Z - 1]} material={frontMats} castShadow>
        <boxGeometry args={[W, H, 3]} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * (W / 2 - 16), 3, sz * (D / 2 - 14)]} material={footMat}>
            <cylinderGeometry args={[7, 8, 6, 16]} />
          </mesh>
        )),
      )}
      <mesh position={[SCOPE_SCREEN.x, SCOPE_SCREEN.y, Z + 0.8]} material={bezelMat}>
        <boxGeometry args={[SCOPE_SCREEN.w + 8, SCOPE_SCREEN.h + 8, 1.6]} />
      </mesh>
      <mesh position={[SCOPE_SCREEN.x, SCOPE_SCREEN.y, Z + 1.7]}>
        <planeGeometry args={[SCOPE_SCREEN.w, SCOPE_SCREEN.h]} />
        <meshBasicMaterial map={screen} toneMapped={false} />
      </mesh>
      {KNOBS.map(([x, y, r]) => (
        <mesh key={`${x}${y}`} position={[x, y, Z + 4]} rotation-x={Math.PI / 2} material={knobMat} castShadow>
          <cylinderGeometry args={[r - 0.8, r, 8, 28]} />
        </mesh>
      ))}
      {POSTS.map(([k, x, color]) => (
        <group key={k} position={[x, SCOPE_POST.y, Z]}>
          <mesh rotation-x={Math.PI / 2} position-z={4.5} castShadow>
            <cylinderGeometry args={[5.5, 6, 9, 24]} />
            <meshStandardMaterial color={color} roughness={0.4} />
          </mesh>
          <mesh rotation-x={Math.PI / 2} position-z={11} material={metalMat}>
            <cylinderGeometry args={[2.2, 2.2, 4, 16]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export const ScopeModel = memo(ScopeModelImpl);
