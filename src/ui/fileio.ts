import { meaningfulNets } from '../core/netlist';
import { deserializeDoc, ProjectFileError, serializeDoc } from '../core/persistence';
import { getDefinition } from '../core/registry';
import { compactResistance } from '../core/resistor';
import type { CircuitDoc } from '../core/types';
import { terminalKey } from '../core/types';
import { getNetlist, useLab } from '../store/labStore';

const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase() || 'proyecto';

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function saveProjectFile() {
  const { doc, notify } = useLab.getState();
  const name = `${slug(doc.name)}.esp32lab.json`;
  download(name, JSON.stringify(serializeDoc(doc), null, 2), 'application/json');
  notify(`Proyecto guardado como ${name}.`);
}

export function openProjectFile() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const { loadDoc, notify } = useLab.getState();
    try {
      const { doc, warnings } = deserializeDoc(JSON.parse(await file.text()));
      loadDoc(doc, warnings);
    } catch (err) {
      const msg =
        err instanceof ProjectFileError
          ? err.message
          : err instanceof SyntaxError
            ? 'El archivo no es JSON válido.'
            : `No se pudo abrir: ${(err as Error).message}`;
      notify(msg, 'error');
    }
  };
  input.click();
}

/** Netlist en texto plano: componentes con sus parámetros y nodos con sus terminales. */
export function netlistText(doc: CircuitDoc) {
  const nl = getNetlist(doc);
  const lines: string[] = [
    `* Netlist de ESP32 Virtual Lab`,
    `* Proyecto: ${doc.name}`,
    `* Generada: ${new Date().toLocaleString('es')}`,
    '',
    '* Componentes',
  ];
  for (const id of doc.order) {
    const inst = doc.instances[id];
    const def = getDefinition(inst.type);
    let extra = '';
    if (inst.type === 'resistor') extra = `${compactResistance(Number(inst.params.resistance))} ±${inst.params.tolerance}%`;
    if (inst.type === 'led-5mm') extra = String(inst.params.color);
    lines.push(`${inst.label.padEnd(6)} ${inst.type.padEnd(18)} ${extra}`.trimEnd() + (def ? '' : '  (sin plugin)'));
  }
  lines.push('', '* Nodos');
  for (const net of meaningfulNets(nl)) {
    const members = net.componentTerminals.map((t) => {
      const p = nl.pins.get(terminalKey(t))!;
      return `${p.instance.label}.${p.pin.label}`;
    });
    const holes = net.terminals.length - net.componentTerminals.length;
    lines.push(`${net.name.padEnd(10)} ${members.join(' ')}${holes ? `   [+${holes} huecos de protoboard]` : ''}`);
  }
  return lines.join('\n') + '\n';
}

export function exportNetlist() {
  const { doc, notify } = useLab.getState();
  const name = `${slug(doc.name)}.net.txt`;
  download(name, netlistText(doc), 'text/plain');
  notify(`Netlist exportada como ${name}.`);
}
