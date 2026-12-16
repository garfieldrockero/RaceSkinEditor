import { setText } from './dom.js';

// renderStatus(bar, { message, error, uv, zoom, size })  (cada clave es opcional)
function fmt(n) {
  return n.toFixed(3).replace('.', ',');
}

export function renderStatus(bar, info) {
  if (info.message !== undefined) {
    setText(bar, 'message', info.error ? `Error: ${info.message}` : info.message);
    bar.querySelector('[data-field="message"]').classList.toggle('is-error', Boolean(info.error));
  }
  if (info.uv) setText(bar, 'uv', `UV ${fmt(info.uv.u)} / ${fmt(info.uv.v)}`);
  if (info.zoom !== undefined) setText(bar, 'zoom', `${Math.round(info.zoom * 100)} %`);
  if (info.size) setText(bar, 'size', `${info.size.w} × ${info.size.h} px`);
}
