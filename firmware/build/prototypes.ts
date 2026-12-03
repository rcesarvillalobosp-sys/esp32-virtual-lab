/**
 * Preprocesado de sketches Arduino (.ino → C++), como hace el IDE de Arduino:
 *  - añade `#include "Arduino.h"`;
 *  - genera prototipos de las funciones definidas en el sketch y los inserta antes de la
 *    primera definición, para que puedan llamarse antes de estar definidas;
 *  - conserva los números de línea del usuario con directivas `#line`.
 */

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof', 'else', 'do']);

/** Sustituye comentarios, cadenas y caracteres por espacios (conservando saltos de línea). */
export function maskSource(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && d === '*') {
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += '  ';
      i += 2;
    } else if (c === '"' || c === "'") {
      const q = c;
      out += ' ';
      i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') {
          out += ' ';
          i++;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += ' ';
      i++;
    } else if (c === '#' && (i === 0 || /\n\s*$/.test(out.slice(-80)))) {
      // directiva del preprocesador: hasta fin de línea
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export interface Prototype {
  text: string;
  line: number; // línea (1-based) donde empieza la definición
}

export function findPrototypes(src: string): Prototype[] {
  const masked = maskSource(src);
  const result: Prototype[] = [];
  let depth = 0;
  let stmtStart = 0;
  let parenDepth = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(') parenDepth++;
    else if (c === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (c === '{') {
      if (depth === 0 && parenDepth === 0) {
        const head = masked.slice(stmtStart, i).trim();
        const m = /^([A-Za-z_][\w\s\*&:<>,]*?[\s\*&>])\s*([A-Za-z_]\w*)\s*\(([^()]*)\)\s*(const)?$/s.exec(head);
        const beforeParams = head.slice(0, head.indexOf('('));
        if (m && !KEYWORDS.has(m[2]) && !/^(class|struct|enum|union|namespace|typedef)\b/.test(head) && !beforeParams.includes('=')) {
          const params = src
            .slice(stmtStart, i)
            .replace(/\/\/.*$/gm, '')
            .replace(/\/\*[\s\S]*?\*\//g, '');
          const pm = /\(([^()]*)\)\s*(const)?\s*$/s.exec(params.trim());
          const rawParams = pm ? pm[1] : m[3];
          const noDefaults = rawParams
            .split(',')
            .map((p) => p.replace(/=.*$/s, '').trim())
            .filter(Boolean)
            .join(', ');
          const ret = m[1].replace(/\s+/g, ' ').trim();
          const line = masked.slice(0, stmtStart).split('\n').length + (masked.slice(stmtStart, i).match(/^\s*/)?.[0].split('\n').length ?? 1) - 1;
          result.push({ text: `${ret} ${m[2]}(${noDefaults});`, line });
        }
      }
      depth++;
      stmtStart = i + 1;
    } else if (c === '}') {
      depth = Math.max(0, depth - 1);
      stmtStart = i + 1;
    } else if (c === ';' && parenDepth === 0) {
      stmtStart = i + 1;
    }
  }
  return result;
}

/** Devuelve el C++ que se compila; los diagnósticos se refieren a "sketch.ino" y sus líneas. */
export function preprocessSketch(src: string): string {
  const all = findPrototypes(src);
  const protos = all.filter((p) => p.text !== 'void setup();' && p.text !== 'void loop();');
  const lines = src.split('\n');
  const header = '#include "Arduino.h"\n#line 1 "sketch.ino"\n';
  if (!protos.length) return header + src;
  const insertAt = Math.min(...all.map((p) => p.line)); // antes de la primera definición de función
  const before = lines.slice(0, insertAt - 1).join('\n');
  const after = lines.slice(insertAt - 1).join('\n');
  return (
    header +
    (before ? before + '\n' : '') +
    protos.map((p) => p.text).join('\n') +
    `\n#line ${insertAt} "sketch.ino"\n` +
    after
  );
}

export interface Diagnostic {
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'note';
  message: string;
  file: string;
}

/** Interpreta la salida de Clang (`archivo:línea:col: error: mensaje`). */
export function parseDiagnostics(stderr: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const re = /^(.*?):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(stderr))) {
    out.push({
      file: m[1].replace(/^.*[\\/]/, ''),
      line: Number(m[2]),
      column: Number(m[3]),
      severity: m[4] === 'fatal error' ? 'error' : (m[4] as Diagnostic['severity']),
      message: m[5],
    });
  }
  return out;
}
