import { invalidate } from '@react-three/fiber';
import { memo, useEffect } from 'react';
import * as THREE from 'three';
import { PITCH } from '../../core/geometry';
import { pwmOnNet, useLab } from '../../store/labStore';
import type { PartModelProps } from '../types';
import { SERVO_PULSE } from './definition';

const body = new THREE.MeshPhysicalMaterial({ color: '#2d5bd8', roughness: 0.3, transmission: 0.25, thickness: 2 });
const horn = new THREE.MeshStandardMaterial({ color: '#f4f4f1', roughness: 0.5 });
const plug = new THREE.MeshStandardMaterial({ color: '#151515', roughness: 0.6 });
const WIRES = ['#5a3a22', '#c8261e', '#f08a1c'];

/**
 * Ángulo de un servo de posición a partir del pulso: θ = 180° · (t − t₀°) / (t₁₈₀° − t₀°).
 * Devuelve `undefined` sin pulsos válidos (frecuencia fuera de 40–400 Hz o pulso fuera de rango).
 */
export function servoAngle(duty: number, freq: number) {
  if (!(freq >= 40 && freq <= 400)) return undefined;
  const us = (duty / freq) * 1e6;
  if (us < 300 || us > 2700) return undefined;
  return Math.min(180, Math.max(0, (180 * (us - SERVO_PULSE.min)) / (SERVO_PULSE.max - SERVO_PULSE.min)));
}

/** Ángulo actual del servo según el PWM del firmware en su pin SIG. */
export const useServoAngle = (id: string) =>
  useLab((s) => {
    const p = pwmOnNet(s.doc, s.fwPins, id, 'sig');
    return p ? servoAngle(p.duty, p.freq) : undefined;
  });

function ServoModelImpl({ instance, sim }: PartModelProps) {
  const angle = useServoAngle(instance.id);
  const powered = Boolean(sim?.values.powered);
  const shown = powered && angle !== undefined ? angle : 90;
  useEffect(() => invalidate(), [shown]);
  return (
    <group>
      <mesh position={[PITCH, 1.5, -1]} material={plug} castShadow>
        <boxGeometry args={[3 * PITCH, 3, 6]} />
      </mesh>
      {WIRES.map((c, k) => (
        <mesh key={c} position={[k * PITCH, 0.8, -12]}>
          <boxGeometry args={[0.9, 0.9, 16]} />
          <meshStandardMaterial color={c} roughness={0.6} />
        </mesh>
      ))}
      <group position={[PITCH, 0, -30]}>
        <mesh position={[0, 11.4, 0]} material={body} castShadow>
          <boxGeometry args={[12, 22.8, 22.5]} />
        </mesh>
        <mesh position={[0, 16, 0]} material={body} castShadow>
          <boxGeometry args={[12, 2.5, 32]} />
        </mesh>
        <mesh position={[0, 23.8, 5.5]} material={horn}>
          <cylinderGeometry args={[2.4, 2.4, 3.6, 24]} />
        </mesh>
        <group position={[0, 25.8, 5.5]} rotation={[0, ((shown - 90) * Math.PI) / 180, 0]}>
          <mesh position={[0, 0, -7]} material={horn} castShadow>
            <boxGeometry args={[4, 1.4, 17]} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

export const ServoModel = memo(ServoModelImpl);
