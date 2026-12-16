import { h, icon } from './dom.js';

// kind: 'mode' (herramienta activa), 'add' (añade una capa), 'toggle' (conmuta la simetría).
export const TOOLS = [
  { id: 'select', label: 'Seleccionar y transformar', key: 'V', icon: 'select', kind: 'mode' },
  { id: 'move', label: 'Mover la capa seleccionada', key: 'M', icon: 'move', kind: 'mode' },
  { id: 'pan', label: 'Mover la vista', key: 'H', icon: 'hand', kind: 'mode' },
  { id: 'brush', label: 'Pincel', key: 'B', icon: 'brush', kind: 'mode' },
  { id: 'eraser', label: 'Borrador', key: 'E', icon: 'eraser', kind: 'mode' },
  { id: 'eyedropper', label: 'Cuentagotas', key: 'I', icon: 'eyedropper', kind: 'mode' },
  { id: 'rect', label: 'Añadir rectángulo', key: 'R', icon: 'rect', kind: 'add' },
  { id: 'ellipse', label: 'Añadir elipse', key: 'O', icon: 'ellipse', kind: 'add' },
  { id: 'text', label: 'Añadir texto', key: 'T', icon: 'text', kind: 'add' },
  { id: 'gradient', label: 'Añadir degradado', key: 'G', icon: 'gradient', kind: 'add' },
];

export const SYMMETRY = {
  id: 'symmetry', label: 'Simetría izquierda y derecha', key: 'S', icon: 'symmetry', kind: 'toggle',
};

function button(tool, { onAdd, onMode, onSymmetry }) {
  return h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-icon',
    'aria-label': tool.label,
    title: `${tool.label} (${tool.key})`,
    'aria-keyshortcuts': tool.key,
    'aria-pressed': tool.kind === 'add' ? undefined : String(tool.id === 'select'),
    data: { tool: tool.id },
    on: {
      click: () => {
        if (tool.kind === 'add') onAdd(tool.id);
        else if (tool.kind === 'mode') onMode(tool.id);
        else onSymmetry();
      },
    },
  }, icon(tool.icon));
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
}

// renderToolbar(el, { onAdd(type), onMode(id), onSymmetry() })
export function renderToolbar(el, handlers) {
  el.replaceChildren(
    ...TOOLS.map((tool) => button(tool, handlers)),
    h('div', { class: 'toolbar-sep', role: 'separator' }),
    button(SYMMETRY, handlers));
}
