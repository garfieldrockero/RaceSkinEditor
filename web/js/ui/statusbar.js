import { setText } from './dom.js';

// renderStatus(bar, { message, error, pointer, zoom, size })  (cada clave es opcional)
// pointer: { x, y, u, v } en píxeles de plantilla, o null cuando el puntero sale de la vista 2D.
function fmt(n) {
  return n.toFixed(3).replace('.', ',');
}

export function renderStatus(bar, info) {
  if (info.message !== undefined) {
    setText(bar, 'message', info.error ? `Error: ${info.message}` : info.message);
    bar.querySelector('[data-field="message"]').classList.toggle('is-error', Boolean(info.error));
  }
  if (info.pointer !== undefined) {
    const p = info.pointer;
    setText(bar, 'xy', p ? `X ${Math.round(p.x)}  Y ${Math.round(p.y)}` : 'X –  Y –');
    const inside = p && p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1;
    setText(bar, 'uv', inside ? `UV ${fmt(p.u)} / ${fmt(p.v)}` : 'UV – / –');
  }
  if (info.zoom !== undefined) setText(bar, 'zoom', `${Math.round(info.zoom * 100)} %`);
  if (info.size) setText(bar, 'size', `${info.size.w} × ${info.size.h} px`);
}
