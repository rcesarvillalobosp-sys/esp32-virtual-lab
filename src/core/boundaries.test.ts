import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * El núcleo y los contratos de simulación deben poder ejecutarse en un Web Worker o en Node,
 * sin React ni Three.js. Esta prueba falla si alguien los importa.
 */
const FORBIDDEN = /from\s+['"](react|react-dom|three|@react-three\/[^'"]+|zustand)['"/]/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : [];
  });
}

describe('límites de la arquitectura', () => {
  for (const dir of ['src/core', 'src/sim']) {
    it(`${dir} no importa React, Three.js ni el store`, () => {
      const offenders = files(dir).filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')));
      expect(offenders).toEqual([]);
    });
  }

  it('las definiciones y los modelos eléctricos de los componentes son código puro', () => {
    const defs = files('src/parts').filter((f) => f.endsWith('definition.ts') || f.endsWith('electrical.ts'));
    expect(defs.length).toBeGreaterThan(0);
    const offenders = defs.filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
