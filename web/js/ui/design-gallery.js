// Galería de diseños (patrones oficiales) con miniaturas recoloreadas en el navegador.
import { h } from './dom.js';
import { recolorPixels } from '../editor/compositor.js';
import { colorField } from './color-field.js';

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

export function createDesignGallery(container, { onPick, onColor, onCommit } = {}) {
  const state = { index: null, colors: [...DEFAULT_COLORS] };
  let colorsKey = DEFAULT_COLORS.join(',');
  let patternColors = new Map();
  let items = [];
  let loadToken = 0;

  // Una sola parada de tabulador; dentro se va con las flechas.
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
    // Un diseño con colores propios se enseña siempre con ellos; el resto, con los colores activos.
    const colors = (item.pattern !== null && patternColors.get(item.pattern)) || state.colors;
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

  function matches(item, index) {
    if (index === null || index === undefined) return false;
    const wanted = patternIndex(index);
    if (wanted !== null && item.pattern !== null) return item.pattern === wanted;
    return item.raw === index;
  }

  function applyActive() {
    for (const item of items) {
      item.button.setAttribute('aria-pressed', matches(item, state.index) ? 'true' : 'false');
    }
    if (grid.contains(document.activeElement)) return;
    const active = items.find((item) => matches(item, state.index)) ?? items[0];
    setTabStop(active?.button);
  }

  function makeItem(raw, position) {
    const pattern = patternIndex(raw);
    const canvas = h('canvas', { class: 'gallery-thumb', 'aria-hidden': 'true' });
    canvas.width = THUMB;
    canvas.height = THUMB;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const item = { raw, pattern, position, canvas, ctx, data: null, button: null };
    item.button = h('button', {
      type: 'button',
      class: 'gallery-item',
      'aria-pressed': 'false',
      on: { click: () => onPick?.(item.pattern ?? item.raw) },
    }, canvas, h('span', { class: 'gallery-name', text: `Diseño ${position + 1}` }));
    return item;
  }

  function load(templateKey, patterns, ownColors = new Map()) {
    if (typeof templateKey !== 'string' || !KEY_RE.test(templateKey)) {
      throw new Error('Nombre de plantilla no válido.');
    }
    const list = Array.isArray(patterns) ? patterns : [];
    patternColors = safePatternColors(ownColors);
    loadToken += 1;
    const mine = loadToken;
    items = list.map((raw, position) => makeItem(raw, position));
    grid.replaceChildren(...items.map((item) => item.button));
    if (list.length === 0) {
      grid.append(h('p', {
        class: 'prop-empty', text: 'Este coche no trae diseños. Añade un color con el botón + de «Capas».',
      }));
    }
    applyActive();

    const run = async () => {
      const loading = items;
      for (const item of loading) {
        if (mine !== loadToken) return;
        if (item.pattern === null) continue;
        const file = `${String(item.pattern).padStart(3, '0')}.png`;
        const url = `templates/${templateKey}/patterns/${file}`;
        let image = new Image();
        image.src = url;
        try {
          await image.decode();
        } catch (_error) {
          image = null;
          continue;
        }
        if (mine !== loadToken) return;
        item.ctx.clearRect(0, 0, THUMB, THUMB);
        item.ctx.drawImage(image, 0, 0, THUMB, THUMB);
        item.data = item.ctx.getImageData(0, 0, THUMB, THUMB);
        image = null;
        if (mine !== loadToken) return;
        paintItem(item);
      }
    };
    return run();
  }

  function update({ index, colors } = {}) {
    if (index !== undefined) {
      state.index = index;
      applyActive();
    }
    if (Array.isArray(colors)) setColors(colors, true);
  }

  function dispose() {
    loadToken += 1;
    items = [];
    grid.replaceChildren();
    container.replaceChildren();
  }

  return { load, update, dispose };
}
