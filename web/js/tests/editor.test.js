// Pruebas de web/js/editor/: store, tipos de capa, compositor y planificador.

import { test, assert, assertEqual, assertDeepEqual, assertThrows } from './runner.js';
import { createStore, createEmptyDoc, nextLayerId, MAX_HISTORY } from '../editor/store.js';
import { validateLayerProps, patternFile, SPEC_BASE_FILE, LAYER_TYPE_NAMES } from '../editor/layers.js';
import { createCompositor, recolorPixels } from '../editor/compositor.js';
import { createRenderLoop } from '../editor/scheduler.js';
import { validateProject } from '../io/project.js';

// ---------------------------------------------------------------- utilidades

const SIZE = 64;
const RGB = ['#ff0000', '#00ff00', '#0000ff'];

function fill(color, extra = {}) {
  return { type: 'fill', props: { color }, ...extra };
}

function rect(x, y, w, h, color, extra = {}) {
  return { type: 'rect', props: { x, y, w, h, rotation: 0, color, radius: 0, ...extra } };
}

function canvasOf(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'));
  return canvas;
}

function solid(width, height, color) {
  return canvasOf(width, height, (c) => {
    c.fillStyle = color;
    c.fillRect(0, 0, width, height);
  });
}

/** Máscara sintética: izquierda roja, centro verde, derecha azul. */
function maskCanvas(size) {
  return canvasOf(size, size, (c) => {
    RGB.forEach((color, i) => {
      c.fillStyle = color;
      c.fillRect((i * size) / 4, 0, size / 4, size);
    });
    c.fillStyle = '#404040';
    c.fillRect((3 * size) / 4, 0, size / 4, size);
  });
}

function asset(image, name = 'a.png') {
  return { image, name, mime: 'image/png' };
}

function storeWith(layers, { assets = new Map(), spec = [], size = SIZE } = {}) {
  const store = createStore({ ...createEmptyDoc('mx52016', size), assets });
  for (const layer of layers) store.dispatch({ type: 'addLayer', layer });
  for (const layer of spec) store.dispatch({ type: 'addLayer', layer, target: 'spec' });
  return store;
}

function renderLayers(layers, { templates = new Map(), target = 'paint', ...options } = {}) {
  const store = storeWith(layers, options);
  const compositor = createCompositor({ size: SIZE, getTemplateImage: (file) => templates.get(file) });
  const warnings = compositor.render(store.getState(), target);
  return { store, compositor, warnings };
}

function pixel(compositor, x, y) {
  return Array.from(compositor.canvas.getContext('2d').getImageData(x, y, 1, 1).data);
}

function assertPixel(compositor, x, y, expected, tolerance = 2) {
  const got = pixel(compositor, x, y);
  assert(
    got.every((v, i) => Math.abs(v - expected[i]) <= tolerance),
    `píxel (${x},${y}): esperado [${expected}], recibido [${got}]`,
  );
}

const ids = (store) => store.getState().doc.layers.map((l) => l.id);

// ---------------------------------------------------------------- store

test('store: addLayer rellena valores por defecto, selecciona y sube revision', () => {
  const store = storeWith([]);
  const before = store.getState();
  const after = store.dispatch({ type: 'addLayer', layer: fill('#112233') });
  const layer = after.doc.layers[0];
  assertDeepEqual(
    [layer.id, layer.name, layer.visible, layer.locked, layer.opacity, layer.blend, layer.mirror],
    ['l1', 'Relleno', true, false, 1, 'source-over', false],
  );
  assertEqual(after.selectedId, 'l1');
  assertEqual(after.revision, before.revision + 1);
  assertEqual(before.doc.layers.length, 0, 'el estado anterior no cambia');
  assert(Object.isFrozen(layer) && Object.isFrozen(layer.props) && Object.isFrozen(after.doc.layers));
});

test('store: update, move, duplicate, remove y select', () => {
  const store = storeWith([fill('#000000'), fill('#111111'), fill('#222222')]);
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { name: 'Base', opacity: 0.5, props: { color: '#abcdef' } } });
  let layer = store.getState().doc.layers[0];
  assertDeepEqual([layer.name, layer.opacity, layer.props.color], ['Base', 0.5, '#abcdef']);
  store.dispatch({ type: 'moveLayer', id: 'l1', to: 99 });
  assertDeepEqual(ids(store), ['l2', 'l3', 'l1']);
  store.dispatch({ type: 'duplicateLayer', id: 'l3' });
  assertDeepEqual(ids(store), ['l2', 'l3', 'l4', 'l1']);
  assertEqual(store.getState().selectedId, 'l4');
  assertEqual(store.getState().doc.layers[2].name, 'Relleno copia');
  store.dispatch({ type: 'removeLayer', id: 'l4' });
  assertEqual(store.getState().selectedId, 'l3');
  store.dispatch({ type: 'select', id: 'l2' });
  assertEqual(store.getState().selectedId, 'l2');
  layer = store.getState();
  assertEqual(store.dispatch({ type: 'removeLayer', id: 'nada' }), layer, 'un id inexistente no cambia nada');
});

test('store: el parche de props se mezcla con las anteriores', () => {
  const store = storeWith([rect(1, 2, 3, 4, '#ff0000')]);
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { x: 10 } } });
  const { props } = store.getState().doc.layers[0];
  assertDeepEqual([props.x, props.y, props.w, props.color], [10, 2, 3, '#ff0000']);
});

test('store: deshacer y rehacer', () => {
  const store = storeWith([]);
  assert(!store.canUndo() && !store.canRedo());
  store.dispatch({ type: 'addLayer', layer: fill('#000000') });
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { opacity: 0.2 } });
  const revision = store.getState().revision;
  store.undo();
  assertEqual(store.getState().doc.layers[0].opacity, 1);
  assertEqual(store.getState().revision, revision + 1);
  store.undo();
  assertEqual(store.getState().doc.layers.length, 0);
  assert(!store.canUndo() && store.canRedo());
  store.redo();
  store.redo();
  assertEqual(store.getState().doc.layers[0].opacity, 0.2);
  store.undo();
  store.dispatch({ type: 'addLayer', layer: fill('#ffffff') });
  assert(!store.canRedo(), 'una acción nueva descarta lo rehacible');
});

test('store: coalesce agrupa un arrastre en un solo paso', () => {
  const store = storeWith([rect(0, 0, 5, 5, '#ff0000')]);
  for (const x of [1, 2, 3]) {
    store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { x } }, coalesce: 'drag-1' });
  }
  for (const x of [4, 5]) {
    store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { x } }, coalesce: 'drag-2' });
  }
  const x = () => store.getState().doc.layers[0].props.x;
  store.undo();
  assertEqual(x(), 3);
  store.undo();
  assertEqual(x(), 0);
  store.redo();
  assertEqual(x(), 3);
  // Tras deshacer, la misma clave abre un paso nuevo.
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { x: 9 } }, coalesce: 'drag-1' });
  store.undo();
  assertEqual(x(), 3);
});

test(`store: el historial se limita a ${MAX_HISTORY} pasos`, () => {
  const store = storeWith([rect(0, 0, 5, 5, '#ff0000')]);
  for (let i = 1; i <= MAX_HISTORY + 20; i++) {
    store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { x: i } } });
  }
  let steps = 0;
  while (store.canUndo()) {
    store.undo();
    steps++;
  }
  assertEqual(steps, MAX_HISTORY);
  assertEqual(store.getState().doc.layers[0].props.x, 20);
});

test('store: setTarget separa pintura y spec; setCar y load', () => {
  const store = storeWith([fill('#000000')]);
  store.dispatch({ type: 'setTarget', target: 'spec' });
  assertEqual(store.getState().selectedId, null);
  store.dispatch({ type: 'addLayer', layer: fill('#ff8000') });
  assertEqual(store.getState().doc.spec.layers.length, 1);
  assertEqual(store.getState().doc.layers.length, 1);
  assertEqual(nextLayerId(store.getState().doc), 'l3');
  store.dispatch({ type: 'setCar', car: 'bmwm2g87' });
  assertEqual(store.getState().doc.car, 'bmwm2g87');
  store.dispatch({ type: 'load', doc: createEmptyDoc('formulavee', 1024) });
  const state = store.getState();
  assertDeepEqual([state.doc.car, state.doc.size, state.target, state.doc.layers.length], ['formulavee', 1024, 'paint', 0]);
  assert(!store.canUndo() && !store.canRedo());
});

test('store: rechaza acciones no válidas sin cambiar el estado', () => {
  const store = storeWith([fill('#000000')]);
  const before = store.getState();
  const bad = [
    { type: 'nada' },
    { type: 'addLayer', layer: { type: 'desconocido', props: {} } },
    { type: 'addLayer', layer: fill('rojo') },
    { type: 'addLayer', layer: fill('#000000', { id: 'l1' }) },
    { type: 'updateLayer', id: 'l1', patch: { opacity: 2 } },
    { type: 'updateLayer', id: 'l1', patch: { blend: 'inventado' } },
    { type: 'updateLayer', id: 'l1', patch: { type: 'rect' } },
    { type: 'updateLayer', id: 'l1', patch: { props: { color: 5 } } },
  ];
  for (const action of bad) assertThrows(() => store.dispatch(action));
  assertEqual(store.getState(), before);
});

test('store: subscribe avisa y se puede cancelar', () => {
  const store = storeWith([]);
  const seen = [];
  const off = store.subscribe((state) => seen.push(state.revision));
  store.dispatch({ type: 'addLayer', layer: fill('#000000') });
  store.undo();
  off();
  store.redo();
  assertDeepEqual(seen, [1, 2]);
});

test('store: un recurso sin capas sale del documento y deshacer lo recupera', () => {
  const image = solid(4, 4, '#ff0000');
  const store = storeWith([]);
  assertThrows(() => store.dispatch({ type: 'addAsset', id: 'a1', image }));
  assertThrows(() => store.dispatch({ type: 'addAsset', id: 'a1', image, name: 'x', mime: 'image/jpeg' }));
  store.dispatch({ type: 'addAsset', id: 'a1', ...asset(image, 'logo.png') });
  assert(!store.canUndo(), 'addAsset no crea paso de deshacer');
  store.dispatch({ type: 'addLayer', layer: { type: 'raster', props: { asset: 'a1' } } });
  store.dispatch({ type: 'removeLayer', id: 'l1' });
  assertEqual(store.getState().doc.assets.has('a1'), false);
  store.undo();
  assertEqual(store.getState().doc.assets.get('a1').name, 'logo.png');
  assertEqual(store.getState().doc.assets.get('a1').image, image);
});

test('store: el documento se convierte en un proyecto válido sin perder mirror ni nombres', () => {
  const store = storeWith([fill('#000000', { mirror: true }), { type: 'raster', props: { asset: 'a1' } }], {
    assets: new Map([['a1', asset(solid(4, 4, '#ff0000'), 'pintura.png')]]),
    size: 2048,
  });
  const { doc } = store.getState();
  const assets = Object.fromEntries([...doc.assets].map(([id, a]) => [id, { mime: a.mime, name: a.name }]));
  const project = validateProject({ ...doc, assets });
  assertDeepEqual(project.layers.map((l) => l.mirror), [true, false]);
  assertEqual(project.assets.a1.name, 'pintura.png');
});

// ---------------------------------------------------------------- tipos de capa

const VALID_PROPS = {
  fill: { color: '#000000' },
  rect: { x: 0, y: 0, w: 1, h: 1, rotation: 0, color: '#000000', radius: 0 },
  ellipse: { cx: 0, cy: 0, rx: 1, ry: 1, rotation: 0, color: '#000000' },
  stripes: { angle: 45, width: 10, gap: 10, offset: 0, colors: ['#000000'] },
  gradient: { x0: 0, y0: 0, x1: 1, y1: 1, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] },
  text: { text: '7', font: 'sans-serif', size: 20, weight: 700, x: 0, y: 0, rotation: 0, color: '#000000', align: 'center' },
  image: { asset: 'a1', x: 0, y: 0, w: 1, h: 1, rotation: 0 },
  pattern: { index: 3, colors: ['#000000', '#111111', '#222222'] },
  raster: { asset: 'a1' },
};

const INVALID_PROPS = {
  fill: [{ color: 'red' }],
  rect: [{ w: -1 }, { x: NaN }, { radius: undefined }],
  ellipse: [{ rx: -1 }, { cy: '0' }],
  stripes: [{ width: 0 }, { width: 0.001 }, { gap: -1 }, { colors: [] }, { colors: Array(5).fill('#000000') }],
  gradient: [{ stops: [{ offset: 0, color: '#000000' }] }, { stops: [{ offset: 2, color: '#000000' }, null] }],
  text: [{ text: 'x'.repeat(201) }, { font: 'Comic Inventada' }, { size: 0 }, { align: 'justify' }],
  image: [{ asset: 'a9' }, { w: Infinity }],
  pattern: [{ index: -1 }, { index: 1.5 }, { colors: ['#000000'] }],
  raster: [{ asset: 5 }],
};

test('layers: cada tipo acepta sus props y rechaza las malas', () => {
  const assets = new Set(['a1']);
  assertEqual(Object.keys(VALID_PROPS).length, LAYER_TYPE_NAMES.size);
  for (const [type, props] of Object.entries(VALID_PROPS)) {
    validateLayerProps(type, props, assets);
    for (const patch of INVALID_PROPS[type]) {
      assertThrows(() => validateLayerProps(type, { ...props, ...patch }, assets), 'project_invalid');
    }
  }
});

test('layers: los tipos quedan registrados en validateProject', () => {
  const layers = Object.entries(VALID_PROPS).map(([type, props], i) => (
    { id: `t${i}`, type, name: type, visible: true, locked: false, opacity: 1, blend: 'source-over', props }
  ));
  const project = {
    format: 'skinsiracing-project', version: 1, car: 'mx52016', size: 2048,
    layers, spec: { layers: [] }, assets: { a1: { mime: 'image/png', name: 'a.png' } },
  };
  assertEqual(validateProject(project).layers.length, layers.length);
  project.layers = [{ ...layers[1], props: { ...VALID_PROPS.rect, w: -1 } }];
  assertThrows(() => validateProject(project), 'project_invalid');
});

// ---------------------------------------------------------------- compositor

test('compositor: fill, rect y elipse', () => {
  const { compositor, warnings } = renderLayers([
    fill('#0000ff'),
    rect(8, 8, 16, 16, '#ff0000'),
    { type: 'ellipse', props: { cx: 48, cy: 48, rx: 10, ry: 10, rotation: 0, color: '#00ff00' } },
  ]);
  assertEqual(warnings.length, 0);
  assertEqual(compositor.canvas.width, SIZE);
  assertPixel(compositor, 2, 2, [0, 0, 255, 255]);
  assertPixel(compositor, 16, 16, [255, 0, 0, 255]);
  assertPixel(compositor, 48, 48, [0, 255, 0, 255]);
  assertPixel(compositor, 39, 39, [0, 0, 255, 255]);
});

test('compositor: la rotación de un rect es sobre su centro, en grados', () => {
  const { compositor } = renderLayers([rect(12, 28, 40, 8, '#ff0000', { rotation: 90 })]);
  assertPixel(compositor, 32, 14, [255, 0, 0, 255]);
  assertPixel(compositor, 14, 32, [0, 0, 0, 0]);
});

test('compositor: franjas verticales, con offset y giradas', () => {
  const stripes = (angle, offset) => ({
    type: 'stripes', props: { angle, width: 8, gap: 8, offset, colors: ['#ff0000', '#00ff00'] },
  });
  let { compositor, warnings } = renderLayers([stripes(0, 0)]);
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 4, 10, [255, 0, 0, 255]);
  assertPixel(compositor, 12, 10, [0, 0, 0, 0]);
  assertPixel(compositor, 20, 50, [0, 255, 0, 255]);
  assertPixel(compositor, 36, 50, [255, 0, 0, 255]);
  ({ compositor } = renderLayers([stripes(0, 8)]));
  assertPixel(compositor, 4, 10, [0, 0, 0, 0]);
  assertPixel(compositor, 12, 10, [255, 0, 0, 255]);
  ({ compositor } = renderLayers([stripes(90, 0)]));
  assertPixel(compositor, 10, 4, [255, 0, 0, 255]);
  assertPixel(compositor, 50, 4, [255, 0, 0, 255]);
  assertPixel(compositor, 10, 12, [0, 0, 0, 0]);
});

test('compositor: degradado', () => {
  const { compositor } = renderLayers([{
    type: 'gradient',
    props: { x0: 0, y0: 0, x1: SIZE, y1: 0, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] },
  }]);
  assertPixel(compositor, 0, 32, [2, 2, 2, 255], 4);
  assertPixel(compositor, 32, 32, [129, 129, 129, 255], 4);
  assertPixel(compositor, 63, 32, [253, 253, 253, 255], 4);
});

test('compositor: texto', () => {
  const { compositor, warnings } = renderLayers([{
    type: 'text',
    props: { text: '█', font: 'monospace', size: 48, weight: 400, x: 32, y: 32, rotation: 0, color: '#ff0000', align: 'center' },
  }]);
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 32, 32, [255, 0, 0, 255]);
  assertPixel(compositor, 1, 1, [0, 0, 0, 0]);
});

test('compositor: image y raster', () => {
  const assets = new Map([['a1', asset(solid(8, 8, '#ff0000'))], ['a2', asset(canvasOf(SIZE, SIZE, (c) => {
    c.fillStyle = '#00ff00';
    c.fillRect(0, 0, 8, 8);
  }))]]);
  const { compositor, warnings } = renderLayers([
    { type: 'image', props: { asset: 'a1', x: 24, y: 24, w: 16, h: 16, rotation: 0 } },
    { type: 'raster', props: { asset: 'a2' } },
  ], { assets });
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 32, 32, [255, 0, 0, 255]);
  assertPixel(compositor, 4, 4, [0, 255, 0, 255]);
  assertPixel(compositor, 16, 16, [0, 0, 0, 0]);
});

test('recolorPixels: mezcla R, G, B, conserva grises y alfa', () => {
  const source = [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 128, 127, 0, 255, 64, 64, 64, 255, 0, 0, 0, 255];
  const identity = new Uint8ClampedArray(source);
  recolorPixels(identity, RGB);
  assertDeepEqual(identity, new Uint8ClampedArray(source));
  const data = new Uint8ClampedArray(source);
  recolorPixels(data, ['#ffffff', '#102030', '#000000']);
  assertDeepEqual(Array.from(data), [
    255, 255, 255, 255, 16, 32, 48, 128, 0, 0, 0, 255, 136, 144, 152, 255, 64, 64, 64, 255, 0, 0, 0, 255,
  ]);
});

test('compositor: patrón recoloreado y caché por colores', () => {
  const templates = new Map([[patternFile(5), maskCanvas(SIZE)]]);
  const colors = ['#ffff00', '#00ffff', '#ff00ff'];
  const { compositor, store, warnings } = renderLayers([{ type: 'pattern', props: { index: 5, colors } }], { templates });
  assertEqual(patternFile(5), 'patterns/005.png');
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 4, 30, [255, 255, 0, 255]);
  assertPixel(compositor, 20, 30, [0, 255, 255, 255]);
  assertPixel(compositor, 36, 30, [255, 0, 255, 255]);
  assertPixel(compositor, 56, 30, [64, 64, 64, 255]);
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { colors: RGB } } });
  compositor.render(store.getState());
  assertPixel(compositor, 4, 30, [255, 0, 0, 255]);
  store.undo();
  compositor.render(store.getState());
  assertPixel(compositor, 4, 30, [255, 255, 0, 255]);
});

test('compositor: opacidad, fusión, visibilidad y version', () => {
  let { compositor } = renderLayers([fill('#000000'), fill('#ffffff', { opacity: 0.5 })]);
  assertPixel(compositor, 5, 5, [128, 128, 128, 255]);
  ({ compositor } = renderLayers([fill('#ff8000'), fill('#808080', { blend: 'multiply' })]));
  assertPixel(compositor, 5, 5, [128, 64, 0, 255]);
  ({ compositor } = renderLayers([fill('#402000'), fill('#204060', { blend: 'screen' })]));
  assertPixel(compositor, 5, 5, [88, 88, 96, 255]);
  const rendered = renderLayers([fill('#ff0000'), fill('#00ff00', { visible: false })]);
  assertPixel(rendered.compositor, 5, 5, [255, 0, 0, 255]);
  assertEqual(rendered.compositor.version, 1);
  rendered.compositor.render(rendered.store.getState());
  assertEqual(rendered.compositor.version, 2);
});

test('compositor: la opacidad y la fusión se aplican a las franjas como a una sola capa', () => {
  const { compositor } = renderLayers([
    fill('#000000'),
    { type: 'stripes', opacity: 0.5, blend: 'lighter', props: { angle: 0, width: 8, gap: 8, offset: 0, colors: ['#ffffff'] } },
  ]);
  assertPixel(compositor, 4, 4, [128, 128, 128, 255]);
  assertPixel(compositor, 12, 4, [0, 0, 0, 255]);
});

test('compositor: spec pinta spec.layers sobre spec_base', () => {
  const templates = new Map([[SPEC_BASE_FILE, solid(SIZE, SIZE, '#203040')]]);
  const { compositor, warnings } = renderLayers([fill('#ffffff')], {
    templates, target: 'spec', spec: [rect(0, 0, 32, 64, '#ff0000')],
  });
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 10, 10, [255, 0, 0, 255]);
  assertPixel(compositor, 50, 10, [32, 48, 64, 255]);
});

test('compositor: una capa mala se salta, avisa y no estropea las demás', () => {
  const store = storeWith([fill('#0000ff')]);
  const base = store.getState().doc.layers[0];
  const layer = (id, type, props, extra = {}) => ({ ...base, id, type, props, ...extra });
  const state = {
    target: 'paint',
    doc: {
      assets: new Map([['roto', asset({})]]),
      layers: [
        base,
        layer('m1', 'desconocido', {}),
        layer('m2', 'rect', { x: NaN }),
        layer('m3', 'raster', { asset: 'no-existe' }),
        layer('m4', 'raster', { asset: 'roto' }), // falla al dibujar, ya con el contexto modificado
        layer('m5', 'pattern', { index: 1, colors: RGB }),
        layer('m6', 'fill', { color: '#ff0000' }, { blend: 'inventado' }),
        null,
        layer('ok', 'rect', VALID_PROPS.rect),
      ],
      spec: { layers: [] },
    },
  };
  const compositor = createCompositor({ size: SIZE, getTemplateImage: () => null });
  const warnings = compositor.render(state);
  assertDeepEqual(warnings.map((w) => w.id), ['m1', 'm2', 'm3', 'm4', 'm5', 'm6']);
  assertEqual(state.warnings, warnings);
  assertPixel(compositor, 30, 30, [0, 0, 255, 255]);
  assertPixel(compositor, 0, 0, [0, 0, 0, 255]);
});

test('compositor: reutilizar las capas de abajo da los mismos píxeles que redibujar todo', () => {
  const templates = new Map();
  const getTemplateImage = (file) => templates.get(file);
  const store = storeWith([
    fill('#203040'),
    { type: 'pattern', opacity: 0.6, props: { index: 0, colors: RGB } },
    rect(4, 4, 30, 30, '#ff0000', { rotation: 12 }),
    rect(20, 20, 30, 30, '#00ff00', {}),
    fill('#808080', { blend: 'multiply', opacity: 0.5 }),
  ], { spec: [fill('#102030'), rect(0, 0, 8, 8, '#ffffff')] });
  const cached = createCompositor({ size: SIZE, getTemplateImage });
  const all = (compositor) => compositor.canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE).data;
  const check = (label, target = 'paint', expectedWarnings = 0) => {
    const fresh = createCompositor({ size: SIZE, getTemplateImage });
    fresh.render(store.getState(), target);
    const warnings = cached.render(store.getState(), target);
    assertEqual(warnings.length, expectedWarnings, `${label}: avisos`);
    assertDeepEqual(all(cached), all(fresh), label);
  };
  const update = (id, patch) => store.dispatch({ type: 'updateLayer', id, patch });

  check('sin plantilla', 'paint', 1);
  check('sin plantilla, repetido', 'paint', 1);
  templates.set(patternFile(0), maskCanvas(SIZE));
  check('la plantilla llega tarde');
  check('repetido');
  for (const x of [6, 9, 14]) {
    update('l4', { props: { x } });
    check(`arrastre de la cuarta capa a ${x}`);
  }
  update('l1', { props: { color: '#ffffff' } });
  check('cambia la de abajo');
  update('l5', { opacity: 1 });
  check('cambia la de arriba');
  update('l3', { visible: false });
  check('se oculta una intermedia');
  store.dispatch({ type: 'moveLayer', id: 'l4', to: 0 });
  check('cambia el orden');
  store.dispatch({ type: 'removeLayer', id: 'l5' });
  check('se borra la de arriba');
  templates.set(SPEC_BASE_FILE, solid(SIZE, SIZE, '#405060'));
  check('spec', 'spec');
  check('spec repetido', 'spec');
  templates.set(SPEC_BASE_FILE, solid(SIZE, SIZE, '#000000'));
  check('cambia la base del spec', 'spec');
  check('vuelta a la pintura');
});

// ---------------------------------------------------------------- planificador

test('scheduler: una sola ejecución por fotograma', () => {
  const frames = [];
  let runs = 0;
  const loop = createRenderLoop(() => {
    runs++;
    if (runs === 1) loop.request();
  }, (callback) => frames.push(callback));
  loop.request();
  loop.request();
  assertEqual(frames.length, 1);
  frames.shift()();
  assertEqual(runs, 1);
  assertEqual(frames.length, 1, 'la petición hecha durante el render va al siguiente');
  frames.shift()();
  assertEqual(runs, 2);
  assertEqual(frames.length, 0);
});

test('scheduler: con requestAnimationFrame', async () => {
  let runs = 0;
  await new Promise((resolve) => {
    const loop = createRenderLoop(() => {
      runs++;
      resolve();
    });
    loop.request();
    loop.request();
  });
  assertEqual(runs, 1);
});

// ---------------------------------------------------------------- tiempo a 2048

function loadImage(src) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

test('compositor: 20 capas a 2048x2048 (tiempos en window.__perf)', async () => {
  const size = 2048;
  // Las plantillas no van al repositorio: si no están, se usa una máscara sintética.
  const real = await loadImage('/templates/mx52016/patterns/005.png');
  const mask = real ?? maskCanvas(size);
  const assets = new Map([
    ['a1', asset(solid(512, 512, '#ff8800'))], ['a2', asset(solid(size, size, '#00000010'))],
  ]);
  const layers = [fill('#c00000')];
  for (let i = 0; i < 2; i++) {
    layers.push({ type: 'pattern', opacity: 0.8, props: { index: i, colors: ['#111111', '#eeeeee', '#0055aa'] } });
    layers.push({ type: 'stripes', props: { angle: 30 + i * 60, width: 40, gap: 120, offset: 0, colors: ['#ffffff', '#000000'] } });
    layers.push({ type: 'gradient', blend: 'soft-light', props: { ...VALID_PROPS.gradient, x1: size, y1: size } });
    layers.push({ type: 'image', props: { asset: 'a1', x: 300 * i, y: 400, w: 512, h: 512, rotation: 15 } });
    layers.push({ type: 'raster', props: { asset: 'a2' } });
  }
  for (let i = 0; i < 3; i++) {
    layers.push(rect(100 * i, 200 * i, 600, 300, '#2266cc', { rotation: 10 * i, radius: 40 }));
    layers.push({ type: 'ellipse', blend: 'multiply', props: { cx: 1000, cy: 400 * i + 300, rx: 300, ry: 150, rotation: 20, color: '#ffcc00' } });
    layers.push({ type: 'text', props: { ...VALID_PROPS.text, text: 'RACING 77', size: 180, x: 1024, y: 500 + 300 * i } });
  }
  assertEqual(layers.length, 20);
  const store = storeWith(layers, { assets, size });
  const compositor = createCompositor({ size, getTemplateImage: () => mask });
  const timed = () => {
    const start = performance.now();
    const warnings = compositor.render(store.getState());
    pixel(compositor, 0, 0); // obliga a terminar el dibujo pendiente
    assertEqual(warnings.length, 0);
    return Math.round(performance.now() - start);
  };
  const cold = timed();
  const warm = [timed(), timed(), timed()].sort((a, b) => a - b)[1];
  store.dispatch({ type: 'updateLayer', id: 'l2', patch: { props: { colors: ['#222222', '#dddddd', '#aa5500'] } } });
  const recolor = timed();
  const drag = [1, 2, 3, 4, 5].map((x) => {
    store.dispatch({ type: 'updateLayer', id: 'l20', patch: { props: { x: 1000 + x } } });
    return timed();
  }).sort((a, b) => a - b)[2];
  const fresh = () => {
    const other = createCompositor({ size, getTemplateImage: () => mask });
    const start = performance.now();
    other.render(store.getState());
    pixel(other, 0, 0);
    return Math.round(performance.now() - start);
  };
  const full = [fresh(), fresh(), fresh()].sort((a, b) => a - b)[1];
  window.__perf = {
    coldMs: cold, repeatMs: warm, recolorMs: recolor, dragTopMs: drag, fullMs: full, realTemplate: real !== null,
  };
  console.log('perf', JSON.stringify(window.__perf));
  assert(cold < 15000 && full < 5000, `render demasiado lento: ${JSON.stringify(window.__perf)}`);
});
