// Pruebas de las fuentes libres de carreras: catálogo, @font-face y carga para el canvas.

import { test, assert, assertEqual, assertDeepEqual } from './runner.js';
import { FONTS, FONT_CSS, WEB_FONT_IDS, validateLayerProps } from '../editor/layers.js';
import { ensureDocFonts, requestTextFont } from '../editor/fonts.js';

const WEB_NAMES = [
  'Orbitron', 'Russo One', 'Bebas Neue', 'Teko', 'Rajdhani', 'Exo 2',
  'Racing Sans One', 'Black Ops One', 'Saira Stencil One', 'Anton', 'Bungee',
];

test('fonts: FONTS tiene las 11 familias web delante y conserva las del sistema', () => {
  assertDeepEqual([...WEB_FONT_IDS], WEB_NAMES);
  assertDeepEqual(FONTS.slice(0, WEB_NAMES.length).map((font) => font.id), WEB_NAMES);
  for (const id of WEB_NAMES) {
    const font = FONTS.find((item) => item.id === id);
    assert(font, `falta «${id}» en FONTS`);
    assert(FONT_CSS.get(id) === `"${id}", sans-serif`, `pila inesperada de «${id}»: ${FONT_CSS.get(id)}`);
  }
  assert(FONTS.some((font) => font.id === 'system-ui'), 'se conservan las fuentes del sistema');
  assert(FONTS.some((font) => font.id === 'Arial Black'), 'se conservan las fuentes del sistema');
  validateLayerProps('text', {
    text: 'Orbitron', font: 'Orbitron', size: 64, weight: 700, x: 10, y: 20, rotation: 0,
    color: '#ffffff', align: 'center',
  }, new Set());
});

test('fonts: cada @font-face de css/fonts.css apunta a un fichero existente', async () => {
  const cssUrl = new URL('css/fonts.css', document.baseURI);
  const response = await fetch(cssUrl);
  assert(response.ok, `css/fonts.css: respuesta ${response.status}`);
  const css = await response.text();
  const faces = [...css.matchAll(/@font-face\s*\{([\s\S]*?)\}/g)].map((match) => match[1]);
  assertEqual(faces.length, 12, `esperaba 12 @font-face (Rajdhani tiene dos pesos) y hay ${faces.length}`);
  const urls = [];
  for (const block of faces) {
    assert(/font-display\s*:\s*block/.test(block), 'cada @font-face debe usar font-display: block');
    const match = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(block);
    assert(match, `un @font-face no tiene url(): ${block.trim()}`);
    urls.push(match[1]);
  }
  assertEqual(new Set(urls).size, 12, 'cada @font-face apunta a un fichero distinto');
  const fontsRoot = new URL('fonts/', document.baseURI).href;
  for (const rel of urls) {
    const fileUrl = new URL(rel, cssUrl);
    assert(fileUrl.origin === location.origin, `${rel}: no es del mismo origen`);
    assert(fileUrl.href.startsWith(fontsRoot), `${rel}: no está bajo web/fonts/`);
    const file = await fetch(fileUrl, { method: 'HEAD' });
    assert(file.ok, `${rel}: respuesta ${file.status}`);
  }
});

test('fonts: un texto con Orbitron tras document.fonts.load pinta distinto que sans-serif', async () => {
  const faces = await document.fonts.load('400 64px "Orbitron"', 'Race 27');
  assert(faces.length > 0, 'document.fonts.load no ha encontrado Orbitron');
  assert(document.fonts.check('400 64px "Orbitron"', 'Race 27'), 'Orbitron no consta cargada');
  const draw = (stack) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 80;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = `400 48px ${stack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Race 27', 120, 40);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const orbitron = draw('"Orbitron", sans-serif');
  const fallback = draw('sans-serif');
  let different = 0;
  for (let i = 0; i < orbitron.length; i++) {
    if (orbitron[i] !== fallback[i]) different += 1;
  }
  assert(different > 100, `Orbitron y sans-serif deberían dar píxeles distintos (cambian ${different})`);
});

test('fonts: el cargador ignora las del sistema y espera a las web', async () => {
  assertEqual(requestTextFont('sans-serif', 400), null);
  await ensureDocFonts({
    layers: [{ visible: true, type: 'text', props: { font: 'Orbitron', weight: 400 } }],
  });
  assertEqual(requestTextFont('Orbitron', 400), null, 'Orbitron 400 ya está cargada');
});
