// Arranque: une la interfaz (ui/) con el documento (editor/), el visor (viewer/) y la E/S (io/).

import { createStore, createEmptyDoc, nextLayerId } from './editor/store.js';
import { FONTS, LAYER_TYPE_NAMES, SPEC_BASE_FILE, patternFile } from './editor/layers.js';
import { createCompositor } from './editor/compositor.js';
import { createRenderLoop } from './editor/scheduler.js';
import { createTextMeasurer } from './editor/hittest.js';
import { createViewer } from './viewer/viewer.js';
import { decodeTGA, encodeTGA } from './io/tga.js';
import { encodeZip } from './io/zip.js';
import { exportNames, saveBytes } from './io/files.js';
import { loadTemplate } from './ui/templates.js';
import { readImage } from './ui/image-import.js';
import { createView2D } from './ui/view2d.js';
import { renderToolbar, setActiveTool, setSymmetry, TOOLS, SYMMETRY } from './ui/toolbar.js';
import { createPaintTool, bindPaint3d, PAINT_TOOLS } from './ui/paint-tool.js';
import { createToolOptions } from './ui/tool-options.js';
import { MAX_ASSET_PIXELS } from './editor/brush.js';
import { createTransformTool } from './ui/transform-tool.js';
import { renderLayerList, bindAddMenu } from './ui/layers.js';
import { createPropsPanel } from './ui/props.js';
import { renderGuides, GUIDES } from './ui/guides.js';
import { bindViewport, setViewMode } from './ui/viewport.js';
import { renderStatus } from './ui/statusbar.js';
import { bindDialogs, bindExport, fillCarList } from './ui/dialogs.js';
import { setText, token } from './ui/dom.js';

const KEY_RE = /^[a-z0-9_-]{1,32}$/;
const PAINT_COLORS = ['#c8102e', '#f2f2ee', '#15181e'];
// En el spec los canales son metal (R), rugosidad (G) y barniz (B).
const SPEC_COLORS = ['#cc3300', '#00b400', '#00ffff'];
const ADDABLE = ['fill', 'rect', 'ellipse', 'stripes', 'gradient', 'text', 'pattern', 'image'];

const viewport = document.getElementById('viewport');
const statusbar = document.getElementById('statusbar');
const toolbar = document.getElementById('toolbar');
const side = document.querySelector('.side');
const layerList = document.getElementById('layer-list');
const guideList = document.querySelector('[data-field="guide-list"]');
const canvas3d = document.querySelector('#view-3d canvas');
const canvas2d = document.querySelector('#view-2d canvas');
const pane3d = document.getElementById('view-3d');
const pane2d = document.getElementById('view-2d');
const propsBody = document.querySelector('[data-field="props-body"]');
const coverageNote = document.querySelector('[data-field="coverage"]');
const error3d = document.querySelector('[data-field="viewer-error"]');
const imageInput = document.getElementById('image-file');
const carDialog = document.getElementById('dlg-car');
const exportDialog = document.getElementById('dlg-export');
const carButton = document.querySelector('[data-open-dialog="dlg-car"]');
const exportButton = document.querySelector('[data-open-dialog="dlg-export"]');
const undoButton = document.querySelector('[data-action="undo"]');
const redoButton = document.querySelector('[data-action="redo"]');
const mapButtons = document.querySelectorAll('[data-map]');
const layerButtons = new Map(
  [...document.querySelectorAll('[data-layer-action]')].map((btn) => [btn.dataset.layerAction, btn]));

let cars = [];
let car = null; // entrada de models/index.json abierta
let template = null;
let compositors = null; // { paint, spec }
let store = null;
let viewer = null;
let loadToken = 0;
let assetCount = 0;
let composed = { paint: null, spec: null };
let toolId = 'select';
const guideState = new Map([['wire', true], ['numbers', true]]);

// Resumen para las pruebas automáticas.
const app = {
  ready: false, car: null, layers: 0, specLayers: 0, revision: 0, errors: [], warnings: [],
  verifyExport, specHasAlpha: false,
};
window.__app = app;

function say(message) {
  renderStatus(statusbar, { message });
}

function fail(message) {
  app.errors.push(message);
  renderStatus(statusbar, { message, error: true });
}

function remember(key, value) {
  try {
    localStorage.setItem(`skins.${key}`, value);
  } catch (_e) {
    // sin almacenamiento no se recuerda, nada más
  }
}

function recall(key) {
  try {
    return localStorage.getItem(`skins.${key}`) ?? '';
  } catch (_e) {
    return '';
  }
}

// ---------- Documento ----------

function layersOf(state) {
  return state.target === 'spec' ? state.doc.spec.layers : state.doc.layers;
}

function selectedLayer() {
  if (!store) return null;
  const state = store.getState();
  return layersOf(state).find((layer) => layer.id === state.selectedId) ?? null;
}

function dispatch(action) {
  try {
    store.dispatch(action);
    return true;
  } catch (e) {
    fail(e.message);
    return false;
  }
}

function defaultProps(type, size, colors) {
  const [c1, c2, c3] = colors;
  const mid = size / 2;
  const part = (fraction) => Math.round(size * fraction);
  switch (type) {
    case 'fill':
      return { color: c1 };
    case 'rect':
      return { x: part(0.4), y: part(0.4), w: part(0.2), h: part(0.2), rotation: 0, color: c1, radius: 0 };
    case 'ellipse':
      return { cx: mid, cy: mid, rx: part(0.1), ry: part(0.1), rotation: 0, color: c1 };
    case 'stripes':
      return { angle: 0, width: 80, gap: 240, offset: 984, colors: [c2] };
    case 'gradient':
      return { x0: 0, y0: 0, x1: size, y1: 0, stops: [{ offset: 0, color: c1 }, { offset: 1, color: c3 }] };
    case 'text':
      return {
        text: '27', font: 'Arial Black', size: 240, weight: 900, x: mid, y: mid,
        rotation: 0, color: c2, align: 'center',
      };
    case 'pattern':
      return { index: template.patterns[0], colors: [...colors] };
    default:
      throw new TypeError(`Tipo de capa no admitido: ${type}`);
  }
}

function addLayer(type) {
  if (!app.ready) return;
  if (type === 'image') {
    imageInput.value = '';
    imageInput.click();
    return;
  }
  if (type === 'pattern' && template.patterns.length === 0) {
    fail('Este coche no tiene patrones.');
    return;
  }
  const colors = store.getState().target === 'spec' ? SPEC_COLORS : PAINT_COLORS;
  const layer = { type, props: defaultProps(type, car.paintSize, colors) };
  if (dispatch({ type: 'addLayer', layer })) say(`Capa añadida: ${LAYER_TYPE_NAMES.get(type)}`);
}

async function addImage(file) {
  const token = loadToken;
  try {
    say(`Leyendo «${file.name}»…`);
    const image = await readImage(file);
    if (token !== loadToken) return;
    const { doc } = store.getState();
    let pixels = image.width * image.height;
    for (const asset of doc.assets.values()) pixels += asset.image.width * asset.image.height;
    if (pixels > MAX_ASSET_PIXELS) {
      throw new Error('Las imágenes del proyecto superan el máximo. Elimina alguna o usa una más pequeña.');
    }
    let id;
    do {
      assetCount += 1;
      id = `a${assetCount}`;
    } while (doc.assets.has(id));
    const name = file.name.slice(0, 200);
    // Cabe en media plantilla, centrada y sin ampliar.
    const scale = Math.min(1, (car.paintSize * 0.5) / Math.max(image.width, image.height));
    const w = Math.round(image.width * scale);
    const h = Math.round(image.height * scale);
    const props = { asset: id, x: Math.round((car.paintSize - w) / 2), y: Math.round((car.paintSize - h) / 2), w, h, rotation: 0 };
    if (!dispatch({ type: 'addAsset', id, image, name, mime: 'image/png' })) return;
    if (dispatch({ type: 'addLayer', layer: { id: nextLayerId(store.getState().doc), type: 'image', name, props } })) {
      say(`Imagen añadida: ${name}`);
    }
  } catch (e) {
    fail(e.message);
  }
}

function toggle(id, key) {
  const layer = layersOf(store.getState()).find((item) => item.id === id);
  if (layer) dispatch({ type: 'updateLayer', id, patch: { [key]: !layer[key] } });
}

function layerAction(action) {
  const layer = selectedLayer();
  if (!layer || paintTool.busy()) return;
  const list = layersOf(store.getState());
  const index = list.indexOf(layer);
  if (action === 'duplicate') dispatch({ type: 'duplicateLayer', id: layer.id });
  if (action === 'up') dispatch({ type: 'moveLayer', id: layer.id, to: index + 1 });
  if (action === 'down') dispatch({ type: 'moveLayer', id: layer.id, to: index - 1 });
  if (action === 'delete' && !layer.locked && dispatch({ type: 'removeLayer', id: layer.id })) {
    say(`Capa eliminada: ${layer.name}. Ctrl+Z la recupera.`);
  }
}

function setTarget(target) {
  if (!store || store.getState().target === target) return;
  paintTool.cancel();
  dispatch({ type: 'setTarget', target });
  const top = layersOf(store.getState()).at(-1);
  if (top) dispatch({ type: 'select', id: top.id });
  say(target === 'paint' ? 'Editando el mapa de pintura' : 'Editando el mapa spec');
}

function undo() {
  if (!paintTool.busy() && store?.canUndo()) {
    store.undo();
    say('Deshecho');
  }
}

function redo() {
  if (!paintTool.busy() && store?.canRedo()) {
    store.redo();
    say('Rehecho');
  }
}

// ---------- Pintura a mano y simetría ----------

const mirrorAxis = () => template?.mirror?.c ?? null;

// El color activo pasa también a la capa seleccionada, si tiene color propio.
function setPickedColor(color, gesture) {
  toolOptions.sync();
  const layer = selectedLayer();
  if (layer && !layer.locked && typeof layer.props.color === 'string') {
    dispatch({
      type: 'updateLayer', id: layer.id, patch: { props: { color: color + layer.props.color.slice(7) } },
      coalesce: gesture,
    });
  }
  say(`Color tomado: ${color}`);
}

const paintTool = createPaintTool({
  isReady: () => app.ready,
  getTool: () => toolId,
  getStore: () => store,
  getSize: () => car.paintSize,
  getCanvas: () => compositors[store.getState().target].canvas,
  getMirrorAxis: mirrorAxis,
  redraw: () => renderLoop.request(),
  say,
  fail,
  setColor: setPickedColor,
});

const toolOptions = createToolOptions(document.querySelector('[data-field="tool-options"]'), {
  get: () => paintTool.options,
  set: (patch) => {
    Object.assign(paintTool.options, patch);
    toolOptions.sync();
    renderSymmetry();
    view2d.requestDraw();
  },
  hasMirror: () => mirrorAxis() !== null,
});

// Con pincel o borrador la simetría es de la herramienta; con las demás, de la capa seleccionada.
const brushing = () => toolId === 'brush' || toolId === 'eraser';

function renderSymmetry() {
  const axis = mirrorAxis() !== null;
  const layer = selectedLayer();
  setSymmetry(toolbar, {
    pressed: axis && (brushing() ? paintTool.options.mirror : Boolean(layer?.mirror)),
    disabled: !axis || (!brushing() && (!layer || layer.locked)),
  });
}

function toggleSymmetry() {
  if (!app.ready || paintTool.busy()) return;
  if (mirrorAxis() === null) {
    say('Esta plantilla no tiene eje de simetría. Genera mirror.json con tools/mirror_axis.py.');
    return;
  }
  let on;
  if (brushing()) {
    paintTool.options.mirror = !paintTool.options.mirror;
    on = paintTool.options.mirror;
    toolOptions.sync();
  } else {
    const layer = selectedLayer();
    if (!layer || layer.locked) {
      say(layer ? `«${layer.name}» está bloqueada.` : 'Selecciona una capa para reflejarla.');
      return;
    }
    on = !layer.mirror;
    if (!dispatch({ type: 'updateLayer', id: layer.id, patch: { mirror: on } })) return;
  }
  renderSymmetry();
  view2d.requestDraw();
  say(`Simetría ${on ? 'activada' : 'desactivada'}${brushing() ? ' en el pincel' : ' en la capa'}`);
}

// ---------- Pintado de la interfaz ----------

function swatchOf(layer) {
  const p = layer.props;
  return p.color ?? p.colors?.[0] ?? p.stops?.[0]?.color ?? '';
}

const propsPanel = createPropsPanel(propsBody, {
  getLayer: selectedLayer,
  patch: (id, patch, gesture) => dispatch({ type: 'updateLayer', id, patch, coalesce: gesture }),
  fonts: FONTS.map((font) => font.id),
  getPatterns: () => template?.patterns ?? [],
});

function renderPanels() {
  const state = store.getState();
  const list = layersOf(state);
  renderLayerList(layerList, [...list].reverse().map((layer) => ({
    id: layer.id,
    name: layer.name,
    type: layer.type,
    visible: layer.visible,
    locked: layer.locked,
    selected: layer.id === state.selectedId,
    swatch: swatchOf(layer),
    meta: `${LAYER_TYPE_NAMES.get(layer.type) ?? layer.type}, ${Math.round(layer.opacity * 100)} %`,
  })), {
    onSelect: (id) => dispatch({ type: 'select', id }),
    onToggleVisible: (id) => toggle(id, 'visible'),
    onToggleLock: (id) => toggle(id, 'locked'),
  });

  const layer = selectedLayer();
  propsPanel.update(layer);
  renderSymmetry();
  const index = list.indexOf(layer);
  layerButtons.get('duplicate').disabled = !layer;
  layerButtons.get('up').disabled = !layer || index === list.length - 1;
  layerButtons.get('down').disabled = !layer || index === 0;
  layerButtons.get('delete').disabled = !layer || layer.locked;
  undoButton.disabled = !store.canUndo();
  redoButton.disabled = !store.canRedo();
  for (const btn of mapButtons) btn.setAttribute('aria-pressed', String(btn.dataset.map === state.target));
  document.querySelector('[data-field="spec-hint"]').hidden = state.target !== 'spec';

  app.layers = state.doc.layers.length;
  app.specLayers = state.doc.spec.layers.length;
  app.revision = state.revision;
}

function renderGuideButtons() {
  renderGuides(guideList, GUIDES.map((guide) => ({
    ...guide,
    available: Boolean(template?.fileOf(guide.id)),
    pressed: Boolean(template?.fileOf(guide.id)) && Boolean(guideState.get(guide.id)),
  })), (id) => {
    guideState.set(id, !guideState.get(id));
    renderGuideButtons();
    view2d.requestDraw();
    const guide = GUIDES.find((item) => item.id === id);
    say(`${guide.label}: ${guideState.get(id) ? 'activada' : 'desactivada'}`);
  });
}

// ---------- Composición ----------

// Redibuja los mapas cuyas capas hayan cambiado y avisa al visor.
function compose() {
  if (!store || !compositors) return;
  const current = store.getState();
  // Con un trazo a medias se compone lo pintado hasta ahora, sin tocar el documento.
  const state = paintTool.preview(current) ?? current;
  const lists = { paint: state.doc.layers, spec: state.doc.spec.layers };
  for (const target of ['paint', 'spec']) {
    if (composed[target] === lists[target]) continue;
    const warnings = compositors[target].render(state, target);
    composed[target] = lists[target];
    viewer?.markDirty(target);
    app.warnings = warnings.map((w) => w.message);
    // Los avisos por imágenes que aún se están cargando no se enseñan.
    if (app.ready && warnings.length && !warnings.every((w) => w.message.startsWith('Falta la imagen'))) {
      fail(`Hay una capa que no se puede dibujar. ${warnings[0].message}`);
    }
  }
  view2d.requestDraw();
}

const renderLoop = createRenderLoop(compose);

const transformTool = createTransformTool({
  isReady: () => app.ready,
  getLayers: () => (store ? layersOf(store.getState()) : []),
  getSelected: selectedLayer,
  getAssets: () => store?.getState().doc.assets,
  select: (id) => dispatch({ type: 'select', id }),
  patch: (id, props, gesture) => dispatch({ type: 'updateLayer', id, patch: { props }, coalesce: gesture }),
  undo: () => store.undo(),
  say,
  measureText: createTextMeasurer(),
});

const TOOL_HINTS = {
  select: 'Seleccionar: clic en una capa; arrastra para moverla, o usa las asas para escalar y girar.',
  move: 'Mover: arrastra desde cualquier punto para mover la capa seleccionada.',
  pan: 'Mover la vista: arrastra para desplazar la plantilla.',
  brush: 'Pincel: pinta en la plantilla o sobre el coche. Fuera del coche, arrastrar gira la cámara.',
  eraser: 'Borrador: borra en la capa de pintura a mano seleccionada, en la plantilla o sobre el coche.',
  eyedropper: 'Cuentagotas: clic en la plantilla o en el coche para tomar un color.',
};

function setTool(id) {
  paintTool.cancel();
  toolId = id;
  const painting = PAINT_TOOLS.has(id);
  if (!painting) transformTool.setTool(id);
  setActiveTool(toolbar, id);
  toolOptions.show(id);
  propsBody.hidden = painting;
  pane2d.classList.toggle('is-painting', painting);
  pane3d.classList.toggle('is-painting', painting);
  if (store) renderSymmetry();
  view2d.requestDraw();
  say(TOOL_HINTS[id]);
}

// La vista 2D usa una sola herramienta: reparte entre la de pintar y la de seleccionar.
const canvasTool = {
  down: (screen, view) => (paintTool.active() ? paintTool.down(screen, view) : transformTool.down(screen, view)),
  cursorFor: (screen, view) => (paintTool.active() ? paintTool.cursorFor() : transformTool.cursorFor(screen, view)),
  key: (event) => !paintTool.active() && transformTool.key(event),
  wantsHover: () => paintTool.active(),
  drawOverlay(ctx, view, pointer) {
    drawMirrorAxis(ctx, view);
    if (paintTool.active()) paintTool.drawOverlay(ctx, view, pointer);
    else transformTool.drawOverlay(ctx, view);
  },
};

// Línea discontinua en el eje mientras la simetría está en uso.
function drawMirrorAxis(ctx, view) {
  const c = mirrorAxis();
  if (c === null || !(brushing() ? paintTool.options.mirror : selectedLayer()?.mirror)) return;
  const from = view.toScreen(0, c);
  const to = view.toScreen(car.paintSize, c);
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = token('--accent');
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  ctx.restore();
}

const view2d = createView2D(canvas2d, {
  getScene: () => {
    if (!car || !compositors || !store) return null;
    const overlays = [];
    for (const guide of GUIDES) {
      const file = template.fileOf(guide.id);
      if (!file || !guideState.get(guide.id)) continue;
      const image = template.get(file);
      if (image) overlays.push({ image, alpha: guide.alpha });
    }
    return { size: car.paintSize, source: compositors[store.getState().target].canvas, overlays };
  },
  onZoom: (zoom) => renderStatus(statusbar, { zoom }),
  onPointer: (pointer) => renderStatus(statusbar, { pointer }),
  tool: canvasTool,
});

// ---------- Coche ----------

function onTemplateImage(file) {
  // Una imagen que usan las capas obliga a componer de nuevo; una guía, solo a repintar la 2D.
  if (file === SPEC_BASE_FILE || file.startsWith('patterns/')) {
    composed = { paint: null, spec: null };
    renderLoop.request();
  }
  view2d.requestDraw();
}

function setBusy(busy) {
  side.inert = busy;
  toolbar.inert = busy;
  exportButton.disabled = busy;
  viewport.setAttribute('aria-busy', String(busy));
}

function showViewerError(message) {
  error3d.textContent = message;
  error3d.hidden = false;
  fail(message);
}

function defaultDoc(entry, patterns) {
  const doc = createEmptyDoc(entry.key, entry.paintSize);
  const base = { id: 'l1', name: 'Base', visible: true, locked: false, opacity: 1, blend: 'source-over' };
  doc.layers.push(patterns.length
    ? { ...base, type: 'pattern', props: { index: patterns[0], colors: [...PAINT_COLORS] } }
    : { ...base, type: 'fill', props: { color: PAINT_COLORS[0] } });
  return doc;
}

async function openCar(entry) {
  const token = ++loadToken;
  app.ready = false;
  setBusy(true);
  say(`Cargando ${entry.name}…`);
  try {
    const nextTemplate = await loadTemplate(entry.template, {
      onImage: (file) => {
        if (token === loadToken) onTemplateImage(file);
      },
      onError: (file) => fail(`No se pudo cargar «${file}» de la plantilla.`),
    });
    const needed = [SPEC_BASE_FILE];
    if (nextTemplate.patterns.length) needed.push(patternFile(nextTemplate.patterns[0]));
    // Si falta alguna, onError ya lo dice y el coche se abre igual.
    await Promise.allSettled(needed.map((file) => nextTemplate.ensure(file)));
    if (token !== loadToken) return;

    paintTool.cancel();
    car = entry;
    template = nextTemplate;
    const options = { size: entry.paintSize, getTemplateImage: template.get, mirrorAxis: mirrorAxis() };
    compositors = { paint: createCompositor(options), spec: createCompositor(options) };
    composed = { paint: null, spec: null };
    propsPanel.reset();
    const doc = defaultDoc(entry, template.patterns);
    if (store) {
      store.dispatch({ type: 'load', doc });
    } else {
      store = createStore(doc);
      store.subscribe(() => {
        renderPanels();
        renderLoop.request();
      });
    }
    store.dispatch({ type: 'select', id: 'l1' });
    toolOptions.show(toolId);
    renderPanels();
    compose();
    view2d.fit();
    renderGuideButtons();
    setText(document, 'car-name', entry.name);
    setText(document, 'export-folder', entry.paintFolder ? `Documentos/iRacing/paint/${entry.paintFolder}/` : '');
    for (const el of exportDialog.querySelectorAll('[data-folder]')) el.hidden = !entry.paintFolder;
    renderStatus(statusbar, { size: { w: entry.paintSize, h: entry.paintSize } });
    remember('car', entry.key);
    app.car = entry.key;
    app.specHasAlpha = Boolean(template.fileOf('specAlpha'));

    coverageNote.hidden = true;
    if (viewer) {
      viewer.setPaintSource(compositors.paint.canvas);
      viewer.setSpecSource(compositors.spec.canvas);
      try {
        await viewer.loadCar(entry);
        if (token !== loadToken) return;
        error3d.hidden = true;
        if (entry.partial) {
          coverageNote.textContent =
            `En 3D se ve el ${Math.round(entry.coverage * 100)} % de la plantilla; el resto, en la vista 2D.`;
          coverageNote.hidden = false;
        }
      } catch (e) {
        if (token !== loadToken) return;
        showViewerError(e.message);
      }
    }
    app.ready = true;
    setBusy(false);
    if (!app.errors.length) say(`${entry.name}: listo`);
  } catch (e) {
    if (token !== loadToken) return;
    fail(e.message);
    // Se deja cambiar de coche aunque este haya fallado.
    app.ready = Boolean(car);
    setBusy(!car);
  }
}

function validEntry(entry) {
  return KEY_RE.test(entry?.key) && KEY_RE.test(entry.template) && typeof entry.name === 'string' &&
    Number.isInteger(entry.paintSize) && entry.paintSize >= 512 && entry.paintSize <= 4096;
}

// ---------- Exportación ----------

// Espera a las imágenes de la plantilla que usa el mapa: nunca se exporta con una capa de menos.
async function canvasImage(target) {
  const state = store.getState();
  const layers = target === 'spec' ? state.doc.spec.layers : state.doc.layers;
  const files = layers.filter((layer) => layer.visible && layer.type === 'pattern')
    .map((layer) => patternFile(layer.props.index));
  if (target === 'spec') files.push(SPEC_BASE_FILE);
  await Promise.all(files.map((file) => template.ensure(file)));
  compose();
  const warnings = compositors[target].render(store.getState(), target);
  if (warnings.length) throw new Error(`hay una capa que no se puede dibujar. ${warnings[0].message}`);
  return compositors[target].canvas.getContext('2d').getImageData(0, 0, car.paintSize, car.paintSize);
}

// El alfa del spec no pasa por el canvas (perdería el color donde es 0): sale de spec_alpha.png.
async function exportImage(target) {
  const alphaFile = target === 'spec' ? template.fileOf('specAlpha') : null;
  const alphaImage = alphaFile ? await template.ensure(alphaFile) : null;
  const size = car.paintSize;
  const image = await canvasImage(target);
  if (alphaImage) {
    const scratch = document.createElement('canvas');
    scratch.width = size;
    scratch.height = size;
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(alphaImage, 0, 0, size, size);
    const gray = ctx.getImageData(0, 0, size, size).data;
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = gray[i - 3];
  }
  return { image, alpha: Boolean(alphaImage) };
}

async function tgaBytes(target) {
  const { image, alpha } = await exportImage(target);
  return encodeTGA(image, { alpha });
}

// Codifica, vuelve a leer con decodeTGA y compara píxel a píxel.
async function verifyExport(target) {
  const { image, alpha } = await exportImage(target);
  const bytes = encodeTGA(image, { alpha });
  const back = decodeTGA(bytes);
  let different = 0;
  for (let i = 0; i < image.data.length; i++) {
    const expected = i % 4 === 3 && !alpha ? 255 : image.data[i];
    if (back.data[i] !== expected) different += 1;
  }
  return { target, bytes: bytes.length, width: back.width, height: back.height, alpha, different };
}

async function onExport(kind, customerId) {
  if (!app.ready) throw new Error('el coche todavía se está cargando.');
  const names = exportNames(customerId);
  remember('customer', customerId);
  let name;
  let bytes;
  let mime = 'image/x-tga';
  if (kind === 'zip') {
    name = `skin_${car.key}_${customerId}.zip`;
    mime = 'application/zip';
    bytes = encodeZip([
      { name: names.paint, data: await tgaBytes('paint') },
      { name: names.spec, data: await tgaBytes('spec') },
    ]);
  } else {
    name = names[kind];
    bytes = await tgaBytes(kind);
  }
  const saved = await saveBytes(name, bytes, mime);
  const message = saved ? `Exportado: ${name}` : 'Exportación cancelada';
  say(message);
  return message;
}

// ---------- Arranque ----------

function onKey(event) {
  if (!app.ready || document.querySelector('dialog[open]')) return;
  const target = event.target;
  const typing = target.matches?.('textarea, input:not([type="range"], [type="color"], [type="checkbox"], [type="radio"])');
  if (typing) return;
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (key === 'z' && !event.shiftKey) undo();
    else if ((key === 'z' && event.shiftKey) || key === 'y') redo();
    else if (key === 'd' && !event.shiftKey && (target === canvas2d || layerList.contains(target))) {
      if (!event.repeat) layerAction('duplicate');
    }
    else return;
    event.preventDefault();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || target.matches?.('select')) return;
  if (key === 'delete' && (target === canvas2d || layerList.contains(target))) {
    const layer = selectedLayer();
    if (layer?.locked) say(`«${layer.name}» está bloqueada. Desbloquéala para borrarla.`);
    else layerAction('delete');
    event.preventDefault();
    return;
  }
  const mode2d = TOOLS.find((item) => item.kind === 'mode' && item.key.toLowerCase() === key);
  if (mode2d) {
    setTool(mode2d.id);
    event.preventDefault();
    return;
  }
  if (key === SYMMETRY.key.toLowerCase()) {
    if (!event.repeat) toggleSymmetry();
    event.preventDefault();
    return;
  }
  const tool = TOOLS.find((item) => item.kind === 'add' && item.key.toLowerCase() === key);
  if (tool && !event.repeat) {
    addLayer(tool.id);
    event.preventDefault();
    return;
  }
  const mode = { 1: '3d', 2: '2d', 3: 'split' }[key];
  if (mode) setViewMode(viewport, mode);
}

function bindUi() {
  renderToolbar(toolbar, { onAdd: addLayer, onMode: setTool, onSymmetry: toggleSymmetry });
  bindPaint3d(pane3d, canvas3d, { getViewer: () => viewer, paint: paintTool });
  bindAddMenu(document.getElementById('add-menu'), layerButtons.get('add'),
    ADDABLE.map((type) => [type, type === 'image' ? 'Imagen (PNG o JPG)…' : LAYER_TYPE_NAMES.get(type)]),
    addLayer);
  for (const action of ['duplicate', 'up', 'down', 'delete']) {
    layerButtons.get(action).addEventListener('click', () => layerAction(action));
  }
  imageInput.addEventListener('change', () => {
    const file = imageInput.files[0];
    if (file) addImage(file);
  });
  for (const btn of mapButtons) btn.addEventListener('click', () => setTarget(btn.dataset.map));
  undoButton.addEventListener('click', undo);
  redoButton.addEventListener('click', redo);
  document.querySelector('[data-action="zoom-in"]').addEventListener('click', () => view2d.zoomBy(1.25));
  document.querySelector('[data-action="zoom-out"]').addEventListener('click', () => view2d.zoomBy(0.8));
  document.querySelector('[data-action="zoom-fit"]').addEventListener('click', () => view2d.fit());
  bindViewport(viewport, {
    onMode: (mode) => setViewMode(viewport, mode),
    onPreset: (preset) => viewer?.setView(preset === 'three-quarter' ? '3q' : preset),
  });
  document.addEventListener('keydown', onKey);

  bindDialogs(document);
  bindExport(exportDialog, { initialId: recall('customer'), onExport });
  carButton.addEventListener('click', () => {
    fillCarList(carDialog.querySelector('[data-field="car-list"]'), cars, car?.key);
  });
  carDialog.querySelector('[data-car-action]').addEventListener('click', () => {
    const checked = carDialog.querySelector('input[name="car"]:checked');
    const entry = cars.find((item) => item.key === checked?.value);
    carDialog.close();
    if (entry && entry.key !== car?.key) {
      app.errors.length = 0;
      openCar(entry);
    }
  });

  window.addEventListener('error', (event) => fail(`Fallo inesperado: ${event.message}`));
  window.addEventListener('unhandledrejection', (event) => {
    fail(`Fallo inesperado: ${event.reason?.message ?? event.reason}`);
  });
}

async function start() {
  bindUi();
  setBusy(true);
  try {
    viewer = createViewer(canvas3d);
  } catch (_e) {
    showViewerError('No se puede mostrar el 3D: este navegador no tiene WebGL activo. La plantilla 2D funciona.');
  }
  try {
    const response = await fetch('/models/index.json');
    if (!response.ok) throw new Error(`respuesta ${response.status}`);
    const index = await response.json();
    cars = (Array.isArray(index?.cars) ? index.cars : []).filter(validEntry);
    if (!cars.length) throw new Error('la lista está vacía');
  } catch (e) {
    fail(`No se pudo leer la lista de coches (${e.message}). Genera los modelos con tools/datdec.py.`);
    return;
  }
  carButton.disabled = false;
  const last = recall('car');
  await openCar(cars.find((entry) => entry.key === last) ?? cars[0]);
}

start();
