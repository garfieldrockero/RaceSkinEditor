// Pestaña «Diseño»: botones para descargar la plantilla e importar diseños propios, galería de
// diseños oficiales y propios, y qué capa del documento cambia al usarla.
import { h, icon } from './dom.js';
import { createDesignGallery } from './design-gallery.js';
import { attachTooltip } from './tooltips.js';
import { TOOLTIPS } from './help-texts.js';
import { readCustomDesign } from '../io/custom-design.js';
import { openDesignStore } from '../io/design-store.js';
import { saveBytes } from '../io/files.js';
import { buildTemplateZip } from './design-template.js';
import { canAddLayer, LAYER_LIMIT_MESSAGE } from '../editor/store.js';
import { confirmDialog } from './dialogs.js';

const AUTO_NAME = /^(Base|Patrón|Diseño( [0-9]+)?)$/;
const TEMPLATE_KEY_RE = /^[a-z0-9_-]{1,32}$/;
const CAR_RE = /^[a-z0-9_-]{1,40}$/;
const DESIGN_ID_RE = /^([a-z0-9_-]{1,40}):([0-9]{1,9})$/;
export const isAutoDesignName = (name) => AUTO_NAME.test(name);
// El mismo número que en la galería.
export const designName = (patterns, index) => {
  const at = patterns.indexOf(index);
  return at < 0 ? 'Diseño' : `Diseño ${at + 1}`;
};

function baseDesignName(raw) {
  const text = typeof raw === 'string' ? raw : '';
  const dot = text.lastIndexOf('.');
  const stripped = (dot > 0 ? text.slice(0, dot) : text).trim().slice(0, 80);
  return stripped === '' ? 'Diseño propio' : stripped;
}

function nextDesignId(carKey, records) {
  const used = new Set();
  let max = 0;
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record.id !== 'string') continue;
    used.add(record.id);
    const match = DESIGN_ID_RE.exec(record.id);
    if (match && match[1] === carKey) max = Math.max(max, Number(match[2]));
  }
  let n = Math.min(max + 1, 999999999);
  while (used.has(`${carKey}:${n}`) && n < 999999999) n += 1;
  return `${carKey}:${n}`;
}

function nextFreeAssetId(doc) {
  let n = 1;
  while (doc.assets.has(`a${n}`)) n += 1;
  return `a${n}`;
}

function isFullSheetImage(doc, layer) {
  if (!layer || layer.type !== 'image' || !layer.props) return false;
  const p = layer.props;
  if (typeof p.asset !== 'string' || !doc.assets.has(p.asset)) return false;
  return p.w === doc.size && p.h === doc.size && (p.x ?? 0) === 0 && (p.y ?? 0) === 0
    && (p.rotation ?? 0) === 0 && p.flipX !== true && p.flipY !== true;
}

// createDesignTab(container, { getStore(), defaultColors, isReady(), dispatch(action) -> bool,
//     showPaint(), say(message) })
//   -> { load(templateKey, patterns, patternColors), update(doc), focus() }
export function createDesignTab(container, api) {
  let patterns = [];
  let patternColors = new Map();
  let colors = [...api.defaultColors];
  let gestureCount = 0;
  let gesture = null;
  let templateKey = '';
  let customDesigns = [];
  let designsToken = 0;
  let designStore = null;
  let designStorePromise = null;
  let designStoreProblem = '';
  let busy = false;
  let pickCount = 0;
  const assetToCustom = new Map(); // id de recurso -> id de diseño propio
  const customLayerRecords = new Map(); // id de capa -> id de diseño propio
  let customImageLayers = []; // se recalcula desde el documento

  const downloadBtn = h('button', {
    type: 'button',
    class: 'btn',
    disabled: true,
    on: { click: downloadTemplate },
  }, icon('import'), h('span', { text: 'Descargar plantilla' }));
  const importBtn = h('button', {
    type: 'button',
    class: 'btn',
    disabled: true,
    on: { click: () => openFilePicker() },
  }, icon('image'), h('span', { text: 'Importar diseño propio' }));
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg', hidden: true });
  const actions = h('div', { class: 'gallery-actions', role: 'group', 'aria-label': 'Diseño propio' },
    downloadBtn, importBtn, fileInput);
  const galleryHost = h('div', { class: 'design-gallery-host' });
  if (container.classList) container.classList.add('design-panel-body');
  container.replaceChildren(actions, galleryHost);
  attachTooltip(downloadBtn, TOOLTIPS.templateDownload, { sides: ['bottom', 'top'] });
  attachTooltip(importBtn, TOOLTIPS.designImport, { sides: ['bottom', 'top'] });

  const gallery = createDesignGallery(galleryHost, {
    onPick: pick,
    onColor: recolor,
    onCommit: () => {
      gesture = null;
    },
    onPickCustom: pickCustom,
    onDeleteCustom: deleteCustom,
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) importOwnDesign(file);
    else fileInput.value = '';
  });

  function syncButtons() {
    const disabled = busy || !templateKey;
    downloadBtn.disabled = disabled;
    importBtn.disabled = disabled;
  }

  function setBusy(value) {
    busy = value;
    syncButtons();
  }

  function openFilePicker() {
    if (busy || !templateKey) return;
    fileInput.value = '';
    fileInput.click();
  }

  function currentCarKey() {
    const doc = api.getStore()?.getState()?.doc;
    if (doc && typeof doc.car === 'string' && CAR_RE.test(doc.car)) return doc.car;
    return templateKey;
  }

  function carNameText() {
    const el = document.querySelector('[data-field="car-name"]');
    const text = el && typeof el.textContent === 'string' ? el.textContent.trim() : '';
    return text && text !== 'Sin coche' ? text : templateKey;
  }

  function ensureDesignStore() {
    if (designStore) return Promise.resolve(designStore);
    if (!designStorePromise) {
      designStorePromise = openDesignStore().then((store) => {
        designStore = store;
        designStoreProblem = '';
        return store;
      }, (error) => {
        designStorePromise = null;
        designStoreProblem = error?.message || 'No se pudo abrir el almacén de diseños propios.';
        return null;
      });
    }
    return designStorePromise;
  }

  async function listCustoms(store, carKey) {
    try {
      return await store.list(carKey);
    } catch (error) {
      if (error?.code === 'design_corrupt') {
        api.say(error.message);
        return await store.list(carKey);
      }
      throw error;
    }
  }

  async function refreshCustoms() {
    const token = ++designsToken;
    const carKey = currentCarKey();
    const store = await ensureDesignStore();
    if (token !== designsToken || currentCarKey() !== carKey) return;
    if (!store) {
      customDesigns = [];
      if (templateKey) {
        const pending = gallery.setCustoms([]);
        updateDesign(api.getStore()?.getState()?.doc);
        await pending;
      }
      return;
    }
    let records;
    try {
      records = await listCustoms(store, carKey);
    } catch (error) {
      api.say(`No se pudieron leer los diseños propios: ${error.message}`);
      records = [];
    }
    if (token !== designsToken || currentCarKey() !== carKey) return;
    customDesigns = records;
    if (!templateKey) return;
    const pending = gallery.setCustoms(records);
    updateDesign(api.getStore()?.getState()?.doc);
    await pending;
  }

  async function downloadTemplate() {
    if (busy) return;
    const state = api.getStore()?.getState();
    if (!state || !templateKey || !api.isReady()) {
      api.say('Espera a que cargue el coche.');
      return;
    }
    setBusy(true);
    try {
      api.say('Preparando la plantilla…');
      const { name, bytes } = await buildTemplateZip({
        templateKey,
        carName: carNameText(),
        size: state.doc.size,
        patterns,
      });
      const saved = await saveBytes(name, bytes, 'application/zip');
      api.say(saved ? `Plantilla descargada: ${name}` : 'Descarga cancelada');
    } catch (error) {
      api.say(`No se pudo descargar la plantilla: ${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function importOwnDesign(file) {
    if (busy) return;
    const state = api.getStore()?.getState();
    if (!state || !templateKey || !api.isReady()) {
      api.say('Espera a que cargue el coche.');
      fileInput.value = '';
      return;
    }
    const carKey = currentCarKey();
    if (!CAR_RE.test(carKey)) {
      api.say('No se pudo importar el diseño: el identificador del coche no es válido.');
      fileInput.value = '';
      return;
    }
    setBusy(true);
    try {
      api.say(`Leyendo «${file.name}»…`);
      const result = await readCustomDesign(file, state.doc.size);
      if (currentCarKey() !== carKey) return;
      const store = await ensureDesignStore();
      if (!store) {
        throw new Error(designStoreProblem || 'No se pudo abrir el almacén de diseños propios.');
      }
      let records = await listCustoms(store, carKey);
      const record = {
        id: nextDesignId(carKey, records),
        car: carKey,
        name: baseDesignName(result.name),
        kind: result.kind,
        blob: result.blob,
        savedAt: Date.now(),
      };
      await store.put(record);
      records = await listCustoms(store, carKey);
      if (currentCarKey() === carKey) {
        customDesigns = records;
        const pending = gallery.setCustoms(records);
        updateDesign(api.getStore()?.getState()?.doc);
        await pending;
      }
      api.say(result.kind === 'recolor'
        ? 'Diseño importado: puedes cambiarle los colores'
        : 'Diseño importado con sus colores originales (no usa rojo, verde y azul puros)');
    } catch (error) {
      api.say(`No se pudo importar el diseño: ${error.message}`);
    } finally {
      setBusy(false);
      fileInput.value = '';
    }
  }

  async function deleteCustom(record) {
    if (!record || busy) return;
    const dialog = document.getElementById('dlg-confirm');
    let yes;
    if (dialog && typeof dialog.showModal === 'function') {
      yes = await confirmDialog(dialog, {
        title: 'Borrar diseño propio',
        message: `¿Borrar «${record.name}» de tus diseños propios? El proyecto abierto no cambia.`,
        accept: 'Borrar',
      });
    } else {
      yes = window.confirm(`¿Borrar «${record.name}» de tus diseños propios?`);
    }
    if (!yes) return;
    const store = await ensureDesignStore();
    if (!store) {
      api.say(designStoreProblem || 'No se pudo abrir el almacén de diseños propios.');
      return;
    }
    try {
      await store.remove(record.id);
      await refreshCustoms();
      api.say(`Diseño propio borrado: ${record.name}`);
    } catch (error) {
      api.say(`No se pudo borrar el diseño propio: ${error.message}`);
    }
  }

  function patternLayer(doc) {
    return doc.layers.find((layer) => layer.type === 'pattern') ?? null;
  }

  function customIdOfAsset(doc, assetId, kind) {
    const mapped = assetToCustom.get(assetId);
    if (mapped) {
      const record = customDesigns.find((item) => item.id === mapped && item.kind === kind);
      if (record) return record.id;
    }
    const asset = doc.assets.get(assetId);
    if (asset && typeof asset.name === 'string') {
      const record = customDesigns.find((item) => item.name === asset.name && item.kind === kind);
      if (record) {
        assetToCustom.set(assetId, record.id);
        return record.id;
      }
    }
    return null;
  }

  function customIdForLayer(doc, layer) {
    if (!layer) return null;
    if (layer.type === 'pattern' && typeof layer.props.asset === 'string') {
      return customIdOfAsset(doc, layer.props.asset, 'recolor');
    }
    if (isFullSheetImage(doc, layer)) {
      return customIdOfAsset(doc, layer.props.asset, 'fixed');
    }
    return null;
  }

  function isCustomFixedLayer(doc, layer) {
    if (!isFullSheetImage(doc, layer)) return false;
    if (customLayerRecords.has(layer.id)) return true;
    if (assetToCustom.has(layer.props.asset)) return true;
    return customIdOfAsset(doc, layer.props.asset, 'fixed') !== null;
  }

  function customFixedLayers(doc) {
    const found = doc.layers.filter((layer) => isCustomFixedLayer(doc, layer));
    customImageLayers = found.map((layer) => layer.id);
    return found;
  }

  function designSlotIndex(doc) {
    const pattern = patternLayer(doc);
    if (pattern) return doc.layers.indexOf(pattern);
    const fixed = doc.layers.find((layer) => isCustomFixedLayer(doc, layer));
    if (fixed) return doc.layers.indexOf(fixed);
    let at = 0;
    while (doc.layers[at]?.type === 'fill') at += 1;
    return at;
  }

  function updateDesign(doc) {
    if (!doc || !Array.isArray(doc.layers)) return;
    for (const id of [...customLayerRecords.keys()]) {
      if (!doc.layers.some((layer) => layer.id === id)) customLayerRecords.delete(id);
    }
    const pattern = patternLayer(doc);
    const fixed = customFixedLayers(doc);
    const topFixed = fixed.length ? fixed[fixed.length - 1] : null;
    let customId = null;
    let index = null;
    if (topFixed) {
      customId = customIdForLayer(doc, topFixed);
    } else if (pattern) {
      customId = customIdForLayer(doc, pattern);
      if (customId === null) index = pattern.props.index ?? null;
    }
    if (pattern && Array.isArray(pattern.props.colors)) {
      colors = pattern.props.colors.map((color) => String(color).slice(0, 7));
    }
    gallery.update({ index, customId, colors });
  }

  function colorsFor(index) {
    const own = patternColors.get(index);
    return Array.isArray(own) && own.length === 3 ? [...own] : [...api.defaultColors];
  }

  function removeFixedLayers(doc, coalesce) {
    const fixed = customFixedLayers(doc);
    for (const layer of fixed) {
      if (!api.dispatch({ type: 'removeLayer', id: layer.id, target: 'paint', coalesce })) return false;
      customLayerRecords.delete(layer.id);
    }
    return true;
  }

  function pick(index) {
    if (!api.isReady()) return;
    const doc = api.getStore().getState().doc;
    const layer = patternLayer(doc);
    const label = designName(patterns, index);
    const palette = colorsFor(index);
    if (layer?.locked) {
      api.say(`«${layer.name}» está bloqueada. Desbloquéala para cambiar de diseño.`);
      return;
    }
    const fixed = customFixedLayers(doc);
    const lockedFixed = fixed.find((item) => item.locked);
    if (lockedFixed) {
      api.say(`«${lockedFixed.name}» está bloqueada. Desbloquéala para cambiar de diseño.`);
      return;
    }
    api.showPaint();
    const coalesce = `design-${++pickCount}`;
    const slot = designSlotIndex(doc);
    if (!removeFixedLayers(doc, coalesce)) return;
    const afterRemove = api.getStore().getState().doc;
    const current = patternLayer(afterRemove);
    if (current) {
      const wasCustom = typeof current.props.asset === 'string' || customLayerRecords.has(current.id);
      const rename = isAutoDesignName(current.name) || wasCustom;
      const needsUpdate = current.props.index !== index || !current.visible || wasCustom;
      if (needsUpdate) {
        const patch = { visible: true, props: { index, colors: palette, asset: null } };
        if (rename) patch.name = label;
        if (!api.dispatch({ type: 'updateLayer', id: current.id, target: 'paint', patch, coalesce })) return;
      }
      customLayerRecords.delete(current.id);
      api.dispatch({ type: 'select', id: current.id, target: 'paint' });
    } else {
      if (!canAddLayer(afterRemove)) {
        api.say(LAYER_LIMIT_MESSAGE);
        return;
      }
      const at = Math.min(Math.max(slot, 0), afterRemove.layers.length);
      const ok = api.dispatch({
        type: 'addLayer', index: at, target: 'paint', coalesce,
        layer: { type: 'pattern', name: label, props: { index, colors: palette } },
      });
      if (!ok) return;
    }
    api.say(`${label} aplicado`);
  }

  async function pickCustom(record) {
    if (!record || busy || !api.isReady()) return;
    const initialDoc = api.getStore().getState().doc;
    const carKey = initialDoc.car;
    const size = initialDoc.size;
    let image;
    try {
      image = await createImageBitmap(record.blob);
    } catch (_error) {
      api.say(`No se pudo leer «${record.name}».`);
      return;
    }
    if (!api.isReady()) {
      if (typeof image.close === 'function') image.close();
      return;
    }
    const freshDoc = api.getStore().getState().doc;
    if (freshDoc.car !== carKey || freshDoc.size !== size) {
      if (typeof image.close === 'function') image.close();
      return;
    }
    const pattern = patternLayer(freshDoc);
    const fixed = customFixedLayers(freshDoc);
    if (pattern?.locked) {
      if (typeof image.close === 'function') image.close();
      api.say(`«${pattern.name}» está bloqueada. Desbloquéala para cambiar de diseño.`);
      return;
    }
    const lockedFixed = fixed.find((item) => item.locked);
    if (lockedFixed) {
      if (typeof image.close === 'function') image.close();
      api.say(`«${lockedFixed.name}» está bloqueada. Desbloquéala para cambiar de diseño.`);
      return;
    }
    const activePattern = pattern && typeof pattern.props.asset === 'string'
      ? customIdForLayer(freshDoc, pattern) : null;
    const activeFixed = fixed.length ? customIdForLayer(freshDoc, fixed.at(-1)) : null;
    if (record.kind === 'recolor' && activePattern === record.id && pattern) {
      if (typeof image.close === 'function') image.close();
      api.showPaint();
      api.dispatch({ type: 'select', id: pattern.id, target: 'paint' });
      api.say(`Diseño aplicado: ${record.name}`);
      return;
    }
    if (record.kind === 'fixed' && activeFixed === record.id && fixed.length && !pattern) {
      if (typeof image.close === 'function') image.close();
      api.showPaint();
      api.dispatch({ type: 'select', id: fixed.at(-1).id, target: 'paint' });
      api.say(`Diseño aplicado: ${record.name}`);
      return;
    }
    const needsRoom = !pattern && fixed.length === 0;
    if (needsRoom && !canAddLayer(freshDoc)) {
      if (typeof image.close === 'function') image.close();
      api.say(LAYER_LIMIT_MESSAGE);
      return;
    }
    const assetId = nextFreeAssetId(freshDoc);
    if (!api.dispatch({ type: 'addAsset', id: assetId, image, name: record.name, mime: 'image/png' })) {
      if (typeof image.close === 'function') image.close();
      return;
    }
    assetToCustom.set(assetId, record.id);
    const coalesce = `design-${++pickCount}`;
    const palette = [...api.defaultColors];
    const slot = designSlotIndex(freshDoc);
    api.showPaint();
    if (record.kind === 'recolor') {
      if (!removeFixedLayers(freshDoc, coalesce)) return;
      const afterRemove = api.getStore().getState().doc;
      const current = patternLayer(afterRemove);
      if (current) {
        const rename = isAutoDesignName(current.name) || typeof current.props.asset === 'string'
          || customLayerRecords.has(current.id);
        const patch = { visible: true, props: { asset: assetId, index: null, colors: palette } };
        if (rename) patch.name = record.name;
        if (!api.dispatch({ type: 'updateLayer', id: current.id, target: 'paint', patch, coalesce })) return;
        customLayerRecords.set(current.id, record.id);
        api.dispatch({ type: 'select', id: current.id, target: 'paint' });
      } else {
        if (!canAddLayer(afterRemove)) {
          api.say(LAYER_LIMIT_MESSAGE);
          return;
        }
        const at = Math.min(Math.max(slot, 0), afterRemove.layers.length);
        const ok = api.dispatch({
          type: 'addLayer', index: at, target: 'paint', coalesce,
          layer: { type: 'pattern', name: record.name, props: { asset: assetId, colors: palette } },
        });
        if (!ok) return;
        const added = api.getStore().getState().doc.layers.find((layer) => layer.props?.asset === assetId);
        if (added) customLayerRecords.set(added.id, record.id);
      }
    } else {
      if (pattern) {
        if (!api.dispatch({ type: 'removeLayer', id: pattern.id, target: 'paint', coalesce })) return;
        customLayerRecords.delete(pattern.id);
      }
      for (const layer of fixed) {
        if (!api.dispatch({ type: 'removeLayer', id: layer.id, target: 'paint', coalesce })) return;
        customLayerRecords.delete(layer.id);
      }
      const afterRemove = api.getStore().getState().doc;
      if (!canAddLayer(afterRemove)) {
        api.say(LAYER_LIMIT_MESSAGE);
        return;
      }
      const at = Math.min(Math.max(slot, 0), afterRemove.layers.length);
      const ok = api.dispatch({
        type: 'addLayer', index: at, target: 'paint', coalesce,
        layer: {
          type: 'image', name: record.name,
          props: { asset: assetId, x: 0, y: 0, w: size, h: size, rotation: 0 },
        },
      });
      if (!ok) return;
      const added = api.getStore().getState().doc.layers.find((layer) => layer.props?.asset === assetId);
      if (added) customLayerRecords.set(added.id, record.id);
    }
    api.say(`Diseño aplicado: ${record.name}`);
  }

  function recolor(i, color) {
    colors = colors.map((old, j) => (j === i ? color : old));
    if (!api.isReady()) return;
    const layer = patternLayer(api.getStore().getState().doc);
    if (!layer) return; // se usarán al elegir un diseño
    if (layer.locked) {
      api.say(`«${layer.name}» está bloqueada. Desbloquéala para cambiar sus colores.`);
      return;
    }
    if (gesture === null) {
      gestureCount += 1;
      gesture = `design-${gestureCount}`;
    }
    const next = layer.props.colors.map((old, j) => (j === i ? color + old.slice(7) : old));
    api.dispatch({
      type: 'updateLayer', id: layer.id, target: 'paint', patch: { props: { colors: next } }, coalesce: gesture,
    });
  }

  return {
    load(nextTemplateKey, list, ownColors = new Map()) {
      if (typeof nextTemplateKey !== 'string' || !TEMPLATE_KEY_RE.test(nextTemplateKey)) {
        throw new Error('Nombre de plantilla no válido.');
      }
      patterns = Array.isArray(list) ? list : [];
      patternColors = ownColors instanceof Map ? ownColors : new Map();
      colors = [...api.defaultColors];
      gesture = null;
      designsToken += 1;
      customDesigns = [];
      assetToCustom.clear();
      customLayerRecords.clear();
      customImageLayers = [];
      templateKey = nextTemplateKey;
      syncButtons();
      const loaded = gallery.load(templateKey, patterns, patternColors);
      return loaded.then(() => refreshCustoms());
    },
    update(doc) {
      updateDesign(doc);
    },
    focus() {
      const target = container.querySelector('.gallery-item[aria-pressed="true"]')
        ?? container.querySelector('.gallery-item');
      target?.focus();
    },
  };
}
