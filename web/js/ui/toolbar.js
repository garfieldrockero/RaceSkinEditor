import { h, icon, keepFocus } from './dom.js';

// renderToolbar(el, tools, state, handlers)
//   tools    = MOCK_TOOLS (id, label, key, icon)
//   state    = { active: 'brush', symmetry: false }
//   handlers = { onPick(id), onToggleSymmetry() }
export function renderToolbar(el, tools, state, handlers) {
  keepFocus(el, () => {
    const items = tools.map(tool => h('button', {
      type: 'button',
      class: 'btn btn-ghost btn-icon',
      'aria-label': tool.label,
      title: `${tool.label} (${tool.key})`,
      'aria-keyshortcuts': tool.key,
      'aria-pressed': String(tool.id === state.active),
      data: { tool: tool.id, focusKey: `tool:${tool.id}` },
      on: { click: () => handlers.onPick(tool.id) },
    }, icon(tool.icon)));
    el.replaceChildren(
      ...items,
      h('div', { class: 'toolbar-sep', role: 'separator' }),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-icon',
        'aria-label': 'Simetría izquierda y derecha',
        title: 'Simetría izquierda y derecha (S)',
        'aria-keyshortcuts': 'S',
        'aria-pressed': String(state.symmetry),
        data: { toggle: 'symmetry', focusKey: 'toggle:symmetry' },
        on: { click: () => handlers.onToggleSymmetry() },
      }, icon('symmetry'))
    );
  });
}
