// Panel de acabados del spec map: colores predefinidos y canales avanzados (metal, rugosidad, barniz).
import { h, icon } from './dom.js';
import { rangeNumber } from './range-number.js';

function normalizeHex(value) {
  if (typeof value !== 'string') return null;
  const match = /^#?([0-9a-fA-F]{6})(?:[0-9a-fA-F]{2})?$/.exec(value.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

function channelsOf(color) {
  return [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
}

export function createFinishPanel(container, { finishes, onFinish, onChannels, onCommit } = {}) {
  const state = { channels: [0, 0, 0] };
  const list = Array.isArray(finishes) ? finishes : [];
  const entries = [];
  const listEl = h('div', { class: 'finish-list', role: 'group', 'aria-label': 'Acabados' });
  for (const finish of list) {
    // La muestra imita el aspecto en gris: el color del mapa no dice nada a quien pinta.
    const swatch = h('span', { class: 'finish-swatch', 'aria-hidden': 'true', data: { swatch: String(finish?.id) } });
    const button = h('button', {
      type: 'button',
      class: 'btn finish-btn',
      'aria-pressed': 'false',
      on: { click: () => onFinish?.(finish?.color) },
    }, swatch, h('span', { class: 'finish-label', text: String(finish?.label ?? '') }));
    entries.push({ color: normalizeHex(finish?.color), button });
    listEl.append(button);
  }

  const names = ['Metal', 'Rugosidad', 'Barniz'];
  const ranges = names.map((label, i) => rangeNumber({
    label,
    min: 0,
    max: 255,
    step: 1,
    onInput: (value) => {
      const next = state.channels.slice();
      next[i] = Math.round(value);
      state.channels = next;
      onChannels?.(next.slice());
    },
    onCommit: () => onCommit?.(),
  }));

  const details = h('details', { class: 'finish-advanced' },
    h('summary', {}, icon('chevron-down'), h('span', { text: 'Avanzado' })),
    h('div', { class: 'finish-advanced-body' },
      h('p', { class: 'hint', text: 'En el mapa, el rojo es el metal, el verde la rugosidad y el azul el barniz.' }),
      ...ranges.map((range) => range.element)));

  if (container.classList) container.classList.add('finish-panel');
  container.replaceChildren(listEl, details);

  function update(color) {
    const normalized = normalizeHex(color);
    for (const entry of entries) {
      const active = normalized !== null && entry.color === normalized;
      entry.button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (normalized !== null) {
      state.channels = channelsOf(normalized);
      ranges.forEach((range, i) => range.set(state.channels[i]));
    }
  }

  return { update };
}
