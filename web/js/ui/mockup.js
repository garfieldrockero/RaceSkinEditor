import { setText } from './dom.js';
import { BLEND_OPTIONS, MOCK_CARS, MOCK_GUIDES, MOCK_LAYERS, MOCK_SPEC_LAYERS, MOCK_TOOLS,
         drawMockCar, drawMockTemplate, fitCanvas } from './mock.js';
import { renderToolbar } from './toolbar.js';
import { renderLayerList } from './layers.js';
import { renderProps } from './props.js';
import { renderGuides } from './guides.js';
import { bindViewport, setViewMode } from './viewport.js';
import { renderStatus } from './statusbar.js';
import { bindDialogs, fillCarList } from './dialogs.js';

const state = {
  tool: 'brush',
  symmetry: false,
  symmetryDir: 'lr',
  map: 'paint',
  selectedId: 'l4',
  carKey: 'mx52016',
  view: 'split',
};

const layersByMap = {
  paint: MOCK_LAYERS.map((layer) => ({ ...layer })),
  spec: MOCK_SPEC_LAYERS.map((layer) => ({ ...layer })),
};

const guideState = { wire: true, mask: false, numbers: true, sponsors: false, mandatory: false };

const viewport = document.getElementById('viewport');
const toolbar = document.getElementById('toolbar');
const list = document.getElementById('layer-list');
const propsBody = document.querySelector('[data-field="props-body"]');
const guideList = document.querySelector('[data-field="guide-list"]');
const statusbar = document.getElementById('statusbar');
const carCanvas = document.querySelector('canvas[data-mock="car"]');
const tplCanvas = document.querySelector('canvas[data-mock="template"]');
const mapButtons = document.querySelectorAll('[data-map]');

function say(text) {
  renderStatus(statusbar, { message: text });
}

function currentLayers() {
  return layersByMap[state.map];
}

function selectedLayer() {
  return currentLayers().find((layer) => layer.id === state.selectedId) ?? null;
}

function renderAll() {
  renderToolbarNow();
  renderLayersNow();
  renderPropsNow();
  renderGuidesNow();
}

function onPick(id) {
  state.tool = id;
  renderToolbarNow();
  renderPropsNow();
  const tool = MOCK_TOOLS.find((item) => item.id === id);
  say('Herramienta: ' + (tool ? tool.label : id));
}

function onToggleSymmetry() {
  state.symmetry = !state.symmetry;
  renderToolbarNow();
  renderPropsNow();
  say(state.symmetry ? 'Simetría activada' : 'Simetría desactivada');
}

function renderToolbarNow() {
  renderToolbar(toolbar, MOCK_TOOLS, { active: state.tool, symmetry: state.symmetry }, {
    onPick,
    onToggleSymmetry,
  });
}

function onSelect(id) {
  state.selectedId = id;
  renderLayersNow();
  renderPropsNow();
  const layer = currentLayers().find((item) => item.id === id);
  say('Capa seleccionada: ' + (layer ? layer.name : ''));
}

function onToggleVisible(id) {
  const layer = currentLayers().find((item) => item.id === id);
  if (!layer) return;
  layer.visible = !layer.visible;
  renderLayersNow();
  say(`Capa «${layer.name}»: ${layer.visible ? 'visible' : 'oculta'}`);
}

function onToggleLock(id) {
  const layer = currentLayers().find((item) => item.id === id);
  if (!layer) return;
  layer.locked = !layer.locked;
  renderLayersNow();
  say(`Capa «${layer.name}»: ${layer.locked ? 'bloqueada' : 'desbloqueada'}`);
}

function renderLayersNow() {
  renderLayerList(
    list,
    currentLayers().map((layer) => ({ ...layer, selected: layer.id === state.selectedId })),
    { onSelect, onToggleVisible, onToggleLock },
  );
}

function onLayerName(id, name) {
  if (name.trim() === '') return;
  const layer = currentLayers().find((item) => item.id === id);
  if (!layer) return;
  layer.name = name;
  renderLayersNow();
}

function onLayerOpacity(id, value) {
  const layer = currentLayers().find((item) => item.id === id);
  if (!layer) return;
  layer.opacity = value;
  renderLayersNow();
}

function onLayerBlend(id, value) {
  const layer = currentLayers().find((item) => item.id === id);
  if (!layer) return;
  layer.blend = value;
  const option = BLEND_OPTIONS.find(([blend]) => blend === value);
  say('Fusión: ' + (option ? option[1] : value));
}

function onSymmetryDir(dir) {
  state.symmetryDir = dir;
}

function renderPropsNow() {
  renderProps(
    propsBody,
    {
      layer: selectedLayer(),
      tool: MOCK_TOOLS.find((item) => item.id === state.tool),
      symmetry: state.symmetry,
      symmetryDir: state.symmetryDir,
    },
    { onLayerName, onLayerOpacity, onLayerBlend, onSymmetryDir },
  );
}

function onToggleGuide(id) {
  guideState[id] = !guideState[id];
  renderGuidesNow();
  redrawTemplate();
  const guide = MOCK_GUIDES.find((item) => item.id === id);
  say(`${guide ? guide.label : id}: ${guideState[id] ? 'activada' : 'desactivada'}`);
}

function renderGuidesNow() {
  renderGuides(
    guideList,
    MOCK_GUIDES.map((guide) => ({ ...guide, pressed: guideState[guide.id] })),
    onToggleGuide,
  );
}

fitCanvas(carCanvas, (ctx, w, hgt) => drawMockCar(ctx, w, hgt));
const redrawTemplate = fitCanvas(tplCanvas, (ctx, w, hgt, dpr) => drawMockTemplate(ctx, w, hgt, dpr, guideState));

function onMode(mode) {
  state.view = mode;
  setViewMode(viewport, mode);
  const labels = { '3d': '3D', '2d': 'Plantilla', split: 'Dividida' };
  say('Vista: ' + (labels[mode] ?? mode));
}

function onPreset(name) {
  const labels = {
    front: 'frontal',
    side: 'lateral',
    'three-quarter': 'tres cuartos',
    top: 'superior',
  };
  say('Vista rápida: ' + (labels[name] ?? name));
}

bindViewport(viewport, { onMode, onPreset });

tplCanvas.addEventListener('pointermove', (event) => {
  const dpr = window.devicePixelRatio || 1;
  const w = tplCanvas.clientWidth * dpr;
  const h = tplCanvas.clientHeight * dpr;
  const side = Math.floor(Math.min(w, h) * 0.9);
  const x0 = Math.round((w - side) / 2);
  const y0 = Math.round((h - side) / 2);
  const px = event.offsetX * dpr;
  const py = event.offsetY * dpr;
  const u = (px - x0) / side;
  const v = (py - y0) / side;
  if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return;
  renderStatus(statusbar, { uv: { u, v } });
});

for (const btn of mapButtons) {
  btn.addEventListener('click', () => {
    state.map = btn.dataset.map;
    for (const other of mapButtons) {
      other.setAttribute('aria-pressed', String(other.dataset.map === state.map));
    }
    if (!currentLayers().some((layer) => layer.id === state.selectedId)) {
      const first = currentLayers()[0];
      state.selectedId = first ? first.id : null;
    }
    renderLayersNow();
    renderPropsNow();
    say(state.map === 'paint' ? 'Editando el mapa de pintura' : 'Editando el mapa spec');
  });
}

const layerActions = {
  add: 'Añadir',
  duplicate: 'Duplicar',
  up: 'Subir',
  down: 'Bajar',
  delete: 'Eliminar',
};

for (const btn of document.querySelectorAll('[data-layer-action]')) {
  btn.addEventListener('click', () => {
    const label = layerActions[btn.dataset.layerAction] ?? btn.dataset.layerAction;
    say(`Acción de capa «${label}»: la maqueta no modifica la lista.`);
  });
}

const saveButton = document.querySelector('[data-action="save"]');
if (saveButton) {
  saveButton.addEventListener('click', () => {
    say('Proyecto guardado (simulado)');
  });
}

function onCarChosen(car) {
  state.carKey = car.key;
  setText(document, 'car-name', car.name);
  setText(document, 'export-folder', `Documents/iRacing/paint/${car.paintFolder || '(carpeta por confirmar)'}/`);
  say('Coche: ' + car.name);
}

fillCarList(document.querySelector('[data-field="car-list"]'), MOCK_CARS, state.carKey);
bindDialogs(document, { onCarChosen, onMessage: say });

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  const tag = target && target.tagName ? target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
  if (target && typeof target.closest === 'function' && target.closest('dialog')) return;

  const key = event.key.toLowerCase();
  const tool = MOCK_TOOLS.find((item) => item.key.toLowerCase() === key);
  if (tool) {
    onPick(tool.id);
    event.preventDefault();
    return;
  }
  if (key === 's') {
    onToggleSymmetry();
    event.preventDefault();
    return;
  }
  const mode = { '1': '3d', '2': '2d', '3': 'split' }[key];
  if (mode) {
    onMode(mode);
    event.preventDefault();
  }
});

renderAll();
setViewMode(viewport, state.view);
say('Maqueta lista: los datos son de ejemplo.');
