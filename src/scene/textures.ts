import * as THREE from 'three';
import { PITCH } from '../core/geometry';
import {
  BB_BOUNDS,
  BB_COLUMNS,
  BB_ROWS,
  RAILS,
  RAIL_COLUMNS,
  colX,
  rowZ,
} from '../parts/breadboard/definition';
import {
  ESP32_DIM,
  ESP32_PIN_X,
  ESP32_ROW_FAR_Z,
  ESP32_ROW_NEAR_Z,
  esp32DevkitV1,
} from '../parts/esp32-devkit-v1/definition';

/**
 * Texturas procedurales dibujadas en canvas: no dependen de archivos externos y se
 * generan una sola vez. Todas usan milímetros reales × una densidad en píxeles/mm.
 */

const cache = new Map<string, THREE.CanvasTexture>();

function make(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w);
  canvas.height = Math.round(h);
  const ctx = canvas.getContext('2d')!;
  draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  cache.set(key, tex);
  return tex;
}

const UI_FONT = '"Barlow Semi Condensed", "Barlow", "Arial Narrow", sans-serif';

/** Ruido determinista (para que la textura sea igual en cada carga). */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/* ───────────────────────────── Alfombrilla ESD ───────────────────────────── */

export const MAT_SIZE = { w: 620, h: 430 };

export function esdMatTexture() {
  const s = 3.4; // px/mm
  const W = MAT_SIZE.w * s;
  const H = MAT_SIZE.h * s;
  return make('esd-mat', W, H, (ctx) => {
    ctx.fillStyle = '#48687a';
    ctx.fillRect(0, 0, W, H);

    // Textura de vinilo: moteado fino.
    const r = rng(7);
    for (let i = 0; i < 90000; i++) {
      const a = r() * 0.05;
      ctx.fillStyle = r() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 1.4})`;
      ctx.fillRect(r() * W, r() * H, 1.4, 1.4);
    }

    // Rejilla impresa: 10 mm fina y 50 mm marcada.
    for (let mm = 0; mm <= MAT_SIZE.w; mm += 10) {
      ctx.strokeStyle = mm % 50 === 0 ? 'rgba(206,226,240,0.16)' : 'rgba(206,226,240,0.07)';
      ctx.lineWidth = mm % 50 === 0 ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(mm * s, 30 * s);
      ctx.lineTo(mm * s, H - 18 * s);
      ctx.stroke();
    }
    for (let mm = 30; mm <= MAT_SIZE.h - 18; mm += 10) {
      ctx.strokeStyle = (mm - 30) % 50 === 0 ? 'rgba(206,226,240,0.16)' : 'rgba(206,226,240,0.07)';
      ctx.lineWidth = (mm - 30) % 50 === 0 ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(14 * s, mm * s);
      ctx.lineTo(W - 4 * s, mm * s);
      ctx.stroke();
    }

    // Regla milimetrada en el borde cercano.
    ctx.fillStyle = 'rgba(226,236,243,0.62)';
    ctx.strokeStyle = 'rgba(226,236,243,0.62)';
    ctx.font = `600 ${3.2 * s}px ${UI_FONT}`;
    ctx.textAlign = 'center';
    const y0 = H - 4 * s;
    for (let mm = 0; mm <= MAT_SIZE.w - 20; mm++) {
      const x = (14 + mm) * s;
      const len = mm % 10 === 0 ? 4.5 : mm % 5 === 0 ? 3 : 1.6;
      ctx.lineWidth = mm % 10 === 0 ? 1.4 : 0.9;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y0 - len * s);
      ctx.stroke();
      if (mm % 50 === 0) ctx.fillText(String(mm), x, y0 - 6.3 * s);
    }
    // Regla vertical en el borde izquierdo.
    ctx.textAlign = 'left';
    for (let mm = 0; mm <= MAT_SIZE.h - 50; mm++) {
      const y = H - (22 + mm) * s;
      const len = mm % 10 === 0 ? 4.5 : mm % 5 === 0 ? 3 : 1.6;
      ctx.lineWidth = mm % 10 === 0 ? 1.4 : 0.9;
      ctx.beginPath();
      ctx.moveTo(3 * s, y);
      ctx.lineTo((3 + len) * s, y);
      ctx.stroke();
      if (mm % 50 === 0 && mm > 0) ctx.fillText(String(mm), 8.5 * s, y + 1.1 * s);
    }

    // Leyenda impresa, como en las alfombrillas reales.
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(226,236,243,0.5)';
    ctx.font = `600 ${4.2 * s}px ${UI_FONT}`;
    ctx.fillText('Superficie disipativa 10⁶ – 10⁹ Ω', W - 12 * s, 14 * s);
    ctx.font = `500 ${3.3 * s}px ${UI_FONT}`;
    ctx.fillText('Conecte la pulsera antiestática al punto de tierra', W - 12 * s, 20.5 * s);

    // Símbolo ESD: triángulo con arco.
    const cx = W - 248 * s;
    const cy = 13 * s;
    ctx.strokeStyle = 'rgba(240,180,60,0.75)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6 * s);
    ctx.lineTo(cx + 6.5 * s, cy + 5 * s);
    ctx.lineTo(cx - 6.5 * s, cy + 5 * s);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy + 2 * s, 2.6 * s, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
  });
}

/* ───────────────────────────── Protoboard ───────────────────────────── */

export function breadboardTexture() {
  const s = 16;
  const L = BB_BOUNDS.maxX - BB_BOUNDS.minX;
  const Wd = BB_BOUNDS.maxZ - BB_BOUNDS.minZ;
  const px = (x: number) => (x - BB_BOUNDS.minX) * s;
  const pz = (z: number) => (z - BB_BOUNDS.minZ) * s;
  return make('breadboard-830', L * s, Wd * s, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, Wd * s);
    g.addColorStop(0, '#f3f2ec');
    g.addColorStop(1, '#e9e7df');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, L * s, Wd * s);

    // Canal central (entre las filas e y f).
    const zc = (rowZ(4) + rowZ(7)) / 2;
    ctx.fillStyle = '#d2cfc5';
    ctx.fillRect(0, pz(zc - 1.25), L * s, 2.5 * s);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, pz(zc - 1.25), L * s, 0.35 * s);

    // Surcos que separan los rieles.
    for (const z of [(rowZ(-3) + rowZ(0)) / 2, (rowZ(11) + rowZ(14)) / 2]) {
      ctx.fillStyle = 'rgba(0,0,0,0.07)';
      ctx.fillRect(0, pz(z - 0.3), L * s, 0.6 * s);
    }

    const hole = (x: number, z: number) => {
      const h = 1.05 * s;
      ctx.fillStyle = '#c9c6bc';
      ctx.fillRect(px(x) - h / 2 - 1, pz(z) - h / 2 - 1, h + 2, h + 2);
      ctx.fillStyle = '#26272a';
      ctx.fillRect(px(x) - h / 2, pz(z) - h / 2, h, h);
      ctx.fillStyle = 'rgba(160,150,120,0.55)';
      ctx.fillRect(px(x) - h / 2 + 3, pz(z) + h / 2 - 5, h - 6, 2);
    };
    const ROW_Y = [0, 1, 2, 3, 4, 7, 8, 9, 10, 11];
    for (let col = 1; col <= BB_COLUMNS; col++) for (const ry of ROW_Y) hole(colX(col), rowZ(ry));
    for (const rail of RAILS) for (const col of RAIL_COLUMNS) hole(colX(col), rowZ(rail.rowY));

    // Líneas roja (+) y azul (−) junto a cada riel.
    const line = (z: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(px(colX(2)), pz(z) - 0.28 * s, (colX(62) - colX(2)) * s, 0.56 * s);
    };
    line(rowZ(-4) + 1.75, '#d23b30');
    line(rowZ(-3) - 1.75, '#2d63c8');
    line(rowZ(14) + 1.75, '#2d63c8');
    line(rowZ(15) - 1.75, '#d23b30');

    ctx.font = `700 ${2.6 * s}px ${UI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const rail of RAILS) {
      ctx.fillStyle = rail.polarity === '+' ? '#c23a2e' : '#2d5fc0';
      for (const x of [colX(1), colX(63)]) ctx.fillText(rail.polarity, px(x), pz(rowZ(rail.rowY)));
    }

    // Numeración de columnas y letras de filas.
    ctx.fillStyle = '#7a776e';
    ctx.font = `600 ${1.55 * s}px ${UI_FONT}`;
    for (let col = 1; col <= BB_COLUMNS; col++) {
      if (col !== 1 && col % 5 !== 0) continue;
      ctx.fillText(String(col), px(colX(col)), pz(rowZ(0) + 1.95));
      ctx.fillText(String(col), px(colX(col)), pz(rowZ(11) - 1.95));
    }
    ctx.font = `600 ${1.7 * s}px ${UI_FONT}`;
    BB_ROWS.forEach((r, i) => {
      const z = rowZ(ROW_Y[i]);
      ctx.fillText(r, px(colX(1) - 2.2), pz(z));
      ctx.fillText(r, px(colX(63) + 2.2), pz(z));
    });
  });
}

/* ───────────────────────────── ESP32 DevKit V1 ───────────────────────────── */

const PCB = {
  minX: ESP32_DIM.pcbMinX,
  maxX: ESP32_DIM.pcbMaxX,
  minZ: ESP32_DIM.pcbMinZ,
  maxZ: ESP32_DIM.pcbMaxZ,
};

export function esp32SilkscreenTexture() {
  const s = 24;
  const L = PCB.maxX - PCB.minX;
  const Wd = PCB.maxZ - PCB.minZ;
  const px = (x: number) => (x - PCB.minX) * s;
  const pz = (z: number) => (z - PCB.minZ) * s;
  return make('esp32-silk', L * s, Wd * s, (ctx) => {
    ctx.fillStyle = '#141a24';
    ctx.fillRect(0, 0, L * s, Wd * s);
    const r = rng(32);
    for (let i = 0; i < 6000; i++) {
      ctx.fillStyle = `rgba(255,255,255,${r() * 0.025})`;
      ctx.fillRect(r() * L * s, r() * Wd * s, 2, 2);
    }

    // Pistas bajo la máscara: se ven como relieves ligeramente más claros.
    ctx.strokeStyle = 'rgba(90,120,170,0.16)';
    ctx.lineWidth = 0.32 * s;
    ctx.lineJoin = 'round';
    for (let k = 0; k < 15; k++) {
      for (const [zRow, dir] of [
        [ESP32_ROW_NEAR_Z, -1],
        [ESP32_ROW_FAR_Z, 1],
      ] as const) {
        if (k > 11) continue;
        const x = ESP32_PIN_X(k);
        const zIn = zRow + dir * (2.6 + (k % 3) * 0.7);
        ctx.beginPath();
        ctx.moveTo(px(x), pz(zRow));
        ctx.lineTo(px(x), pz(zIn));
        ctx.lineTo(px(Math.max(x, 3.5) + (k % 4) * 0.4), pz(zIn));
        ctx.stroke();
      }
    }

    // Pads con soldadura.
    for (const pin of esp32DevkitV1.pins({})) {
      const x = px(pin.local.x);
      const z = pz(pin.local.z);
      ctx.fillStyle = '#c7a24a';
      ctx.beginPath();
      ctx.arc(x, z, 0.95 * s, 0, Math.PI * 2);
      ctx.fill();
      const sg = ctx.createRadialGradient(x - 0.2 * s, z - 0.25 * s, 0.1 * s, x, z, 0.8 * s);
      sg.addColorStop(0, '#f1f3f5');
      sg.addColorStop(1, '#9aa1a8');
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.arc(x, z, 0.78 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    // Pad cuadrado del pin 1 (EN), como en la placa real.
    ctx.strokeStyle = '#e9ecef';
    ctx.lineWidth = 0.14 * s;
    ctx.strokeRect(px(ESP32_PIN_X(0)) - 1.15 * s, pz(ESP32_ROW_FAR_Z) - 1.15 * s, 2.3 * s, 2.3 * s);

    // Rótulos de los pines, girados como en la placa (leen de abajo arriba desde el frente).
    ctx.fillStyle = '#eef1f4';
    ctx.font = `600 ${1.2 * s}px ${UI_FONT}`;
    ctx.textBaseline = 'middle';
    for (const pin of esp32DevkitV1.pins({})) {
      const near = pin.local.z > 0;
      ctx.save();
      ctx.translate(px(pin.local.x), pz(pin.local.z + (near ? -1.55 : 1.55)));
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = near ? 'left' : 'right';
      ctx.fillText(pin.label, 0, 0);
      ctx.restore();
    }

    // Serigrafía general.
    ctx.textAlign = 'center';
    ctx.font = `700 ${1.9 * s}px ${UI_FONT}`;
    ctx.fillText('ESP32 DEVKIT V1', px(-8.6), pz(-1.6));
    ctx.font = `600 ${1.2 * s}px ${UI_FONT}`;
    ctx.fillText('EN', px(-17.2), pz(-5.2));
    ctx.fillText('BOOT', px(-17.2), pz(2.9));
    ctx.fillText('PWR', px(-2.6), pz(6.4));
    ctx.fillText('IO2', px(-2.6), pz(-8.2));
    // Contorno del módulo.
    ctx.strokeStyle = 'rgba(238,241,244,0.7)';
    ctx.lineWidth = 0.15 * s;
    ctx.strokeRect(px(3.1), pz(-10.5), 25.6 * s, 18.5 * s);
  });
}

export function moduleTopTexture() {
  const s = 30;
  const L = 25.5;
  const Wd = 18;
  return make('wroom-top', L * s, Wd * s, (ctx) => {
    ctx.fillStyle = '#15203a';
    ctx.fillRect(0, 0, L * s, Wd * s);
    // Antena de PCB en meandro (extremo +X del módulo).
    ctx.strokeStyle = '#b9933f';
    ctx.lineWidth = 0.5 * s;
    ctx.lineCap = 'square';
    ctx.beginPath();
    const x0 = (L - 5.6) * s;
    let y = 1.6 * s;
    ctx.moveTo(x0, y);
    for (let i = 0; i < 7; i++) {
      const xr = i % 2 === 0 ? (L - 1.1) * s : x0;
      ctx.lineTo(xr, y);
      y += 2.1 * s;
      ctx.lineTo(xr, Math.min(y, (Wd - 1.4) * s));
    }
    ctx.stroke();
    // Castellations (pads laterales del módulo).
    ctx.fillStyle = '#c7a24a';
    for (let i = 0; i < 14; i++) {
      const x = (1.2 + i * 1.27) * s;
      ctx.fillRect(x - 0.4 * s, 0, 0.8 * s, 0.9 * s);
      ctx.fillRect(x - 0.4 * s, (Wd - 0.9) * s, 0.8 * s, 0.9 * s);
    }
  });
}

export function moduleCanLabelTexture() {
  const s = 30;
  const L = 17.4;
  const Wd = 16.2;
  return make('wroom-can', L * s, Wd * s, (ctx) => {
    ctx.clearRect(0, 0, L * s, Wd * s);
    ctx.save();
    ctx.translate((L / 2) * s, (Wd / 2) * s);
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = 'rgba(30,34,40,0.82)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${1.85 * s}px ${UI_FONT}`;
    ctx.fillText('ESP32-WROOM-32', 0, -3.4 * s);
    ctx.font = `500 ${1.2 * s}px ${UI_FONT}`;
    ctx.fillText('Wi-Fi 802.11 b/g/n · Bluetooth 4.2', 0, -0.9 * s);
    ctx.fillText('4 MB flash · 240 MHz', 0, 0.9 * s);
    // Matriz de datos genérica (patrón determinista, sin significado).
    const r = rng(99);
    const cell = 0.42 * s;
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 12; j++) {
        const edge = i === 0 || j === 11;
        if (edge || r() > 0.52) ctx.fillRect(-2.5 * s + i * cell, 2.4 * s + j * cell * 0.5, cell, cell * 0.5);
      }
    ctx.restore();
  });
}

export const ESP32_PCB_RECT = PCB;
export { PITCH };
