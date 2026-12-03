/**
 * Entrenamiento de la IA del robot araña: `npm run train:spider`.
 *
 * Ejecuta 120 pruebas en la física (60 alturas de obstáculo entre 0,5 y 7,5 cm, con cada marcha),
 * ajusta el modelo y lo guarda en `src/robot/aiModel.json`. En `npm test` normal se salta (tarda
 * ≈ 2 minutos); solo corre con `--mode train`.
 */
import { writeFileSync } from 'node:fs';
import { beforeAll, it } from 'vitest';
import { train } from './ai';
import { compileArduino } from '../../firmware/build/arduinoBuild';
import { SPIDER_INO } from '../firmware/examplesRobot';
import { POLICIES, runFirmware, runPolicy, type Policy } from './bench';
import { rand, runTrial, type Trial } from './trials';
import { initPhysics } from './world';

const TRAINING = import.meta.env.MODE === 'train';

beforeAll(async () => {
  if (TRAINING) await initPhysics();
});

it.skipIf(!TRAINING)(
  'entrena el modelo con pruebas en la física y lo compara con las reglas',
  async () => {
    const r = rand(2026);
    const trials: Trial[] = [];
    for (let i = 0; i < 60; i++) {
      // Alturas repartidas por igual de 0,5 a 7,5 cm, con un poco de azar dentro de cada tramo.
      const h = (0.5 + (7 * (i + r())) / 60) / 100;
      for (const g of ['normal', 'terreno'] as const) trials.push(runTrial(h, g, 1000 + i * 2 + (g === 'normal' ? 0 : 1)));
    }
    const model = train(trials);
    // Comparación en obstáculos que no ha visto (semillas distintas), de 1 a 7 cm.
    model.bench = [];
    for (let k = 0; k <= 12; k++) {
      const h = (1 + 0.5 * k) / 100;
      for (const p of Object.keys(POLICIES) as Policy[]) {
        const r = runPolicy(p, h, 5000 + k, model);
        model.bench.push([p, h, r.outcome, Math.round(r.saturation * 1000) / 1000, Math.round(r.pushing * 10) / 10, r.good ? 1 : 0]);
      }
    }
    // El firmware real del ESP32 en cosimulación, en las mismas pruebas. Lleva compilados los
    // números del modelo anterior: si cambian, hay que volver a entrenar para que coincidan.
    const fw = await compileArduino(SPIDER_INO);
    if (!fw.ok || !fw.wasm) throw new Error('El firmware no compila');
    for (let k = 0; k <= 12; k++) {
      const h = (1 + 0.5 * k) / 100;
      const r = runFirmware(fw.wasm, h, 5000 + k);
      model.bench.push(['firmware', h, r.outcome, Math.round(r.saturation * 1000) / 1000, Math.round(r.pushing * 10) / 10, r.good ? 1 : 0]);
    }
    for (const p of [...(Object.keys(POLICIES) as Policy[]), 'firmware']) {
      const rs = model.bench.filter((b) => b[0] === p);
      console.log(
        `${p}: bien ${rs.filter((b) => b[5]).length}/${rs.length}, empujando ${rs.reduce((s, b) => s + b[4], 0).toFixed(1)} s, saturación ${((rs.reduce((s, b) => s + b[3], 0) / rs.length) * 100).toFixed(0)} %  ${rs.map((b) => `${(b[1] * 100).toFixed(1)}:${b[2]}/${b[4]}s`).join(' ')}`,
      );
    }
    writeFileSync(new URL('./aiModel.json', import.meta.url), JSON.stringify(model) + '\n');
    for (const g of ['normal', 'terreno'] as const) {
      const m = model.gaits[g];
      // Altura percibida a la que P(pasa) = 50 %.
      console.log(
        `${g}: a=${m.a.toFixed(2)} b=${m.b.toFixed(2)} 50 % a ${(-m.a / m.b).toFixed(2)} cm, aciertos en reserva ${(m.testAccuracy * 100).toFixed(0)} % (${m.testN}), saturación ${(m.saturation * 100).toFixed(0)} %`,
      );
    }
    for (const t of trials) console.log(`T ${(t.height * 100).toFixed(2)} ${(t.sensed * 100).toFixed(2)} ${t.gait} ${t.success ? 1 : 0}`);
  },
  1_200_000,
);
