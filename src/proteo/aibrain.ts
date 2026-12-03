/** Fase 14: la IA entrenada con los ensayos guardados en ai-data.json (los genera ai.data.test.ts). */
import data from './ai-data.json';
import { train, type Sample } from './ai';

export interface Row extends Sample {
  set: 'train' | 'val';
  hTrue: number;
  surface: string;
  fell: boolean;
  touched: boolean;
}
export const DATA = data as { trainedAt: string; rows: Row[] };
export const BRAIN = train(DATA.rows.filter((r) => r.set === 'train'));
