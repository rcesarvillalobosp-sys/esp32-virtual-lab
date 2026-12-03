import { memo, useMemo } from 'react';
import * as THREE from 'three';
import { IndicatorLed, ModuleBoard, PITCH } from '../moduleKit';
import type { PartModelProps } from '../types';

/** Rejilla de ventilación de la carcasa del DHT (blanca en el DHT22, azul en el DHT11). */
function grilleTexture(body: string) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 192;
  const x = c.getContext('2d')!;
  x.fillStyle = body;
  x.fillRect(0, 0, 128, 192);
  x.fillStyle = 'rgba(0,0,0,0.55)';
  for (let r = 0; r < 7; r++) for (let k = 0; k < 4; k++) x.fillRect(14 + k * 27, 14 + r * 24, 18, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function DhtModelImpl({ params, sim }: PartModelProps) {
  const dht11 = params.kind === 'dht11';
  const body = dht11 ? '#4b8fd6' : '#f2f2ee';
  const mats = useMemo(() => {
    const side = new THREE.MeshStandardMaterial({ color: body, roughness: 0.7 });
    const front = new THREE.MeshStandardMaterial({ map: grilleTexture(body), roughness: 0.7 });
    return [side, side, front, side, side, side];
  }, [body]);
  return (
    <ModuleBoard pins={3} labels={['+', 'OUT', '−']} width={15.5} depth={25} color="#1f5aa6" title={dht11 ? 'DHT11' : 'DHT22'}>
      <mesh position={[PITCH, 3.8, -12.5]} material={mats} castShadow>
        <boxGeometry args={[12, 7.6, 15.5]} />
      </mesh>
      <IndicatorLed position={[PITCH + 5.4, 0.3, -1.8]} color="#ff3b2f" on={sim?.values.powered ? 1 : 0} />
    </ModuleBoard>
  );
}

export const DhtModel = memo(DhtModelImpl);
