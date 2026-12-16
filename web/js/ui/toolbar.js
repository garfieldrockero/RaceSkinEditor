import { h, icon } from './dom.js';

// kind: 'mode' (herramienta activa), 'add' (añade una capa), 'soon' (deshabilitada).
export const TOOLS = [
  { id: 'select', label: 'Seleccionar y transformar', key: 'V', icon: 'select', kind: 'mode' },
  { id: 'move', label: 'Mover la capa seleccionada', key: 'M', icon: 'move', kind: 'mode' },
  { id: 'pan', label: 'Mover la vista', key: 'H', icon: 'hand', kind: 'mode' },
  { id: 'brush', label: 'Pincel', key: 'B', icon: 'brush', kind: 'soon' },
  { id: 'eraser', label: 'Borrador', key: 'E', icon: 'eraser', kind: 'soon' },
  { id: 'eyedropper', label: 'Cuentagotas', key: 'I', icon: 'eyedropper', kind: 'soon' },
  { id: 'rect', label: 'Añadir rectángulo', key: 'R', icon: 'rect', kind: 'add' },
  { id: 'ellipse', label: 'Añadir elipse', key: 'O', icon: 'ellipse', kind: 'add' },
  { id: 'text', label: 'Añadir texto', key: 'T', icon: 'text', kind: 'add' },
  { id: 'gradient', label: 'Añadir degradado', key: 'G', icon: 'gradient', kind: 'add' },
];

const SOON = 'disponible en una próxima versión';

function button(tool, { onAdd, onMode }) {
  const soon = tool.kind === 'soon';
  return h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-icon',
    'aria-label': soon ? `${tool.label} (${SOON})` : tool.label,
    title: soon ? `${tool.label}: ${SOON}` : `${tool.label} (${tool.key})`,
    'aria-keyshortcuts': soon ? undefined : tool.key,
    'aria-pressed': tool.kind === 'mode' ? String(tool.id === 'select') : undefined,
    disabled: soon,
    data: { tool: tool.id },
    on: {
      click: () => {
        if (tool.kind === 'add') onAdd(tool.id);
        else if (tool.kind === 'mode') onMode(tool.id);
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

// renderToolbar(el, { onAdd(type), onMode(id) })
export function renderToolbar(el, handlers) {
  const symmetry = {
    id: 'symmetry', label: 'Simetría izquierda y derecha', key: 'S', icon: 'symmetry', kind: 'soon',
  };
  el.replaceChildren(
    ...TOOLS.map((tool) => button(tool, handlers)),
    h('div', { class: 'toolbar-sep', role: 'separator' }),
    button(symmetry, handlers));
}
