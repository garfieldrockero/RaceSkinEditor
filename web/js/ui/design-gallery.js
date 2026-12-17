// Galería de diseños: primero los diseños propios del usuario y después los oficiales, con miniaturas
// recoloreadas en el navegador.
import { h, icon } from './dom.js';
import { recolorPixels } from '../editor/compositor.js';
import { colorField } from './color-field.js';
import { attachTooltip } from './tooltips.js';
import { TOOLTIPS } from './help-texts.js';

const KEY_RE = /^[a-z0-9_-]{1,32}$/;
const THUMB = 160;
const DEFAULT_COLORS = ['#ff0000', '#00ff00', '#0000ff'];

function normalizeHex(value) {
  if (typeof value !== 'string') return null;
  const match = /^#?([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(value.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

function patternIndex(value) {
  if (Number.isInteger(value) && value >= 0 && value <= 999) return value;
  if (typeof value === 'string') {
    const match = /^(?:patterns\/)?([0-9]{1,3})(?:\.png)?$/.exec(value.trim());
    if (match) {
      const number = Number(match[1]);
      if (number >= 0 && number <= 999) return number;
    }
  }
  return null;
}

function safePatternColors(raw) {
  const colors = new Map();
  if (!(raw instanceof Map)) return colors;
  for (const [index, value] of raw) {
    if (!Number.isInteger(index) || index < 0 || index > 999) continue;
    if (!Array.isArray(value) || value.length !== 3) continue;
    const normalized = value.map(normalizeHex);
    if (normalized.every(Boolean)) colors.set(index, normalized);
  }
  return colors;
}

function sanitizeCustoms(records) {
  if (!Array.isArray(records)) return [];
  const clean = [];
  for (const record of records) {
    if (record === null || typeof record !== 'object') continue;
    if (typeof record.id !== 'string' || record.id.length === 0) continue;
    if (typeof record.name !== 'string' || record.name.length === 0) continue;
    if (record.kind !== 'recolor' && record.kind !== 'fixed') continue;
    if (!(record.blob instanceof Blob)) continue;
    clean.push({
      id: record.id,
      car: record.car,
      name: record.name,
      kind: record.kind,
      blob: record.blob,
      savedAt: record.savedAt,
    });
  }
  return clean;
}

export function createDesignGallery(container, {
  onPick, onColor, onCommit, onPickCustom, onDeleteCustom,
} = {}) {
  const state = { index: null, customId: null, colors: [...DEFAULT_COLORS] };
  let colorsKey = DEFAULT_COLORS.join(',');
  let patternColors = new Map();
  let templateKey = null;
  let officialPatterns = [];
  let customs = [];
  let items = [];
  let loadToken = 0;
  const officialCache = new Map(); // pattern -> ImageData de la miniatura
  const customCache = new Map(); // id + savedAt -> ImageData de la miniatura

  // Una sola parada de tabulador para la rejilla; dentro se va con las flechas.
  const grid = h('div', {
    class: 'gallery-grid', role: 'toolbar', tabindex: '-1', 'aria-label': 'Diseños: elige con las flechas',
  });

  function setTabStop(target) {
    for (const item of items) item.button.tabIndex = item.button === target ? 0 : -1;
  }

  grid.addEventListener('focusin', (event) => {
    const item = items.find((entry) => entry.button === event.target);
    if (item) setTabStop(item.button);
  });
  grid.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const buttons = items.map((item) => item.button);
    const at = buttons.indexOf(event.target);
    if (at < 0) return;
    const columns = Math.max(1, buttons.filter((button) => button.offsetTop === buttons[0].offsetTop).length);
    const to = {
      ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - columns, ArrowDown: at + columns,
      Home: 0, End: buttons.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    buttons[to]?.focus();
  });

  function paintItem(item) {
    if (!item.data) return;
    if (item.kind === 'custom' && item.record.kind === 'fixed') {
      item.ctx.putImageData(item.data, 0, 0);
      return;
    }
    const colors = (item.kind === 'official' && item.pattern !== null && patternColors.get(item.pattern))
      || state.colors;
    const pixels = new ImageData(new Uint8ClampedArray(item.data.data), THUMB, THUMB);
    if (Array.isArray(colors) && colors.length === 3) recolorPixels(pixels.data, colors);
    item.ctx.putImageData(pixels, 0, 0);
  }

  function setColors(colors, updateFields) {
    const normalized = [0, 1, 2].map((i) => normalizeHex(colors[i]) ?? state.colors[i]);
    const key = normalized.join(',');
    const changed = key !== colorsKey;
    state.colors = normalized;
    colorsKey = key;
    if (updateFields) colorFields.forEach((field, i) => field.set(normalized[i]));
    if (changed) for (const item of items) paintItem(item);
  }

  const colorFields = DEFAULT_COLORS.map((initial, i) => colorField({
    label: `Color ${i + 1}`,
    value: initial,
    onInput: (color) => {
      const next = state.colors.slice();
      next[i] = color;
      setColors(next, false);
      onColor?.(i, color);
    },
    onCommit: () => onCommit?.(),
  }));
  const colorsBox = h('div', { class: 'gallery-colors' }, ...colorFields.map((field) => field.element));

  if (container.classList) container.classList.add('design-gallery');
  container.replaceChildren(grid, colorsBox);

  function matchesOfficial(item, index) {
    if (item.kind !== 'official' || index === null || index === undefined) return false;
    const wanted = patternIndex(index);
    if (wanted !== null && item.pattern !== null) return item.pattern === wanted;
    return item.raw === index;
  }

  function isActive(item) {
    if (item.kind === 'custom') return state.customId !== null && item.record.id === state.customId;
    return state.customId === null && matchesOfficial(item, state.index);
  }

  function applyActive() {
    for (const item of items) {
      item.button.setAttribute('aria-pressed', isActive(item) ? 'true' : 'false');
    }
    if (grid.contains(document.activeElement)) return;
    const active = items.find(isActive) ?? items[0];
    setTabStop(active?.button);
  }

  function thumbCanvas() {
    const canvas = h('canvas', { class: 'gallery-thumb', 'aria-hidden': 'true' });
    canvas.width = THUMB;
    canvas.height = THUMB;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return { canvas, ctx };
  }

  function makeOfficialItem(raw, position) {
    const pattern = patternIndex(raw);
    const { canvas, ctx } = thumbCanvas();
    const item = {
      kind: 'official', raw, pattern, position, canvas, ctx,
      data: pattern !== null ? (officialCache.get(pattern) ?? null) : null,
      button: null, entry: null, tip: null,
    };
    item.button = h('button', {
      type: 'button',
      class: 'gallery-item',
      'aria-pressed': 'false',
      on: { click: () => onPick?.(item.pattern ?? item.raw) },
    }, canvas, h('span', { class: 'gallery-name', text: `Diseño ${position + 1}` }));
    item.entry = item.button;
    return item;
  }

  function customCacheKey(record) {
    return `${record.id}|${record.savedAt ?? ''}`;
  }

  function makeCustomItem(record) {
    const { canvas, ctx } = thumbCanvas();
    const item = {
      kind: 'custom', record, canvas, ctx,
      data: customCache.get(customCacheKey(record)) ?? null,
      button: null, entry: null, tip: null,
    };
    item.button = h('button', {
      type: 'button',
      class: 'gallery-item',
      'aria-pressed': 'false',
      on: { click: () => (onPickCustom ? onPickCustom(record) : onPick?.(record)) },
    }, canvas, h('span', { class: 'gallery-label' },
      h('span', { class: 'gallery-name', text: record.name }),
      h('span', { class: 'gallery-badge', text: 'Tuyo' })));
    const remove = h('button', {
      type: 'button',
      class: 'btn btn-icon gallery-delete',
      'aria-label': `Borrar diseño propio: ${record.name}`,
      on: {
        click: (event) => {
          event.stopPropagation();
          onDeleteCustom?.(record);
        },
      },
    }, icon('trash'));
    item.tip = attachTooltip(remove, TOOLTIPS.designDelete, { sides: ['left', 'bottom'] });
    item.entry = h('div', { class: 'gallery-entry', data: { customId: record.id } }, item.button, remove);
    return item;
  }

  function cleanupItems() {
    for (const item of items) {
      if (item.tip?.element) item.tip.element.remove();
    }
    items = [];
  }

  async function loadThumbnails(list, token) {
    for (const item of list) {
      if (token !== loadToken) return;
      if (item.data) continue;
      try {
        if (item.kind === 'official') {
          if (item.pattern === null) continue;
          const image = new Image();
          image.src = `templates/${templateKey}/patterns/${String(item.pattern).padStart(3, '0')}.png`;
          await image.decode();
          if (token !== loadToken) return;
          item.ctx.clearRect(0, 0, THUMB, THUMB);
          item.ctx.drawImage(image, 0, 0, THUMB, THUMB);
          item.data = item.ctx.getImageData(0, 0, THUMB, THUMB);
          officialCache.set(item.pattern, item.data);
        } else {
          const bitmap = await createImageBitmap(item.record.blob);
          if (token !== loadToken) {
            if (typeof bitmap.close === 'function') bitmap.close();
            return;
          }
          item.ctx.clearRect(0, 0, THUMB, THUMB);
          item.ctx.drawImage(bitmap, 0, 0, THUMB, THUMB);
          if (typeof bitmap.close === 'function') bitmap.close();
          item.data = item.ctx.getImageData(0, 0, THUMB, THUMB);
          customCache.set(customCacheKey(item.record), item.data);
        }
      } catch (_error) {
        if (token !== loadToken) return;
        item.data = null;
        item.ctx.clearRect(0, 0, THUMB, THUMB);
        continue;
      }
      if (token !== loadToken) return;
      paintItem(item);
    }
  }

  function rebuild() {
    cleanupItems();
    loadToken += 1;
    const token = loadToken;
    items = [
      ...customs.map((record) => makeCustomItem(record)),
      ...officialPatterns.map((raw, position) => makeOfficialItem(raw, position)),
    ];
    grid.replaceChildren(...items.map((item) => item.entry));
    if (items.length === 0) {
      grid.append(h('p', {
        class: 'prop-empty', text: 'Este coche no trae diseños. Añade un color con el botón + de «Capas».',
      }));
    }
    for (const item of items) {
      if (item.data) paintItem(item);
    }
    applyActive();
    return loadThumbnails(items.slice(), token);
  }

  function load(nextTemplateKey, patterns, ownColors = new Map(), customRecords = []) {
    if (typeof nextTemplateKey !== 'string' || !KEY_RE.test(nextTemplateKey)) {
      throw new Error('Nombre de plantilla no válido.');
    }
    if (nextTemplateKey !== templateKey) {
      officialCache.clear();
      customCache.clear();
    }
    templateKey = nextTemplateKey;
    officialPatterns = Array.isArray(patterns) ? patterns.slice() : [];
    patternColors = safePatternColors(ownColors);
    customs = sanitizeCustoms(customRecords);
    return rebuild();
  }

  function setCustoms(records) {
    customs = sanitizeCustoms(records);
    return rebuild();
  }

  function update({ index, customId, colors } = {}) {
    if (customId !== undefined) state.customId = typeof customId === 'string' && customId !== '' ? customId : null;
    else if (index !== undefined) state.customId = null;
    if (index !== undefined) state.index = index;
    if (customId !== undefined || index !== undefined) applyActive();
    if (Array.isArray(colors)) setColors(colors, true);
  }

  function dispose() {
    loadToken += 1;
    cleanupItems();
    customs = [];
    officialPatterns = [];
    grid.replaceChildren();
    container.replaceChildren();
  }

  return { load, setCustoms, update, dispose };
}
