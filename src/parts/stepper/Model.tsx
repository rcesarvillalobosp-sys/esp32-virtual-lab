import { useFrame } from '@react-three/fiber';
import { memo, useRef } from 'react';
import * as THREE from 'three';
import { useLab } from '../../store/labStore';
import { IndicatorLed, ModuleBoard, PITCH } from '../moduleKit';
import type { PartModelProps } from '../types';
import { STEPPER_MOTOR_Z, ULN_D, ULN_W } from './definition';

const chip = new THREE.MeshStandardMaterial({ color: '#151617', roughness: 0.5 });
const can = new THREE.MeshStandardMaterial({ color: '#b8bdc2', metalness: 0.85, roughness: 0.35 });
const capMat = new THREE.MeshStandardMaterial({ color: '#2a5bd0', roughness: 0.45 });
const shaftMat = new THREE.MeshStandardMaterial({ color: '#e1c25a', metalness: 0.8, roughness: 0.3 });
const flag = new THREE.MeshStandardMaterial({ color: '#e2512e', roughness: 0.5 });
const WIRE_COLORS = ['#2f6fd6', '#e8a1c0', '#e2c12b', '#e8812a', '#d23b2f'];

/**
 * Placa ULN2003 (pines hacia la protoboard, placa hacia −Z) y el 28BYJ-48 detrás. La aguja del
 * eje se acerca suavemente al ángulo que marcan los pasos del firmware.
 */
function StepperImpl({ instance, sim }: PartModelProps) {
  const target = useLab((s) => s.steppers[instance.id]?.angle ?? 0);
  const shaft = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    const g = shaft.current;
    if (!g) return;
    const goal = (-target * Math.PI) / 180;
    const d = goal - g.rotation.y;
    if (Math.abs(d) < 1e-4) return;
    g.rotation.y += d * Math.min(1, delta * 12);
    state.invalidate();
  });
  const cx = 2.5 * PITCH;
  const v = sim?.values;
  return (
    <group>
      <ModuleBoard pins={6} labels={['IN1', 'IN2', 'IN3', 'IN4', '−', '+']} width={ULN_W} depth={ULN_D} offsetX={cx} color="#2c7a3f" title="ULN2003">
        <mesh position={[cx - 4, 1.6, -15]} material={chip} castShadow>
          <boxGeometry args={[6.4, 3.2, 19.3]} />
        </mesh>
        {[0, 1, 2, 3].map((k) => (
          <IndicatorLed key={k} position={[cx + 8, 0.3, -8 - k * 4]} color="#ff3b2f" on={Number(v?.[`led${k + 1}`] ?? 0)} />
        ))}
        {/* conector del motor */}
        <mesh position={[cx, 3, -ULN_D + 4]}>
          <boxGeometry args={[13, 6, 5]} />
          <meshStandardMaterial color="#f1efe8" roughness={0.6} />
        </mesh>
      </ModuleBoard>
      {/* cable de 5 hilos */}
      {WIRE_COLORS.map((c, k) => (
        <mesh key={c} position={[cx - 4 + k * 2, 6, -ULN_D - 6]}>
          <boxGeometry args={[0.9, 0.9, 14]} />
          <meshStandardMaterial color={c} roughness={0.6} />
        </mesh>
      ))}
      <group position={[cx, 0, STEPPER_MOTOR_Z]}>
        <mesh position={[0, 9.5, 0]} material={can} castShadow>
          <cylinderGeometry args={[14, 14, 19, 40]} />
        </mesh>
        <mesh position={[0, 19.2, 0]} material={capMat}>
          <cylinderGeometry args={[13.6, 13.6, 0.6, 40]} />
        </mesh>
        {/* el eje de salida está desplazado 8 mm del centro */}
        <group ref={shaft} position={[0, 19.5, 8]}>
          <mesh position={[0, 4, 0]} material={shaftMat}>
            <cylinderGeometry args={[2.5, 2.5, 8, 16]} />
          </mesh>
          <mesh position={[0, 8.5, 6]} material={flag} castShadow>
            <boxGeometry args={[2, 1.5, 14]} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

export const StepperModel = memo(StepperImpl);
