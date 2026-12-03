// Genera docs/ESP32-Virtual-Lab-y-Proteo-avances.pdf con README + sustentación de Proteo + capturas.
// Uso: node docs/pdf/avances.mjs <carpeta-con-capturas-png>   (necesita el paquete playwright)
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { marked } from 'marked';
const [shots] = process.argv.slice(2);
const req = createRequire(shots + '/');
const { chromium } = req('playwright');
const REPO = 'https://github.com/rcesarvillalobosp-sys/esp32-virtual-lab/blob/main/';
const SITE = 'https://esp32-virtual-lab.rcesarvillalobosp.workers.dev';
const font = (f) => new URL(`../../node_modules/@fontsource/${f}`, import.meta.url).href;
const img = (n) => new URL(`file:///${shots.replace(/\\/g, '/')}/raw-${n}.png`).href;
const fig = (n, pie) => `<figure><img src="${img(n)}"><figcaption>${pie}</figcaption></figure>`;

const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
const lab = readme.slice(readme.indexOf('## Qué funciona hoy'), readme.indexOf('## Controles'));
const sust = readFileSync(new URL('../robotica/proteo/sustentacion.md', import.meta.url), 'utf8')
  .replace(/^# .*\n+Texto para la sustentación\.[^\n]*\n/, '')
  .replace(/\]\(([\w-]+\.md)\)/g, `](${REPO}docs/robotica/proteo/$1)`);
const labHtml = marked.parse(lab.replace(/^## Qué funciona hoy/m, '').replace(/\]\((docs\/[^)]+)\)/g, `](${REPO}$1)`));

// Capturas después de ciertos apartados (por el comienzo del título).
const FIGS = {
  '2. El primer robot': fig('arana', 'El hexápodo con su ESP32: sensores a la izquierda del panel, verdad del simulador aparte.'),
  '3. El nuevo robot': fig('proteo0', 'Proteo colgado en el banco, de pie sobre las zapatas.'),
  '8. Fase 5': fig('dos', 'Sobre dos ruedas: péndulo invertido con control LQR, sujetando su sitio.'),
  '9. Fase 6': fig('colina', 'Sobre cuatro ruedas al pie de la colina de 15°: suspensión activa y reparto de carga por esquina.'),
  '18. Proteo v2': fig('trote', 'Trote: las patas van por parejas en diagonal; en el panel, la pareja en el aire y el medio ciclo.') +
    fig('tres', 'Sobre tres ruedas con la mano izquierda levantada: margen de 3,4 cm dentro del triángulo y 2 N en la rueda libre.'),
};
let proteoHtml = marked.parse(sust);
for (const [k, f] of Object.entries(FIGS)) proteoHtml = proteoHtml.replace(new RegExp(`(<h2[^>]*>${k}[^<]*</h2>)`), `$1${f}`);

const html = `<!doctype html><html lang="es"><meta charset="utf-8"><style>
@font-face{font-family:B;src:url(${font('barlow/files/barlow-latin-400-normal.woff2')})}
@font-face{font-family:B;font-weight:600;src:url(${font('barlow/files/barlow-latin-600-normal.woff2')})}
@font-face{font-family:B;font-weight:700;src:url(${font('barlow/files/barlow-latin-700-normal.woff2')})}
@font-face{font-family:C;font-weight:600;src:url(${font('barlow-semi-condensed/files/barlow-semi-condensed-latin-600-normal.woff2')})}
@font-face{font-family:M;src:url(${font('jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2')})}
@page{size:A4;margin:18mm 17mm 18mm 17mm}
body{font:10.5pt/1.5 B,sans-serif;color:#1c2628}
h1,h2,h3{font-family:C,B,sans-serif;font-weight:600;color:#1c2628;break-after:avoid}
h1{font-size:30pt;line-height:1.05;margin:0 0 6mm}
h2{font-size:15pt;margin:9mm 0 2mm;padding-top:2mm;border-top:1.5pt solid #08788a}
h3{font-size:12pt;margin:6mm 0 1mm;color:#08788a}
a{color:#08788a}
code{font:9pt M,monospace;background:#e7eae5;padding:0 2pt}
table{border-collapse:collapse;margin:3mm 0;font-size:9.5pt;break-inside:avoid}
th,td{border-bottom:.5pt solid #aab4ae;padding:1.5mm 3mm;text-align:left}
th{background:#e7eae5}
figure{margin:4mm 0;break-inside:avoid}figure img{width:100%;border:.5pt solid #aab4ae}
figcaption{font-size:8.5pt;color:#4c5a5c;margin-top:1mm}
del{color:#7a8786}
.portada{height:257mm;display:flex;flex-direction:column;break-after:page}
.portada .meta{font-size:11pt;color:#4c5a5c;margin-bottom:6mm}
.portada img{width:100%;border:.5pt solid #aab4ae;margin:4mm 0}
.cifras{display:grid;grid-template-columns:repeat(4,1fr);gap:0;border-top:1.5pt solid #08788a;margin-top:auto}
.cifras div{padding:3mm 3mm 0 0}.cifras b{display:block;font:600 20pt C,B;color:#08788a}.cifras span{font-size:8.5pt;color:#4c5a5c}
.parte{break-before:page}.parte>h1{font-size:22pt;border-bottom:3pt solid #1c2628;padding-bottom:2mm}
</style><body>
<section class="portada">
<h1>ESP32 Virtual Lab<br>y el robot Proteo</h1>
<div class="meta">Avances del proyecto hasta el 3 de diciembre de 2026 · Ricardo Villalobos Perez, Ingeniería de Telecomunicaciones</div>
<p>Un laboratorio de electrónica con ESP32 que corre en el navegador, con simulación eléctrica, firmware real y una red Wi-Fi/MQTT simulada; y dentro de él, Proteo, un robot transformable de ruedas y patas con física real (Rapier, paso de 1/480 s) que solo decide con lo que miden sus sensores.</p>
<p>Pruébalo: <a href="${SITE}">${SITE.replace('https://', '')}</a> · Proteo directo: <a href="${SITE}/?ejemplo=proteo">?ejemplo=proteo</a><br>Código: <a href="${REPO.replace('/blob/main/', '')}">github.com/rcesarvillalobosp-sys/esp32-virtual-lab</a></p>
<img src="${img('tres')}">
<div class="cifras"><div><b>319</b><span>pruebas automáticas: pasan 317, 2 omitidas</span></div><div><b>7</b><span>fases del laboratorio completas</span></div><div><b>14 + v2</b><span>fases de Proteo y cuerpo todo terreno</span></div><div><b>0,84 m/s</b><span>trote a cuatro patas; 1 m/s sobre tres ruedas</span></div></div>
</section>
<section class="parte"><h1>1. El laboratorio</h1>
${fig('banco', 'Banco 3D: ESP32, protoboard, fuente y motor DC por PWM con MOSFET; abajo, las tensiones de cada nodo calculadas por el solucionador.')}
${labHtml}
${fig('sala3d', 'Presencia por Wi-Fi con 8 ESP32: a la izquierda lo que pasa, a la derecha solo lo que dicen los datos, con cada respuesta junto al número que la justifica.')}
</section>
<section class="parte"><h1>2. Proteo: cómo llegamos hasta aquí</h1>${proteoHtml}</section>
</body></html>`;
const out = new URL('../ESP32-Virtual-Lab-y-Proteo-avances.pdf', import.meta.url);
const tmp = new URL('./avances.html', import.meta.url);
writeFileSync(tmp, html);
const b = await chromium.launch();
const p = await b.newPage();
await p.goto(tmp.href, { waitUntil: 'networkidle' });
await p.pdf({ path: out.pathname.replace(/^\/(\w:)/, '$1'), format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
  footerTemplate: '<div style="font:8px sans-serif;color:#7a8786;width:100%;text-align:center"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
  margin: { top: '18mm', bottom: '18mm', left: '17mm', right: '17mm' } });
await b.close();
console.log('PDF listo');
