import { h, icon, keepFocus } from './dom.js';

export const LAYER_ICONS = new Map([
  ['fill', 'fill'], ['rect', 'rect'], ['ellipse', 'ellipse'], ['stripes', 'layers'], ['gradient', 'gradient'],
  ['text', 'text'], ['image', 'image'], ['pattern', 'grid'], ['raster', 'brush'],
]);

// renderLayerList(list, layers, handlers, { factory })
//   factory: añade abajo la fila fija «Acabado de fábrica», que no es una capa.
//   layers   = [{ id, name, type, meta, visible, locked, swatch, selected }], de arriba abajo
//   handlers = { onSelect(id), onToggleVisible(id), onToggleLock(id) }
function factoryRow() {
  return h('li', { class: 'layer layer-factory' },
    h('span', { class: 'layer-factory-lock' }, icon('lock')),
    h('span', { class: 'layer-main' },
      h('span', { class: 'layer-thumb' }, icon('fill')),
      h('span', { class: 'layer-text' },
        h('span', { class: 'layer-name', text: 'Acabado de fábrica' }),
        h('span', { class: 'layer-meta', text: 'Siempre debajo, no se edita' }))));
}

export function renderLayerList(list, layers, handlers, { factory = false } = {}) {
  keepFocus(list, () => {
    const note = (text) => h('li', { class: 'prop-empty layer-empty', text });
    if (layers.length === 0 && !factory) {
      list.replaceChildren(note('Aún no hay capas. Elige un diseño en «Diseño» o pulsa + para añadir una.'));
      return;
    }
    const rows = layers.map((layer) => {
      const thumb = h('span', { class: 'layer-thumb' }, icon(LAYER_ICONS.get(layer.type) ?? 'layers'));
      if (layer.swatch) thumb.style.setProperty('--thumb', layer.swatch);

      return h('li', {
        class: 'layer',
        data: { layerId: layer.id, selected: layer.selected, visible: layer.visible },
      },
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-icon',
        'aria-pressed': String(layer.visible),
        'aria-label': `Visible: ${layer.name}`,
        title: 'Mostrar u ocultar',
        data: { focusKey: `layer:${layer.id}:visible` },
        on: { click: () => handlers.onToggleVisible(layer.id) },
      }, icon(layer.visible ? 'eye' : 'eye-off')),
      h('button', {
        type: 'button',
        class: 'layer-main',
        'aria-current': layer.selected ? 'true' : undefined,
        data: { focusKey: `layer:${layer.id}:main` },
        on: { click: () => handlers.onSelect(layer.id) },
      },
      thumb,
      h('span', { class: 'layer-text' },
        h('span', { class: 'layer-name', text: layer.name }),
        h('span', { class: 'layer-meta', text: layer.meta }))),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-icon',
        'aria-pressed': String(layer.locked),
        'aria-label': `Bloqueada: ${layer.name}`,
        title: 'Bloquear o desbloquear',
        data: { focusKey: `layer:${layer.id}:lock` },
        on: { click: () => handlers.onToggleLock(layer.id) },
      }, icon(layer.locked ? 'lock' : 'unlock')));
    });
    const tail = factory ? [factoryRow()] : [];
    if (factory && layers.length === 0) tail.unshift(note('El coche tiene el acabado de fábrica. Elige otro abajo.'));
    list.replaceChildren(...rows, ...tail);
  });
}

// Menú de «Añadir capa»: un popover nativo que abre su botón con popovertarget.
// bindAddMenu(menu, button, types: [[type, label]], onPick(type))
export function bindAddMenu(menu, button, types, onPick) {
  const items = types.map(([type, label]) => h('button', {
    type: 'button',
    class: 'menu-item',
    data: { type },
    on: {
      click: () => {
        menu.hidePopover();
        onPick(type);
      },
    },
  }, icon(LAYER_ICONS.get(type) ?? 'layers'), label));
  menu.replaceChildren(...items);

  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const rect = button.getBoundingClientRect();
    menu.style.setProperty('top', `${rect.bottom + 4}px`);
    menu.style.setProperty('right', `${window.innerWidth - rect.right}px`);
  });
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'open') items[0].focus();
  });
  menu.addEventListener('keydown', (event) => {
    const at = items.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    items[(to + items.length) % items.length].focus();
  });
}
