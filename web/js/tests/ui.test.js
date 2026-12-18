// Pruebas de los componentes nuevos de web/js/ui/.
import { test, assert, assertEqual, assertDeepEqual, assertThrows, assertRejects } from './runner.js';
import { colorField } from '../ui/color-field.js';
import { rangeNumber } from '../ui/range-number.js';
import { createAlerts } from '../ui/alerts.js';
import { createDesignGallery } from '../ui/design-gallery.js';
import { parsePatternColors } from '../ui/templates.js';
import { createFinishPanel } from '../ui/finish-panel.js';
import { sideRotation, halfTurn, turnPatch } from '../ui/insert.js';
import { readoutText } from '../ui/transform-tool.js';
import { layerBox, createTextMeasurer } from '../editor/hittest.js';
import { placeBox } from '../ui/place.js';
import { hintFor, createHintLine } from '../ui/hint-line.js';
import { attachTooltip, createHelpTip } from '../ui/tooltips.js';
import { HINTS, TOUR, TOOLTIPS, HELP } from '../ui/help-texts.js';
import { TOOLS, SYMMETRY } from '../ui/toolbar.js';
import { createTour } from '../ui/tour.js';
import { isLocked, setLocked, onChange, scaleWithAspect } from '../ui/aspect-lock.js';
import { createPropsPanel } from '../ui/props.js';
import { parseDecalIndex, decalLayer, DECAL_MAX_SIDE } from '../ui/decals.js';
import { parseSvg, svgRasterSize, readImage } from '../ui/image-import.js';
import { createStore, createEmptyDoc } from '../editor/store.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function mount(element) {
  document.body.append(element);
  return element;
}

function fire(element, type) {
  element.dispatchEvent(new Event(type, { bubbles: true }));
}

test('colorField: acepta hexadecimal con y sin almohadilla, normaliza y rechaza lo inválido', () => {
  const received = [];
  let commits = 0;
  const field = colorField({
    label: 'Color',
    value: '#112233',
    onInput: (color) => received.push(color),
    onCommit: () => { commits += 1; },
  });
  mount(field.element);
  const [color, text] = field.element.querySelectorAll('input');
  assertEqual(color.type, 'color');
  assertEqual(text.type, 'text');
  assertEqual(text.getAttribute('maxlength'), '7');
  assertEqual(text.getAttribute('aria-label'), 'Color, en hexadecimal');

  text.value = 'A1B2C3';
  fire(text, 'input');
  assertEqual(received.at(-1), '#a1b2c3');
  assertEqual(text.value, '#a1b2c3');
  assertEqual(color.value, '#a1b2c3');
  assert(!text.hasAttribute('aria-invalid'));

  text.value = '#00ff00';
  fire(text, 'input');
  assertEqual(received.at(-1), '#00ff00');
  fire(text, 'change');
  assertEqual(commits, 1);

  const before = received.length;
  text.value = '#12345';
  fire(text, 'input');
  assertEqual(text.getAttribute('aria-invalid'), 'true');
  assertEqual(received.length, before);
  text.value = 'zzzzzz';
  fire(text, 'input');
  assertEqual(text.getAttribute('aria-invalid'), 'true');
  assertEqual(received.length, before);

  color.value = '#abcdef';
  fire(color, 'input');
  assertEqual(received.at(-1), '#abcdef');
  assertEqual(text.value, '#abcdef');
  assert(!text.hasAttribute('aria-invalid'));
  fire(color, 'change');
  assertEqual(commits, 2);

  field.set('0F0F0F');
  assertEqual(color.value, '#0f0f0f');
  assertEqual(text.value, '#0f0f0f');
  assert(!text.hasAttribute('aria-invalid'));
  field.element.remove();
});

test('rangeNumber: sincroniza deslizador y número y filtra valores no válidos', () => {
  const values = [];
  let commits = 0;
  const field = rangeNumber({
    label: 'Opacidad',
    min: 0,
    max: 100,
    step: 5,
    unit: '%',
    onInput: (value) => values.push(value),
    onCommit: () => { commits += 1; },
  });
  mount(field.element);
  const [range, number] = field.element.querySelectorAll('input');
  assertEqual(range.type, 'range');
  assertEqual(number.type, 'number');
  assertEqual(range.getAttribute('min'), '0');
  assertEqual(range.getAttribute('max'), '100');
  assertEqual(range.getAttribute('step'), '5');
  assertEqual(range.getAttribute('aria-valuetext'), '0 %');

  range.value = '40';
  fire(range, 'input');
  assertEqual(values.at(-1), 40);
  assertEqual(number.value, '40');
  assertEqual(range.getAttribute('aria-valuetext'), '40 %');
  fire(range, 'change');
  assertEqual(commits, 1);

  number.value = '25';
  fire(number, 'input');
  assertEqual(values.at(-1), 25);
  assertEqual(range.value, '25');
  assert(!number.hasAttribute('aria-invalid'));
  fire(number, 'change');
  assertEqual(commits, 2);

  const before = values.length;
  number.value = '';
  fire(number, 'input');
  assertEqual(values.length, before);
  assert(!number.hasAttribute('aria-invalid'));
  number.value = '120';
  fire(number, 'input');
  assertEqual(values.length, before);
  assertEqual(number.getAttribute('aria-invalid'), 'true');
  number.value = '-5';
  fire(number, 'input');
  assertEqual(values.length, before);
  assertEqual(number.getAttribute('aria-invalid'), 'true');
  field.element.remove();
});

test('rangeNumber: set() no pisa el número enfocado si ya vale lo mismo', () => {
  const field = rangeNumber({ label: 'Tamaño', min: 0, max: 100, onInput: () => {} });
  mount(field.element);
  const [, number] = field.element.querySelectorAll('input');
  number.focus();
  assertEqual(document.activeElement, number);
  number.value = '05';
  fire(number, 'input');
  field.set(5);
  assertEqual(number.value, '05');
  field.set(7);
  assertEqual(number.value, '7');
  field.element.remove();
});

test('alerts: el botón de acción la ejecuta y un aviso repetido con acción lo renueva', () => {
  const container = mount(document.createElement('div'));
  const alerts = createAlerts(container);
  const runs = [];
  alerts.push('Roto', { label: 'Descargar copia', run: () => runs.push(1) });
  alerts.push('Roto', { label: 'Descargar copia', run: () => runs.push(2) });
  alerts.push('Roto');
  const buttons = container.querySelectorAll('.alert-action');
  assertEqual(buttons.length, 1);
  assertEqual(buttons[0].textContent, 'Descargar copia');
  buttons[0].click();
  assertDeepEqual(runs, [2]);
  container.remove();
});

test('tokens: el borde de los controles llega a 3:1 sobre el panel y el botón', async () => {
  const css = await (await fetch(new URL('../../css/tokens.css', import.meta.url))).text();
  const luminance = (name) => {
    const hex = new RegExp(`${name}: #([0-9a-f]{6});`).exec(css)[1];
    const [r, g, b] = [0, 2, 4].map((at) => {
      const v = parseInt(hex.slice(at, at + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const surface of ['--surface-panel', '--surface-raised']) {
    const ratio = (luminance('--border-control') + 0.05) / (luminance(surface) + 0.05);
    assert(ratio >= 3, `${surface}: ${ratio.toFixed(2)}`);
  }
});

test('alerts: muestra, no repite, limita a tres, se cierra y se oculta sin avisos', () => {
  const container = document.createElement('div');
  container.setAttribute('role', 'alert');
  mount(container);
  const alerts = createAlerts(container);
  assertEqual(container.hidden, true);

  alerts.push('Primero');
  assertEqual(container.hidden, false);
  assertEqual(container.querySelectorAll('.alert').length, 1);
  assert(container.textContent.includes('Primero'));
  alerts.push('Primero');
  assertEqual(container.querySelectorAll('.alert').length, 1);

  alerts.push('Segundo');
  alerts.push('Tercero');
  assertEqual(container.querySelectorAll('.alert').length, 3);
  alerts.push('Cuarto');
  assertEqual(container.querySelectorAll('.alert').length, 3);
  assert(!container.textContent.includes('Primero'));
  assert(container.textContent.includes('Cuarto'));

  const close = container.querySelector('.alert-close');
  assert(close);
  assertEqual(close.textContent.trim(), 'Cerrar aviso');
  close.click();
  assertEqual(container.querySelectorAll('.alert').length, 2);
  container.querySelectorAll('.alert-close').forEach((button) => button.click());
  assertEqual(container.querySelectorAll('.alert').length, 0);
  assertEqual(container.hidden, true);

  alerts.push('Quinto');
  alerts.clear();
  assertEqual(container.hidden, true);
  assertEqual(container.children.length, 0);
  container.remove();
});

test('designGallery: valida la plantilla, pinta botones y sincroniza estado', async () => {
  const container = document.createElement('div');
  mount(container);
  const picked = [];
  const colors = [];
  let commits = 0;
  const gallery = createDesignGallery(container, {
    onPick: (index) => picked.push(index),
    onColor: (i, color) => colors.push([i, color]),
    onCommit: () => { commits += 1; },
  });
  assertThrows(() => gallery.load('../x', [0]));
  assertEqual(container.querySelectorAll('.color-field').length, 3);

  const pending = gallery.load('zz-no-existe', [2, 5]);
  const buttons = container.querySelectorAll('.gallery-item');
  assertEqual(buttons.length, 2);
  assertEqual(buttons[0].textContent, 'Diseño 1');
  assertEqual(buttons[1].textContent, 'Diseño 2');
  const canvas = buttons[0].querySelector('canvas');
  assert(canvas);
  assertEqual(canvas.width, 160);
  assertEqual(canvas.height, 160);

  gallery.update({ index: 5, colors: ['#112233', '#445566', '#778899'] });
  assertEqual(buttons[0].getAttribute('aria-pressed'), 'false');
  assertEqual(buttons[1].getAttribute('aria-pressed'), 'true');
  buttons[0].click();
  assertEqual(picked.at(-1), 2);
  buttons[1].click();
  assertEqual(picked.at(-1), 5);

  const textInputs = [...container.querySelectorAll('.color-field input[type="text"]')];
  assertEqual(textInputs.length, 3);
  textInputs[1].value = '#abcdef';
  fire(textInputs[1], 'input');
  assertDeepEqual(colors.at(-1), [1, '#abcdef']);
  fire(textInputs[1], 'change');
  assertEqual(commits, 1);

  await pending;
  gallery.dispose();
  assertEqual(container.children.length, 0);
  container.remove();
});

test('patternColors: valida índices de 3 dígitos y colores #rrggbb', () => {
  const valid = parsePatternColors({
    '024': ['#F2F2EE', '#15181e', '#c8102e'],
    '025': ['#f2f2ee', '#15181e', '#c8102e'],
  });
  assertEqual(valid.size, 2);
  assertDeepEqual(valid.get(24), ['#f2f2ee', '#15181e', '#c8102e']);
  assertDeepEqual(valid.get(25), ['#f2f2ee', '#15181e', '#c8102e']);

  const mixed = parsePatternColors({
    '24': ['#f2f2ee', '#15181e', '#c8102e'],
    'abc': ['#f2f2ee', '#15181e', '#c8102e'],
    '026': ['#f2f2ee', '#15181e'],
    '027': ['#f2f2ee', '#15181e', 'c8102e'],
    '028': ['#f2f2ee', '#15181e', '#c8102'],
    '029': ['#f2f2ee', '#15181e', 123456],
    '030': ['#f2f2ee', '#15181e', '#c8102e'],
  });
  assertEqual(mixed.size, 1);
  assertDeepEqual(mixed.get(30), ['#f2f2ee', '#15181e', '#c8102e']);

  assertEqual(parsePatternColors(null).size, 0);
  assertEqual(parsePatternColors([]).size, 0);
  assertEqual(parsePatternColors({ '031': '#f2f2ee,#15181e,#c8102e' }).size, 0);
});

test('designGallery: un load nuevo sustituye al anterior', async () => {
  const container = document.createElement('div');
  mount(container);
  const gallery = createDesignGallery(container, { onPick: () => {}, onColor: () => {}, onCommit: () => {} });
  const first = gallery.load('zz-no-existe', [0, 1]);
  const second = gallery.load('zz-no-existe', [3]);
  assertEqual(container.querySelectorAll('.gallery-item').length, 1);
  await Promise.all([first, second]);
  assertEqual(container.querySelector('.gallery-name').textContent, 'Diseño 1');
  gallery.dispose();
  container.remove();
});

test('finishPanel: acabados, canales avanzados y update', () => {
  const container = document.createElement('div');
  mount(container);
  const finishes = [
    { id: 'gloss', label: 'Brillo', color: '#001000' },
    { id: 'matte', label: 'Mate', color: '#00c800' },
  ];
  const chosen = [];
  const channelCalls = [];
  let commits = 0;
  const panel = createFinishPanel(container, {
    finishes,
    onFinish: (color) => chosen.push(color),
    onChannels: (channels) => channelCalls.push(channels),
    onCommit: () => { commits += 1; },
  });
  const buttons = container.querySelectorAll('.finish-btn');
  assertEqual(buttons.length, 2);
  assertEqual(buttons[0].textContent, 'Brillo');
  assertEqual(buttons[1].getAttribute('aria-pressed'), 'false');

  panel.update('#00c800');
  assertEqual(buttons[0].getAttribute('aria-pressed'), 'false');
  assertEqual(buttons[1].getAttribute('aria-pressed'), 'true');
  const numberInputs = [...container.querySelectorAll('.range-number input[type="number"]')];
  assertEqual(numberInputs.length, 3);
  assertDeepEqual(numberInputs.map((input) => input.value), ['0', '200', '0']);
  assertEqual(container.querySelector('details > summary').textContent, 'Avanzado');
  const labels = [...container.querySelectorAll('.range-number .field-label')].map((label) => label.textContent);
  assertDeepEqual(labels, ['Metal', 'Rugosidad', 'Barniz']);

  buttons[0].click();
  assertEqual(chosen.at(-1), '#001000');
  numberInputs[0].value = '120';
  fire(numberInputs[0], 'input');
  assertDeepEqual(channelCalls.at(-1), [120, 200, 0]);
  fire(numberInputs[0], 'change');
  assertEqual(commits, 1);

  panel.update('#123456');
  assertEqual(buttons[0].getAttribute('aria-pressed'), 'false');
  assertEqual(buttons[1].getAttribute('aria-pressed'), 'false');
  assertDeepEqual(numberInputs.map((input) => input.value), ['18', '52', '86']);
  panel.update(null);
  assertEqual(buttons[0].getAttribute('aria-pressed'), 'false');
  container.remove();
});

test('sideRotation: 180 solo en el costado de arriba', () => {
  const car = { size: 2048, mirrorC: 1224.5, covered: () => false };
  assertEqual(sideRotation({ x: 900, y: 620 }, car), 180);
  assertEqual(sideRotation({ x: 900, y: 1830 }, car), 0); // abajo
  assertEqual(sideRotation({ x: 1400, y: 1000 }, car), 0); // techo: cerca del eje
  assertEqual(sideRotation({ x: 1500, y: 300 }, car), 0); // alerón: sin reflejo en la plantilla
  assertEqual(sideRotation({ x: 900, y: 620 }, { ...car, covered: (x, y) => y < 1000 }), 0); // se ve en 3D
  assertEqual(sideRotation({ x: 900, y: 620 }, { ...car, covered: (x, y) => y > 1000 }), 0); // su reflejo se ve
  assertEqual(sideRotation({ x: 900, y: 620 }, { ...car, covered: undefined }), 180); // sin WebGL
  assertEqual(sideRotation({ x: 900, y: 620 }, { ...car, mirrorC: null }), 0);
});

test('readoutText: medidas de escalar, girar y mover', () => {
  assertEqual(readoutText('scale', { w: 240.4, h: 119.6 }), '240 × 120 px');
  assertEqual(readoutText('rotate', { rotation: -25 }), '335°');
  assertEqual(readoutText('rotate', { rotation: 360 }), '0°');
  assertEqual(readoutText('move', { x: 638.2, y: 1747.8 }), 'X 638 · Y 1748');
});

test('turnPatch: girar 180 no mueve el centro del texto', () => {
  assertDeepEqual([halfTurn(0), halfTurn(180), halfTurn(-90), halfTurn(90)], [180, 0, 90, -90]);
  const measureText = createTextMeasurer();
  const layer = {
    type: 'text',
    props: { text: 'FORD', font: 'Arial Black', size: 160, weight: 900, x: 500, y: 700, rotation: 0, align: 'left' },
  };
  const before = layerBox(layer, { measureText });
  const props = turnPatch(layer, 180, { measureText });
  const after = layerBox({ ...layer, props: { ...layer.props, ...props } }, { measureText });
  assertEqual(props.rotation, 180);
  assert(Math.abs(after.cx - before.cx) <= 0.5 && Math.abs(after.cy - before.cy) <= 0.5);
  assertDeepEqual(turnPatch({ type: 'image', props: {} }, 180, { measureText }), { rotation: 180 });
});

test('designGallery: una sola parada de tabulador y flechas', () => {
  const container = document.createElement('div');
  mount(container);
  const gallery = createDesignGallery(container, { onPick: () => {} });
  gallery.load('zz-no-existe', [0, 1, 2]);
  const buttons = [...container.querySelectorAll('.gallery-item')];
  const stops = () => buttons.map((button) => button.tabIndex);
  assertDeepEqual(stops(), [0, -1, -1]);
  gallery.update({ index: 2 });
  assertDeepEqual(stops(), [-1, -1, 0]);
  buttons[2].focus();
  const press = (key) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  press('ArrowLeft');
  assertEqual(document.activeElement, buttons[1]);
  assertDeepEqual(stops(), [-1, 0, -1]);
  press('Home');
  assertEqual(document.activeElement, buttons[0]);
  press('End');
  assertEqual(document.activeElement, buttons[2]);
  gallery.dispose();
  container.remove();
});

test('placeBox: lado, cambio de lado, recorte, alineación y sin sitio', () => {
  const viewport = { width: 1000, height: 600 };
  const size = { width: 200, height: 100 };
  const box = (left, top, width = 40, height = 40) => (
    { left, top, width, height, right: left + width, bottom: top + height });
  const apart = (at, a) => at.x >= a.right || at.x + size.width <= a.left
    || at.y >= a.bottom || at.y + size.height <= a.top;

  const anchor = box(100, 200);
  assertDeepEqual(placeBox(anchor, size, viewport, { sides: ['right'] }), { x: 148, y: 170, side: 'right' });
  const low = box(100, 540);
  const up = placeBox(low, size, viewport, { sides: ['bottom', 'top'] });
  assertDeepEqual(up, { x: 20, y: 432, side: 'top' });
  assert(apart(up, low));
  // Recorte en el eje cruzado, en los dos bordes.
  assertEqual(placeBox(box(0, 200), size, viewport).x, 8);
  assertEqual(placeBox(box(960, 200), size, viewport).x, 792);
  const middle = box(400, 200);
  assertEqual(placeBox(middle, size, viewport, { align: 'start' }).x, 400);
  assertEqual(placeBox(middle, size, viewport, { align: 'center' }).x, 320);
  assertEqual(placeBox(middle, size, viewport, { align: 'end' }).x, 240);
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const at = placeBox(middle, size, viewport, { sides: [side] });
    assertEqual(at.side, side);
    assert(apart(at, middle), side);
  }
  assertDeepEqual(placeBox(box(0, 0, 1000, 600), size, viewport), { x: 792, y: 452, side: 'none' });
});

test('hintFor: cada herramienta y cada tipo de selección', () => {
  const layer = (type, extra = {}) => ({ type, locked: false, visible: true, ...extra });
  const hint = (tool, extra = {}) => hintFor({ tool, target: 'paint', layer: null, placing: null, ...extra });
  assertEqual(hint('brush', { placing: 'Haz clic' }), 'Haz clic');
  assertEqual(hint('brush'), HINTS.brush);
  assertEqual(hint('brush', { target: 'spec' }), HINTS.brushFinish);
  assertEqual(hint('eraser', { layer: layer('raster') }), HINTS.eraser);
  assertEqual(hint('eraser', { layer: layer('rect') }), HINTS.eraserNoLayer);
  assertEqual(hint('eraser'), HINTS.eraserNoLayer);
  assertEqual(hint('eyedropper'), HINTS.eyedropper);
  assertEqual(hint('pan'), HINTS.pan);
  assertEqual(hint('select'), HINTS.select);
  assertEqual(hint('select', { layer: layer('rect', { locked: true, visible: false }) }), HINTS.selectLocked);
  assertEqual(hint('select', { layer: layer('rect', { visible: false }) }), HINTS.selectHidden);
  for (const type of ['rect', 'ellipse', 'text', 'image']) {
    assertEqual(hint('select', { layer: layer(type) }), HINTS.selectBox);
  }
  assertEqual(hint('select', { layer: layer('raster') }), HINTS.selectRaster);
  for (const type of ['fill', 'pattern', 'stripes', 'gradient']) {
    assertEqual(hint('select', { layer: layer(type) }), HINTS.selectWhole);
  }
});

test('textos de ayuda: sin jerga, la línea cabe y cada herramienta tiene tooltip con su tecla', () => {
  const strings = [];
  const collect = (value) => {
    if (typeof value === 'string') strings.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  [HINTS, TOUR, TOOLTIPS, HELP].forEach(collect);
  for (const text of strings) assert(!/\bspec\b|\bUV\b|livery/i.test(text), text);
  for (const text of Object.values(HINTS)) assert(text.length <= 96, `${text.length}: ${text}`);
  for (const tool of [...TOOLS, SYMMETRY]) assertEqual(TOOLTIPS[tool.id]?.key, tool.key, tool.id);
});

test('hintLine: el mensaje sustituye a la ayuda un momento; un error se queda', async () => {
  const bar = mount(document.createElement('div'));
  const message = document.createElement('span');
  message.dataset.field = 'message';
  const hint = document.createElement('span');
  hint.dataset.field = 'hint';
  hint.hidden = true;
  bar.append(message, hint);
  const line = createHintLine(bar, { hold: 10 });

  line.set('Ayuda');
  assertEqual(hint.hidden, false);
  assert(message.classList.contains('visually-hidden'));
  line.flash();
  assertEqual(hint.hidden, true);
  assert(!message.classList.contains('visually-hidden'));
  line.set('Otra');
  assertEqual(hint.hidden, true);
  await wait(30);
  assertEqual(hint.hidden, false);
  assertEqual(hint.textContent, 'Otra');
  assertEqual(hint.title, 'Otra');
  line.set('');
  assert(!message.classList.contains('visually-hidden'));
  line.set('Otra');
  line.flash({ error: true });
  await wait(30);
  assertEqual(hint.hidden, true);
  assert(!message.classList.contains('visually-hidden'));
  bar.remove();
});

test('attachTooltip: describe el botón, se abre, Escape lo cierra y update cambia el texto', async () => {
  const button = mount(document.createElement('button'));
  button.title = 'Antiguo';
  button.textContent = 'Pincel';
  const tip = attachTooltip(button, { title: 'Guardar', key: 'Ctrl+Mayús+Z', text: 'Uno' }, { delay: 0 });
  assert(!button.hasAttribute('title'));
  assertEqual(button.getAttribute('aria-keyshortcuts'), 'Control+Shift+Z');
  const described = () => document.getElementById(button.getAttribute('aria-describedby'));
  assertEqual(described().textContent, 'Uno');
  const open = () => tip.element.matches(':popover-open');
  const escape = () => button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

  button.focus();
  assertEqual(open(), button.matches(':focus-visible'));
  escape();
  assert(!open());
  button.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
  await wait(20);
  assert(open(), 'con el puntero');
  escape();
  assert(!open());

  tip.update({ title: 'Guardar', text: 'Dos' });
  assertEqual(described().textContent, 'Dos');
  assertEqual(tip.element.querySelector('kbd'), null);
  tip.update({ title: 'Guardar' });
  assert(!button.hasAttribute('aria-describedby'));
  button.remove();
  tip.element.remove();
});

test('createHelpTip: el botón apunta al panel y hay un párrafo por línea', () => {
  const help = createHelpTip({ label: HELP.finishLabel, title: HELP.finishTitle, lines: HELP.finish });
  assertEqual(help.button.getAttribute('popovertarget'), help.panel.id);
  assertEqual(help.button.getAttribute('aria-label'), HELP.finishLabel);
  assertEqual(help.panel.getAttribute('popover'), 'auto');
  assertEqual(help.panel.querySelectorAll('p').length, HELP.finish.length);
  assertEqual(help.panel.querySelector('h3').textContent, HELP.finishTitle);
});

// Tutorial de dos pasos sobre dos botones, con el almacenamiento en un Map. `cleanup` lo desmonta.
function tourFixture(stored, { carName, texts = ['Texto', 'Texto'] } = {}) {
  const root = mount(document.createElement('div'));
  const targets = [document.createElement('button'), document.createElement('button')];
  const helpButton = document.createElement('button');
  root.append(...targets, helpButton);
  const log = [];
  const said = [];
  const storage = new Map(stored);
  const steps = targets.map((target, i) => ({
    id: `s${i}`, title: `Paso ${i}`, text: texts[i] ?? 'Texto', signal: `signal${i}`, sides: ['bottom'],
    align: 'center', target: () => target,
    enter: () => log.push(`enter${i}`),
    leave: () => log.push(`leave${i}`),
  }));
  const tour = createTour(root, {
    steps, storage: { get: (key) => storage.get(key), set: (key, value) => storage.set(key, value) },
    helpButton, say: (message) => said.push(message), carName,
  });
  const bubble = root.querySelector('.tour-bubble');
  const part = (name) => bubble.querySelector(`[data-tour="${name}"]`);
  return {
    tour, log, said, storage, helpButton, bubble,
    skip: part('skip'), back: part('back'), next: part('next'),
    shown: () => bubble.matches(':popover-open'),
    done: () => bubble.querySelector('.tour-done').textContent,
    cleanup: () => { tour.close(); root.remove(); },
  };
}

const escapeOn = (element) => element.dispatchEvent(
  new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

test('tour: el paso 1 sustituye {car} por el nombre que da carName', () => {
  const t = tourFixture(undefined, { carName: () => 'Mazda MX-5 2016', texts: ['Pinta el {car}.', 'Texto'] });
  t.tour.start();
  assertEqual(t.bubble.querySelector('#tour-text').textContent, 'Pinta el Mazda MX-5 2016.');
  t.cleanup();
});

test('tour: al llegar al paso 2 se guarda que el tutorial ya se vio', () => {
  const t = tourFixture();
  t.tour.start();
  assertEqual(t.storage.get('tutorial'), undefined);
  t.next.click();
  assertEqual(t.bubble.dataset.step, 's1');
  assertEqual(t.storage.get('tutorial'), '1');
  t.cleanup();
});

test('tour: se abre solo la primera vez', () => {
  const seen = tourFixture([['tutorial', '1']]);
  seen.tour.startIfFirstTime();
  assert(!seen.tour.isOpen() && !seen.shown());
  seen.cleanup();
  const fresh = tourFixture();
  fresh.tour.startIfFirstTime();
  assert(fresh.tour.isOpen() && fresh.shown());
  fresh.cleanup();
});

test('tour: Siguiente y Atrás recorren los pasos con leave y enter en orden', () => {
  const t = tourFixture();
  t.tour.start();
  assertEqual(document.activeElement, t.next);
  assert(t.back.disabled);
  assertEqual(t.next.textContent, 'Siguiente');
  t.next.click();
  assertEqual(t.bubble.dataset.step, 's1');
  assert(!t.back.disabled);
  assertEqual(t.next.textContent, 'Terminar');
  t.back.focus();
  t.back.click();
  assertEqual(t.bubble.dataset.step, 's0');
  assertEqual(document.activeElement, t.next);
  assertDeepEqual(t.log, ['enter0', 'leave0', 'enter1', 'leave1', 'enter0']);
  t.cleanup();
});

test('tour: Saltar y Terminar lo marcan visto, lo esconden y devuelven el foco a Ayuda', () => {
  for (const finish of [false, true]) {
    const t = tourFixture();
    t.tour.start();
    if (finish) t.next.click();
    const button = finish ? t.next : t.skip;
    button.focus();
    button.click();
    assert(!t.tour.isOpen() && !t.shown());
    assertEqual(t.storage.get('tutorial'), '1');
    assertEqual(document.activeElement, t.helpButton);
    assertEqual(t.said.length, 1);
    t.cleanup();
  }
});

test('tour: notify marca «Hecho» el paso de su señal, también si se hizo antes de llegar', () => {
  const t = tourFixture();
  t.tour.notify('signal0');
  t.tour.start();
  assertEqual(t.done(), '');
  t.tour.notify('signal1');
  assertEqual(t.done(), '');
  t.tour.notify('signal0');
  assertEqual(t.done(), 'Hecho');
  t.next.click();
  assertEqual(t.done(), 'Hecho');
  t.cleanup();
});

test('tour: Escape lo cierra solo con el foco dentro de la burbuja', () => {
  const t = tourFixture();
  t.tour.start();
  escapeOn(document.body);
  assert(t.tour.isOpen());
  escapeOn(t.next);
  assert(!t.tour.isOpen());
  t.cleanup();
});

test('tour: se esconde mientras está suspendido o hay un diálogo abierto', async () => {
  const t = tourFixture();
  t.tour.start();
  t.tour.setSuspended('placement', true);
  assert(!t.shown() && t.tour.isOpen());
  t.tour.setSuspended('placement', false);
  assert(t.shown());
  const dialog = mount(document.createElement('dialog'));
  dialog.showModal();
  await wait(0);
  assert(!t.shown(), 'con diálogo');
  dialog.close();
  await wait(0);
  assert(t.shown(), 'al cerrarlo');
  dialog.remove();
  t.cleanup();
});

test('aspectLock: estado compartido, se recuerda y ajusta el lado con proporción', () => {
  const stored = localStorage.getItem('skins.aspect-lock');
  const seen = [];
  const off = onChange((value) => seen.push(value));
  setLocked(false);
  assertEqual(isLocked(), false);
  setLocked(true);
  assertEqual(isLocked(), true);
  assertEqual(localStorage.getItem('skins.aspect-lock'), '1');
  assertEqual(seen.at(-1), true);
  setLocked(false);
  assertEqual(seen.at(-1), false);
  assertEqual(localStorage.getItem('skins.aspect-lock'), '0');
  off();
  setLocked(true);
  assertEqual(seen.at(-1), false);
  setLocked(false);

  assertDeepEqual(scaleWithAspect({ w: 400, h: 200 }, 'w', 300), { w: 300, h: 150 });
  assertDeepEqual(scaleWithAspect({ w: 400, h: 200 }, 'h', 50), { w: 100, h: 50 });
  assertDeepEqual(scaleWithAspect({ w: 100, h: 33 }, 'w', 50), { w: 50, h: 17 });
  assertDeepEqual(scaleWithAspect({ w: 100, h: 33 }, 'h', 16), { w: 48, h: 16 });
  assertDeepEqual(scaleWithAspect({ w: 0, h: 100 }, 'w', 50), { w: 50 });
  assertDeepEqual(scaleWithAspect({ w: 400, h: 200 }, 'x', 10), { x: 10 });

  setLocked(stored === '1');
  if (stored === null) localStorage.removeItem('skins.aspect-lock');
  else localStorage.setItem('skins.aspect-lock', stored);
});

test('props: el candado ajusta ancho y alto en un solo gesto de deshacer', () => {
  const stored = localStorage.getItem('skins.aspect-lock');
  setLocked(false);
  const body = mount(document.createElement('div'));
  let current = {
    id: 'l1', type: 'rect', name: 'Rect', visible: true, locked: false, opacity: 1, blend: 'source-over', mirror: false,
    props: { x: 10, y: 20, w: 100, h: 33, rotation: 0, color: '#ff0000', radius: 0 },
  };
  const patches = [];
  let panel = null;
  panel = createPropsPanel(body, {
    getLayer: () => current,
    getTarget: () => 'paint',
    patch: (id, patch, gesture) => {
      patches.push({ id, patch, gesture });
      current = { ...current, props: { ...current.props, ...patch.props } };
      panel.update(current);
      return true;
    },
    fonts: ['system-ui'],
    getPatterns: () => [],
    patternName: (l) => l.name,
    position: { place() {}, center() {} },
  });
  panel.update(current);
  const lock = body.querySelector('button[aria-label="Mantener proporción"]');
  assert(lock);
  assertEqual(lock.getAttribute('aria-pressed'), 'false');
  const tipId = lock.getAttribute('aria-describedby');
  const tipParent = tipId ? document.getElementById(tipId)?.closest('.tooltip') : null;
  const inputFor = (text) => {
    const label = [...body.querySelectorAll('label')].find((el) => el.textContent === text);
    return label ? document.getElementById(label.getAttribute('for')) : null;
  };
  const width = inputFor('Ancho');
  const height = inputFor('Alto');
  assert(width && height);
  assertEqual(width.value, '100');
  assertEqual(height.value, '33');

  lock.click();
  assertEqual(lock.getAttribute('aria-pressed'), 'true');
  assertEqual(isLocked(), true);

  width.value = '50';
  fire(width, 'input');
  assertDeepEqual(patches.at(-1).patch, { props: { w: 50, h: 17 } });
  assertEqual(height.value, '17');
  const gesture = patches.at(-1).gesture;

  width.value = '49';
  fire(width, 'input');
  // La proporción sale del inicio del gesto (100 × 33), no del 50 × 17 ya redondeado.
  assertDeepEqual(patches.at(-1).patch, { props: { w: 49, h: 16 } });
  assertEqual(patches.at(-1).gesture, gesture);
  fire(width, 'change');

  height.value = '8';
  fire(height, 'input');
  assertDeepEqual(patches.at(-1).patch, { props: { w: 25, h: 8 } });
  assertEqual(width.value, '25');
  fire(height, 'change');

  lock.click();
  assertEqual(lock.getAttribute('aria-pressed'), 'false');
  width.value = '60';
  fire(width, 'input');
  assertDeepEqual(patches.at(-1).patch, { props: { w: 60 } });
  assertEqual(height.value, '8');

  tipParent?.remove();
  body.remove();
  setLocked(stored === '1');
  if (stored === null) localStorage.removeItem('skins.aspect-lock');
  else localStorage.setItem('skins.aspect-lock', stored);
});

test('props: el selector de copia simétrica aparece con mirror y parchea mirrorMode', () => {
  const body = mount(document.createElement('div'));
  let current = {
    id: 'l1', type: 'rect', name: 'Rect', visible: true, locked: false, opacity: 1, blend: 'source-over',
    mirror: true, mirrorMode: 'legible',
    props: { x: 10, y: 20, w: 100, h: 50, rotation: 0, color: '#ff0000', radius: 0 },
  };
  const patches = [];
  let panel = null;
  panel = createPropsPanel(body, {
    getLayer: () => current,
    getTarget: () => 'paint',
    patch: (id, patch, gesture) => {
      patches.push({ id, patch, gesture });
      current = {
        ...current,
        mirror: patch.mirror ?? current.mirror,
        mirrorMode: patch.mirrorMode ?? current.mirrorMode,
        props: { ...current.props, ...patch.props },
      };
      panel.update(current);
      return true;
    },
    fonts: ['system-ui'],
    getPatterns: () => [],
    patternName: (l) => l.name,
    position: { place() {}, center() {} },
  });
  panel.update(current);
  const label = [...body.querySelectorAll('label')].find((el) => el.textContent === 'Copia');
  const select = label ? document.getElementById(label.getAttribute('for')) : null;
  assert(select && select.tagName === 'SELECT');
  assertDeepEqual([...select.options].map((option) => [option.value, option.textContent]),
    [['legible', 'Legible'], ['espejo', 'Espejo']]);
  const tip = document.getElementById(select.getAttribute('aria-describedby'));
  assert(tip && tip.textContent.includes('Legible: la copia se lee bien (textos, dorsal, logos)'));
  assert(tip && tip.textContent.includes('Espejo: la copia es el reflejo exacto (dibujos simétricos)'));

  select.value = 'espejo';
  fire(select, 'input');
  assertDeepEqual(patches.at(-1).patch, { mirrorMode: 'espejo' });
  assertEqual(select.value, 'espejo');
  fire(select, 'change');

  current = { ...current, mirror: false };
  panel.update(current);
  assert(![...body.querySelectorAll('label')].some((el) => el.textContent === 'Copia'), 'sin simetría no hay selector');
  tip.closest('.tooltip')?.remove();
  body.remove();
});

test('props: los botones de voltear marcan aria-pressed y parchean flipX y flipY', () => {
  const body = mount(document.createElement('div'));
  let current = {
    id: 'l1', type: 'rect', name: 'Rect', visible: true, locked: false, opacity: 1, blend: 'source-over', mirror: false,
    props: { x: 10, y: 20, w: 100, h: 50, rotation: 0, color: '#ff0000', radius: 0 },
  };
  const patches = [];
  let panel = null;
  panel = createPropsPanel(body, {
    getLayer: () => current,
    getTarget: () => 'paint',
    patch: (id, patch, gesture) => {
      patches.push({ id, patch, gesture });
      current = { ...current, props: { ...current.props, ...patch.props } };
      panel.update(current);
      return true;
    },
    fonts: ['system-ui'],
    getPatterns: () => [],
    patternName: (l) => l.name,
    position: { place() {}, center() {} },
  });
  panel.update(current);
  const horizontal = body.querySelector('button[aria-label="Voltear horizontal"]');
  const vertical = body.querySelector('button[aria-label="Voltear vertical"]');
  assert(horizontal && vertical);
  assertEqual(horizontal.getAttribute('aria-pressed'), 'false');
  assertEqual(vertical.getAttribute('aria-pressed'), 'false');
  const tip = document.getElementById(horizontal.getAttribute('aria-describedby'));
  assert(tip && tip.textContent.includes('Refleja'));

  horizontal.click();
  assertDeepEqual(patches.at(-1), { id: 'l1', patch: { props: { flipX: true } }, gesture: undefined });
  assertEqual(horizontal.getAttribute('aria-pressed'), 'true');
  assertEqual(vertical.getAttribute('aria-pressed'), 'false');

  horizontal.click();
  assertDeepEqual(patches.at(-1), { id: 'l1', patch: { props: { flipX: false } }, gesture: undefined });
  assertEqual(horizontal.getAttribute('aria-pressed'), 'false');

  vertical.click();
  assertDeepEqual(patches.at(-1), { id: 'l1', patch: { props: { flipY: true } }, gesture: undefined });
  assertEqual(vertical.getAttribute('aria-pressed'), 'true');

  for (const button of [horizontal, vertical]) {
    document.getElementById(button.getAttribute('aria-describedby'))?.closest('.tooltip')?.remove();
  }
  body.remove();
});

test('props: la sección de estilo pegatina marca, despliega controles y parchea', () => {
  const body = mount(document.createElement('div'));
  let current = {
    id: 'l1', type: 'text', name: 'Texto', visible: true, locked: false, opacity: 1, blend: 'source-over', mirror: false,
    props: { text: '87', font: 'Arial', size: 80, weight: 900, x: 100, y: 100, rotation: 0, color: '#ffffff', align: 'center' },
  };
  const patches = [];
  let panel = null;
  panel = createPropsPanel(body, {
    getLayer: () => current,
    getTarget: () => 'paint',
    patch: (id, patch, gesture) => {
      patches.push({ id, patch, gesture });
      current = { ...current, props: { ...current.props, ...patch.props } };
      panel.update(current);
      return true;
    },
    fonts: ['Arial'],
    getPatterns: () => [],
    patternName: (l) => l.name,
    position: { place() {}, center() {} },
  });
  panel.update(current);
  const legend = [...body.querySelectorAll('legend')].find((el) => el.textContent === 'Estilo pegatina');
  assert(legend);
  const inputFor = (text) => {
    const label = [...body.querySelectorAll('label')].find((el) => el.textContent === text);
    return label ? document.getElementById(label.getAttribute('for')) : null;
  };
  const boxLabel = [...body.querySelectorAll('label')].find((el) => el.textContent === 'Placa de fondo');
  const check = boxLabel?.querySelector('input');
  assert(check && check.type === 'checkbox' && check.checked === false);
  for (const text of ['Contorno', 'Borde recortado', 'Sombra']) {
    assert([...body.querySelectorAll('label')].some((el) => el.textContent === text), `falta «${text}»`);
  }

  check.checked = true;
  fire(check, 'change');
  assertDeepEqual(patches.at(-1).patch, {
    props: { plate: { color: '#ffffff', padding: 24, radius: 16 } },
  });
  const padding = inputFor('Relleno');
  assert(padding);
  assertEqual(padding.value, '24');
  assertEqual(padding.closest('.prop-group').hidden, false);
  padding.value = '40';
  fire(padding, 'input');
  assertDeepEqual(patches.at(-1).patch.props.plate, { color: '#ffffff', padding: 40, radius: 16 });

  check.checked = false;
  fire(check, 'change');
  assertDeepEqual(patches.at(-1).patch, { props: { plate: null } });
  assertEqual(padding.closest('.prop-group').hidden, true);
  document.querySelectorAll('.tooltip').forEach((el) => el.remove());
  body.remove();
});

test('props: cambiar color de una imagen con casilla, selector #ffffff y tint', () => {
  const body = mount(document.createElement('div'));
  let current = {
    id: 'l1', type: 'image', name: 'Logo', visible: true, locked: false, opacity: 1, blend: 'source-over', mirror: false,
    props: { asset: 'a1', x: 10, y: 20, w: 100, h: 50, rotation: 0 },
  };
  const patches = [];
  let panel = null;
  panel = createPropsPanel(body, {
    getLayer: () => current,
    getTarget: () => 'paint',
    patch: (id, patch, gesture) => {
      patches.push({ id, patch, gesture });
      current = { ...current, props: { ...current.props, ...patch.props } };
      panel.update(current);
      return true;
    },
    fonts: ['system-ui'],
    getPatterns: () => [],
    patternName: (l) => l.name,
    position: { place() {}, center() {} },
  });
  panel.update(current);
  const label = [...body.querySelectorAll('label')].find((el) => el.textContent === 'Cambiar color');
  const check = label ? document.getElementById(label.getAttribute('for')) : null;
  assert(check && check.type === 'checkbox' && check.checked === false);
  const tip = document.getElementById(check.getAttribute('aria-describedby'));
  assert(tip && tip.textContent.includes('Pinta todo el logo de un solo color, respetando su forma.'));
  const field = body.querySelector('.color-field');
  assert(field && field.hidden);
  const [, text] = field.querySelectorAll('input');

  check.checked = true;
  fire(check, 'change');
  assertDeepEqual(patches.at(-1).patch, { props: { tint: '#ffffff' } });
  assertEqual(field.hidden, false);
  assertEqual(text.value, '#ffffff');

  text.value = '#ff0000';
  fire(text, 'input');
  assertDeepEqual(patches.at(-1).patch, { props: { tint: '#ff0000' } });
  fire(text, 'change');

  check.checked = false;
  fire(check, 'change');
  assertDeepEqual(patches.at(-1).patch, { props: { tint: null } });
  assertEqual(field.hidden, true);

  current = { ...current, props: { ...current.props, tint: '#00ff00' } };
  panel.update(current);
  assertEqual(check.checked, true);
  assertEqual(field.hidden, false);
  assertEqual(text.value, '#00ff00');

  tip.closest('.tooltip')?.remove();
  body.remove();
});

test('decals: valida el index.json, descarta entradas malas y acepta PNG del mosaico', () => {
  const valid = JSON.stringify({
    items: [
      { id: 'carreras-cuadros', name: 'Bandera a cuadros', file: 'cuadros.svg', recolor: true },
      { id: 'carreras-lineas', name: 'Líneas', file: 'lineas.svg', recolor: false, extra: 'se ignora' },
      { id: 'Mayus', name: 'Id malo', file: 'malo.svg', recolor: true },
      { id: 'carreras-cuadros', name: 'Repetido', file: 'otro.svg', recolor: true },
      { id: 'carreras-largo', name: 'x'.repeat(41), file: 'largo.svg', recolor: true },
      { id: 'carreras-vacio', name: '  ', file: 'vacio.svg', recolor: true },
      { id: 'carreras-ruta', name: 'Ruta', file: '../ruta.svg', recolor: true },
      { id: 'carreras-mayus', name: 'Mayúscula', file: 'uno.SVG', recolor: true },
      { id: 'carreras-png', name: 'Png', file: 'logo.png', recolor: true },
      { id: 'carreras-png-color', name: 'Png color', file: 'color.png', recolor: false },
      { id: 'carreras-bool', name: 'Bool', file: 'bool.svg', recolor: 'true' },
      null,
      'texto',
    ],
  });
  assertDeepEqual(parseDecalIndex(valid, 'carreras'), [
    { id: 'carreras-cuadros', name: 'Bandera a cuadros', file: 'cuadros.svg', recolor: true },
    { id: 'carreras-lineas', name: 'Líneas', file: 'lineas.svg', recolor: false },
    { id: 'carreras-png', name: 'Png', file: 'logo.png', recolor: true },
  ]);

  const forms = parseDecalIndex(JSON.stringify({
    items: [
      { id: 'formas-llamas', name: 'Llamas', file: 'llamas.png', recolor: true },
      { id: 'formas-ala', name: 'Ala', file: 'ala.svg', recolor: true },
    ],
  }), 'formas');
  assertDeepEqual(forms.map((item) => item.id), ['formas-llamas', 'formas-ala']);

  const flags = parseDecalIndex(JSON.stringify({
    items: [
      { id: 'banderas-uno', name: 'Uno', file: 'uno.png', recolor: false },
      { id: 'banderas-dos', name: 'Dos', file: 'dos.svg', recolor: false },
    ],
  }), 'banderas');
  assertDeepEqual(flags.map((item) => item.id), ['banderas-dos']);

  const sponsors = parseDecalIndex(JSON.stringify({
    items: [
      { id: 'sponsors-uno', name: 'Uno', file: 'uno.png', recolor: true },
      { id: 'sponsors-dos', name: 'Dos', file: 'dos.png', recolor: false },
      { id: 'sponsors-tres', name: 'Tres', file: 'tres.svg', recolor: false },
    ],
  }), 'patrocinadores');
  assertDeepEqual(sponsors.map((item) => item.id), ['sponsors-uno', 'sponsors-tres']);

  assertDeepEqual(parseDecalIndex('{roto', 'carreras'), []);
  assertDeepEqual(parseDecalIndex('{"items": "x"}', 'carreras'), []);
  assertDeepEqual(parseDecalIndex([], 'carreras'), []);
  assertDeepEqual(parseDecalIndex({ items: [{}] }, 'otra'), []);
});

test('decals: añadir uno crea una capa image con su nombre y el tint correcto', () => {
  const square = { id: 'carreras-cuadros', name: 'Bandera a cuadros', file: 'cuadros.svg', recolor: true };
  const layer = decalLayer(square, { asset: 'a1', imageWidth: 512, imageHeight: 512, center: { x: 1024, y: 1024 } });
  assertEqual(layer.type, 'image');
  assertEqual(layer.name, 'Bandera a cuadros');
  assertEqual(layer.props.asset, 'a1');
  assertEqual(layer.props.w, 400);
  assertEqual(layer.props.h, 400);
  assertEqual(layer.props.x, 824);
  assertEqual(layer.props.y, 824);
  assertEqual(layer.props.tint, '#ffffff');

  const wide = { id: 'formas-franja', name: 'Franja', file: 'franja.svg', recolor: false };
  const wideLayer = decalLayer(wide, { asset: 'a2', imageWidth: 1024, imageHeight: 256, center: { x: 500, y: 600 } });
  assertEqual(wideLayer.props.w, DECAL_MAX_SIDE);
  assertEqual(wideLayer.props.h, 100);
  assertEqual(wideLayer.props.x, 300);
  assertEqual(wideLayer.props.y, 550);
  assertEqual(wideLayer.props.tint, null);

  // Con el almacén del editor: la capa queda con el nombre del decal y el tinte pedido.
  const store = createStore(createEmptyDoc('mx52016', 2048));
  const asset = document.createElement('canvas');
  asset.width = 4;
  asset.height = 4;
  store.dispatch({ type: 'addAsset', id: 'a1', image: asset, name: square.name, mime: 'image/png' });
  store.dispatch({ type: 'addLayer', layer });
  const saved = store.getState().doc.layers.find((item) => item.id === store.getState().selectedId);
  assertEqual(saved.type, 'image');
  assertEqual(saved.name, square.name);
  assertEqual(saved.props.tint, '#ffffff');
  assertEqual(saved.props.rotation, 0);
});

test('svg: valida el contrato y rechaza scripts, estilos, texto y URL externas', () => {
  const ok = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">'
    + '<path d="M10 10h100v100z" fill="#000000"/></svg>';
  assertDeepEqual(parseSvg(ok), { width: 512, height: 512 });
  assertDeepEqual(parseSvg(`<?xml version="1.0" encoding="UTF-8"?>${ok}`), { width: 512, height: 512 });
  const xlink = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 512 512">'
    + '<defs><rect id="a" width="10" height="10"/></defs><use xlink:href="#a"/></svg>';
  assertDeepEqual(parseSvg(xlink), { width: 512, height: 512 });
  assertDeepEqual(svgRasterSize(512, 512), { width: 512, height: 512 });
  assertDeepEqual(svgRasterSize(24, 24), { width: 512, height: 512 });
  assertDeepEqual(svgRasterSize(1024, 256), { width: 1024, height: 256 });

  const invalid = [
    ok.replace('</svg>', '<script>alert(1)</script></svg>'),
    ok.replace('<path', '<style>path{fill:red}</style><path'),
    ok.replace('fill="#000000"', 'style="fill:red"'),
    ok.replace('fill="#000000"', 'onload="alert(1)"'),
    ok.replace('<path', '<text x="1">hola</text><path'),
    ok.replace('<path', '<image href="https://x/y.png"/><path'),
    ok.replace('<path', '<use href="https://x/y.svg#a"/><path'),
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 512 512">'
      + '<use xlink:href="https://x/y.svg#a"/></svg>',
    ok.replace('fill="#000000"', 'fill="url(http://x/y)"'),
    `<!DOCTYPE svg [<!ENTITY x "y">]>${ok}`,
    '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" fill="#000"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512"><path d="M0 0" fill="#000"/></svg>',
    '',
  ];
  for (const text of invalid) assertThrows(() => parseSvg(text));
});

test('image-import: readImage acepta un SVG válido y rechaza uno no permitido', async () => {
  const ok = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
    + '<rect x="64" y="64" width="384" height="384" fill="#000000"/></svg>';
  const image = await readImage(new File([ok], 'logo.svg', { type: 'image/svg+xml' }));
  assertEqual(image.width, 512);
  assertEqual(image.height, 512);
  const bad = ok.replace('</svg>', '<script>alert(1)</script></svg>');
  await assertRejects(() => readImage(new File([bad], 'malo.svg', { type: 'image/svg+xml' })));
});
