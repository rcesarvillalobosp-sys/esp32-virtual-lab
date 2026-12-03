import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { IndicatorLed, ModuleBoard, PITCH } from '../moduleKit';
import type { PartModelProps } from '../types';
import { RELAY_D, RELAY_TERMINAL_X, RELAY_TERMINAL_Z, RELAY_W } from './definition';

const terminal = new THREE.MeshStandardMaterial({ color: '#2a63c4', roughness: 0.5 });
const screw = new THREE.MeshStandardMaterial({ color: '#c9ccd1', metalness: 0.9, roughness: 0.3 });

function cubeTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const x = c.getContext('2d')!;
  x.fillStyle = '#1f5fd0';
  x.fillRect(0, 0, 256, 256);
  x.fillStyle = '#e8eef8';
  x.textAlign = 'center';
  x.font = '700 30px "Barlow Semi Condensed", sans-serif';
  x.fillText('SONGLE', 128, 70);
  x.font = '600 24px "Barlow Semi Condensed", sans-serif';
  x.fillText('SRD-05VDC-SL-C', 128, 120);
  x.fillText('10A 250VAC', 128, 160);
  x.fillText('10A 30VDC', 128, 195);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function RelayModelImpl({ sim }: PartModelProps) {
  const on = Boolean(sim?.values.on);
  const mats = useMemo(() => {
    const side = new THREE.MeshStandardMaterial({ color: '#1f5fd0', roughness: 0.45 });
    const top = new THREE.MeshStandardMaterial({ map: cubeTexture(), roughness: 0.45 });
    return [side, side, top, side, side, side];
  }, []);
  return (
    <ModuleBoard pins={3} labels={['IN', 'VCC', 'GND']} width={RELAY_W} depth={RELAY_D} offsetX={PITCH} color="#1e3f7a" title="1 RELAY">
      <mesh position={[PITCH, 7.5, -20]} material={mats} castShadow>
        <boxGeometry args={[15.5, 15, 19]} />
      </mesh>
      <mesh position={[PITCH, 4, RELAY_TERMINAL_Z]} material={terminal} castShadow>
        <boxGeometry args={[15, 8, 7.5]} />
      </mesh>
      {RELAY_TERMINAL_X.map((x) => (
        <mesh key={x} position={[x, 8.05, RELAY_TERMINAL_Z]} material={screw}>
          <cylinderGeometry args={[1.5, 1.5, 0.3, 20]} />
        </mesh>
      ))}
      <IndicatorLed position={[PITCH + 5.5, 0.3, -6]} color="#ff3b2f" on={sim?.values.powered ? 0.5 : 0} />
      <IndicatorLed position={[PITCH - 5.5, 0.3, -6]} color="#38e06b" on={on ? 1 : 0} />
    </ModuleBoard>
  );
}

export const RelayModel = memo(RelayModelImpl);
