// Pincel, borrador y cuentagotas sobre la vista 2D y sobre el coche 3D.

import { createStroke, commitStroke, previewState, sampleColor, canAddBitmap, joinsSamples } from '../editor/brush.js';
import { token } from './dom.js';

export const PAINT_TOOLS = new Set(['brush', 'eraser', 'eyedropper']);
const SAMPLE_STEP = 8; // px de pantalla entre rayos al pintar en 3D
const MAX_SAMPLES = 16;

// createPaintTool(api) -> { active(), busy(), options, down, cursorFor, drawOverlay, begin, preview, cancel,
//   forget() (olvida el último punto, al cambiar de documento) }
//   api = {
//     isReady(), getTool(), getStore(), getSize(), getCanvas() (el compuesto del mapa activo),
//     getMirrorAxis() -> c | null, redraw(), say(message), fail(message), setColor(hex, gesture),
//   }
export function createPaintTool(api) {
  const options = { color: '#c8102e', size: 40, hardness: 80, opacity: 100, mirror: false };
  let session = null; // { stroke, layerId, target }
  let gestureCount = 0;
  let anchor = null; // { x, y, target }: fin del último trazo, de donde sale la recta con Mayús

  const active = () => PAINT_TOOLS.has(api.getTool());

  // Capa sobre la que va el trazo: su id, null para crear una, o undefined si no se puede pintar.
  function targetLayer(state, erase) {
    const list = state.target === 'spec' ? state.doc.spec.layers : state.doc.layers;
    const selected = list.find((layer) => layer.id === state.selectedId);
    if (selected?.type !== 'raster') {
      if (!erase) return null;
      api.say('El borrador actúa sobre una capa de pintura a mano: selecciona una.');
      return undefined;
    }
    if (selected.locked) {
      api.say(`«${selected.name}» está bloqueada. Desbloquéala para pintar en ella.`);
      return undefined;
    }
    if (!selected.visible) {
      api.say(`«${selected.name}» está oculta. Muéstrala para pintar en ella.`);
      return undefined;
    }
    return selected.id;
  }

  function open() {
    const state = api.getStore().getState();
    const erase = api.getTool() === 'eraser';
    const layerId = targetLayer(state, erase);
    if (layerId === undefined) return false;
    const size = api.getSize();
    if (!canAddBitmap(state.doc, size, layerId)) {
      api.fail('Las imágenes del proyecto han llegado al máximo. Elimina alguna capa de imagen o de pintura.');
      return false;
    }
    const list = state.target === 'spec' ? state.doc.spec.layers : state.doc.layers;
    const layer = list.find((item) => item.id === layerId);
    const c = api.getMirrorAxis();
    // Borrando en una capa reflejada hay que borrar en los dos lados, o el reflejo lo tapa.
    const mirror = options.mirror || (erase && Boolean(layer?.mirror));
    session = {
      layerId,
      target: state.target,
      stroke: createStroke({
        size,
        base: layer ? state.doc.assets.get(layer.props.asset)?.image ?? null : null,
        color: options.color,
        diameter: options.size,
        hardness: options.hardness / 100,
        opacity: options.opacity / 100,
        erase,
        mirrorC: mirror && c !== null ? c : null,
      }),
    };
    return true;
  }

  function pick(point, gesture) {
    const color = sampleColor(api.getCanvas(), point.x, point.y);
    if (!color) {
      api.say('Ahí no hay color.');
      return;
    }
    options.color = color;
    api.setColor(color, gesture);
  }

  function end() {
    if (!session) return;
    const { stroke, layerId, target } = session;
    session = null;
    if (stroke.painted) {
      try {
        if (commitStroke(api.getStore(), { layerId, target, image: stroke.flush() }) !== null) {
          if (stroke.end) anchor = { ...stroke.end, target };
          api.say(api.getTool() === 'eraser' ? 'Borrado' : 'Trazo pintado');
        }
      } catch (e) {
        api.fail(e.message);
      }
    }
    api.redraw();
  }

  function cancel() {
    if (!session) return;
    session = null;
    api.say('Trazo cancelado');
    api.redraw();
  }

  /**
   * Empieza un gesto en el punto de plantilla dado. Devuelve { move(point, join), lift(), end(), cancel() }
   * o null si no se puede. Con `line` el trazo empieza con una recta desde el fin del anterior.
   */
  function begin(point, { line = false } = {}) {
    if (!api.isReady() || session) return null;
    if (api.getTool() === 'eyedropper') {
      gestureCount += 1;
      const gesture = `pick-${gestureCount}`;
      pick(point, gesture);
      return { move: (to) => pick(to, gesture), lift() {}, end() {}, cancel() {} };
    }
    if (!open()) return null;
    const own = session;
    if (line && anchor?.target === own.target) own.stroke.line(anchor, point);
    else own.stroke.to(point.x, point.y, false);
    api.redraw();
    return {
      move(to, join = true) {
        if (session !== own) return;
        own.stroke.to(to.x, to.y, join);
        api.redraw();
      },
      lift: () => own.stroke.lift(),
      end: () => {
        if (session === own) end();
      },
      cancel: () => {
        if (session === own) cancel();
      },
    };
  }

  // Gesto de la vista 2D (ver view2d.js). La recta con Mayús solo existe aquí: en 3D, Mayús gira.
  function down(screen, view, event) {
    const gesture = begin(view.toDoc(screen.x, screen.y), { line: Boolean(event?.shiftKey) });
    if (!gesture) return { immediate: true, move() {} };
    return {
      immediate: true,
      move: (point) => gesture.move(point),
      end: gesture.end,
      cancel: gesture.cancel,
    };
  }

  // Círculo del pincel (y su reflejo) bajo el puntero, en píxeles CSS de la vista 2D.
  function drawOverlay(ctx, view, pointer) {
    if (!pointer || api.getTool() === 'eyedropper') return;
    const radius = Math.max(1.5, (options.size / 2) * view.scale());
    const c = api.getMirrorAxis();
    const points = [pointer];
    if (options.mirror && c !== null) {
      const at = view.toDoc(pointer.x, pointer.y);
      points.push(view.toScreen(at.x, 2 * c - at.y));
    }
    ctx.save();
    for (const p of points) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = token('--surface-canvas');
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = token('--accent');
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  return {
    options,
    active,
    busy: () => session !== null,
    begin,
    down,
    cursorFor: () => 'crosshair',
    drawOverlay,
    forget: () => {
      anchor = null;
    },
    /** Estado que debe componerse: con un trazo a medias, incluye lo pintado hasta ahora. */
    preview(state) {
      if (!session) return null;
      const { stroke, layerId, target } = session;
      return previewState(state, { layerId, target, image: stroke.flush() });
    },
    cancel,
  };
}

/**
 * Pintar sobre el coche. Si la pulsación cae en una pieza pintable se anula la órbita mientras dura el
 * trazo; fuera del coche, y con la rueda, la cámara se maneja como siempre.
 */
export function bindPaint3d(pane, canvas, { getViewer, paint }) {
  let drag = null; // { id, gesture, x, y, last: punto de plantilla o null }

  // En captura y sobre el contenedor: llega antes que los controles de órbita del lienzo.
  pane.addEventListener('pointerdown', (event) => {
    if (drag || event.target !== canvas || event.button !== 0 || !paint.active()) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    const viewer = getViewer();
    const hit = viewer?.pickUV(event.clientX, event.clientY);
    if (!hit) return;
    const gesture = paint.begin(hit);
    viewer.setOrbitEnabled(false);
    drag = { id: event.pointerId, gesture, x: event.clientX, y: event.clientY, last: hit };
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (_e) {
      // un puntero que ya no está activo no se puede capturar
    }
  }, true);

  canvas.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId || !drag.gesture) return;
    const viewer = getViewer();
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const distance = Math.hypot(dx, dy);
    if (distance === 0) return;
    // Varios rayos por movimiento: así un salto de isla de UV se distingue de un arrastre rápido.
    const steps = Math.min(MAX_SAMPLES, Math.ceil(distance / SAMPLE_STEP));
    for (let i = 1; i <= steps; i++) {
      const hit = viewer.pickUV(drag.x + (dx * i) / steps, drag.y + (dy * i) / steps);
      if (!hit) {
        drag.gesture.lift();
      } else {
        drag.gesture.move(hit, Boolean(drag.last) && joinsSamples(drag.last, hit, distance / steps));
      }
      drag.last = hit;
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
  });

  function finish(event, keep) {
    if (!drag || drag.id !== event.pointerId) return;
    const { gesture } = drag;
    drag = null;
    getViewer()?.setOrbitEnabled(true);
    if (keep) gesture?.end();
    else gesture?.cancel();
  }

  canvas.addEventListener('pointerup', (event) => finish(event, true));
  canvas.addEventListener('pointercancel', (event) => finish(event, false));
  canvas.addEventListener('lostpointercapture', (event) => finish(event, true));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drag) {
      event.preventDefault();
      finish({ pointerId: drag.id }, false);
    }
  });
}
