import { h, icon, uid } from './dom.js';

// kind: 'mode' (herramienta activa), 'add' (añade una capa), 'toggle' (conmuta la simetría).
// `text` es la etiqueta visible bajo el icono.
export const TOOLS = [
  { id: 'select', label: 'Seleccionar y transformar', key: 'V', icon: 'select', kind: 'mode' },
  { id: 'pan', label: 'Mover la vista', key: 'H', icon: 'hand', kind: 'mode' },
  { id: 'brush', label: 'Pincel', key: 'B', icon: 'brush', kind: 'mode' },
  { id: 'eraser', label: 'Borrador', key: 'E', icon: 'eraser', kind: 'mode' },
  { id: 'eyedropper', label: 'Cuentagotas', key: 'I', icon: 'eyedropper', kind: 'mode' },
  { id: 'logo', label: 'Añadir logo', text: 'Logo', key: 'L', icon: 'logo-add', kind: 'add' },
  { id: 'decals', label: 'Añadir decals', text: 'Decals', icon: 'decals', kind: 'add' },
  { id: 'number', label: 'Añadir número', text: 'Número', key: 'N', icon: 'number', kind: 'add' },
  { id: 'text', label: 'Añadir texto', text: 'Texto', key: 'T', icon: 'text', kind: 'add' },
  { id: 'rect', label: 'Añadir rectángulo', text: 'Rect.', key: 'R', icon: 'rect', kind: 'add' },
  { id: 'ellipse', label: 'Añadir elipse', text: 'Elipse', key: 'O', icon: 'ellipse', kind: 'add' },
  { id: 'gradient', label: 'Añadir degradado', text: 'Degrad.', key: 'G', icon: 'gradient', kind: 'add' },
];

export const SYMMETRY = {
  id: 'symmetry', label: 'Simetría izquierda y derecha', text: 'Simetría', key: 'S', icon: 'symmetry', kind: 'toggle',
};

function button(tool, { onAdd, onMode, onSymmetry }) {
  return h('button', {
    type: 'button',
    class: tool.text ? 'btn btn-ghost btn-icon tool-labelled' : 'btn btn-ghost btn-icon',
    'aria-label': tool.label,
    title: tool.key ? `${tool.label} (${tool.key})` : tool.label,
    'aria-keyshortcuts': tool.key || undefined,
    'aria-pressed': tool.kind === 'add' ? undefined : String(tool.id === 'select'),
    data: { tool: tool.id },
    on: {
      click: () => {
        if (tool.kind === 'add') onAdd(tool.id);
        else if (tool.kind === 'mode') onMode(tool.id);
        else onSymmetry();
      },
    },
  }, icon(tool.icon), tool.text ? h('span', { class: 'tool-text', text: tool.text }) : null);
}

function group(title, buttons) {
  const id = uid('tool-group');
  return h('div', { class: 'tool-group', role: 'group', 'aria-labelledby': id },
    h('span', { class: 'tool-group-title', id, text: title }), ...buttons);
}

export function setActiveTool(el, id) {
  for (const tool of TOOLS) {
    if (tool.kind !== 'mode') continue;
    el.querySelector(`[data-tool="${tool.id}"]`)?.setAttribute('aria-pressed', String(tool.id === id));
  }
}

export function setSymmetry(el, { pressed, disabled }) {
  const btn = el.querySelector(`[data-tool="${SYMMETRY.id}"]`);
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(pressed));
  btn.disabled = disabled;
  // Un botón desactivado no puede ser la parada de tabulador de la barra.
  if (disabled && btn.tabIndex === 0) setTabStop(el, el.querySelector('[data-tool]:not(:disabled)'));
}

function setTabStop(el, target) {
  if (!target) return;
  for (const btn of el.querySelectorAll('[data-tool]')) btn.tabIndex = btn === target ? 0 : -1;
}

// Foco itinerante (patrón ARIA «toolbar»): una sola parada de tabulador; flechas, Inicio y Fin.
function bindRoving(el) {
  el.addEventListener('focusin', (event) => {
    const btn = event.target.closest('[data-tool]');
    if (btn) setTabStop(el, btn);
  });
  el.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const buttons = [...el.querySelectorAll('[data-tool]:not(:disabled)')];
    const at = buttons.indexOf(document.activeElement);
    if (at < 0) return;
    const to = {
      ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    buttons[(to + buttons.length) % buttons.length].focus();
  });
}

// renderToolbar(el, { onAdd(type), onMode(id), onSymmetry() })
export function renderToolbar(el, handlers) {
  const of = (kind) => TOOLS.filter((tool) => tool.kind === kind).map((tool) => button(tool, handlers));
  el.replaceChildren(
    group('Pintar', [...of('mode'), button(SYMMETRY, handlers)]),
    h('div', { class: 'toolbar-sep', role: 'separator' }),
    group('Añadir', of('add')));
  setTabStop(el, el.querySelector('[data-tool]'));
  bindRoving(el);
}
