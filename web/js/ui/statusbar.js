import { setText } from './dom.js';

// renderStatus(bar, { message, error, pointer, zoom, size })  (cada clave es opcional)
// pointer: { x, y } en píxeles de plantilla, o null cuando el puntero sale de la vista 2D.
export function renderStatus(bar, info) {
  if (info.message !== undefined) {
    setText(bar, 'message', info.error ? `Error: ${info.message}` : info.message);
    bar.querySelector('[data-field="message"]').classList.toggle('is-error', Boolean(info.error));
  }
  if (info.pointer !== undefined) {
    const p = info.pointer;
    setText(bar, 'xy', p ? `X ${Math.round(p.x)}  Y ${Math.round(p.y)}` : 'X –  Y –');
  }
  if (info.zoom !== undefined) setText(bar, 'zoom', `${Math.round(info.zoom * 100)} %`);
  if (info.size) setText(bar, 'size', `${info.size.w} × ${info.size.h} px`);
}
