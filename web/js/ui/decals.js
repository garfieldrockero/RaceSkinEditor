// Ventana «Decals»: catálogo local de gráficos (carreras, formas, banderas y patrocinadores).
// Valida cada index.json antes de usarlo y añade el elegido con la misma importación que un logo.
import { h } from './dom.js';
import { readImage, MAX_SVG_BYTES } from './image-import.js';

export const DECAL_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'carreras', label: 'Carreras' }),
  Object.freeze({ id: 'formas', label: 'Formas' }),
  Object.freeze({ id: 'banderas', label: 'Banderas' }),
  Object.freeze({ id: 'patrocinadores', label: 'Patrocinadores' }),
]);
export const DECAL_MAX_SIDE = 400;
export const DECALS_EMPTY = 'No hay decals en esta categoría';

const CATEGORY_IDS = new Set(DECAL_CATEGORIES.map((category) => category.id));
const PNG_CATEGORIES = new Set(['patrocinadores', 'formas', 'carreras']);
const ID_RE = /^[a-z0-9-]{1,48}$/;
const NAME_MAX = 40;
const FILE_RE = /^[a-z0-9-]{1,40}\.(svg|png)$/;
const MAX_INDEX_CHARS = 256 * 1024;
const MAX_PNG_BYTES = 512 * 1024;

/** Minúsculas y sin tildes, para que «bandera» encuentre «Bandera». */
function fold(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * Valida el JSON de una categoría y devuelve solo las entradas que cumplen el contrato.
 * Acepta el texto del fichero o el objeto ya parseado. Lo roto o no válido da una lista vacía.
 * @param {string|object} raw
 * @param {string} category
 * @returns {{id: string, name: string, file: string, recolor: boolean}[]}
 */
export function parseDecalIndex(raw, category) {
  if (!CATEGORY_IDS.has(category)) return [];
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch (_e) {
      return [];
    }
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.items)) return [];
  const seen = new Set();
  const items = [];
  for (const entry of data.items) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { id, name, file, recolor } = entry;
    if (typeof id !== 'string' || !ID_RE.test(id) || seen.has(id)) continue;
    if (typeof name !== 'string' || name.trim() === '' || name.length > NAME_MAX) continue;
    if (typeof file !== 'string' || !FILE_RE.test(file)) continue;
    if (typeof recolor !== 'boolean') continue;
    const isPng = file.endsWith('.png');
    // El PNG del mosaico vale en patrocinadores, formas y carreras, y siempre es de un color.
    if (isPng && (!PNG_CATEGORIES.has(category) || !recolor)) continue;
    seen.add(id);
    items.push({ id, name, file, recolor });
  }
  return items;
}

/**
 * Capa `image` de un decal: centrada en `center`, con el lado mayor a `maxSide` píxeles de plantilla.
 * Nace con tinte blanco si el decal se recolorea, o sin tinte si es multicolor.
 */
export function decalLayer(decal, { asset, imageWidth, imageHeight, center, maxSide = DECAL_MAX_SIDE }) {
  const longest = Math.max(imageWidth, imageHeight);
  const scale = Number.isFinite(longest) && longest > 0 ? maxSide / longest : 1;
  const w = Math.max(1, Math.round(imageWidth * scale));
  const h = Math.max(1, Math.round(imageHeight * scale));
  const cx = Number.isFinite(center?.x) ? center.x : 0;
  const cy = Number.isFinite(center?.y) ? center.y : 0;
  return {
    type: 'image',
    name: decal.name,
    props: {
      asset,
      x: Math.round(cx - w / 2),
      y: Math.round(cy - h / 2),
      w,
      h,
      rotation: 0,
      tint: decal.recolor ? '#ffffff' : null,
    },
  };
}

function setUnavailable(grid, empty, text) {
  grid.replaceChildren();
  grid.hidden = true;
  empty.textContent = text;
  empty.hidden = false;
}

/**
 * createDecals(api) -> { open(), close() }
 *   api = {
 *     dialog, isReady(), generation(), addDecal(image, decal) -> nombre de la capa,
 *     added?(name),
 *   }
 */
export function createDecals(api) {
  const dialog = api.dialog;
  if (!dialog) return { open() {}, close() {} };
  const tabsEl = dialog.querySelector('[data-field="decal-tabs"]');
  const search = dialog.querySelector('[data-field="decal-search"]');
  const panel = dialog.querySelector('#decal-panel');
  const status = dialog.querySelector('[data-field="decal-status"]');
  const grid = dialog.querySelector('[data-field="decal-grid"]');
  const empty = dialog.querySelector('[data-field="decal-empty"]');
  const cache = new Map();
  let current = DECAL_CATEGORIES[0].id;
  let indexRequest = 0;
  let adding = false;

  function setStatus(text, error = false) {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  }

  const tabs = DECAL_CATEGORIES.map((category, index) => h('button', {
    type: 'button',
    class: 'decals-tab',
    role: 'tab',
    id: `decal-tab-${category.id}`,
    'aria-controls': 'decal-panel',
    'aria-selected': 'false',
    tabindex: index === 0 ? '0' : '-1',
    data: { category: category.id },
    text: category.label,
    on: { click: () => select(category.id) },
  }));
  tabsEl.replaceChildren(...tabs);

  tabsEl.addEventListener('keydown', (event) => {
    const at = tabs.indexOf(document.activeElement);
    if (at < 0) return;
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    select(next.dataset.category);
    next.focus();
  });

  function renderGrid(category, items, query) {
    const needle = fold(query.trim());
    const visible = needle === ''
      ? items
      : items.filter((decal) => fold(decal.name).includes(needle));
    if (items.length === 0) {
      setUnavailable(grid, empty, DECALS_EMPTY);
      return;
    }
    if (visible.length === 0) {
      setUnavailable(grid, empty, 'Ningún decal coincide con la búsqueda.');
      return;
    }
    const cells = visible.map((decal) => h('li', { class: 'decal-cell' },
      h('button', {
        type: 'button',
        class: 'decal-item',
        title: decal.name,
        data: { decalId: decal.id, file: decal.file },
        on: { click: () => pick(category, decal) },
      },
      h('img', {
        class: 'decal-thumb',
        src: `decals/${category}/${decal.file}`,
        alt: decal.name,
        loading: 'lazy',
        decoding: 'async',
        draggable: 'false',
      }),
      h('span', { class: 'decal-name', text: decal.name }))));
    grid.replaceChildren(...cells);
    empty.hidden = true;
    grid.hidden = false;
  }

  async function loadCategory(category) {
    const token = ++indexRequest;
    let items = cache.get(category);
    if (!items) {
      grid.replaceChildren();
      grid.hidden = true;
      empty.hidden = true;
      setStatus('Cargando…');
      try {
        const response = await fetch(new URL(`decals/${category}/index.json`, document.baseURI));
        if (!response.ok) throw new Error(`respuesta ${response.status}`);
        const text = await response.text();
        if (text.length > MAX_INDEX_CHARS) throw new Error('el índice es demasiado grande.');
        items = parseDecalIndex(text, category);
        cache.set(category, items);
      } catch (_e) {
        items = null;
      }
    }
    if (token !== indexRequest || current !== category) return;
    setStatus('');
    if (items === null) setUnavailable(grid, empty, DECALS_EMPTY);
    else renderGrid(category, items, search.value);
  }

  function select(category) {
    if (!CATEGORY_IDS.has(category)) return;
    current = category;
    for (const tab of tabs) {
      const active = tab.dataset.category === category;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    panel.setAttribute('aria-labelledby', `decal-tab-${category}`);
    loadCategory(category);
  }

  async function pick(category, decal) {
    if (adding || !api.isReady()) return;
    const generation = api.generation?.();
    adding = true;
    for (const button of grid.querySelectorAll('button')) button.disabled = true;
    setStatus(`Añadiendo «${decal.name}»…`);
    try {
      const response = await fetch(new URL(`decals/${category}/${decal.file}`, document.baseURI));
      if (!response.ok) throw new Error(`respuesta ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const isPng = decal.file.endsWith('.png');
      if (bytes.length === 0) throw new Error('el fichero está vacío.');
      if (isPng ? bytes.length > MAX_PNG_BYTES : bytes.length > MAX_SVG_BYTES) {
        throw new Error('el fichero pesa más de lo permitido.');
      }
      const file = new File([bytes], decal.file, { type: isPng ? 'image/png' : 'image/svg+xml' });
      const image = await readImage(file);
      if (!dialog.open) return;
      if ((api.generation && generation !== api.generation()) || !api.isReady()) {
        setStatus('');
        return;
      }
      const name = api.addDecal(image, decal);
      setStatus('');
      dialog.close();
      api.added?.(name ?? decal.name);
    } catch (e) {
      setStatus(`No se pudo añadir «${decal.name}»: ${e?.message ?? e}`, true);
    } finally {
      adding = false;
      for (const button of grid.querySelectorAll('button')) button.disabled = false;
    }
  }

  search.addEventListener('input', () => {
    const items = cache.get(current);
    if (items) renderGrid(current, items, search.value);
  });

  dialog.addEventListener('close', () => {
    indexRequest += 1;
    setStatus('');
  });

  function open() {
    cache.clear();
    indexRequest += 1;
    search.value = '';
    setStatus('');
    if (!dialog.open) dialog.showModal();
    select(current);
    search.focus();
  }

  return {
    open,
    close: () => dialog.close(),
  };
}
