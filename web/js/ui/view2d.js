// Vista 2D: la textura compuesta con las guías y la selección encima, con zoom y desplazamiento.
import { token } from './dom.js';

const MIN_SCALE = 0.05;
const MAX_SCALE = 16;
const PAN_STEP = 48;
const DRAG_THRESHOLD = 3; // px CSS antes de considerar que un clic es un arrastre

// createView2D(canvas, { getScene, onZoom(scale), onPointer(info|null), tool })
//   getScene() -> { size, source: canvas, overlays: [{ image, alpha }] } | null
//   onPointer({ x, y, u, v }) con el puntero en píxeles de plantilla; null al salir.
//   tool (opcional): { down(screen, view, pointerEvent) -> gesto|null, cursorFor(screen, view), key(event) -> bool,
//     drawOverlay(ctx, view, pointer), wantsHover() }. Un gesto es
//     { move(point, event), click(), end(), cancel(), pan, immediate }. Con `immediate` se sigue al puntero
//     desde el primer píxel. Con null o pan: true se desplaza la vista. El botón central o espacio desplazan siempre.
// scale: píxeles CSS por píxel de plantilla.
export function createView2D(canvas, { getScene, onZoom, onPointer, tool }) {
  const ctx = canvas.getContext('2d');
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let fitted = true; // mientras no se toque el zoom, se reajusta al cambiar de tamaño
  let frame = 0;
  let drag = null;
  let hover = false;
  let spaceHeld = false;
  let lastPointer = null;

  const view = {
    scale: () => scale,
    toScreen: (x, y) => ({ x: tx + x * scale, y: ty + y * scale }),
    toDoc: (x, y) => ({ x: (x - tx) / scale, y: (y - ty) / scale }),
  };

  function applyFit() {
    const scene = getScene();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!scene || !w || !h) return;
    scale = (Math.min(w, h) / scene.size) * 0.94;
    tx = (w - scene.size * scale) / 2;
    ty = (h - scene.size * scale) / 2;
    onZoom(scale);
  }

  function draw() {
    frame = 0;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return; // panel oculto
    if (fitted) applyFit();
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    const scene = getScene();
    if (!scene) return;
    const side = scene.size * scale;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = scale < 3; // muy ampliado se ven los píxeles
    ctx.drawImage(scene.source, tx, ty, side, side);
    for (const { image, alpha } of scene.overlays) {
      ctx.globalAlpha = alpha;
      ctx.drawImage(image, tx, ty, side, side);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = token('--border-strong');
    ctx.lineWidth = 1;
    ctx.strokeRect(tx - 0.5, ty - 0.5, side + 1, side + 1);
    tool?.drawOverlay(ctx, view, lastPointer);
  }

  function requestDraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  // Zoom manteniendo fijo el punto (cx, cy), en píxeles CSS del canvas.
  function zoomBy(factor, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    tx = cx - ((cx - tx) * next) / scale;
    ty = cy - ((cy - ty) * next) / scale;
    scale = next;
    fitted = false;
    onZoom(scale);
    requestDraw();
  }

  function fit() {
    fitted = true;
    requestDraw();
  }

  function panBy(dx, dy) {
    tx += dx;
    ty += dy;
    fitted = false;
    requestDraw();
  }

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoomBy(Math.exp(-delta * 0.0015), event.offsetX, event.offsetY);
  }, { passive: false });

  function updateCursor() {
    let cursor = 'grab';
    if (drag?.panning) cursor = 'grabbing';
    else if (drag) return; // durante un gesto se conserva el cursor con el que empezó
    else if (!spaceHeld && lastPointer && tool) cursor = tool.cursorFor(lastPointer, view);
    canvas.style.cursor = cursor;
  }

  function reportPointer(screen) {
    const scene = getScene();
    if (!scene) return;
    const { x, y } = view.toDoc(screen.x, screen.y);
    onPointer({ x, y, u: x / scene.size, v: y / scene.size });
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (drag || (event.button !== 0 && event.button !== 1)) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (_e) {
      // un puntero que ya no está activo no se puede capturar
    }
    const screen = { x: event.offsetX, y: event.offsetY };
    const forced = event.button === 1 || spaceHeld;
    const gesture = forced || !tool ? null : tool.down(screen, view, event);
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      moved: Boolean(gesture?.immediate),
      gesture,
      panning: !gesture || Boolean(gesture.pan),
    };
    if (drag.panning) updateCursor();
    requestDraw();
  });

  canvas.addEventListener('pointermove', (event) => {
    lastPointer = { x: event.offsetX, y: event.offsetY };
    if (drag && drag.id === event.pointerId) {
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD) drag.moved = true;
      if (drag.moved) {
        if (drag.panning) {
          panBy(dx, dy);
          drag.x = event.clientX;
          drag.y = event.clientY;
        } else {
          drag.gesture.move(view.toDoc(event.offsetX, event.offsetY), event);
        }
      }
    }
    updateCursor();
    reportPointer(lastPointer);
    if (tool?.wantsHover?.()) requestDraw();
  });

  const endDrag = (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const { gesture, moved } = drag;
    drag = null;
    if (event.type === 'pointerup' && !moved) gesture?.click?.();
    gesture?.end?.();
    updateCursor();
    requestDraw();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);

  canvas.addEventListener('pointerenter', () => {
    hover = true;
  });
  canvas.addEventListener('pointerleave', () => {
    hover = false;
    lastPointer = null;
    onPointer(null);
    if (tool?.wantsHover?.()) requestDraw();
  });

  // Espacio + arrastrar desplaza la vista, con el puntero encima o con la vista enfocada.
  const typing = (el) => el.matches?.('input, textarea, select') || el.closest?.('dialog');
  function onSpace(event) {
    if (event.code !== 'Space' || typing(event.target)) return;
    const down = event.type === 'keydown';
    if (down && !(hover || event.target === canvas)) return;
    if (!down && !spaceHeld) return;
    event.preventDefault(); // que no pulse el botón que tenga el foco
    spaceHeld = down;
    updateCursor();
  }
  document.addEventListener('keydown', onSpace);
  document.addEventListener('keyup', onSpace);
  window.addEventListener('blur', () => {
    spaceHeld = false;
  });

  canvas.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drag?.gesture?.cancel && !drag.panning) {
      event.preventDefault();
      const { gesture, id } = drag;
      drag = null;
      gesture.cancel();
      if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      requestDraw();
      return;
    }
    if (tool?.key(event)) {
      event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const moves = {
      ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP],
    };
    if (Object.hasOwn(moves, event.key)) panBy(...moves[event.key]);
    else if (event.key === '+') zoomBy(1.25);
    else if (event.key === '-') zoomBy(0.8);
    else if (event.key === '0') fit();
    else return;
    event.preventDefault();
  });

  new ResizeObserver(requestDraw).observe(canvas);

  // Punto de plantilla bajo unas coordenadas de la ventana, o null con la vista oculta.
  function clientToDoc(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return view.toDoc(clientX - rect.left, clientY - rect.top);
  }

  return { requestDraw, zoomBy, fit, clientToDoc };
}
