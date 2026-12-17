// Modo colocación: nada se crea hasta el clic. Vale la plantilla (clic sin arrastrar), el coche
// (pulsación que se mueve menos de 4 px; arrastrar sigue girando la cámara) y el botón del centro,
// para quien usa el teclado.
import { h, icon, token } from './dom.js';

const CLICK_SLOP = 4; // px CSS

// createPlacement({ viewport, getViewer, view2d, say, onChange }) -> { start, cancel, active, tool }
//   start({ hint, onPlace({x, y}), slots?, center: {x, y} }): x, y en píxeles de plantilla. onPlace
//   devuelve false para seguir colocando. `slots` se resaltan en la plantilla. Sin `hint` no hay modo.
//   `tool` es la herramienta de la vista 2D mientras se coloca (ver view2d.js).
//   onChange(hint | null) avisa al empezar y al acabar.
export function createPlacement({ viewport, getViewer, view2d, say, onChange = () => {} }) {
  let session = null;
  let press = null; // pulsación en curso sobre el coche

  const pane = viewport.querySelector('#view-3d');
  const canvas3d = pane.querySelector('canvas');
  const canvas2d = viewport.querySelector('#view-2d canvas');

  const text = h('p', { class: 'placement-text' });
  const centerButton = h('button', {
    type: 'button', class: 'btn btn-primary', text: 'Colocar en el centro',
    on: { click: () => session && place(session.center) },
  });
  const cancelButton = h('button', { type: 'button', class: 'btn', on: { click: () => cancel() } },
    icon('close'), h('span', { text: 'Cancelar' }));
  const banner = h('div', { class: 'placement', role: 'group', 'aria-label': 'Colocar', hidden: true },
    text, h('div', { class: 'placement-actions' }, centerButton, cancelButton));
  viewport.querySelector('.stage-area').append(banner);

  function end() {
    const hadFocus = banner.contains(document.activeElement);
    session = null;
    press = null;
    banner.hidden = true;
    pane.classList.remove('is-placing');
    // El botón con el foco desaparece: el foco pasa a la vista que se esté viendo.
    if (hadFocus) (canvas2d.clientWidth ? canvas2d : canvas3d).focus({ preventScroll: true });
    view2d.requestDraw();
    onChange(null);
  }

  function cancel() {
    if (!session) return;
    end();
    say('Colocación cancelada');
  }

  function place(point) {
    const current = session;
    if (!current || current.onPlace(point) === false) return;
    if (session === current) end();
  }

  function start({ hint, onPlace, slots = [], center }) {
    session = { onPlace, slots, center };
    text.textContent = hint;
    banner.hidden = false;
    pane.classList.add('is-placing');
    centerButton.focus({ preventScroll: true });
    view2d.requestDraw();
    onChange(hint);
    say(hint);
  }

  canvas3d.addEventListener('pointerdown', (event) => {
    press = session && event.button === 0 && event.isPrimary
      ? { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
      : null;
  });
  canvas3d.addEventListener('pointermove', (event) => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= CLICK_SLOP) {
      press.moved = true;
    }
  });
  canvas3d.addEventListener('pointerup', (event) => {
    const own = press;
    press = null;
    if (!session || !own || own.id !== event.pointerId || own.moved) return;
    const hit = getViewer()?.pickUV(event.clientX, event.clientY);
    if (hit) place({ x: hit.x, y: hit.y });
    else say('Ahí no se puede colocar: haz clic sobre una pieza pintada del coche.');
  });

  // En captura: Escape cancela la colocación y no llega a quitar además la selección.
  document.addEventListener('keydown', (event) => {
    // El tutorial (manual) y los tooltips (hint) no cuentan: no deben quedarse con el Escape.
    if (!session || event.key !== 'Escape'
      || document.querySelector('dialog[open], [popover]:not([popover="manual"], [popover="hint"]):popover-open')) return;
    event.preventDefault();
    event.stopPropagation();
    for (const tip of document.querySelectorAll('[popover="hint"]:popover-open')) tip.hidePopover();
    cancel();
  }, true);

  const tool = {
    down(screen, view) {
      const point = view.toDoc(screen.x, screen.y);
      return { pan: true, click: () => place(point) }; // arrastrar desplaza la vista
    },
    cursorFor: () => 'crosshair',
    drawOverlay(ctx, view) {
      if (!session?.slots.length) return;
      ctx.save();
      for (const slot of session.slots) {
        const at = view.toScreen(slot.x, slot.y);
        const w = slot.w * view.scale();
        const hgt = slot.h * view.scale();
        ctx.setLineDash([]);
        ctx.strokeStyle = token('--surface-canvas');
        ctx.lineWidth = 4;
        ctx.strokeRect(at.x, at.y, w, hgt);
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = token('--accent');
        ctx.lineWidth = 2;
        ctx.strokeRect(at.x, at.y, w, hgt);
      }
      ctx.restore();
    },
  };

  return { start, cancel, active: () => session !== null, tool };
}
