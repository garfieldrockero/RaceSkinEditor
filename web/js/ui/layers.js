import { h, icon, keepFocus } from './dom.js';
import { LAYER_TYPE_ICONS } from './mock.js';

// renderLayerList(list, layers, handlers)
//   list     = el <ol id="layer-list">
//   layers   = [{ id, name, type, typeLabel, visible, locked, opacity, colorToken, selected }]
//   handlers = { onSelect(id), onToggleVisible(id), onToggleLock(id) }
export function renderLayerList(list, layers, handlers) {
  keepFocus(list, () => {
    if (layers.length === 0) {
      list.replaceChildren(h('li', { class: 'prop-empty', text: 'No hay capas. Añade una con el botón +.' }));
      return;
    }
    const items = layers.map(layer => {
      const thumb = h('span', { class: 'layer-thumb' },
        icon(LAYER_TYPE_ICONS.get(layer.type) ?? 'layers'));
      if (layer.colorToken) thumb.style.setProperty('--thumb', `var(${layer.colorToken})`);

      const mainProps = {
        type: 'button',
        class: 'layer-main',
        data: { focusKey: `layer:${layer.id}:main` },
        on: { click: () => handlers.onSelect(layer.id) },
      };
      if (layer.selected) mainProps['aria-current'] = 'true';

      return h('li', {
        class: 'layer',
        data: {
          layerId: layer.id,
          selected: String(Boolean(layer.selected)),
          visible: String(Boolean(layer.visible)),
        },
      },
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-icon',
        'aria-pressed': String(Boolean(layer.visible)),
        'aria-label': `Visible: ${layer.name}`,
        title: 'Mostrar u ocultar',
        data: { focusKey: `layer:${layer.id}:visible` },
        on: { click: () => handlers.onToggleVisible(layer.id) },
      }, icon(layer.visible ? 'eye' : 'eye-off')),
      h('button', mainProps,
        thumb,
        h('span', { class: 'layer-text' },
          h('span', { class: 'layer-name', text: layer.name }),
          h('span', { class: 'layer-meta', text: `${layer.typeLabel}, ${layer.opacity} %` }))),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-icon',
        'aria-pressed': String(Boolean(layer.locked)),
        'aria-label': `Bloqueada: ${layer.name}`,
        title: 'Bloquear o desbloquear',
        data: { focusKey: `layer:${layer.id}:lock` },
        on: { click: () => handlers.onToggleLock(layer.id) },
      }, icon(layer.locked ? 'lock' : 'unlock')));
    });
    list.replaceChildren(...items);
  });
}
