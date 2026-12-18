// Arranque: une la interfaz (ui/) con el documento (editor/), el visor (viewer/) y la E/S (io/).

import { createStore, createEmptyDoc, nextLayerId, canAddLayer, LAYER_LIMIT_MESSAGE } from './editor/store.js';
import { FONTS, LAYER_TYPE_NAMES, SPEC_BASE_FILE, patternFile, swatchOf } from './editor/layers.js';
import { createCompositor } from './editor/compositor.js';
import { ensureDocFonts, requestTextFont } from './editor/fonts.js';
import { splitDecalDoc } from './editor/decal.js';
import { createRenderLoop } from './editor/scheduler.js';
import { createTextMeasurer } from './editor/hittest.js';
import { createViewer } from './viewer/viewer.js';
import { decodeTGA, encodeTGA } from './io/tga.js';
import { encodeZip } from './io/zip.js';
import { exportNames, readFile, saveBytes, saveFiles } from './io/files.js';
import { packProject, unpackProject } from './io/project.js';
import { openAutosave } from './io/autosave.js';
import { openModelStore } from './io/model-store.js';
import { readModelFiles } from './io/model-file.js';
import { buildParts } from './editor/parts-map.js';
import { createDocCodec, recoverDocument, sameLayers, projectFileName } from './editor/document-io.js';
import { createAutosaver } from './editor/autosaver.js';
import { loadTemplate } from './ui/templates.js';
import { readImage, tgaCanvas } from './ui/image-import.js';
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
import { bindDialogs, bindExport, bindImport, confirmDialog, fillCarList } from './ui/dialogs.js';
import { setText, token } from './ui/dom.js';
import { createAlerts } from './ui/alerts.js';
import { rangeNumber } from './ui/range-number.js';
import { createSideTabs } from './ui/side-tabs.js';
import { createDesignTab, designName, isAutoDesignName } from './ui/design-tab.js';
import { createCoverageView } from './ui/coverage-view.js';
import { createFinishActions } from './ui/finish-actions.js';
import { FINISHES, finishIdFor } from './editor/finishes.js';
import { layerBox } from './editor/hittest.js';
import { centerPatch } from './editor/align.js';
import { pieceAt, pieceCenter, parseParts } from './editor/parts.js';
import { createPlacement } from './ui/placement.js';
import { createInsert, isTyping, halfTurn, turnPatch } from './ui/insert.js';
import { createNumberDialog } from './ui/number-dialog.js';
import { bindModelDialog, createModelProgress } from './ui/model-dialog.js';
import { bindOrbitKeys } from './ui/viewport.js';
import { attachTooltip, createHelpTip } from './ui/tooltips.js';
import { createHintLine, hintFor } from './ui/hint-line.js';
import { TOOLTIPS, HELP } from './ui/help-texts.js';
import { createTour } from './ui/tour.js';
import { tourSteps } from './ui/tour-steps.js';
import { createDecals, decalLayer, DECAL_MAX_SIDE } from './ui/decals.js';

const KEY_RE = /^[a-z0-9_-]{1,32}$/;
const MODEL_PATH = /^[a-z0-9_-]+\/[a-z0-9_-]+\.glb$/;
const MODEL_STORE_UNAVAILABLE = 'Este navegador no deja guardar el modelo 3D: tendrás que importarlo cada vez.';
const PAINT_COLORS = ['#c8102e', '#f2f2ee', '#15181e'];
// Colores de las capas nuevas en el mapa de acabado (spec): mate, cromo y brillo.
const SPEC_COLORS = ['matte', 'chrome', 'gloss'].map((id) => FINISHES.find((finish) => finish.id === id).color);
const ADDABLE = ['fill', 'rect', 'ellipse', 'stripes', 'gradient', 'text', 'pattern', 'image'];
const DEFAULT_NAME = 'Diseño sin título';
const OLD_DEFAULT_NAME = 'Livery sin título'; // nombre por defecto de versiones anteriores, ya recordado
const MAX_TGA_BYTES = 4096 * 4096 * 4 + 1024;
const MAX_PROJECT_BYTES = 260 * 1024 * 1024; // algo más que el total que admite unpackProject
const NO_DECAL_MESSAGE = 'No hay logos ni textos para la capa decal';
const GUIDE_ALPHA = 35; // %, opacidad de las guías si no se ha elegido otra
const MODE_KEYS = { 1: '3d', 2: '2d', 3: 'split' };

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
const modelEmpty = document.querySelector('[data-field="model-empty"]');
const modelLoadProgress = createModelProgress(document.querySelector('[data-field="model-load"]'));
const propsBody = document.querySelector('[data-field="props-body"]');
const error3d = document.querySelector('[data-field="viewer-error"]');
const imageInput = document.getElementById('image-file');
const carDialog = document.getElementById('dlg-car');
const exportDialog = document.getElementById('dlg-export');
const carButton = document.querySelector('[data-open-dialog="dlg-car"]');
const exportButton = document.querySelector('[data-open-dialog="dlg-export"]');
const exportCustomer = document.getElementById('export-customer');
const exportNeedId = document.getElementById('export-need-id');
const importDialog = document.getElementById('dlg-import');
const confirmBox = document.getElementById('dlg-confirm');
const importButton = document.querySelector('[data-open-dialog="dlg-import"]');
const saveButton = document.querySelector('[data-action="save"]');
const newButton = document.querySelector('[data-action="new"]');
const openButton = document.querySelector('[data-action="open"]');
const projectInput = document.getElementById('project-file');
const emptyPanel = document.querySelector('[data-field="empty-paint"]');
const guidesMenu = document.getElementById('guides-menu');
const guidesButton = document.querySelector('[data-action="guides"]');
const helpMenu = document.getElementById('help-menu');
const helpButton = document.querySelector('[data-action="help"]');
const alerts = createAlerts(document.querySelector('[data-field="alerts"]'));
const nameInput = document.getElementById('project-name');
const autosaveNote = document.querySelector('[data-field="autosave"]');
const undoButton = document.querySelector('[data-action="undo"]');
const redoButton = document.querySelector('[data-action="redo"]');
const mapButtons = document.querySelectorAll('[data-map]');
const layerButtons = new Map(
  [...document.querySelectorAll('[data-layer-action]')].map((btn) => [btn.dataset.layerAction, btn]));

let cars = [];
let car = null; // entrada de cars.json abierta
let modelFiles = new Map(); // key -> { model, partial } de /models/index.json si hay instalación local
let modelStore = null; // almacén IndexedDB de modelos importados, o null
let modelStoreProblem = MODEL_STORE_UNAVAILABLE;
let modelDialog = null;
let pendingModel = null; // modelo elegido en el diálogo, aún sin guardar
let modelDirty = false; // el visor se ha cambiado desde el diálogo y hay que volver al cancelar
let template = null;
let compositors = null; // { paint, spec }
let store = null;
let viewer = null;
let loadToken = 0;
let modelLoadToken = 0;
let assetCount = 0;
let composed = { paint: null, spec: null };
const watchedFonts = new WeakSet(); // promesas de carga de fuente ya pendientes de recomponer
let toolId = 'select';
const guideState = new Map([['wire', true]]);
let guideAlpha = GUIDE_ALPHA;
let exportForm = null;
const codec = createDocCodec();
let autosaveStore = null;
let autosaver = null; // null sin IndexedDB
let autosaveProblem = null; // código del último fallo, o null
let seenDoc = null; // último documento que se ha visto, para saber cuándo hay cambios
let savedDoc = null; // documento que se puede descartar sin perder nada: el nuevo o el del fichero
let loadingDoc = false;

// Resumen para las pruebas automáticas.
const app = {
  ready: false, car: null, layers: 0, specLayers: 0, revision: 0, errors: [], warnings: [],
  verifyExport, specHasAlpha: false, autosaves: 0, coverage3d: null, coverageMs: null,
  partsCount: 0, modelSource: 'none',
  pieceCenterAt: (x, y) => {
    if (!template?.parts) return null;
    const piece = pieceAt(template.parts, x, y);
    if (!piece) return null;
    const center = pieceCenter(piece);
    return [center.x, center.y];
  },
};
window.__app = app;

const hintLine = createHintLine(statusbar);
let placingHint = null; // texto del modo colocación, o null
let symmetryTip = null;
let tour = null; // lo crea bindUi

function say(message) {
  renderStatus(statusbar, { message });
  hintLine.flash();
}

function fail(message, action) {
  app.errors.push(message);
  alerts.push(message, action);
  renderStatus(statusbar, { message, error: true });
  hintLine.flash({ error: true });
}

const currentHint = () => hintFor({
  tool: toolId,
  target: store ? store.getState().target : 'paint',
  layer: selectedLayer(),
  placing: placingHint,
});

const updateHint = () => hintLine.set(currentHint());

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
        text: 'Texto', font: 'Arial Black', size: 160, weight: 900, x: mid, y: mid,
        rotation: 0, color: c2, align: 'center',
      };
    case 'pattern':
      return { index: template.patterns[0], colors: [...colors] };
    default:
      throw new TypeError(`Tipo de capa no admitido: ${type}`);
  }
}

// Color de las capas nuevas en el mapa que se está editando.
const layerColors = () => (store.getState().target === 'spec' ? SPEC_COLORS : PAINT_COLORS);

let removeCount = 0;

// Quita una capa. Si es de pintura, su copia de acabado `f-<id>` se va en el mismo paso de deshacer.
// Devuelve { copy: boolean } o null si no se ha podido.
function removeLayer(layer, target, coalesce) {
  if (!dispatch({ type: 'removeLayer', id: layer.id, target, coalesce })) return null;
  const id = finishIdFor(layer.id);
  const copy = target === 'paint' && store.getState().doc.spec.layers.some((item) => item.id === id);
  if (copy) dispatch({ type: 'removeLayer', id, target: 'spec', coalesce });
  return { copy };
}

function addLayer(type) {
  if (!app.ready) return;
  placement.cancel();
  if (type === 'image') {
    imageInput.value = '';
    imageInput.click();
    return;
  }
  if (type === 'pattern' && template.patterns.length === 0) {
    fail('Este coche no tiene patrones.');
    return;
  }
  const layer = { type, props: defaultProps(type, car.paintSize, layerColors()) };
  if (type === 'pattern') layer.name = designName(template.patterns, layer.props.index);
  tabs.show('layers');
  if (dispatch({ type: 'addLayer', layer })) say(`Capa añadida: ${LAYER_TYPE_NAMES.get(type)}`);
}

// Añade `image` como capa de imagen del mapa activo. `mode` 'base' sustituye la capa de abajo y la
// estira a toda la plantilla. Con `at` (colocada a mano) va centrada ahí y es más pequeña.
// `options.maxSide` fija el lado mayor en píxeles de plantilla y `options.decal` construye la capa
// con el nombre y el tinte del decal. Devuelve el nombre; lanza si no se puede.
function placeImage(image, fileName, mode = 'layer', at = null, rotation = 0, options = {}) {
  const { doc } = store.getState();
  let pixels = image.width * image.height;
  for (const asset of doc.assets.values()) pixels += asset.image.width * asset.image.height;
  if (pixels > MAX_ASSET_PIXELS) {
    throw new Error('Las imágenes del proyecto superan el máximo. Elimina alguna o usa una más pequeña.');
  }
  const bottom = layersOf(store.getState())[0];
  if (mode === 'base' && bottom?.locked) throw new Error(`«${bottom.name}» está bloqueada. Desbloquéala para sustituirla.`);
  // Antes de añadir el recurso: sin sitio para la capa quedaría huérfano. Sustituir la base no suma capas.
  if (!(mode === 'base' && bottom) && !canAddLayer(doc)) throw new Error(LAYER_LIMIT_MESSAGE);
  do {
    assetCount += 1;
  } while (doc.assets.has(`a${assetCount}`));
  const id = `a${assetCount}`;
  const name = fileName.slice(0, 200);
  tabs.show('layers');
  const size = car.paintSize;
  // Una imagen del tamaño de la plantilla va tal cual; las demás caben en media (un cuarto si se colocan
  // a mano, que suelen ser logos), sin ampliar. Un decal va siempre al tamaño pedido.
  const full = !options.decal && (mode === 'base' || (image.width === size && image.height === size));
  const longest = Math.max(image.width, image.height) || 1;
  const scale = options.maxSide && !full
    ? options.maxSide / longest
    : Math.min(1, (size * (at ? 0.25 : 0.5)) / longest);
  const w = full ? size : Math.max(1, Math.round(image.width * scale));
  const h = full ? size : Math.max(1, Math.round(image.height * scale));
  const centre = full || !at ? { x: size / 2, y: size / 2 } : at;
  const props = { asset: id, x: Math.round(centre.x - w / 2), y: Math.round(centre.y - h / 2), w, h, rotation: full ? 0 : rotation };
  const layer = options.decal
    ? decalLayer(options.decal, {
      asset: id, imageWidth: image.width, imageHeight: image.height, center: at ?? centre,
      maxSide: options.maxSide ?? DECAL_MAX_SIDE,
    })
    : { type: 'image', name, props };
  // Quitar la base y poner la nueva es un solo paso de deshacer.
  const coalesce = `import-${id}`;
  // El recurso, antes: si no cabe, la base sigue en su sitio.
  store.dispatch({ type: 'addAsset', id, image, name, mime: 'image/png' });
  if (mode === 'base' && bottom) removeLayer(bottom, store.getState().target, coalesce);
  store.dispatch({
    type: 'addLayer', coalesce, index: mode === 'base' ? 0 : undefined,
    layer: { id: nextLayerId(store.getState().doc), ...layer },
  });
  return name;
}

async function addImage(file) {
  const token = loadToken;
  try {
    say(`Leyendo «${file.name}»…`);
    const image = await readImage(file);
    if (token !== loadToken) return;
    say(`Imagen añadida: ${placeImage(image, file.name)}`);
  } catch (e) {
    fail(`No se pudo añadir «${file.name}»: ${e.message}`);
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
  if (action === 'delete' && !layer.locked) {
    removeCount += 1;
    const removed = removeLayer(layer, store.getState().target, `delete-${removeCount}`);
    if (removed) say(`Capa eliminada: ${layer.name}${removed.copy ? ' y su acabado' : ''}. Ctrl+Z la recupera.`);
  }
}

function setTarget(target) {
  if (!store || store.getState().target === target) return;
  placement.cancel();
  paintTool.cancel();
  dispatch({ type: 'setTarget', target });
  const top = layersOf(store.getState()).at(-1);
  if (top) dispatch({ type: 'select', id: top.id });
  say(target === 'paint' ? 'Editando el mapa de pintura' : 'Editando el acabado');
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
  const disabled = !axis || (!brushing() && (!layer || layer.locked));
  setSymmetry(toolbar, {
    pressed: axis && (brushing() ? paintTool.options.mirror : Boolean(layer?.mirror)),
    disabled,
  });
  const info = disabled ? TOOLTIPS.symmetryOff : TOOLTIPS.symmetry;
  if (symmetryTip && symmetryTip.info !== info) {
    symmetryTip.info = info;
    symmetryTip.tip.update(info);
  }
}

function toggleSymmetry() {
  if (!app.ready || paintTool.busy()) return;
  if (mirrorAxis() === null) {
    say('Esta plantilla no tiene eje de simetría.');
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

const propsPanel = createPropsPanel(propsBody, {
  getLayer: selectedLayer,
  getTarget: () => store.getState().target,
  patch: (id, patch, gesture) => dispatch({ type: 'updateLayer', id, patch, coalesce: gesture }),
  fonts: FONTS.map((font) => font.id),
  getPatterns: () => template?.patterns ?? [],
  patternName: (layer, index) => (isAutoDesignName(layer.name) ? designName(template.patterns, index) : layer.name),
  flip: (layer) => {
    const props = turnPatch(layer, halfTurn(layer.props.rotation ?? 0), { measureText, assets: store.getState().doc.assets });
    if (dispatch({ type: 'updateLayer', id: layer.id, patch: { props } })) say(`Girada 180°: ${layer.name}`);
  },
  position: {
    place: (layer) => insert.move(layer),
    center: (layer, axis) => {
      const box = layerBox(layer, { measureText, assets: store.getState().doc.assets });
      const props = centerPatch(layer, box, car.paintSize, axis);
      if (!props || Object.entries(props).every(([key, value]) => layer.props[key] === value)) return;
      if (dispatch({ type: 'updateLayer', id: layer.id, patch: { props } })) {
        say(`Centrada en ${axis === 'x' ? 'horizontal' : 'vertical'}: ${layer.name}`);
      }
    },
  },
  finish: {
    options: FINISHES,
    isPaint: (id) => store.getState().doc.layers.some((layer) => layer.id === id),
    of: (id) => finishActions.finishOf(id),
    apply: (layer, id) => {
      if (paintTool.busy()) return;
      finishActions.apply(layer, id);
      tour.notify('finish');
    },
  },
});

const tabs = createSideTabs(document.querySelector('[role="tablist"]'));

const designTab = createDesignTab(document.querySelector('[data-field="gallery"]'), {
  getStore: () => store,
  defaultColors: PAINT_COLORS,
  isReady: () => app.ready && !paintTool.busy(),
  dispatch: (action) => {
    const ok = dispatch(action);
    if (ok) tour.notify('design');
    return ok;
  },
  showPaint: () => setTarget('paint'),
  say,
});

const finishBox = document.querySelector('[data-field="finish-panel"]');
const finishActions = createFinishActions(finishBox, {
  getStore: () => store,
  isReady: () => app.ready && !paintTool.busy(),
  getSelected: selectedLayer,
  dispatch: (action) => {
    const ok = dispatch(action);
    if (ok) tour.notify('finish');
    return ok;
  },
  brushing: () => brushing(),
  setBrushColor: (color) => {
    paintTool.options.color = color;
    toolOptions.sync();
  },
  say,
  fail,
});

const measureText = createTextMeasurer();
const coverage = createCoverageView({
  note: document.querySelector('[data-field="coverage"]'),
  toggle: document.querySelector('[data-action="uncovered"]'),
  warning: document.querySelector('[data-field="layer-3d"]'),
  redraw: () => view2d.requestDraw(),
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
    meta: `${layer.type === 'pattern' && layer.props?.asset ? 'Diseño propio' : (LAYER_TYPE_NAMES.get(layer.type) ?? layer.type)},${Math.round(layer.opacity * 100)} %`,
  })), {
    onSelect: (id) => dispatch({ type: 'select', id }),
    onToggleVisible: (id) => toggle(id, 'visible'),
    onToggleLock: (id) => toggle(id, 'locked'),
  }, { factory: state.target === 'spec' });

  const layer = selectedLayer();
  propsPanel.update(layer);
  designTab.update(state.doc);
  finishBox.hidden = state.target !== 'spec';
  if (state.target === 'spec') finishActions.update();
  coverage.warn(PAINT_TOOLS.has(toolId) ? null : layer, {
    size: car.paintSize, mirrorC: mirrorAxis(), measureText, assets: state.doc.assets,
  });
  renderSymmetry();
  const index = list.indexOf(layer);
  layerButtons.get('duplicate').disabled = !layer;
  layerButtons.get('up').disabled = !layer || index === list.length - 1;
  layerButtons.get('down').disabled = !layer || index === 0;
  layerButtons.get('delete').disabled = !layer || layer.locked;
  emptyPanel.hidden = !(state.target === 'paint' && state.doc.layers.length === 0);
  emptyPanel.querySelector('[data-empty="design"]').disabled = !template.patterns.length;
  undoButton.disabled = !store.canUndo();
  redoButton.disabled = !store.canRedo();
  for (const btn of mapButtons) btn.setAttribute('aria-pressed', String(btn.dataset.map === state.target));
  document.querySelector('[data-field="spec-hint"]').hidden = state.target !== 'spec';

  app.layers = state.doc.layers.length;
  app.specLayers = state.doc.spec.layers.length;
  app.revision = state.revision;
  updateHint();
  tour?.refresh();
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

// Pide cargar las fuentes web de los textos visibles y, al terminar alguna, vuelve a componer.
function requestTextFonts(doc) {
  for (const list of [doc?.layers, doc?.spec?.layers]) {
    if (!Array.isArray(list)) continue;
    for (const layer of list) {
      if (!layer || !layer.visible || layer.type !== 'text') continue;
      const promise = requestTextFont(layer.props?.font, layer.props?.weight);
      if (!promise || watchedFonts.has(promise)) continue;
      watchedFonts.add(promise);
      promise.then(() => {
        composed = { paint: null, spec: null };
        renderLoop.request();
        view2d.requestDraw();
        if (app.ready) renderPanels();
      });
    }
  }
}

// Redibuja los mapas cuyas capas hayan cambiado y avisa al visor.
function compose() {
  if (!store || !compositors) return;
  const current = store.getState();
  // Con un trazo a medias se compone lo pintado hasta ahora, sin tocar el documento.
  const state = paintTool.preview(current) ?? current;
  requestTextFonts(state.doc);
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
  measureText,
  getSize: () => car?.paintSize ?? 2048,
  getMirrorAxis: mirrorAxis,
  getParts: () => template?.parts ?? null,
  redraw: () => view2d.requestDraw(),
});

function setTool(id) {
  placement.cancel();
  paintTool.cancel();
  toolId = id;
  const painting = PAINT_TOOLS.has(id);
  if (!painting) transformTool.setTool(id);
  setActiveTool(toolbar, id);
  toolOptions.show(id);
  propsBody.hidden = painting;
  if (painting) tabs.show('layers'); // ahí están las opciones de la herramienta
  pane2d.classList.toggle('is-painting', painting);
  pane3d.classList.toggle('is-painting', painting);
  if (store) renderPanels();
  view2d.requestDraw();
  updateHint();
  say(currentHint());
}

// La vista 2D usa una sola herramienta: reparte entre la de colocar, la de pintar y la de seleccionar.
const activeTool = () => {
  if (placement.active()) return placement.tool;
  return paintTool.active() ? paintTool : transformTool;
};
const canvasTool = {
  down: (screen, view, event) => activeTool().down(screen, view, event),
  cursorFor: (screen, view) => activeTool().cursorFor(screen, view),
  key: (event) => activeTool() === transformTool && transformTool.key(event),
  wantsHover: () => activeTool() === paintTool,
  drawOverlay(ctx, view, pointer) {
    drawMirrorAxis(ctx, view);
    activeTool().drawOverlay(ctx, view, pointer);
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
    const hatch = coverage.overlay(placement.active());
    if (hatch) overlays.push({ image: hatch, alpha: 1 });
    for (const guide of GUIDES) {
      const file = template.fileOf(guide.id);
      if (!file || !guideState.get(guide.id)) continue;
      const image = template.get(file);
      if (image) overlays.push({ image, alpha: guideAlpha / 100 });
    }
    return { size: car.paintSize, source: compositors[store.getState().target].canvas, overlays };
  },
  onZoom: (zoom) => renderStatus(statusbar, { zoom }),
  onPointer: (pointer) => renderStatus(statusbar, { pointer }),
  tool: canvasTool,
});

// ---------- Colocar: logo, número, texto, soltar y pegar ----------

const placement = createPlacement({
  viewport,
  getViewer: () => viewer,
  view2d,
  say,
  onChange: (hint) => {
    placingHint = hint;
    updateHint();
    tour.setSuspended('placement', hint !== null);
  },
});

const insert = createInsert({
  viewport,
  placement,
  view2d,
  measureText,
  numberDialog: createNumberDialog(document.getElementById('dlg-number')),
  logoInput: document.getElementById('logo-file'),
  getViewer: () => viewer,
  getStore: () => store,
  getCar: () => car,
  getTemplate: () => template,
  getPaintCanvas: () => compositors.paint.canvas,
  generation: () => loadToken,
  isReady: () => app.ready && !paintTool.busy(),
  prepare: () => {
    placement.cancel();
    if (toolId !== 'select') setTool('select');
  },
  dispatch,
  placeImage: (image, name, at, rotation) => placeImage(image, name, 'layer', at, rotation),
  covered: (x, y) => coverage.covers(x, y, car.paintSize),
  color: () => layerColors()[1],
  layerAdded: (type) => {
    if (type === 'image') tour.notify('logo');
    if (type === 'number') tour.notify('number');
    tabs.show('layers');
    // Un texto recién puesto se escribe ya; lo demás deja el foco en la vista, para las flechas.
    const field = type === 'text' ? propsBody.querySelector('input.input[maxlength="200"]') : null;
    if (field) field.select();
    else (canvas2d.clientWidth ? canvas2d : canvas3d).focus({ preventScroll: true });
  },
  recall,
  remember,
  say,
  fail,
});

// ---------- Decals de la librería ----------

function decalCenter() {
  const size = car.paintSize;
  const rect = canvas2d.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    const point = view2d.clientToDoc(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (point && point.x >= 0 && point.y >= 0 && point.x <= size && point.y <= size) return point;
  }
  return { x: size / 2, y: size / 2 };
}

const decals = createDecals({
  dialog: document.getElementById('dlg-decals'),
  isReady: () => app.ready && !paintTool.busy(),
  generation: () => loadToken,
  addDecal: (image, decal) => placeImage(image, decal.name, 'layer', decalCenter(), 0, {
    maxSide: DECAL_MAX_SIDE,
    decal,
  }),
  added: (name) => {
    tabs.show('layers');
    say(`Decal añadido: ${name}`);
    (canvas2d.clientWidth ? canvas2d : canvas3d).focus({ preventScroll: true });
  },
});

function openDecals() {
  if (!app.ready || paintTool.busy()) return;
  placement.cancel();
  paintTool.cancel();
  decals.open();
}

// ---------- Proyecto y autoguardado ----------

const livery = () => nameInput.value.trim() || DEFAULT_NAME;

function recalledName(key) {
  const name = recall(`name.${key}`).slice(0, 60);
  return !name || name === OLD_DEFAULT_NAME ? DEFAULT_NAME : name;
}

function setLivery(name) {
  nameInput.value = name.slice(0, 60) || DEFAULT_NAME;
  remember(`name.${car.key}`, nameInput.value);
}

const unsaved = () => Boolean(store && savedDoc) && !sameLayers(store.getState().doc, savedDoc);

const AUTOSAVE_MESSAGES = {
  autosave_unavailable: 'Sin autoguardado en este navegador. Guarda el proyecto para no perder el trabajo.',
  autosave_too_big: 'El proyecto no cabe en el autoguardado. Guárdalo en un fichero.',
};

// El aviso queda fijo en la barra de estado hasta que un guardado vuelva a salir bien.
function autosaveFailed(e) {
  const code = e?.code ?? 'autosave_error';
  const message = AUTOSAVE_MESSAGES[code] ?? `No se pudo autoguardar: ${e?.message ?? e}`;
  autosaveNote.hidden = false;
  autosaveNote.title = message;
  if (autosaveProblem !== code) say(message);
  autosaveProblem = code;
}

async function startAutosave() {
  try {
    autosaveStore = await openAutosave();
  } catch (e) {
    autosaveFailed(e);
    return;
  }
  autosaver = createAutosaver({
    save: async (key, doc) => autosaveStore.save(key, await codec.serialize(doc)),
    isBusy: () => paintTool.busy(),
    onSaved: () => {
      app.autosaves += 1;
      autosaveProblem = null;
      autosaveNote.hidden = true;
    },
    onError: autosaveFailed,
  });
}

/** El trabajo autoguardado del coche, o null. */
async function recover(entry) {
  if (!autosaveStore) return null;
  try {
    return await recoverDocument(autosaveStore, codec, entry.key, entry.paintSize);
  } catch (e) {
    const { copyKey } = e;
    fail(`No se pudo recuperar el trabajo autoguardado de ${entry.name}: ${e.message}`,
      copyKey ? { label: 'Descargar copia', run: () => downloadCopy(copyKey) } : null);
    return null;
  }
}

async function downloadCopy(copyKey) {
  try {
    const { name, bytes } = await autosaveStore.exportCopy(copyKey);
    say(await saveBytes(name, bytes, 'application/zip') ? `Copia descargada: ${name}` : 'Descarga cancelada');
  } catch (e) {
    fail(`No se pudo descargar la copia: ${e.message}`);
  }
}

function recoveredMessage(savedAt) {
  const date = new Date(savedAt);
  const two = (n) => String(n).padStart(2, '0');
  return `Recuperado el trabajo del ${two(date.getDate())}-${two(date.getMonth() + 1)} ` +
    `a las ${two(date.getHours())}:${two(date.getMinutes())}`;
}

// Pone un documento entero en el editor (sin historial de deshacer).
function showDoc(doc) {
  loadingDoc = true;
  if (store) {
    store.dispatch({ type: 'load', doc });
  } else {
    store = createStore(doc);
    store.subscribe((state) => {
      renderPanels();
      renderLoop.request();
      if (loadingDoc || state.doc === seenDoc) return;
      seenDoc = state.doc;
      autosaver?.schedule(state.doc.car, state.doc);
    });
  }
  const top = store.getState().doc.layers.at(-1);
  store.dispatch({ type: 'select', id: top?.id ?? null });
  seenDoc = store.getState().doc;
  loadingDoc = false;
}

async function saveProject() {
  if (!app.ready || paintTool.busy()) return;
  const { doc } = store.getState();
  const name = projectFileName(livery());
  saveButton.disabled = true;
  try {
    say('Guardando el proyecto…');
    const { project, assets } = await codec.serialize(doc);
    const saved = await saveBytes(name, await packProject(project, assets), 'application/zip');
    if (saved && doc.car === car.key) savedDoc = doc;
    say(saved ? `Proyecto guardado: ${name}` : 'Guardado cancelado');
  } catch (e) {
    fail(`No se pudo guardar el proyecto: ${e.message}`);
  } finally {
    saveButton.disabled = !app.ready;
  }
}

// Deja el coche abierto con su documento de partida, sin selección ni historial. El modelo 3D importado no se toca.
async function newProject() {
  if (!app.ready || paintTool.busy()) return;
  if (unsaved() && !(await confirmDialog(confirmBox, {
    title: 'Nuevo proyecto',
    message: '¿Empezar un proyecto nuevo? Se quitarán todas las capas de este coche. ' +
      'Si quieres conservar el diseño, guárdalo antes con «Guardar proyecto».',
    accept: 'Empezar de nuevo',
  }))) return;
  if (!app.ready || paintTool.busy()) return;
  app.errors.length = 0;
  alerts.clear();
  placement.cancel();
  paintTool.cancel();
  propsPanel.reset();
  paintTool.forget();
  showDoc(defaultDoc(car, template.patterns, template.patternColors));
  store.dispatch({ type: 'select', id: null });
  savedDoc = store.getState().doc;
  setLivery(DEFAULT_NAME);
  autosaver?.schedule(car.key, store.getState().doc);
  renderPanels();
  compose();
  say('Proyecto nuevo');
}

// Valida y decodifica todo antes de tocar nada. Devuelve false si la persona no quiere sustituir.
async function openProject(file) {
  const { project, assets } = await unpackProject(await readFile(file, MAX_PROJECT_BYTES));
  const entry = cars.find((item) => item.key === project.car);
  if (!entry) throw new Error(`el proyecto es de un coche que no está disponible (${project.car}).`);
  if (project.size !== entry.paintSize) {
    throw new Error(`el proyecto mide ${project.size} px y la plantilla del coche, ${entry.paintSize} px.`);
  }
  const doc = await codec.deserialize(project, assets);

  // Lo que se perdería: lo que hay en pantalla y, si es de otro coche, lo autoguardado de ese coche.
  let warning = unsaved() ? `El diseño actual de ${car.name} tiene cambios sin guardar en un fichero.` : '';
  if (entry.key !== car.key) {
    await autosaver?.flush();
    const records = await autosaveStore?.list().catch(() => []);
    if (records?.some((record) => record.key === entry.key)) {
      warning = `Se sustituirá el diseño autoguardado de ${entry.name}.`;
    } else if (autosaver && !autosaveProblem) {
      warning = ''; // lo actual queda autoguardado con su coche
    }
  }
  if (warning && !(await confirmDialog(confirmBox, {
    title: 'Abrir proyecto', message: `${warning} ¿Abrir «${file.name}» de todos modos?`, accept: 'Abrir',
  }))) return false;

  app.errors.length = 0;
  alerts.clear();
  const name = file.name.replace(/\.skinproj$/i, '');
  if (!(await openCar(entry, doc))) throw new Error('no se pudo cargar el coche del proyecto.');
  setLivery(name);
  say(`Proyecto abierto: ${name}`);
  return true;
}

async function importImage(file, mode) {
  const token = loadToken;
  let image;
  if (file.name.toLowerCase().endsWith('.tga')) {
    const pixels = decodeTGA(await readFile(file, MAX_TGA_BYTES), { maxSide: 4096 });
    image = tgaCanvas(pixels, { target: store.getState().target, mode });
  } else {
    image = await readImage(file);
  }
  if (token !== loadToken) return false;
  say(`Importado: ${placeImage(image, file.name, mode)}`);
  return true;
}

async function onImport(file, mode) {
  if (!app.ready) throw new Error('el coche todavía se está cargando.');
  paintTool.cancel();
  try {
    return await (mode === 'project' ? openProject(file) : importImage(file, mode));
  } catch (e) {
    fail(`No se pudo ${mode === 'project' ? 'abrir el proyecto' : 'importar'}: ${e.message}`);
    throw e;
  }
}

async function changeCar(entry) {
  await autosaver?.flush();
  const atRisk = unsaved() && (!autosaver || autosaveProblem);
  if (atRisk && !(await confirmDialog(confirmBox, {
    title: 'Cambiar de coche',
    message: `No se ha podido autoguardar el diseño de ${car.name} y se perderá. Guarda antes el proyecto.`,
    accept: 'Cambiar y descartar',
  }))) return;
  app.errors.length = 0;
  alerts.clear();
  openCar(entry);
}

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
  importButton.disabled = busy;
  newButton.disabled = busy;
  openButton.disabled = busy;
  saveButton.disabled = busy;
  viewport.setAttribute('aria-busy', String(busy));
}

function showViewerError(message) {
  error3d.textContent = message;
  error3d.hidden = false;
  fail(message);
}

function defaultDoc(entry, patterns, patternColors) {
  const doc = createEmptyDoc(entry.key, entry.paintSize);
  const base = { id: 'l1', visible: true, locked: false, opacity: 1, blend: 'source-over' };
  const firstColors = patternColors?.get?.(patterns[0]) ?? PAINT_COLORS;
  doc.layers.push(patterns.length
    ? { ...base, name: designName(patterns, patterns[0]), type: 'pattern', props: { index: patterns[0], colors: [...firstColors] } }
    : { ...base, name: 'Base', type: 'fill', props: { color: PAINT_COLORS[0] } });
  return doc;
}

// Abre un coche con `incoming` (un proyecto ya validado) o, si no, con su autoguardado o uno nuevo.
// Devuelve true si el documento ha quedado puesto.
async function openCar(entry, incoming = null) {
  const token = ++loadToken;
  const previousKey = car?.key;
  const errorsBefore = app.errors.length;
  app.ready = false;
  setBusy(true);
  modelLoadProgress.reset();
  placement.cancel();
  paintTool.cancel();
  say(`Cargando ${entry.name}…`);
  try {
    await autosaver?.flush();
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
    // También con un proyecto entrante: un autoguardado ilegible se aparta antes de escribir encima.
    const autosaved = await recover(entry);
    const recovered = incoming ? null : autosaved;
    if (token !== loadToken) return false;

    coverage.clear();
    app.coverage3d = null;
    app.coverageMs = null;
    car = entry;
    template = nextTemplate;
    app.partsCount = template.parts?.pieces.length ?? 0;
    const options = { size: entry.paintSize, getTemplateImage: template.get, mirrorAxis: mirrorAxis() };
    compositors = { paint: createCompositor(options), spec: createCompositor(options) };
    composed = { paint: null, spec: null };
    propsPanel.reset();
    paintTool.forget();
    const fresh = defaultDoc(entry, template.patterns, template.patternColors);
    showDoc(incoming ?? recovered?.doc ?? fresh);
    // Lo recuperado cuenta como sin guardar si no es el diseño de partida.
    savedDoc = recovered ? createStore(fresh).getState().doc : store.getState().doc;
    if (incoming) autosaver?.schedule(entry.key, store.getState().doc);
    nameInput.value = recalledName(entry.key);
    toolOptions.show(toolId);
    renderPanels();
    compose();
    view2d.fit();
    renderGuideButtons();
    designTab.load(entry.template, template.patterns, template.patternColors);
    designTab.update(store.getState().doc);
    tabs.show(incoming || recovered || PAINT_TOOLS.has(toolId) ? 'layers' : 'design');
    setText(document, 'car-name', entry.name);
    exportForm.reset(recall(`ownNumber.${entry.key}`) === '1', paintPath(entry), recall(`decal.${entry.key}`) === '1');
    renderStatus(statusbar, { size: { w: entry.paintSize, h: entry.paintSize } });
    remember('car', entry.key);
    app.car = entry.key;
    app.specHasAlpha = Boolean(template.fileOf('specAlpha'));

    app.modelSource = 'none';
    if (viewer) {
      viewer.setPaintSource(compositors.paint.canvas);
      viewer.setSpecSource(compositors.spec.canvas);
      let record = null;
      if (modelStore) {
        try {
          record = await modelStore.get(entry.key);
        } catch (e) {
          fail(e.message);
          record = null;
        }
        if (token !== loadToken) return false;
      }
      let loadBarActive = false;
      try {
        let modelPartial = false;
        if (record) {
          loadBarActive = true;
          modelLoadProgress.reset();
          await modelLoadProgress.step('Cargando el modelo…', 20);
          if (token !== loadToken) return false;
          const source = record.format === 'obj'
            ? { kind: 'obj', text: new TextDecoder().decode(record.bytes) }
            : { kind: 'glb', bytes: new Uint8Array(record.bytes) };
          await modelLoadProgress.step('Montando el 3D…', 55);
          if (token !== loadToken) return false;
          await viewer.loadCar(entry, source, { paint: record.paint });
          if (token !== loadToken) return false;
          error3d.hidden = true;
          modelEmpty.hidden = true;
          app.modelSource = 'imported';
          let parts = parseParts(record.parts);
          if (parts && parts.size !== entry.paintSize) parts = null;
          if (!parts) {
            parts = buildParts(viewer.getPaintPrimitives(), entry.paintSize);
            try {
              await modelStore.put({
                key: record.key,
                name: record.name,
                format: record.format,
                bytes: record.bytes,
                paint: record.paint,
                parts,
                savedAt: record.savedAt,
              });
            } catch (e) {
              fail(e.message);
            }
          }
          template.parts = parts;
          app.partsCount = parts.pieces.length;
          await modelLoadProgress.step('Montando el 3D…', 100);
        } else if (modelFiles.has(entry.key)) {
          const local = modelFiles.get(entry.key);
          modelPartial = Boolean(local.partial);
          await viewer.loadCar({ ...entry, model: local.model, partial: modelPartial }, null);
          if (token !== loadToken) return false;
          error3d.hidden = true;
          modelEmpty.hidden = true;
          app.modelSource = 'local';
          app.partsCount = template.parts?.pieces.length ?? 0;
        } else {
          viewer.clearCar();
          error3d.hidden = true;
          modelEmpty.hidden = false;
          app.partsCount = template.parts?.pieces.length ?? 0;
        }
        if (app.modelSource !== 'none') {
          const seen = coverage.load(viewer, { partial: modelPartial });
          if (seen) {
            app.coverage3d = seen.fraction;
            app.coverageMs = seen.ms;
            renderPanels(); // el aviso de la capa seleccionada ya puede calcularse
          }
        }
      } catch (e) {
        if (loadBarActive && token === loadToken) modelLoadProgress.hide();
        if (token !== loadToken) return false;
        app.modelSource = 'none';
        showViewerError(e.message);
      } finally {
        if (loadBarActive && token === loadToken) modelLoadProgress.hide();
      }
    }
    app.ready = true;
    setBusy(false);
    if (previousKey && entry.key !== previousKey) tour.notify('car');
    if (app.errors.length === errorsBefore) say(recovered ? recoveredMessage(recovered.savedAt) : `${entry.name}: listo`);
    return true;
  } catch (e) {
    if (token !== loadToken) return false;
    fail(e.message);
    // Se deja cambiar de coche aunque este haya fallado.
    app.ready = Boolean(car);
    setBusy(!car);
    return false;
  }
}

function validEntry(entry) {
  return KEY_RE.test(entry?.key) && KEY_RE.test(entry.template) && typeof entry.name === 'string' &&
    Number.isInteger(entry.paintSize) && entry.paintSize >= 512 && entry.paintSize <= 4096;
}

// ---------- Modelo 3D importado ----------

function copyBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes.slice(0);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function onModelOpen() {
  if (!car || !modelDialog) return;
  const entry = car;
  pendingModel = null;
  modelDirty = false;
  let hasSaved = false;
  if (modelStore) {
    try {
      hasSaved = Boolean(await modelStore.get(entry.key));
    } catch (e) {
      fail(e.message);
      hasSaved = false;
    }
  }
  if (car !== entry) return;
  modelDialog.open({ carName: entry.name, hasSaved });
}

async function onModelFiles(files, progress) {
  if (!car || !viewer) throw new Error('el coche todavía se está cargando.');
  const entry = car;
  const token = ++modelLoadToken;
  pendingModel = null;
  const pending = await readModelFiles(files, {
    onRead: (fraction) => progress?.read?.(fraction),
    onCheck: async () => {
      progress?.read?.(1);
      await progress?.stage?.('check');
    },
  });
  if (token !== modelLoadToken || car !== entry) return;
  await progress?.stage?.('mount');
  if (token !== modelLoadToken || car !== entry) return;
  const source = pending.format === 'obj'
    ? { kind: 'obj', text: new TextDecoder().decode(pending.bytes) }
    : { kind: 'glb', bytes: pending.bytes };
  const info = await viewer.loadCar(entry, source, {});
  if (token !== modelLoadToken || car !== entry) return;
  await progress?.stage?.('parts');
  if (token !== modelLoadToken || car !== entry) return;
  pendingModel = pending;
  modelDirty = true;
  modelDialog.showParts(info.materials);
}

function onModelToggle(names) {
  viewer?.setPaintMaterials(names);
}

async function onModelSave(names) {
  if (!car || !viewer || !pendingModel) throw new Error('Elige primero un modelo 3D.');
  const entry = car;
  const parts = buildParts(viewer.getPaintPrimitives(), entry.paintSize);
  if (!modelStore) {
    template.parts = parts;
    app.partsCount = parts.pieces.length;
    app.modelSource = 'imported';
    error3d.hidden = true;
    modelEmpty.hidden = true;
    const seen = coverage.load(viewer, { partial: false });
    if (seen) {
      app.coverage3d = seen.fraction;
      app.coverageMs = seen.ms;
      renderPanels();
    }
    modelDirty = false;
    throw new Error(modelStoreProblem);
  }
  await modelStore.put({
    key: entry.key,
    name: pendingModel.name,
    format: pendingModel.format,
    bytes: copyBuffer(pendingModel.bytes),
    paint: names.slice(),
    parts,
    savedAt: Date.now(),
  });
  pendingModel = null;
  modelDirty = false;
  await openCar(entry);
}

async function onModelRemove() {
  if (!car) return;
  if (!modelStore) throw new Error(modelStoreProblem);
  const entry = car;
  pendingModel = null;
  modelDirty = false;
  await modelStore.remove(entry.key);
  await openCar(entry);
}

async function onModelCancel() {
  pendingModel = null;
  if (!modelDirty || !car) return;
  modelDirty = false;
  await openCar(car);
}

// ---------- Exportación ----------

// Espera a las imágenes de la plantilla que usa el mapa: nunca se exporta con una capa de menos.
// Con un estado filtrado y otro compositor (el decal) no se toca el lienzo del visor.
async function canvasImage(target, { state = store.getState(), compositor = compositors[target], composeFirst = true } = {}) {
  const layers = target === 'spec' ? state.doc.spec.layers : state.doc.layers;
  const files = layers.filter((layer) => layer.visible && layer.type === 'pattern')
    .map((layer) => patternFile(layer.props.index));
  if (target === 'spec') files.push(SPEC_BASE_FILE);
  await Promise.all([
    ensureDocFonts(state.doc),
    ...files.map((file) => template.ensure(file)),
  ]);
  if (composeFirst) compose();
  const warnings = compositor.render(state, target);
  if (warnings.length) throw new Error(`hay una capa que no se puede dibujar. ${warnings[0].message}`);
  return compositor.canvas.getContext('2d').getImageData(0, 0, car.paintSize, car.paintSize);
}

// El alfa del spec no pasa por el canvas (perdería el color donde es 0): sale de spec_alpha.png.
// El decal siempre sale con alfa: es lo que hace que se vea la pintura debajo.
async function exportImage(target, options = {}) {
  const alphaFile = target === 'spec' ? template.fileOf('specAlpha') : null;
  const alphaImage = alphaFile ? await template.ensure(alphaFile) : null;
  const size = car.paintSize;
  const image = await canvasImage(target, options);
  if (alphaImage) {
    const scratch = document.createElement('canvas');
    scratch.width = size;
    scratch.height = size;
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(alphaImage, 0, 0, size, size);
    const gray = ctx.getImageData(0, 0, size, size).data;
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = gray[i - 3];
  }
  return { image, alpha: Boolean(alphaImage) || target === 'decal' };
}

async function tgaBytes(target, options) {
  const { image, alpha } = await exportImage(target, options);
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

// Carpeta de pintura de iRacing en Windows, o null si no se conoce la del coche.
function paintPath(entry) {
  return entry.paintFolder ? `Documentos\\iRacing\\paint\\${entry.paintFolder}\\` : null;
}

async function exportFiles(names) {
  const state = store.getState();
  const needsDecal = Boolean(names.decal) && splitDecalDoc(state.doc).hasDecal;
  if (!needsDecal) {
    return [
      { name: names.paint, bytes: await tgaBytes('paint'), mime: 'image/x-tga' },
      { name: names.spec, bytes: await tgaBytes('spec'), mime: 'image/x-tga' },
    ];
  }
  const split = splitDecalDoc(state.doc);
  const scratch = createCompositor({ size: car.paintSize, getTemplateImage: template.get, mirrorAxis: mirrorAxis() });
  const files = [
    {
      name: names.paint,
      bytes: await tgaBytes('paint', {
        state: { ...state, doc: split.paintDoc }, compositor: scratch, composeFirst: false,
      }),
      mime: 'image/x-tga',
    },
    { name: names.spec, bytes: await tgaBytes('spec'), mime: 'image/x-tga' },
    {
      name: names.decal,
      bytes: await tgaBytes('decal', {
        state: { ...state, doc: split.decalDoc }, compositor: scratch, composeFirst: false,
      }),
      mime: 'image/x-tga',
    },
  ];
  return files;
}

// Sin ningún await antes de saveFiles: el selector de carpeta necesita la activación del clic.
async function onExport(kind, customerId, ownNumber, decal = false) {
  if (!app.ready) throw new Error('el coche todavía se está cargando.');
  const names = exportNames(customerId, { ownNumber, decal });
  const hasDecal = Boolean(decal) && splitDecalDoc(store.getState().doc).hasDecal;
  const emitted = hasDecal ? [names.paint, names.spec, names.decal] : [names.paint, names.spec];
  const path = paintPath(car);
  // Con ruta conocida no se repite en la frase: está en el cuadro de debajo.
  const where = path ? 'la carpeta de abajo' : 'la carpeta de tu coche, dentro de Documentos\\iRacing\\paint\\';
  remember('customer', customerId);
  let message;
  let saved;
  if (kind === 'zip') {
    const name = `skin_${car.key}_${customerId}.zip`;
    const entries = (await exportFiles(names)).map((file) => ({ name: file.name, data: file.bytes }));
    saved = await saveBytes(name, encodeZip(entries), 'application/zip');
    message = `ZIP guardado: ${name}. Para probarlo, copia sus ${emitted.length} ficheros a ${where} y pulsa Ctrl+R en el simulador.`;
  } else {
    const result = await saveFiles(() => exportFiles(names), {
      confirmOverwrite: (existing) => confirmDialog(confirmBox, {
        title: 'Sobrescribir ficheros',
        message: `En la carpeta elegida ya existe: ${existing.join(', ')}. ¿Sustituirlo?`,
        accept: 'Sustituir',
      }),
    });
    saved = result.saved;
    message = result.how === 'directory'
      ? `Guardados en la carpeta elegida. Comprueba que es ${where} y pulsa Ctrl+R en el simulador.`
      : `Copia estos ${emitted.length} ficheros a ${where} y pulsa Ctrl+R en el simulador.`;
  }
  if (!saved) {
    say('Exportación cancelada');
    return { message: 'Exportación cancelada', path: null };
  }
  const missingDecal = Boolean(decal) && !hasDecal;
  if (missingDecal) {
    alerts.push(NO_DECAL_MESSAGE);
    message = `${message} ${NO_DECAL_MESSAGE}.`;
  }
  tour.notify('export');
  const listed = emitted.length === 2
    ? `${emitted[0]} y ${emitted[1]}`
    : `${emitted.slice(0, -1).join(', ')} y ${emitted[emitted.length - 1]}`;
  say(kind === 'zip' ? 'Exportado el ZIP' : `Exportado: ${listed}`);
  return { message, path };
}

// ---------- Arranque ----------

function onKey(event) {
  if (!app.ready || document.querySelector('dialog[open]')) return;
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (!event.repeat) saveProject();
    return;
  }
  const target = event.target;
  if (isTyping(target)) return;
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
  const tool = TOOLS.find((item) => item.kind === 'add' && item.key && item.key.toLowerCase() === key);
  if (tool && !event.repeat) {
    addFromToolbar(tool.id);
    event.preventDefault();
    return;
  }
  if (Object.hasOwn(MODE_KEYS, key)) setViewMode(viewport, MODE_KEYS[key]);
}

// Logo, número y texto se colocan donde se quiera; las formas se añaden en el centro.
function addFromToolbar(id) {
  if (id === 'decals') openDecals();
  else if (id === 'logo' || id === 'number' || id === 'text') insert[id]();
  else addLayer(id);
}

// Coloca un menú emergente bajo su botón, alineado a la derecha.
function anchorMenu(menu, button) {
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const rect = button.getBoundingClientRect();
    menu.style.setProperty('top', `${rect.bottom + 4}px`);
    menu.style.setProperty('right', `${window.innerWidth - rect.right}px`);
  });
}

// Menú «Guías»: popover nativo colocado bajo su botón, con la opacidad común a todas.
function bindGuidesMenu() {
  const stored = Number(recall('guide-alpha'));
  if (stored >= 10 && stored <= 100) guideAlpha = stored;
  const opacity = rangeNumber({
    label: 'Opacidad de las guías', min: 10, max: 100, unit: '%',
    onInput: (value) => {
      guideAlpha = value;
      view2d.requestDraw();
    },
    onCommit: () => remember('guide-alpha', String(guideAlpha)),
  });
  opacity.set(guideAlpha);
  guidesMenu.querySelector('[data-field="guide-opacity"]').replaceChildren(opacity.element);
  anchorMenu(guidesMenu, guidesButton);
}

// Menú «Ayuda». Va antes que bindDialogs: el menú se cierra (y el foco vuelve a «Ayuda») antes de que
// se abra el diálogo de atajos, para que al cerrarlo el foco no caiga en un botón escondido.
function bindHelpMenu() {
  anchorMenu(helpMenu, helpButton);
  for (const item of helpMenu.querySelectorAll('[data-open-dialog]')) {
    item.addEventListener('click', () => helpMenu.hidePopover());
  }
  helpMenu.querySelector('[data-action="tour"]').addEventListener('click', () => {
    helpMenu.hidePopover();
    placement.cancel(); // colocando, la burbuja no se vería
    if (tour.isOpen()) tour.focus();
    else tour.start();
  });
}

function createEditorTour() {
  return createTour(document.body, {
    steps: tourSteps({
      showTab: (name) => tabs.show(name),
      ensureSplit: () => {
        if (viewport.dataset.view === '2d') setViewMode(viewport, 'split');
      },
      showPaint: () => setTarget('paint'),
      isFinishMode: () => store?.getState().target === 'spec',
    }),
    storage: { get: recall, set: remember },
    helpButton,
    say,
    carName: () => document.querySelector('[data-open-dialog="dlg-car"]')?.textContent.trim() ?? '',
  });
}

function bindEmptyPanel() {
  emptyPanel.querySelector('[data-empty="design"]').addEventListener('click', () => {
    tabs.show('design');
    designTab.focus();
  });
  emptyPanel.querySelector('[data-empty="background"]').addEventListener('click', () => addLayer('fill'));
}

function bindOpenProject() {
  openButton.addEventListener('click', () => {
    projectInput.value = '';
    projectInput.click();
  });
  projectInput.addEventListener('change', () => {
    const file = projectInput.files[0];
    if (file) onImport(file, 'project').catch(() => {}); // onImport ya lo ha avisado
  });
}

// Tooltips de la barra de herramientas, la cabecera, la vista y el panel de capas.
function bindTooltips() {
  for (const button of toolbar.querySelectorAll('[data-tool]')) {
    const { tool } = button.dataset;
    const tip = attachTooltip(button, TOOLTIPS[tool], { sides: ['right', 'left'] });
    if (tool === SYMMETRY.id) symmetryTip = { tip, info: TOOLTIPS.symmetry };
  }
  const below = {
    car: carButton, undo: undoButton, redo: redoButton, import: importButton, new: newButton, open: openButton,
    save: saveButton, help: helpButton, export: exportButton, guides: guidesButton,
    view3d: document.querySelector('[data-view-mode="3d"]'),
    view2d: document.querySelector('[data-view-mode="2d"]'),
    viewSplit: document.querySelector('[data-view-mode="split"]'),
  };
  for (const [name, button] of Object.entries(below)) attachTooltip(button, TOOLTIPS[name]);
  for (const name of ['add', 'duplicate', 'up', 'down', 'delete']) {
    attachTooltip(layerButtons.get(name), TOOLTIPS[name], { sides: ['top', 'left'] });
  }
}

function bindFinishHelp() {
  const help = createHelpTip({ label: HELP.finishLabel, title: HELP.finishTitle, lines: HELP.finish });
  document.querySelector('[data-field="spec-hint"]').append(help.button, help.panel);
}

function bindUi() {
  renderToolbar(toolbar, { onAdd: addFromToolbar, onMode: setTool, onSymmetry: toggleSymmetry });
  bindTooltips();
  bindFinishHelp();
  tour = createEditorTour();
  bindHelpMenu();
  updateHint();
  bindGuidesMenu();
  bindEmptyPanel();
  bindOpenProject();
  bindPaint3d(pane3d, canvas3d, { getViewer: () => viewer, paint: paintTool });
  bindOrbitKeys(canvas3d, () => viewer);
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
  modelDialog = bindModelDialog(document, {
    onOpen: onModelOpen,
    onFiles: onModelFiles,
    onToggle: onModelToggle,
    onSave: onModelSave,
    onRemove: onModelRemove,
    onCancel: onModelCancel,
  });
  exportForm = bindExport(exportDialog, {
    initialId: recall('customer'),
    onExport,
    onOwnNumber: (on) => {
      if (car) remember(`ownNumber.${car.key}`, on ? '1' : '0');
    },
    onDecal: (on) => {
      if (car) remember(`decal.${car.key}`, on ? '1' : '0');
    },
  });
  const syncExportNeedId = () => {
    exportNeedId.hidden = /^[0-9]{1,9}$/.test(exportCustomer.value);
  };
  exportCustomer.addEventListener('input', syncExportNeedId);
  syncExportNeedId();
  bindImport(importDialog, { onImport });
  newButton.addEventListener('click', newProject);
  saveButton.addEventListener('click', saveProject);
  nameInput.addEventListener('change', () => {
    if (car) setLivery(nameInput.value.trim());
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && !paintTool.busy()) autosaver?.flush();
  });
  // Solo si el autoguardado no está cubriendo el trabajo: el navegador pregunta antes de cerrar.
  window.addEventListener('beforeunload', (event) => {
    if (unsaved() && (!autosaver || autosaveProblem)) event.preventDefault();
  });
  carButton.addEventListener('click', () => {
    const carList = carDialog.querySelector('[data-field="car-list"]');
    fillCarList(carList, cars, car?.key);
    // bindDialogs ya ha abierto el diálogo: el foco, después de rellenar la lista.
    carList.querySelector('input:checked')?.focus();
    const safe = Boolean(autosaver && !autosaveProblem);
    carDialog.querySelector('.note use').setAttribute('href', `assets/icons.svg#i-${safe ? 'info' : 'warning'}`);
    carDialog.querySelector('.note').classList.toggle('is-warning', !safe);
    carDialog.querySelector('[data-field="car-note"]').textContent = safe
      ? 'Cada coche conserva su diseño en este navegador. Guarda el proyecto si quieres tenerlo en un fichero.'
      : 'No hay autoguardado: cambiar de coche descarta el diseño actual. Guarda antes el proyecto.';
  });
  carDialog.querySelector('[data-car-action]').addEventListener('click', () => {
    const checked = carDialog.querySelector('input[name="car"]:checked');
    const entry = cars.find((item) => item.key === checked?.value);
    carDialog.close();
    if (entry && entry.key !== car?.key) changeCar(entry);
  });
  carDialog.querySelector('[data-field="car-list"]').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !event.target.matches('input')) return;
    event.preventDefault();
    carDialog.querySelector('[data-car-action]').click();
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
    app.viewer = viewer;
  } catch (_e) {
    showViewerError('No se puede mostrar el 3D: este navegador no tiene WebGL activo. La plantilla 2D funciona.');
  }
  try {
    const response = await fetch(new URL('cars.json', document.baseURI));
    if (!response.ok) throw new Error(`respuesta ${response.status}`);
    const index = await response.json();
    cars = (Array.isArray(index?.cars) ? index.cars : []).filter(validEntry);
    if (!cars.length) throw new Error('la lista está vacía');
  } catch (e) {
    fail(`No se pudo leer la lista de coches (${e.message}).`);
    return;
  }
  try {
    const response = await fetch(new URL('models/index.json', document.baseURI));
    if (response.ok) {
      const index = await response.json();
      for (const entry of Array.isArray(index?.cars) ? index.cars : []) {
        if (typeof entry?.key === 'string' && KEY_RE.test(entry.key)
          && typeof entry.model === 'string' && MODEL_PATH.test(entry.model)) {
          modelFiles.set(entry.key, { model: entry.model, partial: Boolean(entry.partial) });
        }
      }
    }
  } catch (_e) {
    // Sin instalación local de modelos: se importan desde el diálogo.
  }
  await startAutosave();
  try {
    modelStore = await openModelStore();
  } catch (e) {
    modelStore = null;
    modelStoreProblem = e?.message || MODEL_STORE_UNAVAILABLE;
    if (e?.code !== 'model_store_unavailable') fail(modelStoreProblem);
  }
  carButton.disabled = false;
  const last = recall('car');
  await openCar(cars.find((entry) => entry.key === last) ?? cars[0]);
  if (app.ready) tour.startIfFirstTime();
}

start();
