import { RoundedBox } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { markConsumed, wasConsumed } from '../../scene/interaction';
import { drawSevenSeg } from '../../scene/sevenSeg';
import { useCanvasTexture } from '../../scene/useCanvasTexture';
import { useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { DMM_DIM, DMM_JACK_X, DMM_JACK_Z, DMM_MODES } from './definition';

const FONT = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const FACE = { w: 80, d: 168, s: 8 }; // mm y px/mm
const DIAL_Z = 14;
const DIAL_R = 23;
const LCD = { w: 64, d: 34, z: -52 };

/** Ángulo del selector para cada función: de −120° a +120°, visto desde arriba. */
export const dialAngle = (k: number) => ((-120 + k * 40) * Math.PI) / 180;

const holsterMat = new THREE.MeshStandardMaterial({ color: '#e8b62c', roughness: 0.78 });
const knobMat = new THREE.MeshStandardMaterial({ color: '#2a2e31', roughness: 0.55 });
const ridgeMat = new THREE.MeshStandardMaterial({ color: '#f1f2ee', roughness: 0.5 });
const holeMat = new THREE.MeshStandardMaterial({ color: '#0d0f10', roughness: 0.9 });
const jackMats = {
  red: new THREE.MeshStandardMaterial({ color: '#c8302a', roughness: 0.45 }),
  black: new THREE.MeshStandardMaterial({ color: '#1b1d1f', roughness: 0.45 }),
};

/** Serigrafía fija del frontal: marcas del selector, jacks y advertencias. */
function useFaceTexture() {
  return useCanvasTexture(
    FACE.w * FACE.s,
    FACE.d * FACE.s,
    (ctx, W, H) => {
      const s = FACE.s;
      const px = (x: number) => (x + FACE.w / 2) * s;
      const pz = (z: number) => (z + FACE.d / 2) * s;
      ctx.fillStyle = '#33383c';
      ctx.fillRect(0, 0, W, H);
      // marco de la pantalla
      ctx.fillStyle = '#1f2326';
      ctx.fillRect(px(-LCD.w / 2 - 3), pz(LCD.z - LCD.d / 2 - 3), (LCD.w + 6) * s, (LCD.d + 6) * s);
      ctx.fillStyle = '#d7dad5';
      ctx.font = `600 ${3.2 * s}px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText('6000 cuentas, autorrango', px(-LCD.w / 2), pz(LCD.z + LCD.d / 2 + 7.5));
      // marcas del selector
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      DMM_MODES.forEach((m, k) => {
        const a = dialAngle(k);
        const r = DIAL_R + 7.5;
        const x = Math.sin(a) * r;
        const z = DIAL_Z - Math.cos(a) * r;
        ctx.fillStyle = m.value === 'off' ? '#9aa1a6' : m.value === 'ma' || m.value === 'a' ? '#ffb4a8' : '#f2f3ef';
        ctx.font = `700 ${3.4 * s}px ${FONT}`;
        ctx.fillText(m.short, px(x), pz(z));
        ctx.strokeStyle = 'rgba(242,243,239,0.55)';
        ctx.lineWidth = 0.5 * s;
        ctx.beginPath();
        ctx.moveTo(px(Math.sin(a) * (DIAL_R + 1.5)), pz(DIAL_Z - Math.cos(a) * (DIAL_R + 1.5)));
        ctx.lineTo(px(Math.sin(a) * (DIAL_R + 3.5)), pz(DIAL_Z - Math.cos(a) * (DIAL_R + 3.5)));
        ctx.stroke();
      });
      // rótulos de los jacks
      ctx.font = `700 ${3.2 * s}px ${FONT}`;
      const jacks: [number, string, string][] = [
        [DMM_JACK_X.a, '10A', '#ffb4a8'],
        [DMM_JACK_X.ma, 'mA', '#ffb4a8'],
        [DMM_JACK_X.com, 'COM', '#f2f3ef'],
        [DMM_JACK_X.vo, 'VΩ→|', '#f2f3ef'],
      ];
      for (const [x, label, color] of jacks) {
        ctx.fillStyle = color;
        ctx.fillText(label, px(x), pz(DMM_JACK_Z - 9));
      }
      ctx.font = `600 ${2.4 * s}px ${FONT}`;
      ctx.fillStyle = '#ffb4a8';
      ctx.fillText('FUSIBLE 10 A', px(DMM_JACK_X.a), pz(DMM_JACK_Z + 8));
      ctx.fillText('FUSIBLE 400 mA', px(DMM_JACK_X.ma), pz(DMM_JACK_Z + 8));
      ctx.fillStyle = '#c9cdc8';
      ctx.fillText('CAT III 600 V', px(22), pz(DMM_JACK_Z + 8));
    },
    [],
  );
}

function useLcdTexture(display: string, unit: string, mode: string, beep: boolean) {
  return useCanvasTexture(
    512,
    272,
    (ctx, W, H) => {
      ctx.fillStyle = '#b8c3b2';
      ctx.fillRect(0, 0, W, H);
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(0,0,0,0.08)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      if (mode === 'off') return;
      const ink = '#1c231f';
      const negative = display.startsWith('-');
      drawSevenSeg(ctx, negative ? display.slice(1) : display, W - 110, 46, 150, 4, {
        on: ink,
        off: 'rgba(28,35,31,0.06)',
        skew: 0.08,
      });
      ctx.fillStyle = ink;
      if (negative) ctx.fillRect(22, 112, 34, 14);
      ctx.font = `700 54px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.fillText(unit, W - 100, 190);
      ctx.font = `700 30px ${FONT}`;
      const ann = mode === 'vdc' || mode === 'ma' || mode === 'a' ? 'DC' : mode === 'diode' ? '→|' : mode === 'cont' ? '·)))' : 'AUTO';
      ctx.fillText(ann, 24, 40);
      if (beep) ctx.fillText('♪', 24, 236);
    },
    [display, unit, mode, beep],
  );
}

function MultimeterModelImpl({ instance, params, sim }: PartModelProps) {
  const face = useFaceTexture();
  const mode = String(params.mode ?? 'vdc');
  const v = sim?.values;
  const lcd = useLcdTexture(String(v?.display ?? (mode === 'off' ? '' : '----')), String(v?.unit ?? ''), mode, !!v?.beep);
  const k = Math.max(0, DMM_MODES.findIndex((m) => m.value === mode));
  const faceMaterials = useMemo(() => {
    const top = new THREE.MeshStandardMaterial({ map: face, roughness: 0.6 });
    const side = new THREE.MeshStandardMaterial({ color: '#33383c', roughness: 0.6 });
    return [side, side, top, side, side, side];
  }, [face]);

  const turnDial = (e: ThreeEvent<PointerEvent>) => {
    if (e.nativeEvent.button !== 0 || wasConsumed() || instance.id === '__ghost') return;
    const st = useLab.getState();
    if (st.placement || st.tool !== 'select') return;
    e.stopPropagation();
    markConsumed();
    const dir = e.nativeEvent.shiftKey ? -1 : 1;
    const next = DMM_MODES[(k + dir + DMM_MODES.length) % DMM_MODES.length].value;
    st.updateParams(instance.id, { mode: next });
  };

  const H = DMM_DIM.h;
  return (
    <group>
      <RoundedBox args={[DMM_DIM.w, H, DMM_DIM.d]} radius={7} smoothness={4} position={[0, H / 2, 0]} material={holsterMat} castShadow receiveShadow />
      <mesh position={[0, H - 0.6, 0]} material={faceMaterials} receiveShadow>
        <boxGeometry args={[FACE.w, 1.6, FACE.d]} />
      </mesh>
      {/* Pantalla LCD */}
      <mesh position={[0, H + 0.25, LCD.z]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[LCD.w, LCD.d]} />
        <meshStandardMaterial map={lcd} roughness={0.25} metalness={0} />
      </mesh>
      {/* Selector giratorio: clic para avanzar, Mayús + clic para retroceder */}
      <group position={[0, H, DIAL_Z]} rotation-y={-dialAngle(k)} onPointerDown={turnDial}>
        <mesh material={knobMat} position-y={3} castShadow>
          <cylinderGeometry args={[DIAL_R - 2, DIAL_R, 6, 40]} />
        </mesh>
        <mesh material={ridgeMat} position={[0, 6.4, -DIAL_R / 2 + 2]} castShadow>
          <boxGeometry args={[3.2, 1.6, DIAL_R - 4]} />
        </mesh>
        <mesh material={knobMat} position={[0, 6.6, 0]}>
          <boxGeometry args={[7, 2.2, DIAL_R * 1.7]} />
        </mesh>
      </group>
      {/* Jacks */}
      {(
        [
          [DMM_JACK_X.a, 'red'],
          [DMM_JACK_X.ma, 'red'],
          [DMM_JACK_X.com, 'black'],
          [DMM_JACK_X.vo, 'red'],
        ] as const
      ).map(([x, c]) => (
        <group key={x} position={[x, H, DMM_JACK_Z]}>
          <mesh material={jackMats[c]} position-y={0.6}>
            <cylinderGeometry args={[4.2, 4.6, 1.6, 28]} />
          </mesh>
          <mesh material={holeMat} position-y={1.45}>
            <cylinderGeometry args={[2.1, 2.1, 0.2, 20]} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export const MultimeterModel = memo(MultimeterModelImpl);
