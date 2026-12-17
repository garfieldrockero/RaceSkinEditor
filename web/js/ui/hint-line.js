// Línea de ayuda de la barra de estado. Comparte sitio con los mensajes: nunca se ven los dos.
import { HINTS } from './help-texts.js';

const BOXED = new Set(['rect', 'ellipse', 'text', 'image']);

/** hintFor({ tool, target, layer, placing }) -> string */
export function hintFor({ tool, target, layer, placing }) {
  if (placing) return placing;
  if (tool === 'brush') return target === 'spec' ? HINTS.brushFinish : HINTS.brush;
  if (tool === 'eraser') return layer?.type === 'raster' ? HINTS.eraser : HINTS.eraserNoLayer;
  if (tool === 'eyedropper' || tool === 'pan') return HINTS[tool];
  if (!layer) return HINTS.select;
  if (layer.locked) return HINTS.selectLocked;
  if (!layer.visible) return HINTS.selectHidden;
  if (BOXED.has(layer.type)) return HINTS.selectBox;
  return layer.type === 'raster' ? HINTS.selectRaster : HINTS.selectWhole;
}

/** createHintLine(statusbar, { hold }) -> { set(text), flash({ error }) } */
export function createHintLine(statusbar, { hold = 4000 } = {}) {
  const message = statusbar.querySelector('[data-field="message"]');
  const hint = statusbar.querySelector('[data-field="hint"]');
  let flashing = false;
  let timer = 0;

  // El mensaje oculto conserva su texto, para que no se vuelva a leer.
  function show() {
    const showHint = !flashing && hint.textContent !== '';
    hint.hidden = !showHint;
    message.classList.toggle('visually-hidden', showHint);
  }

  return {
    set(text) {
      // Sin cambios no se toca el DOM: se llama en cada repintado.
      if (hint.textContent !== text) {
        hint.textContent = text;
        hint.title = text;
      }
      show();
    },
    flash({ error = false } = {}) {
      clearTimeout(timer);
      flashing = true;
      show();
      if (error) return;
      timer = setTimeout(() => {
        flashing = false;
        show();
      }, hold);
    },
  };
}
