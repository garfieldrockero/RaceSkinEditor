// Pruebas de web/js/editor/: store, tipos de capa, compositor y planificador.

import { test, assert, assertEqual, assertDeepEqual, assertThrows } from './runner.js';
import { createStore, createEmptyDoc, nextLayerId, canAddLayer, MAX_HISTORY } from '../editor/store.js';
import {
  validateLayerProps, swatchOf, patternFile, SPEC_BASE_FILE, LAYER_TYPE_NAMES, FLIP_TYPES,
  normalizeMirrorMode, templateFilesForLayers,
} from '../editor/layers.js';
import { createCompositor, recolorPixels } from '../editor/compositor.js';
import { createRenderLoop } from '../editor/scheduler.js';
import { layerBox, containsPoint, hitTest, createTextMeasurer } from '../editor/hittest.js';
import { movePatch, scalePatch, rotatePatch, normalizeAngle } from '../editor/transform.js';
import { boundsOf, snapLines, snapMove } from '../editor/snap.js';
import { validateProject, packProject, unpackProject } from '../io/project.js';
import { createDocCodec, sameLayers, projectFileName } from '../editor/document-io.js';
import { createAutosaver } from '../editor/autosaver.js';
import {
  createStroke, commitStroke, previewState, sampleColor, joinsSamples, mirrorY, canAddBitmap,
} from '../editor/brush.js';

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

test('store: nextLayerId no reutiliza el id de una copia de acabado huérfana', () => {
  const doc = createEmptyDoc('formulavee', 1024);
  doc.layers.push({ ...fill('#000000'), id: 'l1' });
  doc.spec.layers.push({ ...fill('#00c800'), id: 'f-l2' });
  assertEqual(nextLayerId(doc), 'l3');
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

test('simetría: mirrorMode es opcional, legible por defecto y los valores raros caen a legible', () => {
  for (const value of [undefined, 'raro', null, 1, {}]) assertEqual(normalizeMirrorMode(value), 'legible');
  assertEqual(normalizeMirrorMode('espejo'), 'espejo');
  const store = storeWith([fill('#000000')]);
  assertEqual(store.getState().doc.layers[0].mirrorMode, 'legible');
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { mirrorMode: 'espejo' } });
  assertEqual(store.getState().doc.layers[0].mirrorMode, 'espejo');
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { mirrorMode: 'raro' } });
  assertEqual(store.getState().doc.layers[0].mirrorMode, 'legible');
  store.undo();
  assertEqual(store.getState().doc.layers[0].mirrorMode, 'espejo', 'cambiar el modo es un paso de deshacer');
  store.undo();
  assertEqual(store.getState().doc.layers[0].mirrorMode, 'legible');

  const legacy = createEmptyDoc('mx52016', SIZE);
  legacy.layers.push({
    id: 'l1', type: 'fill', name: 'Base', visible: true, locked: false, opacity: 1, blend: 'source-over', mirror: false,
    props: { color: '#000000' },
  });
  assertEqual(createStore(legacy).getState().doc.layers[0].mirrorMode, 'legible', 'documento sin mirrorMode');
});

// ---------------------------------------------------------------- tipos de capa

const VALID_PROPS = {
  fill: { color: '#000000' },
  rect: { x: 0, y: 0, w: 1, h: 1, rotation: 0, color: '#000000', radius: 0 },
  ellipse: { cx: 0, cy: 0, rx: 1, ry: 1, rotation: 0, color: '#000000' },
  stripes: { angle: 45, width: 10, gap: 10, offset: 0, colors: ['#000000'] },
  gradient: { x0: 0, y0: 0, x1: 1, y1: 1, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] },
  text: {
    text: '7', font: 'sans-serif', size: 20, weight: 700, x: 0, y: 0, rotation: 0, color: '#000000', align: 'center',
    plate: null, outline: null, cutBorder: null, shadow: null,
  },
  image: { asset: 'a1', x: 0, y: 0, w: 1, h: 1, rotation: 0, tint: null },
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

test('layers: validateProject quita las claves ajenas al tipo, también en las paradas', () => {
  const layers = Object.entries(VALID_PROPS).map(([type, props], i) => ({
    id: `t${i}`, type, name: type, visible: true, locked: false, opacity: 1, blend: 'source-over',
    props: { ...structuredClone(props), sobra: { toString: 1 } },
  }));
  const gradient = layers.find((layer) => layer.type === 'gradient');
  gradient.props.stops[0].sobra = 'url(/x)';
  const clean = validateProject({
    format: 'skinsiracing-project', version: 1, car: 'mx52016', size: 2048,
    layers, spec: { layers: [] }, assets: { a1: { mime: 'image/png', name: 'x.png' } },
  });
  for (const layer of clean.layers) assertDeepEqual(layer.props, VALID_PROPS[layer.type], layer.type);
});

test('layers: flipX y flipY son opcionales y solo booleanos en los tipos con caja', () => {
  const assets = new Set(['a1']);
  for (const type of FLIP_TYPES) {
    const props = VALID_PROPS[type];
    validateLayerProps(type, { ...props, flipX: true, flipY: false }, assets);
    validateLayerProps(type, props, assets);
    for (const bad of [{ flipX: 1 }, { flipX: 'true' }, { flipY: 0 }, { flipY: null }]) {
      assertThrows(() => validateLayerProps(type, { ...props, ...bad }, assets), 'project_invalid');
    }
  }
  const project = {
    format: 'skinsiracing-project', version: 1, car: 'mx52016', size: 2048,
    layers: [
      { id: 'l1', type: 'fill', name: 'Fondo', visible: true, locked: false, opacity: 1, blend: 'source-over', props: { color: '#000000', flipX: true } },
      { id: 'l2', type: 'rect', name: 'Caja', visible: true, locked: false, opacity: 1, blend: 'source-over', props: { ...VALID_PROPS.rect, flipY: true } },
    ],
    spec: { layers: [] }, assets: {},
  };
  const clean = validateProject(project);
  assertEqual(clean.layers[0].props.flipX, undefined, 'un tipo sin caja no guarda flipX');
  assertEqual(clean.layers[1].props.flipY, true);
  assertEqual(clean.layers[1].props.flipX, undefined);
  project.layers[1].props.flipX = 'no';
  assertThrows(() => validateProject(project), 'project_invalid');
});

test('proyecto: sin flipX ni flipY se abre igual (proyectos antiguos)', () => {
  const project = {
    format: 'skinsiracing-project', version: 1, car: 'mx52016', size: 2048,
    layers: [
      { id: 'l1', type: 'rect', name: 'Caja', visible: true, locked: false, opacity: 1, blend: 'source-over', props: VALID_PROPS.rect },
      { id: 'l2', type: 'gradient', name: 'Degradado', visible: true, locked: false, opacity: 1, blend: 'source-over', props: VALID_PROPS.gradient },
    ],
    spec: { layers: [] }, assets: {},
  };
  const clean = validateProject(project);
  assertDeepEqual(clean.layers.map((layer) => layer.props), [VALID_PROPS.rect, VALID_PROPS.gradient]);
  const { compositor, warnings } = renderLayers(clean.layers);
  assertEqual(warnings.length, 0);
});

test('store: cada pulsación de voltear es un paso de deshacer', () => {
  const store = storeWith([rect(10, 20, 40, 20, '#ff0000')]);
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { flipX: true } } });
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { flipX: false } } });
  assertEqual(store.getState().doc.layers[0].props.flipX, false);
  store.undo();
  assertEqual(store.getState().doc.layers[0].props.flipX, true);
  store.undo();
  assertEqual(store.getState().doc.layers[0].props.flipX, undefined);
});

test('layers: la miniatura solo admite colores hexadecimales', () => {
  assertEqual(swatchOf({ props: { color: '#abcdef' } }), '#abcdef');
  assertEqual(swatchOf({ props: { colors: ['#abcdef80'] } }), '#abcdef80');
  assertEqual(swatchOf({ props: { stops: [{ color: '#000000' }] } }), '#000000');
  for (const color of ['url(/x)', 'red', '#fff', { toString: 1 }, 5]) assertEqual(swatchOf({ props: { color } }), '');
  assertEqual(swatchOf({ props: {} }), '');
});

test('proyecto: un asset sobrante en una capa sin imagen no impide guardar', async () => {
  const doc = createEmptyDoc('mx52016', 2048);
  doc.layers.push({ id: 'l1', type: 'fill', props: { color: '#000000', asset: 'nada' } });
  const { assets } = await createDocCodec().serialize(doc);
  assertEqual(assets.size, 0);
});

test('capas: con el máximo, un trazo nuevo no deja un recurso huérfano', () => {
  const store = storeWith(Array.from({ length: 500 }, () => fill('#000000')));
  assert(!canAddLayer(store.getState().doc));
  assertThrows(() => commitStroke(store, { image: solid(4, 4, '#ff0000'), target: 'paint' }));
  assertEqual(store.getState().doc.assets.size, 0);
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

test('layers: tint de imagen válido, no válido a null y ausente a null', () => {
  const projectOf = (tint) => {
    const props = { ...VALID_PROPS.image };
    if (tint !== undefined) props.tint = tint;
    return {
      format: 'skinsiracing-project', version: 1, car: 'mx52016', size: 2048,
      layers: [{
        id: 'l1', type: 'image', name: 'Logo', visible: true, locked: false, opacity: 1, blend: 'source-over', props,
      }],
      spec: { layers: [] }, assets: { a1: { mime: 'image/png', name: 'logo.png' } },
    };
  };
  assertEqual(validateProject(projectOf('#ff0000')).layers[0].props.tint, '#ff0000');
  assertEqual(validateProject(projectOf('#ff0000aa')).layers[0].props.tint, '#ff0000aa');
  assertEqual(validateProject(projectOf(undefined)).layers[0].props.tint, null);
  for (const bad of ['rojo', '#fff', 7, null, { color: '#ff0000' }, true]) {
    assertEqual(validateProject(projectOf(bad)).layers[0].props.tint, null, String(bad));
  }
});

test('layers: estilo pegatina válido, fuera de rango a null y ausente a null', () => {
  const baseText = { ...VALID_PROPS.text };
  delete baseText.plate;
  delete baseText.outline;
  delete baseText.cutBorder;
  delete baseText.shadow;
  const projectOf = (extra) => ({
    format: 'skinsiracing-project', version: 1, car: 'mx52016', size: 2048,
    layers: [{
      id: 'l1', type: 'text', name: 'Texto', visible: true, locked: false, opacity: 1, blend: 'source-over',
      props: { ...baseText, ...extra },
    }],
    spec: { layers: [] }, assets: {},
  });
  const clean = (extra) => validateProject(projectOf(extra)).layers[0].props;

  const all = {
    plate: { color: '#112233', padding: 0, radius: 400 },
    outline: { color: '#445566', width: 100 },
    cutBorder: { color: '#778899', width: 200 },
    shadow: { color: '#aabbcc', blur: 100, dx: -200, dy: 200, opacity: 1 },
  };
  assertDeepEqual(
    (({ plate, outline, cutBorder, shadow }) => ({ plate, outline, cutBorder, shadow }))(clean(all)),
    all,
  );
  assertEqual(clean({}).plate, null);
  assertEqual(clean({}).outline, null);
  assertEqual(clean({}).cutBorder, null);
  assertEqual(clean({}).shadow, null);
  assertDeepEqual(clean({ cutBorder: { width: 18 } }).cutBorder, { color: '#ffffff', width: 18 });
  assertEqual(clean({ shadow: { color: '#000000', blur: 0, dx: 0, dy: 0, opacity: 0 } }).shadow.opacity, 0);

  const bads = [
    { plate: { color: '#112233', padding: 401, radius: 0 } },
    { plate: { color: '#112233', padding: -1, radius: 0 } },
    { plate: { color: 'rojo', padding: 0, radius: 0 } },
    { plate: { color: '#112233', padding: 0 } },
    { plate: 'si' },
    { outline: { color: '#000000', width: 0 } },
    { outline: { color: '#000000', width: 101 } },
    { outline: { color: '#000000aa', width: 5 } },
    { outline: null },
    { cutBorder: { color: '#000000', width: 201 } },
    { cutBorder: { color: '#000000', width: 0 } },
    { cutBorder: { color: 'blanco', width: 10 } },
    { shadow: { color: '#000000', blur: 101, dx: 0, dy: 0, opacity: 0.5 } },
    { shadow: { color: '#000000', blur: 0, dx: 201, dy: 0, opacity: 0.5 } },
    { shadow: { color: '#000000', blur: 0, dx: 0, dy: -201, opacity: 0.5 } },
    { shadow: { color: '#000000', blur: 0, dx: 0, dy: 0, opacity: 1.1 } },
    { shadow: { color: '#000000', blur: 0, dx: 0, dy: 0 } },
  ];
  for (const bad of bads) {
    const key = Object.keys(bad)[0];
    assertEqual(clean(bad)[key], null, JSON.stringify(bad));
  }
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

/** Caja y número de píxeles que coinciden con un color (con tolerancia). */
function colorBounds(compositor, color, tolerance = 12) {
  const { data } = compositor.canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE);
  const result = { minX: SIZE, maxX: -1, minY: SIZE, maxY: -1, count: 0 };
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    if (Math.abs(data[i] - color[0]) > tolerance
      || Math.abs(data[i + 1] - color[1]) > tolerance
      || Math.abs(data[i + 2] - color[2]) > tolerance) continue;
    const at = i / 4;
    const x = at % SIZE;
    const y = Math.floor(at / SIZE);
    result.minX = Math.min(result.minX, x);
    result.maxX = Math.max(result.maxX, x);
    result.minY = Math.min(result.minY, y);
    result.maxY = Math.max(result.maxY, y);
    result.count++;
  }
  return result;
}

test('compositor: un texto sin estilo pegatina dibuja los mismos píxeles que antes', () => {
  const props = { text: '█', font: 'monospace', size: 48, weight: 400, x: 32, y: 32, rotation: 0, color: '#ff0000', align: 'center' };
  const { compositor, warnings } = renderLayers([{ type: 'text', props }]);
  assertEqual(warnings.length, 0);
  const reference = canvasOf(SIZE, SIZE, (c) => {
    c.translate(32, 32);
    c.rotate(0);
    c.translate(-32, -32);
    c.font = '400 48px monospace';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#ff0000';
    c.fillText('█', 32, 32);
  });
  const dataOf = (canvas) => canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE).data;
  assertDeepEqual(dataOf(compositor.canvas), dataOf(reference));
  const explicitNulls = renderLayers([{
    type: 'text', props: { ...props, plate: null, outline: null, cutBorder: null, shadow: null },
  }]);
  assertDeepEqual(dataOf(explicitNulls.compositor.canvas), dataOf(reference));
});

test('compositor: texto con placa pinta la placa alrededor del texto', () => {
  const props = {
    text: '█', font: 'monospace', size: 32, weight: 400, x: 32, y: 32, rotation: 0, color: '#ff0000', align: 'center',
    plate: { color: '#0000ff', padding: 8, radius: 0 },
  };
  const { compositor, warnings } = renderLayers([{ type: 'text', props }]);
  assertEqual(warnings.length, 0);
  const red = colorBounds(compositor, [255, 0, 0]);
  const blue = colorBounds(compositor, [0, 0, 255]);
  assert(red.count > 0, 'hay relleno del texto');
  assert(blue.count > 0, 'hay placa');
  assert(blue.minX < red.minX - 2 && blue.maxX > red.maxX + 2
    && blue.minY < red.minY - 2 && blue.maxY > red.maxY + 2, 'la placa rodea al texto');
});

test('compositor: texto con contorno pinta el contorno en el borde de las letras', () => {
  const props = {
    text: '█', font: 'monospace', size: 32, weight: 400, x: 32, y: 32, rotation: 0, color: '#ff0000', align: 'center',
    outline: { color: '#0000ff', width: 12 },
  };
  const { compositor, warnings } = renderLayers([{ type: 'text', props }]);
  assertEqual(warnings.length, 0);
  const ink = createTextMeasurer()(props);
  const red = colorBounds(compositor, [255, 0, 0]);
  const blue = colorBounds(compositor, [0, 0, 255]);
  assert(red.count > 0 && blue.count > 0, 'hay relleno y contorno');
  assert(blue.minX < red.minX - 1 && blue.maxX > red.maxX + 1, 'el contorno sobresale del relleno');
  const x = Math.min(SIZE - 1, Math.floor(props.x + ink.right + 3));
  const y = Math.round(props.y);
  const px = pixel(compositor, x, y);
  assert(px[2] > 200 && px[0] < 60, `píxel de contorno (${x},${y}): [${px}]`);
});

test('compositor: borde recortado y sombra del conjunto', () => {
  const props = {
    text: '█', font: 'monospace', size: 32, weight: 400, x: 32, y: 32, rotation: 0, color: '#ffffff', align: 'center',
    plate: { color: '#00ff00', padding: 6, radius: 4 },
    cutBorder: { color: '#ff00ff', width: 16 },
    shadow: { color: '#000000', blur: 0, dx: 10, dy: 10, opacity: 1 },
  };
  const { compositor, warnings } = renderLayers([{ type: 'text', props }]);
  assertEqual(warnings.length, 0);
  const magenta = colorBounds(compositor, [255, 0, 255], 30);
  const black = colorBounds(compositor, [0, 0, 0], 12);
  assert(magenta.count > 0, 'hay borde recortado');
  assert(black.count > 0, 'hay sombra');
  assert(black.maxX > magenta.maxX || black.maxY > magenta.maxY, 'la sombra se desplaza con el conjunto');
});

test('compositor: flipX y flipY voltean sobre el centro de la caja', () => {
  const asymmetric = canvasOf(8, 8, (c) => {
    c.fillStyle = '#ff0000';
    c.fillRect(0, 0, 4, 4);
    c.fillStyle = '#00ff00';
    c.fillRect(4, 0, 4, 4);
    c.fillStyle = '#0000ff';
    c.fillRect(0, 4, 4, 4);
    c.fillStyle = '#ffff00';
    c.fillRect(4, 4, 4, 4);
  });
  const assets = new Map([['a1', asset(asymmetric)]]);
  const base = { asset: 'a1', x: 16, y: 16, w: 32, h: 32, rotation: 0 };
  const draw = (props) => {
    const { compositor, warnings } = renderLayers([{ type: 'image', props }], { assets });
    assertEqual(warnings.length, 0);
    return compositor;
  };
  const red = [255, 0, 0, 255];
  const green = [0, 255, 0, 255];
  const blue = [0, 0, 255, 255];
  const yellow = [255, 255, 0, 255];

  let c = draw(base);
  assertPixel(c, 24, 24, red);
  assertPixel(c, 40, 24, green);
  assertPixel(c, 24, 40, blue);
  assertPixel(c, 40, 40, yellow);

  c = draw({ ...base, flipX: true });
  assertPixel(c, 24, 24, green);
  assertPixel(c, 40, 24, red);
  assertPixel(c, 24, 40, yellow);
  assertPixel(c, 40, 40, blue);

  c = draw({ ...base, flipY: true });
  assertPixel(c, 24, 24, blue);
  assertPixel(c, 40, 24, yellow);
  assertPixel(c, 24, 40, red);
  assertPixel(c, 40, 40, green);

  c = draw({ ...base, flipX: true, flipY: true });
  assertPixel(c, 24, 24, yellow);
  assertPixel(c, 40, 24, blue);
  assertPixel(c, 24, 40, green);
  assertPixel(c, 40, 40, red);
});

test('compositor: primero gira y después voltea en los ejes locales de la capa', () => {
  const halves = canvasOf(8, 8, (c) => {
    c.fillStyle = '#ff0000';
    c.fillRect(0, 0, 4, 8);
    c.fillStyle = '#00ff00';
    c.fillRect(4, 0, 4, 8);
  });
  const assets = new Map([['a1', asset(halves)]]);
  const base = { asset: 'a1', x: 16, y: 16, w: 32, h: 32, rotation: 90 };
  let { compositor, warnings } = renderLayers([{ type: 'image', props: base }], { assets });
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 32, 24, [255, 0, 0, 255]);
  assertPixel(compositor, 32, 40, [0, 255, 0, 255]);
  ({ compositor, warnings } = renderLayers([{ type: 'image', props: { ...base, flipX: true } }], { assets }));
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 32, 24, [0, 255, 0, 255]);
  assertPixel(compositor, 32, 40, [255, 0, 0, 255]);
});

test('compositor: flipX en un degradado lo refleja de izquierda a derecha', () => {
  const props = {
    x0: 0, y0: 0, x1: SIZE, y1: 0,
    stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }],
  };
  const plain = renderLayers([{ type: 'gradient', props }]).compositor;
  assertPixel(plain, 0, 32, [2, 2, 2, 255], 4);
  assertPixel(plain, 63, 32, [253, 253, 253, 255], 4);
  const flipped = renderLayers([{ type: 'gradient', props: { ...props, flipX: true } }]).compositor;
  assertPixel(flipped, 0, 32, [253, 253, 253, 255], 4);
  assertPixel(flipped, 63, 32, [2, 2, 2, 255], 4);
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

test('compositor: tint pinta la silueta y conserva la transparencia', () => {
  const logo = canvasOf(4, 4, (c) => {
    c.fillStyle = '#000000';
    c.fillRect(0, 0, 4, 4);
    c.clearRect(0, 0, 1, 1);
  });
  const assets = new Map([['a1', asset(logo)]]);
  const base = { asset: 'a1', x: 0, y: 0, w: 4, h: 4, rotation: 0 };
  const { compositor, warnings } = renderLayers([{ type: 'image', props: { ...base, tint: '#ff0000' } }], { assets });
  assertEqual(warnings.length, 0);
  assertPixel(compositor, 0, 0, [0, 0, 0, 0]);
  assertPixel(compositor, 1, 1, [255, 0, 0, 255]);
  assertPixel(compositor, 3, 3, [255, 0, 0, 255]);
  assertPixel(renderLayers([{ type: 'image', props: base }], { assets }).compositor, 1, 1, [0, 0, 0, 255]);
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

test('capas: los ficheros de plantilla solo incluyen patrones oficiales visibles', () => {
  assertDeepEqual(templateFilesForLayers([
    { visible: true, type: 'pattern', props: { index: 5, colors: RGB } },
    { visible: false, type: 'pattern', props: { index: 6, colors: RGB } },
    { visible: true, type: 'pattern', props: { asset: 'a1', colors: RGB } },
    { visible: true, type: 'pattern', props: { asset: 'a2', index: 7, colors: RGB } },
    { visible: true, type: 'image', props: { asset: 'a1' } },
    { visible: true, type: 'fill', props: { color: '#000000' } },
  ]), [patternFile(5)]);
  assertDeepEqual(templateFilesForLayers([]), []);
  assertDeepEqual(templateFilesForLayers(null), []);
});

test('compositor: un patrón con recurso al fondo queda tapado por una imagen encima', () => {
  const mask = canvasOf(SIZE, SIZE, (c) => {
    c.fillStyle = '#ff0000';
    c.fillRect(0, 0, SIZE / 2, SIZE);
    c.fillStyle = '#00ff00';
    c.fillRect(SIZE / 2, 0, SIZE / 2, SIZE);
  });
  const cover = solid(SIZE, SIZE, '#000000');
  const assets = new Map([['a1', asset(mask, 'cosa.png')], ['a2', asset(cover, 'tapa.png')]]);
  const pattern = { type: 'pattern', props: { asset: 'a1', colors: RGB } };
  const image = (opacity = 1) => ({
    type: 'image', opacity, props: { asset: 'a2', x: 0, y: 0, w: SIZE, h: SIZE, rotation: 0 },
  });
  let rendered = renderLayers([pattern, image()], { assets });
  assertEqual(rendered.warnings.length, 0);
  assertPixel(rendered.compositor, 10, 10, [0, 0, 0, 255]);
  assertPixel(rendered.compositor, 50, 10, [0, 0, 0, 255]);

  rendered = renderLayers([pattern, image(0.66)], { assets });
  assertEqual(rendered.warnings.length, 0);
  assertPixel(rendered.compositor, 10, 10, [87, 0, 0, 255], 3);
  assertPixel(rendered.compositor, 50, 10, [0, 87, 0, 255], 3);

  const templates = new Map([[patternFile(5), mask]]);
  const official = { type: 'pattern', props: { index: 5, colors: RGB } };
  rendered = renderLayers([official, image()], { templates, assets });
  assertEqual(rendered.warnings.length, 0);
  assertPixel(rendered.compositor, 10, 10, [0, 0, 0, 255]);
  assertPixel(rendered.compositor, 50, 10, [0, 0, 0, 255]);
});

test('compositor: recomponer con caché respeta el patrón con recurso bajo las imágenes', () => {
  const mask = canvasOf(SIZE, SIZE, (c) => {
    c.fillStyle = '#ff0000';
    c.fillRect(0, 0, SIZE / 2, SIZE);
    c.fillStyle = '#00ff00';
    c.fillRect(SIZE / 2, 0, SIZE / 2, SIZE);
  });
  const cover = solid(SIZE, SIZE, '#000000');
  const assets = new Map([['a1', asset(mask, 'cosa.png')], ['a2', asset(cover, 'tapa.png')]]);
  const store = createStore({ ...createEmptyDoc('mx52016', SIZE), assets });
  store.dispatch({
    type: 'addLayer', layer: { type: 'pattern', props: { asset: 'a1', colors: RGB } },
  });
  const compositor = createCompositor({ size: SIZE, getTemplateImage: () => null });
  const render = () => {
    const warnings = compositor.render(store.getState());
    assertEqual(warnings.length, 0);
  };
  render();
  assertPixel(compositor, 10, 10, [255, 0, 0, 255]);
  assertPixel(compositor, 50, 10, [0, 255, 0, 255]);

  store.dispatch({
    type: 'addLayer',
    layer: {
      type: 'image', opacity: 0.66,
      props: { asset: 'a2', x: 0, y: 0, w: SIZE, h: SIZE, rotation: 0 },
    },
  });
  render();
  assertPixel(compositor, 10, 10, [87, 0, 0, 255], 3);
  assertPixel(compositor, 50, 10, [0, 87, 0, 255], 3);

  // Cambiar los colores del patrón no debe hacerle saltar por encima de la imagen.
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { props: { colors: ['#ffff00', '#00ffff', '#ff00ff'] } } });
  render();
  assertPixel(compositor, 10, 10, [87, 87, 0, 255], 3);
  assertPixel(compositor, 50, 10, [0, 87, 87, 255], 3);

  store.dispatch({ type: 'updateLayer', id: 'l2', patch: { opacity: 1 } });
  render();
  assertPixel(compositor, 10, 10, [0, 0, 0, 255]);
  assertPixel(compositor, 50, 10, [0, 0, 0, 255]);

  store.dispatch({ type: 'updateLayer', id: 'l2', patch: { visible: false } });
  render();
  assertPixel(compositor, 10, 10, [255, 255, 0, 255]);
  assertPixel(compositor, 50, 10, [0, 255, 255, 255]);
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
  const real = await loadImage('templates/mx52016/patterns/005.png');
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

// ---------------------------------------------------------------- selección y transformación

// Medidor falso: texto de 100 x 40 a tamaño 40.
function fakeMeasure(p) {
  const width = (100 * p.size) / 40;
  const half = p.size / 2;
  const left = { left: 0, center: width / 2, right: width }[p.align];
  return { left, right: width - left, ascent: half, descent: half };
}
const GEO = { measureText: fakeMeasure, assets: new Map([['a1', { image: { width: 30, height: 10 } }]]) };
const layerOf = (type, props, extra = {}) => ({ id: type, type, visible: true, locked: false, opacity: 1, props, ...extra });
const boxed = (layer) => layerBox(layer, GEO);
const inside = (layer, x, y) => containsPoint(layer, boxed(layer), x, y);
const RECT = { x: 10, y: 20, w: 40, h: 20, rotation: 0, color: '#ff0000', radius: 0 };
const TEXT = { text: '27', font: 'Arial', size: 40, weight: 900, x: 100, y: 100, rotation: 0, color: '#ffffff', align: 'center' };

test('selección: contención de rectángulo, girado y con esquinas redondeadas', () => {
  const rectLayer = layerOf('rect', RECT);
  assert(inside(rectLayer, 30, 30) && inside(rectLayer, 11, 21));
  assert(!inside(rectLayer, 9, 30) && !inside(rectLayer, 30, 41));
  const turned = layerOf('rect', { ...RECT, rotation: 90 });
  assert(inside(turned, 30, 48) && !inside(turned, 48, 30));
  const round = layerOf('rect', { ...RECT, radius: 10 });
  assert(!inside(round, 11, 21) && inside(round, 14, 24));
});

test('selección: contención de elipse, texto e imagen', () => {
  const oval = layerOf('ellipse', { cx: 50, cy: 50, rx: 20, ry: 10, rotation: 0, color: '#ff0000' });
  assert(inside(oval, 68, 50) && !inside(oval, 68, 58));
  const text = layerOf('text', TEXT);
  assert(inside(text, 149, 119) && !inside(text, 151, 100));
  const left = layerOf('text', { ...TEXT, align: 'left' });
  assertEqual(boxed(left).cx, 150);
  const turned = boxed(layerOf('text', { ...TEXT, align: 'left', rotation: 90 }));
  assert(Math.abs(turned.cx - 100) < 1e-9 && Math.abs(turned.cy - 150) < 1e-9, 'gira sobre el anclaje');
  const image = layerOf('image', { asset: 'a1', x: 5, y: 5 });
  assert(inside(image, 34, 14) && !inside(image, 36, 14));
});

test('selección: la capa de más arriba, sin relleno, patrón, franjas ni ocultas', () => {
  const layers = [
    layerOf('fill', { color: '#000000' }),
    layerOf('rect', RECT, { id: 'below' }),
    layerOf('rect', { ...RECT, x: 20 }, { id: 'above' }),
    layerOf('rect', RECT, { id: 'hidden', visible: false }),
    layerOf('stripes', { angle: 0, width: 8, gap: 8, offset: 0, colors: ['#ffffff'] }),
    layerOf('pattern', { index: 0, colors: RGB }),
  ];
  assertEqual(hitTest(layers, 30, 30, GEO).id, 'above');
  assertEqual(hitTest(layers, 15, 30, GEO).id, 'below');
  assertEqual(hitTest(layers, 200, 200, GEO), null);
});

test('selección: el medidor de texto coincide con la tinta del compositor', () => {
  const measureText = createTextMeasurer();
  const props = { ...TEXT, size: 24, x: 32, y: 32, color: '#ff0000' };
  const box = layerBox(layerOf('text', props), { measureText });
  const { compositor } = renderLayers([{ type: 'text', props }]);
  const data = compositor.canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 128) continue;
    const x = ((i - 3) / 4) % SIZE;
    const y = Math.floor((i - 3) / 4 / SIZE);
    assert(Math.abs(x + 0.5 - box.cx) <= box.w / 2 + 1 && Math.abs(y + 0.5 - box.cy) <= box.h / 2 + 1,
      `píxel (${x},${y}) fuera de la caja ${JSON.stringify(box)}`);
  }
});

test('selección: la caja del texto incluye placa, bordes y sombra', () => {
  const plain = boxed(layerOf('text', TEXT));
  const withSticker = boxed(layerOf('text', {
    ...TEXT,
    plate: { color: '#ffffff', padding: 20, radius: 0 },
    outline: { color: '#000000', width: 10 },
    cutBorder: { color: '#ffffff', width: 20 },
    shadow: { color: '#000000', blur: 6, dx: 12, dy: -8, opacity: 1 },
  }));
  assert(withSticker.w > plain.w + 30, `ancho ${withSticker.w} frente a ${plain.w}`);
  assert(withSticker.h > plain.h + 30, `alto ${withSticker.h} frente a ${plain.h}`);
});

test('transformar: mover', () => {
  assertDeepEqual(movePatch(layerOf('rect', RECT), 5, -3), { x: 15, y: 17 });
  assertDeepEqual(movePatch(layerOf('text', TEXT), -10, 2), { x: 90, y: 102 });
  assertDeepEqual(movePatch(layerOf('ellipse', { cx: 50, cy: 50 }), 1, 10), { cx: 51, cy: 60 });
  assertEqual(movePatch(layerOf('fill', { color: '#000000' }), 1, 1), null);
});

test('transformar: escalar desde cada esquina, proporcional y girado', () => {
  const layer = layerOf('rect', RECT);
  const box = boxed(layer);
  assertDeepEqual(scalePatch(layer, box, 1, 1, { x: 90, y: 60 }), { x: 10, y: 20, w: 80, h: 40 });
  assertDeepEqual(scalePatch(layer, box, -1, -1, { x: 0, y: 0 }), { x: 0, y: 0, w: 50, h: 40 });
  assertDeepEqual(scalePatch(layer, box, 1, 1, { x: 90, y: 40 }, true), { x: 10, y: 20, w: 72, h: 36 });
  assertDeepEqual(scalePatch(layer, box, 1, 1, { x: -100, y: -100 }), { x: 10, y: 20, w: 1, h: 1 });
  const turned = layerOf('rect', { ...RECT, rotation: 90 });
  assertDeepEqual(scalePatch(turned, boxed(turned), 1, 1, { x: 0, y: 90 }), { x: -20, y: 30, w: 80, h: 40 });
});

test('transformar: escalar un texto cambia el tamaño y deja fija la esquina opuesta', () => {
  const layer = layerOf('text', TEXT);
  const patch = scalePatch(layer, boxed(layer), 1, 1, { x: 250, y: 160 });
  assertDeepEqual(patch, { size: 80, x: 150, y: 120 });
  const after = boxed(layerOf('text', { ...TEXT, ...patch }));
  assertEqual(after.cx - after.w / 2, 50);
  assertEqual(after.cy - after.h / 2, 80);
});

test('transformar: girar, con y sin pasos de 15°', () => {
  const layer = layerOf('rect', RECT);
  const box = boxed(layer); // centro (30, 30)
  assertDeepEqual(rotatePatch(layer, box, { x: 30, y: 0 }, { x: 60, y: 30 }), { rotation: 90 });
  const angle = ((37 - 90) * Math.PI) / 180;
  const to = { x: 30 + 30 * Math.cos(angle), y: 30 + 30 * Math.sin(angle) };
  assertDeepEqual(rotatePatch(layer, box, { x: 30, y: 0 }, to), { rotation: 37 });
  assertDeepEqual(rotatePatch(layer, box, { x: 30, y: 0 }, to, true), { rotation: 30 });
  assertEqual(normalizeAngle(190), -170);
  const left = layerOf('text', { ...TEXT, align: 'left' }); // centro (150, 100)
  assertDeepEqual(rotatePatch(left, boxed(left), { x: 150, y: 0 }, { x: 250, y: 100 }), { rotation: 90, x: 150, y: 50 });
});

test('transformar: un arrastre entero es un solo paso de deshacer', () => {
  const store = storeWith([rect(10, 20, 40, 20, '#ff0000')]);
  const start = store.getState().doc.layers[0];
  for (const dx of [3, 9, 14]) {
    store.dispatch({ type: 'updateLayer', id: start.id, patch: { props: movePatch(start, dx, dx) }, coalesce: 'canvas-1' });
  }
  assertEqual(store.getState().doc.layers[0].props.x, 24);
  store.undo();
  assertEqual(store.getState().doc.layers[0].props.x, 10);
  assertEqual(store.getState().doc.layers[0].props.y, 20);
  store.undo(); // el único paso que queda es el de añadir la capa
  assertEqual(store.getState().doc.layers.length, 0);
  assert(!store.canUndo());
});

// ---------------------------------------------------------------- pincel, borrador y cuentagotas

const rgba = (canvas, x, y) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data);
const alphaAt = (canvas, x, y) => rgba(canvas, x, y)[3];

function brushStroke(options = {}) {
  return createStroke({ size: SIZE, color: '#ff0000', diameter: 8, ...options });
}

// Traza una línea horizontal y la guarda en el documento.
function paintLine(store, y, options = {}, layerId = null) {
  const layer = store.getState().doc.layers.find((item) => item.id === layerId);
  const base = layer ? store.getState().doc.assets.get(layer.props.asset).image : null;
  const stroke = brushStroke({ base, ...options });
  stroke.to(8, y, false);
  stroke.to(56, y);
  return commitStroke(store, { layerId, image: stroke.flush(), target: 'paint' });
}

const bitmapOf = (store, id) => {
  const { doc } = store.getState();
  return doc.assets.get(doc.layers.find((layer) => layer.id === id).props.asset).image;
};

test('pincel: la línea es continua, respeta el grosor y la opacidad se aplica una sola vez', () => {
  const stroke = brushStroke({ opacity: 0.5 });
  stroke.to(8, 32, false);
  stroke.to(56, 32);
  stroke.to(8, 32); // de vuelta por el mismo sitio
  const canvas = stroke.flush();
  for (let x = 8; x <= 56; x++) assert(Math.abs(alphaAt(canvas, x, 32) - 128) <= 3, `hueco o doble opacidad en x=${x}`);
  assertEqual(alphaAt(canvas, 32, 40), 0);
  assert(stroke.painted);
});

test('pincel: sin unir no dibuja línea, la dureza suaviza el borde y fuera del lienzo no pinta', () => {
  const stroke = brushStroke();
  stroke.to(8, 8, false);
  stroke.to(56, 8, false);
  stroke.lift();
  stroke.to(8, 56);
  const canvas = stroke.flush();
  assertEqual(alphaAt(canvas, 32, 8), 0);
  assertEqual(alphaAt(canvas, 8, 32), 0);
  assertEqual(alphaAt(canvas, 8, 56), 255);
  const soft = brushStroke({ diameter: 32, hardness: 0 });
  soft.to(32, 32, false);
  const edge = alphaAt(soft.flush(), 44, 32);
  assert(edge > 0 && edge < 128, `borde suave: ${edge}`);
  const outside = brushStroke();
  outside.to(-50, -50, false);
  assert(!outside.painted);
});

test('pincel: la simetría pinta en los dos sitios', () => {
  assertEqual(mirrorY(10, 32), 54);
  const stroke = brushStroke({ mirrorC: 32 });
  stroke.to(20, 10, false);
  const canvas = stroke.flush();
  assertEqual(alphaAt(canvas, 20, 10), 255);
  assertEqual(alphaAt(canvas, 20, 53), 255);
  assertEqual(alphaAt(canvas, 20, 32), 0);
});

test('pincel: line traza una recta con sus dos extremos, reflejada, y recuerda el final', () => {
  const stroke = brushStroke({ diameter: 6, mirrorC: 32 });
  assertEqual(stroke.end, null);
  stroke.line({ x: 8, y: 8 }, { x: 40, y: 24 });
  const canvas = stroke.flush();
  for (const [x, y] of [[8, 8], [24, 16], [40, 24]]) {
    assertEqual(alphaAt(canvas, x, y), 255, `línea en ${x},${y}`);
    assertEqual(alphaAt(canvas, x, mirrorY(y, 32) - 1), 255, `reflejo en ${x},${y}`);
  }
  assertEqual(alphaAt(canvas, 40, 8), 0);
  stroke.lift();
  assertDeepEqual(stroke.end, { x: 40, y: 24 });
  stroke.to(-20, -20);
  assertDeepEqual(stroke.end, { x: 40, y: 24 }, 'fuera de la plantilla no cuenta');
});

test('pincel: cada trazo es un solo paso de deshacer, también el que crea la capa', () => {
  const store = storeWith([fill('#000000')]);
  const id = paintLine(store, 16);
  assertEqual(store.getState().doc.layers.length, 2);
  assertEqual(store.getState().doc.layers[1].type, 'raster');
  assertEqual(store.getState().selectedId, id);
  const first = bitmapOf(store, id);
  assertEqual(paintLine(store, 48, {}, id), id);
  assertEqual(alphaAt(bitmapOf(store, id), 32, 16), 255, 'conserva lo anterior');
  assertEqual(alphaAt(bitmapOf(store, id), 32, 48), 255);
  assertEqual(alphaAt(first, 32, 48), 0, 'el mapa de bits anterior no se toca');
  assertEqual(store.getState().doc.assets.size, 1, 'el recurso sustituido sale del documento');
  store.undo();
  assert(bitmapOf(store, id) === first);
  assertEqual(store.getState().doc.assets.size, 1, 'deshacer no deja recursos huérfanos');
  store.undo();
  assertEqual(store.getState().doc.layers.length, 1);
  assertEqual(store.getState().doc.assets.size, 0);
  store.redo();
  store.redo();
  assertEqual(alphaAt(bitmapOf(store, id), 32, 48), 255);
});

test('pincel: un trazo sobre una capa que ya no existe no se guarda', () => {
  const store = storeWith([]);
  const stroke = brushStroke();
  stroke.to(8, 8, false);
  assertEqual(commitStroke(store, { layerId: 'l9', image: stroke.flush(), target: 'paint' }), null);
  assertEqual(store.getState().doc.assets.size, 0);
});

test('borrador: borra de la capa de pintura y se deshace en un paso', () => {
  const store = storeWith([]);
  const id = paintLine(store, 32, { diameter: 16 });
  paintLine(store, 32, { erase: true, diameter: 6 }, id);
  assertEqual(alphaAt(bitmapOf(store, id), 32, 32), 0);
  assertEqual(alphaAt(bitmapOf(store, id), 32, 26), 255);
  store.undo();
  assertEqual(alphaAt(bitmapOf(store, id), 32, 32), 255);
});

test('trazo en curso: el compositor lo muestra sin tocar el documento', () => {
  const store = storeWith([fill('#000000')]);
  const compositor = createCompositor({ size: SIZE });
  compositor.render(store.getState(), 'paint');
  const stroke = brushStroke();
  stroke.to(32, 32, false);
  const draw = () => compositor.render(previewState(store.getState(), { image: stroke.flush(), target: 'paint' }), 'paint');
  assertEqual(draw().length, 0);
  assertPixel(compositor, 32, 32, [255, 0, 0, 255]);
  stroke.to(48, 32);
  draw(); // mismo canvas, contenido nuevo
  assertPixel(compositor, 48, 32, [255, 0, 0, 255]);
  assertEqual(store.getState().doc.layers.length, 1);
  compositor.render(store.getState(), 'paint');
  assertPixel(compositor, 32, 32, [0, 0, 0, 255]);
});

test('pincel: el borde no desvía el color', () => {
  for (const color of ['#c8102e', '#10c82e']) {
    const stroke = createStroke({ size: SIZE, color, diameter: 11.3 });
    stroke.to(6.3, 9.7, false);
    stroke.to(57.1, 40.2);
    stroke.to(12.6, 55.4);
    const canvas = stroke.flush();
    stroke.to(50.5, 12.5); // sobre lo ya recoloreado
    stroke.flush();
    const want = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
    const { data } = canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE);
    let solid = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 255) continue;
      solid++;
      assertDeepEqual([data[i], data[i + 1], data[i + 2]], want, `píxel ${i / 4}`);
    }
    assert(solid > 500, `píxeles opacos: ${solid}`);
  }
});

test('el tipo pattern se llama Diseño oficial', () => {
  assertEqual(LAYER_TYPE_NAMES.get('pattern'), 'Diseño oficial');
});

test('cuentagotas: toma el color del compositor', () => {
  const { compositor } = renderLayers([rect(0, 0, 32, 32, '#12a4f0')]);
  assertEqual(sampleColor(compositor.canvas, 5.7, 5.2), '#12a4f0');
  assertEqual(sampleColor(compositor.canvas, 50, 50), null, 'transparente');
  assertEqual(sampleColor(compositor.canvas, -1, 5), null);
  assertEqual(sampleColor(compositor.canvas, SIZE, 5), null);
});

test('saltos de UV y máximo de imágenes', () => {
  assert(joinsSamples({ x: 0, y: 0 }, { x: 40, y: 0 }, 2));
  assert(!joinsSamples({ x: 0, y: 0 }, { x: 300, y: 0 }, 8));
  assert(!joinsSamples({ x: 0, y: 0 }, { x: 0, y: 900 }, 500), 'con tope aunque el puntero vaya rápido');
  const big = { width: 4096, height: 4096 };
  const doc = {
    layers: [{ id: 'l1', props: { asset: 'a1' } }], spec: { layers: [] },
    assets: new Map([['a1', { image: big }], ['a2', { image: big }], ['a3', { image: big }], ['a4', { image: big }]]),
  };
  assert(!canAddBitmap(doc, 2048));
  assert(canAddBitmap(doc, 2048, 'l1'), 'sustituir el mapa de una capa libera el antiguo');
});

test('store: el historial olvida los mapas de bits más antiguos al pasar el tope', () => {
  const store = createStore(createEmptyDoc('mx52016', SIZE), { maxHistoryPixels: SIZE * SIZE * 2 });
  const id = paintLine(store, 8);
  for (let y = 16; y <= 56; y += 8) paintLine(store, y, {}, id);
  let steps = 0;
  while (store.canUndo()) {
    store.undo();
    steps++;
  }
  assert(steps >= 1 && steps <= 3, `pasos conservados: ${steps}`);
});

test('compositor: mirror dibuja la capa y su reflejo, sin doblar la opacidad', () => {
  const store = storeWith([rect(4, 4, 8, 8, '#ff0000', {})]);
  const compositor = createCompositor({ size: SIZE, mirrorAxis: 32 });
  compositor.render(store.getState());
  assertPixel(compositor, 8, 56, [0, 0, 0, 0]);
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { mirror: true } });
  compositor.render(store.getState());
  assertPixel(compositor, 8, 8, [255, 0, 0, 255]);
  assertPixel(compositor, 8, 56, [255, 0, 0, 255]);
  assertPixel(compositor, 8, 32, [0, 0, 0, 0]);
  store.dispatch({ type: 'updateLayer', id: 'l1', patch: { opacity: 0.5, props: { y: 28 } } }); // cruza el eje
  compositor.render(store.getState());
  assertPixel(compositor, 8, 32, [255, 0, 0, 128]);
  const plain = createCompositor({ size: SIZE });
  plain.render(store.getState());
  assertPixel(plain, 8, 24, [0, 0, 0, 0]); // sin eje, mirror se ignora
});

// ---------------------------------------------------------------- simetría legible

/** Cuatro cuadrantes distintos: un espejo y un giro de 180° dan resultados distintos. */
function quadrants(width, height) {
  return canvasOf(width, height, (c) => {
    ['#ff0000', '#00ff00', '#0000ff', '#ffff00'].forEach((color, i) => {
      c.fillStyle = color;
      c.fillRect((i % 2) * (width / 2), Math.floor(i / 2) * (height / 2), width / 2, height / 2);
    });
  });
}

function mirrored(layers, options = {}) {
  const { mirrorMode, ...storeOptions } = options;
  const store = storeWith(layers.map((layer) => ({
    ...layer, mirror: true, ...(mirrorMode === undefined ? {} : { mirrorMode }),
  })), storeOptions);
  const compositor = createCompositor({ size: SIZE, mirrorAxis: 32 });
  assertEqual(compositor.render(store.getState(), 'paint').length, 0);
  return compositor;
}

test('simetría: la copia de una imagen va en el sitio reflejado y girada 180°, no en espejo', () => {
  const assets = new Map([['a1', asset(quadrants(16, 8))]]);
  const compositor = mirrored([{ type: 'image', props: { asset: 'a1', x: 4, y: 4, w: 16, h: 8, rotation: 0 } }], { assets });
  assertPixel(compositor, 7, 5, [255, 0, 0, 255]);
  assertPixel(compositor, 16, 10, [255, 255, 0, 255]);
  // Copia: filas 52..60, con los cuadrantes girados.
  assertPixel(compositor, 7, 53, [255, 255, 0, 255]);
  assertPixel(compositor, 16, 53, [0, 0, 255, 255]);
  assertPixel(compositor, 7, 58, [0, 255, 0, 255]);
  assertPixel(compositor, 16, 58, [255, 0, 0, 255]);
});

test('simetría: una imagen con flipX conserva su volteo en la copia reflejada', () => {
  const halves = canvasOf(8, 8, (c) => {
    c.fillStyle = '#ff0000';
    c.fillRect(0, 0, 4, 8);
    c.fillStyle = '#00ff00';
    c.fillRect(4, 0, 4, 8);
  });
  const assets = new Map([['a1', asset(halves)]]);
  const compositor = mirrored([
    { type: 'image', props: { asset: 'a1', x: 4, y: 4, w: 16, h: 8, rotation: 0, flipX: true } },
  ], { assets });
  // Original en la caja de arriba: el rojo pasa a la derecha y el verde a la izquierda.
  assertPixel(compositor, 7, 6, [0, 255, 0, 255]);
  assertPixel(compositor, 16, 6, [255, 0, 0, 255]);
  // Copia abajo, girada 180° respecto del original volteado: vuelve a quedar rojo a la izquierda.
  assertPixel(compositor, 7, 56, [255, 0, 0, 255]);
  assertPixel(compositor, 16, 56, [0, 255, 0, 255]);
});

test('simetría: una imagen girada ocupa la caja reflejada', () => {
  const assets = new Map([['a1', asset(quadrants(16, 8))]]);
  const compositor = mirrored([{ type: 'image', props: { asset: 'a1', x: 12, y: 8, w: 16, h: 8, rotation: 90 } }], { assets });
  // Girada 90° alrededor de (20, 12): x 16..24, y 4..20; arriba a la derecha queda el cuadrante rojo.
  assertPixel(compositor, 22, 6, [255, 0, 0, 255]);
  // Copia: x 16..24, y 44..60; contenido a 90° (180 - 90): la misma orientación que el original.
  assertPixel(compositor, 22, 46, [255, 0, 0, 255]);
  assertPixel(compositor, 17, 57, [255, 255, 0, 255]);
  assertPixel(compositor, 22, 40, [0, 0, 0, 0]);
});

/** Caja y centro de gravedad de la tinta entre las filas y0 e y1. */
function inkOf(compositor, y0, y1) {
  const { data } = compositor.canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE);
  const ink = { left: SIZE, right: -1, top: SIZE, bottom: -1, x: 0, y: 0 };
  let total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < SIZE; x++) {
      const a = data[(y * SIZE + x) * 4 + 3];
      if (a < 128) continue;
      ink.left = Math.min(ink.left, x);
      ink.right = Math.max(ink.right, x);
      ink.top = Math.min(ink.top, y);
      ink.bottom = Math.max(ink.bottom, y);
      ink.x += x * a;
      ink.y += y * a;
      total += a;
    }
  }
  assert(total > 0, 'no hay tinta');
  ink.x = ink.x / total - (ink.left + ink.right) / 2;
  ink.y = ink.y / total - (ink.top + ink.bottom) / 2;
  return ink;
}

test('simetría: el texto se refleja de sitio pero gira 180°, también alineado a la izquierda', () => {
  const props = { text: 'L', font: 'sans-serif', size: 24, weight: 700, x: 10, y: 14, rotation: 0, color: '#ffffff', align: 'left' };
  const compositor = mirrored([{ type: 'text', props }]);
  const original = inkOf(compositor, 0, 32);
  const copy = inkOf(compositor, 32, SIZE);
  const near = (a, b, what) => assert(Math.abs(a - b) <= 1.5, `${what}: ${a} frente a ${b}`);
  near(copy.left, original.left, 'borde izquierdo');
  near(copy.right, original.right, 'borde derecho');
  near(copy.top, SIZE - 1 - original.bottom, 'borde superior');
  near(copy.bottom, SIZE - 1 - original.top, 'borde inferior');
  // La L pesa abajo a la izquierda; girada 180°, arriba a la derecha (en espejo seguiría a la izquierda).
  assert(original.x < -0.5 && original.y > 0.5, `original: ${original.x}, ${original.y}`);
  near(copy.x, -original.x, 'centro de gravedad x');
  near(copy.y, -original.y, 'centro de gravedad y');
});

test('simetría espejo: la copia de una imagen es el reflejo puro, sin el giro de 180°', () => {
  const assets = new Map([['a1', asset(quadrants(16, 8))]]);
  const compositor = mirrored([{ type: 'image', props: { asset: 'a1', x: 4, y: 4, w: 16, h: 8, rotation: 0 } }],
    { assets, mirrorMode: 'espejo' });
  assertPixel(compositor, 7, 5, [255, 0, 0, 255]);
  assertPixel(compositor, 16, 10, [255, 255, 0, 255]);
  // Copia en espejo (filas 52..60): el rojo de arriba a la izquierda pasa abajo a la izquierda.
  assertPixel(compositor, 7, 58, [255, 0, 0, 255]);
  assertPixel(compositor, 16, 58, [0, 255, 0, 255]);
  assertPixel(compositor, 7, 53, [0, 0, 255, 255]);
  assertPixel(compositor, 16, 53, [255, 255, 0, 255]);
});

test('simetría espejo: el texto se refleja sin girar, con la tinta en el mismo lado', () => {
  const props = { text: 'L', font: 'sans-serif', size: 24, weight: 700, x: 10, y: 14, rotation: 0, color: '#ffffff', align: 'left' };
  const compositor = mirrored([{ type: 'text', props }], { mirrorMode: 'espejo' });
  const original = inkOf(compositor, 0, 32);
  const copy = inkOf(compositor, 32, SIZE);
  const near = (a, b, what) => assert(Math.abs(a - b) <= 1.5, `${what}: ${a} frente a ${b}`);
  near(copy.left, original.left, 'borde izquierdo');
  near(copy.right, original.right, 'borde derecho');
  near(copy.top, SIZE - 1 - original.bottom, 'borde superior');
  near(copy.bottom, SIZE - 1 - original.top, 'borde inferior');
  // La L pesa abajo a la izquierda; en espejo sigue a la izquierda (arriba), no pasa a la derecha.
  assert(original.x < -0.5 && original.y > 0.5, `original: ${original.x}, ${original.y}`);
  near(copy.x, original.x, 'centro de gravedad x');
  near(copy.y, -original.y, 'centro de gravedad y');
});

test('simetría: las formas siguen siendo un reflejo puro', () => {
  const compositor = mirrored([{ type: 'rect', props: { x: 4, y: 4, w: 16, h: 8, rotation: 30, color: '#ff0000', radius: 0 } }]);
  const { data } = compositor.canvas.getContext('2d').getImageData(0, 0, SIZE, SIZE);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < SIZE; x++) {
      const a = data[(y * SIZE + x) * 4 + 3];
      const b = data[((SIZE - 1 - y) * SIZE + x) * 4 + 3];
      assert(Math.abs(a - b) <= 8, `(${x},${y}): ${a} frente a ${b}`);
    }
  }
});

// ---------------------------------------------------------------- proyecto y autoguardado

function renderDoc(doc, target) {
  const specBase = solid(doc.size, doc.size, '#00b400');
  const compositor = createCompositor({ size: doc.size, mirrorAxis: doc.size / 2, getTemplateImage: () => specBase });
  assertEqual(compositor.render(createStore(doc).getState(), target).length, 0);
  return compositor.canvas.getContext('2d').getImageData(0, 0, doc.size, doc.size).data;
}

test('proyecto: documento → .skinproj → documento da los mismos píxeles', async () => {
  const size = 512;
  // Un recurso semitransparente (canvas) y otro opaco (ImageBitmap, como una imagen importada).
  const paint = canvasOf(size, size, (c) => {
    c.fillStyle = 'rgba(200, 40, 90, 0.4)';
    c.fillRect(20, 30, 200, 100);
  });
  const logo = await createImageBitmap(quadrants(32, 16));
  const store = storeWith([
    fill('#123456'),
    { type: 'raster', props: { asset: 'p1' } },
    { type: 'image', name: 'Logo', mirror: true, opacity: 0.7, props: { asset: 'a1', x: 40, y: 60, w: 64, h: 32, rotation: 20 } },
    { type: 'text', mirror: true, props: { text: '27', font: 'sans-serif', size: 60, weight: 900, x: 300, y: 100, rotation: 0, color: '#ffffff', align: 'center' } },
  ], {
    size,
    assets: new Map([['p1', asset(paint, 'pintura.png')], ['a1', asset(logo, 'logo.png')], ['a9', asset(logo, 'sin-usar.png')]]),
    spec: [fill('#cc3300')],
  });
  const before = store.getState().doc;

  const codec = createDocCodec();
  const { project, assets } = await codec.serialize(before);
  assertDeepEqual(Object.keys(project.assets).sort(), ['a1', 'p1'], 'solo los recursos con capa');
  const opened = await unpackProject(await packProject(project, assets));
  const after = createStore(await createDocCodec().deserialize(opened.project, opened.assets)).getState().doc;

  assert(sameLayers(before, after), 'las capas cambian en la ida y vuelta');
  assertEqual(after.assets.get('a1').name, 'logo.png');
  assertDeepEqual(renderDoc(after, 'paint'), renderDoc(before, 'paint'));
  assertDeepEqual(renderDoc(after, 'spec'), renderDoc(before, 'spec'));
});

test('proyecto: el estilo pegatina viaja en el proyecto y pinta igual', async () => {
  const size = 512;
  const stickerProps = {
    text: '87', font: 'Arial Black', size: 48, weight: 900, x: 256, y: 256, rotation: 0, color: '#ffffff', align: 'center',
    plate: { color: '#c00000', padding: 8, radius: 12 },
    outline: { color: '#000000', width: 4 },
    cutBorder: { color: '#ffffff', width: 10 },
    shadow: { color: '#000000', blur: 4, dx: 3, dy: 3, opacity: 0.5 },
  };
  const store = storeWith([fill('#123456'), { type: 'text', props: stickerProps }], { size });
  const before = store.getState().doc;
  const codec = createDocCodec();
  const { project, assets } = await codec.serialize(before);
  const opened = await unpackProject(await packProject(project, assets));
  const after = createStore(await createDocCodec().deserialize(opened.project, opened.assets)).getState().doc;
  assert(sameLayers(before, after), 'las props de pegatina no sobreviven a la ida y vuelta');
  assertDeepEqual(after.layers[1].props.plate, stickerProps.plate);
  assertDeepEqual(after.layers[1].props.outline, stickerProps.outline);
  assertDeepEqual(after.layers[1].props.cutBorder, stickerProps.cutBorder);
  assertDeepEqual(after.layers[1].props.shadow, stickerProps.shadow);
  assertDeepEqual(
    (() => {
      const c = createCompositor({ size, getTemplateImage: () => null });
      assertEqual(c.render(createStore(after).getState(), 'paint').length, 0);
      return c.canvas.getContext('2d').getImageData(0, 0, size, size).data;
    })(),
    (() => {
      const c = createCompositor({ size, getTemplateImage: () => null });
      assertEqual(c.render(createStore(before).getState(), 'paint').length, 0);
      return c.canvas.getContext('2d').getImageData(0, 0, size, size).data;
    })(),
  );
});

test('proyecto: sameLayers distingue cambios y projectFileName no queda vacío', () => {
  const a = storeWith([fill('#000000')]).getState().doc;
  const b = storeWith([fill('#000001')]).getState().doc;
  assert(sameLayers(a, storeWith([fill('#000000')]).getState().doc));
  assert(!sameLayers(a, b));
  assertEqual(projectFileName('  Mi coche '), 'Mi coche.skinproj');
  assertEqual(projectFileName('   '), 'Diseño sin título.skinproj');
});

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('autoguardado: agrupa los cambios y guarda el último', async () => {
  const saved = [];
  const saver = createAutosaver({ save: async (key, doc) => saved.push([key, doc]), interval: 100, settle: 10 });
  saver.schedule('a', 1);
  saver.schedule('a', 2);
  saver.schedule('a', 3);
  await pause(50);
  assertDeepEqual(saved, [['a', 3]]);
  saver.schedule('a', 4);
  await pause(20);
  assertEqual(saved.length, 1, 'no antes de que pase el intervalo');
  await pause(150);
  assertDeepEqual(saved[1], ['a', 4]);
});

test('autoguardado: espera al final del trazo, y flush o cambiar de coche escriben ya', async () => {
  const saved = [];
  let busy = true;
  const saver = createAutosaver({
    save: async (key, doc) => saved.push([key, doc]), isBusy: () => busy, interval: 10, settle: 10,
  });
  saver.schedule('a', 1);
  await pause(60);
  assertEqual(saved.length, 0, 'con un trazo a medias no se guarda');
  busy = false;
  await pause(60);
  assertEqual(saved.length, 1);
  saver.schedule('a', 2);
  saver.schedule('b', 3);
  await saver.flush();
  assertDeepEqual(saved.slice(1), [['a', 2], ['b', 3]]);
  assert(!saver.pending);
});

test('autoguardado: un fallo se notifica y no corta los siguientes', async () => {
  const errors = [];
  let fails = true;
  let ok = 0;
  const saver = createAutosaver({
    save: async () => {
      if (fails) throw new Error('lleno');
    },
    onSaved: () => ok++,
    onError: (e) => errors.push(e.message),
  });
  saver.schedule('a', 1);
  await saver.flush();
  fails = false;
  saver.schedule('a', 2);
  await saver.flush();
  assertDeepEqual(errors, ['lleno']);
  assertEqual(ok, 1);
});

// ---------------------------------------------------------------- alineación al mover

test('snap: boundsOf alinea la caja girada con los ejes', () => {
  assertDeepEqual(boundsOf({ cx: 50, cy: 60, w: 20, h: 10, rotation: 0 }),
    { left: 40, right: 60, top: 55, bottom: 65, cx: 50, cy: 60 });
  const turned = boundsOf({ cx: 50, cy: 60, w: 20, h: 10, rotation: 90 });
  const near = (value, expected, what) => assert(Math.abs(value - expected) < 1e-9, `${what}: ${value} frente a ${expected}`);
  near(turned.left, 45, 'left');
  near(turned.right, 55, 'right');
  near(turned.top, 50, 'top');
  near(turned.bottom, 70, 'bottom');
  assertEqual(turned.cx, 50);
  assertEqual(turned.cy, 60);
});

test('snap: snapLines incluye centro, eje de simetría y cajas de las demás capas', () => {
  const lines = snapLines({
    size: 2048,
    mirrorC: 1024,
    others: [
      { cx: 100, cy: 200, w: 20, h: 10, rotation: 0 },
      { cx: 300, cy: 400, w: 40, h: 20, rotation: 0 },
    ],
  });
  assertDeepEqual(lines.xs, [1024, 90, 100, 110, 280, 300, 320]);
  assertDeepEqual(lines.ys, [1024, 1024, 195, 200, 205, 390, 400, 410]);
  assertDeepEqual(snapLines({ size: 2048, mirrorC: null, others: [] }), { xs: [1024], ys: [1024] });
});

test('snap: snapMove engancha a 4 px y no a 8 px, con la guía en su eje y posición', () => {
  const lines = { xs: [1024], ys: [] };
  const box = { cx: 1020, cy: 100, w: 20, h: 2, rotation: 0 };
  const snapped = snapMove(box, 0, 0, lines, 6);
  assertEqual(snapped.dx, 4);
  assertEqual(snapped.dy, 0);
  assertDeepEqual(snapped.guides, [{ axis: 'x', at: 1024 }]);
  const far = snapMove({ ...box, cx: 1032, w: 2 }, 0, 0, lines, 6);
  assertEqual(far.dx, 0);
  assertEqual(far.dy, 0);
  assertDeepEqual(far.guides, []);
  const both = snapMove({ cx: 1000, cy: 500, w: 20, h: 20, rotation: 0 }, 0, 0,
    { xs: [1004], ys: [504] }, 6);
  assertEqual(both.dx, 4);
  assertEqual(both.dy, 4);
  assertDeepEqual(both.guides, [{ axis: 'x', at: 1004 }, { axis: 'y', at: 504 }]);
});

test('snap: el borde izquierdo se engancha al derecho de otra caja', () => {
  const other = { cx: 100, cy: 100, w: 40, h: 10, rotation: 0 };
  const moving = { cx: 140, cy: 150, w: 20, h: 10, rotation: 0 };
  const lines = snapLines({ size: 2048, mirrorC: null, others: [other] });
  const result = snapMove(moving, -8, 0, lines, 6);
  assertEqual(result.dx, -10);
  assertEqual(result.dy, 0);
  assertDeepEqual(result.guides, [{ axis: 'x', at: 120 }]);
});
